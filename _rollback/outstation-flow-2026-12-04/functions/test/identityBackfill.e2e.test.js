// Records made before identity claims: the check changes nothing, filling in writes claims only, shared numbers go to
// nobody, and afterwards the strict rules let a protected record be approved. Local emulators, synthetic records.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PROJECT = process.env.GCLOUD_PROJECT || '';
const HOST = process.env.FIRESTORE_EMULATOR_HOST || '';
for (const host of [HOST, process.env.FIREBASE_AUTH_EMULATOR_HOST]) {
  if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host || '')) throw new Error('Run inside local emulators only.');
}
if (!/^demo-/.test(PROJECT)) throw new Error('A demo- project is required.');
if (process.env.NESAM_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT || process.env.GOOGLE_APPLICATION_CREDENTIALS) throw new Error('No service credentials may be set.');
process.env.IDENTITY_HMAC_KEY = 'test-only-identity-key-not-a-real-secret-0001';

const lib = path.resolve(__dirname, process.env.IDENTITY_LIB || '../lib');
const { backfillIdentityClaims } = require(path.join(lib, 'identityBackfill.js'));
const reg = require(path.join(lib, 'identityRegistration.js'));
const { db } = require(path.join(lib, 'admin.js'));
const appSdk = require('../../admin/node_modules/firebase/app');
const fsSdk = require('../../admin/node_modules/firebase/firestore');

const as = (uid, data, phone) => ({ data, auth: { uid, token: phone ? { phone_number: phone } : {} } });
const run = (dryRun, who = 'master') => backfillIdentityClaims.run(as(who, dryRun === undefined ? {} : { dryRun }));
const refusedWith = (job, code) => assert.rejects(job, (e) => (e.details?.code ?? e.code) === code, `expected ${code}`);
const lic = (i) => `TN0220180${String(i).padStart(6, '0')}`;
const apply = (uid, phone, licence) => reg.submitDriverRegistration.run(as(uid, { profile: { name: 'New Driver', licenseNumber: licence } }, phone));
const addCar = (vehicleId, plate) => reg.registerVehicle.run(as('vendorA', { vehicleId, vehicle: { vehicleNumber: plate } }));
let apps = 0;
async function approveInBrowser(collection, id, data) {
  const app = appSdk.initializeApp({ projectId: PROJECT, apiKey: 'fake' }, `b${apps++}`);
  const store = fsSdk.getFirestore(app);
  const [host, port] = HOST.split(':');
  fsSdk.connectFirestoreEmulator(store, host, Number(port), { mockUserToken: { sub: 'master', user_id: 'master' } });
  await fsSdk.updateDoc(fsSdk.doc(store, collection, id), data);
}
const driver = (id, extra) => ({ uid: id, id, role: 'driver', name: id, vendorId: '', status: 'Pending', docStatus: 'Pending', ...extra });
const snapshot = async () => {
  const out = {};
  for (const name of ['drivers', 'vehicles', 'driver_invites']) for (const d of (await db.collection(name).get()).docs) out[d.ref.path] = JSON.stringify(d.data());
  return out;
};
const size = async (name) => (await db.collection(name).get()).size;
const problemsOf = (report, type) => report.problems.filter((p) => p.type === type).map((p) => [p.kind, p.ending, p.records.map((r) => r.id).sort().join()]).sort();

test.before(async () => {
  const cleared = await fetch(`http://${HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  assert.ok(cleared.ok, 'the emulator starts empty');
  await db.doc('admins/master').set({ role: 'admin', status: 'active', name: 'Master', staffRole: 'super_admin' });
  await db.doc('admins/desk').set({ role: 'admin', status: 'active', name: 'Desk', staffRole: 'people_desk', permissions: ['people', 'fleet', 'system'] });
  await db.doc('vendors/vendorA').set({ status: 'APPROVED', companyName: 'vendorA' });
  const put = (p, data) => db.doc(p).set(data);
  await put('drivers/old1', driver('old1', { licenseNumber: 'TN02 20180000001', licenseInfo: { number: 'TN02-20180000001' } }));
  await put('drivers/nested', driver('nested', { licenseInfo: { number: lic(2) } }));
  await put('drivers/twinA', driver('twinA', { licenseNumber: lic(3) }));
  await put('drivers/twinB', driver('twinB', { licenseNumber: 'tn02-2018-0000003' }));
  await put('drivers/blank', driver('blank', {}));
  await put('drivers/junk', driver('junk', { licenseNumber: 'ABC' }));
  await put('drivers/owner', driver('owner', { licenseNumber: lic(4), vehicleNumber: 'TN09OW0001', vehicleInfo: { vehicleNumber: 'TN09OW0001' } }));
  await put('drivers/paired', driver('paired', { licenseNumber: lic(5), vehicleNumber: 'TN09PD0002', assignedVehicleId: 'pairedCar' }));
  await put('vehicles/pairedCar', { vendorId: '', vehicleNumber: 'TN 09 PD 0002', assignedDriverId: 'paired', docStatus: 'Pending' });
  await put('drivers/intruder', driver('intruder', { licenseNumber: lic(6), vehicleNumber: 'TN09VN0003' }));
  await put('vehicles/vendorCar', { vendorId: 'vendorA', vehicleNumber: 'TN 09 VN 0003', docStatus: 'Pending' });
  await put('vehicles/dupA', { vendorId: 'vendorA', vehicleNumber: 'TN 09 DP 0004', docStatus: 'Pending' });
  await put('vehicles/dupB', { vendorId: '', number: 'TN9DP4', docStatus: 'Pending' });
  await put('driver_invites/+919100000001', { phone: '+919100000001', vendorId: 'vendorA', licenseNumber: lic(7) });
  await put('driver_invites/+919100000002', { phone: '+919100000002', vendorId: 'vendorA', licenseNumber: lic(4) });
});

test('only the Master may look or fill in', async () => {
  await assert.rejects(run(true, 'desk'), (e) => e.code === 'permission-denied');
  await assert.rejects(run(false, 'vendorA'), (e) => e.code === 'permission-denied');
});

test('the check lists what is wrong and writes nothing', async () => {
  const before = await snapshot();
  const report = await run(undefined);
  assert.equal(report.dryRun, true, 'a request that does not say otherwise only looks');
  assert.deepEqual([report.written, report.drivers, report.vehicles, report.invites, report.driversWithoutLicence], [0, 9, 4, 2, 1]);
  assert.deepEqual(problemsOf(report, 'duplicate'), [['licence', '0003', 'twinA,twinB'], ['plate', '0004', 'dupA,dupB']]);
  assert.deepEqual(problemsOf(report, 'cab-of-another'), [['plate', '0003', 'intruder,vendorCar']]);
  assert.deepEqual(problemsOf(report, 'unreadable'), [['licence', 'ABC', 'junk']]);
  assert.deepEqual(problemsOf(report, 'invited-registered'), [['licence', '0004', '+919100000002,owner']]);
  assert.ok(!JSON.stringify(report).includes(lic(2)), 'no full number in the report');
  assert.equal(await size('identity_claims'), 0);
  assert.equal(await size('identity_owners'), 0);
  assert.deepEqual(await snapshot(), before);
});

test('filling in writes claims only, gives a shared number to nobody, and a second run changes nothing', async () => {
  const before = await snapshot();
  const first = await run(false);
  assert.equal(first.written, first.toProtect);
  assert.equal(first.remaining, 0);
  assert.deepEqual(await snapshot(), before, 'no driver, vehicle or invitation was touched');
  const claims = await size('identity_claims');
  const again = await run(false);
  assert.deepEqual([again.toProtect, again.written, again.alreadyProtected], [0, 0, first.written]);
  assert.equal(await size('identity_claims'), claims);
});

test('afterwards every number on an old record is closed to newcomers, however it is typed', async () => {
  let n = 0;
  for (const typed of [lic(1), 'tn02 2018 0000002', lic(3), lic(5), lic(7)]) await refusedWith(apply(`late${++n}`, `+9192000000${n}`, typed), 'licence-registered');
  for (const typed of ['TN9OW1', 'tn-09-pd-2', 'TN 09 VN 0003', 'TN09DP0004']) await refusedWith(addCar(`late-${typed.replace(/\W/g, '')}`, typed), 'vehicle-registered');
  assert.equal((await apply('invitee', '+919100000001', lic(7))).existing, false, 'the invited driver still takes their own number');
});

test('under the strict rules a protected record can be approved, a shared number cannot', async () => {
  await approveInBrowser('drivers', 'old1', { status: 'Approved', docStatus: 'Approved' });
  await approveInBrowser('drivers', 'nested', { status: 'Approved', docStatus: 'Approved' });
  await approveInBrowser('vehicles', 'pairedCar', { docStatus: 'Approved' });
  await assert.rejects(approveInBrowser('drivers', 'twinA', { status: 'Approved' }), (e) => e.code === 'permission-denied');
  await assert.rejects(approveInBrowser('vehicles', 'dupA', { docStatus: 'Approved' }), (e) => e.code === 'permission-denied');
});

test('the owner driver\'s cab pairs as before', async () => {
  const made = await reg.attachDriverVehicle.run(as('master', { driverId: 'owner' }));
  assert.equal(made.added, true);
});

test('once the office corrects a shared number, the next run gives each record its claim', async () => {
  await reg.changeDriverLicence.run(as('master', { driverId: 'twinB', licenseNumber: lic(8), mode: 'correction', reason: 'typed wrong' }));
  await db.doc('vehicles/dupB').delete();
  const report = await run(false);
  assert.deepEqual(problemsOf(report, 'duplicate'), []);
  await approveInBrowser('drivers', 'twinA', { status: 'Approved', docStatus: 'Approved' });
  await approveInBrowser('vehicles', 'dupA', { docStatus: 'Approved' });
  await refusedWith(apply('late9', '+919200000009', lic(3)), 'licence-registered');
});

test('a removed record\'s claim is listed, not freed', async () => {
  await db.doc('vehicles/vendorCar').delete();
  const report = await run(true);
  assert.deepEqual(problemsOf(report, 'record-gone'), [['plate', '0003', 'vendorCar']]);
  await refusedWith(addCar('again', 'TN 09 VN 0003'), 'vehicle-registered');
});

test.after(async () => {
  await Promise.all(appSdk.getApps().map((a) => appSdk.deleteApp(a).catch(() => undefined)));
  await db.terminate();
});
