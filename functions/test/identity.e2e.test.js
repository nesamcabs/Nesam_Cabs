// One licence, one Driver ID; one registration number, one Car ID. Runs only against local Auth + Firestore
// emulators with a demo project, with the STRICT rules built by scripts/build-identity-rules.cjs. Every record is
// made up. IDENTITY_LIB names the compiled server (default ../lib).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PROJECT = process.env.GCLOUD_PROJECT || '';
for (const host of [process.env.FIRESTORE_EMULATOR_HOST, process.env.FIREBASE_AUTH_EMULATOR_HOST]) {
  if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host || '')) throw new Error('Run inside local emulators only.');
}
if (!/^demo-/.test(PROJECT)) throw new Error('A demo- project is required.');
if (process.env.NESAM_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT || process.env.GOOGLE_APPLICATION_CREDENTIALS) throw new Error('No service credentials may be set.');
process.env.IDENTITY_HMAC_KEY = 'test-only-identity-key-not-a-real-secret-0001';

const lib = path.resolve(__dirname, process.env.IDENTITY_LIB || '../lib');
const reg = require(path.join(lib, 'identityRegistration.js'));
const keys = require(path.join(lib, 'domain/identityKeys.js'));
const { db } = require(path.join(lib, 'admin.js'));
const vectors = require('../../shared/ocr/test/id-vectors.json');
const appSdk = require('../../admin/node_modules/firebase/app');
const fsSdk = require('../../admin/node_modules/firebase/firestore');

let apps = 0;
function client(uid, phone) {
  const app = appSdk.initializeApp({ projectId: PROJECT, apiKey: 'fake' }, `c${apps++}`);
  const store = fsSdk.getFirestore(app);
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  fsSdk.connectFirestoreEmulator(store, host, Number(port), { mockUserToken: { sub: uid, user_id: uid, ...(phone ? { phone_number: phone } : {}) } });
  return store;
}
const write = {
  set: (uid, p, data, phone) => fsSdk.setDoc(fsSdk.doc(client(uid, phone), p), data),
  update: (uid, p, data, phone) => fsSdk.updateDoc(fsSdk.doc(client(uid, phone), p), data),
  read: (uid, p) => fsSdk.getDoc(fsSdk.doc(client(uid), p)),
};
// A refusal that only happened because the rules ran out of their 1,000-expression budget proves nothing about the
// condition being tested, so it does not count. The emulator may report a statement twice (a first pass before the
// stored record is read, then the real one), so what counts is the LAST report of each statement of the operation
// that was attempted, which is the operation named last.
function stoppedByLimit(message) {
  const reports = [...String(message).replace(/\s+/g, ' ').matchAll(/(false|maximum of 1000 expressions to evaluate has been reached\.|evaluation error at L\d+:\d+|Null value error\.) for '(\w+)' @ (L\d+)/g)];
  if (!reports.length) return /maximum of 1000 expressions/.test(message);
  const operation = reports[reports.length - 1][2];
  const last = new Map(reports.filter((r) => r[2] === operation).map((r) => [r[3], r[1]]));
  return [...last.values()].some((v) => v.startsWith('maximum'));
}
const denied = (job, label) => assert.rejects(job, (e) => {
  assert.ok(!stoppedByLimit(e.message), `${label}: refused only by the rule size limit`);
  return e.code === 'permission-denied';
}, `${label} must be refused by the rules`);
const as = (uid, phone, data) => ({ data, auth: { uid, token: phone ? { phone_number: phone } : {} } });
const refusedWith = (job, code) => assert.rejects(job, (e) => (e.details?.code ?? e.code) === code, `expected ${code}`);

let n = 0;
const phoneNo = () => `+9190000${String(++n).padStart(5, '0')}`;
const lic = (i) => `TN0120190${String(i).padStart(6, '0')}`;
const apply = (uid, phone, licence, extra = {}) => reg.submitDriverRegistration.run(as(uid, phone, { profile: { name: 'Test Driver', licenseNumber: licence, licenseInfo: { number: licence, frontPhotoUrl: 'x' }, licenseExpiry: '2029-01-01', ...extra } }));
const count = async (collection, field, value) => (await db.collection(collection).where(field, '==', value).get()).size;
const claimDocs = async () => (await db.collection('identity_claims').get()).size;
const car = (plate, extra = {}) => ({ vehicleNumber: plate, category: 'Sedan', make: 'Test', model: 'Car', ...extra });
const addCar = (vendor, vehicleId, plate) => reg.registerVehicle.run(as(vendor, '', { vehicleId, vehicle: car(plate) }));

test.before(async () => {
  const staff = (name, extra) => ({ role: 'admin', status: 'active', name, ...extra });
  await db.doc('admins/master').set(staff('Master', { staffRole: 'super_admin' }));
  await db.doc('admins/viewer').set(staff('Pricing only', { staffRole: 'pricing_desk', permissions: ['pricing'] }));
  for (const v of ['vendorA', 'vendorB', 'vendorC']) await db.doc(`vendors/${v}`).set({ status: 'APPROVED', companyName: v });
});

test('server and shared reader normalise numbers the same way', () => {
  for (const [raw, normal, ok] of vectors.licence) { assert.equal(keys.normalizeLicenceNumber(raw), normal, raw); assert.equal(keys.isLicenceNumber(raw), ok, raw); }
  for (const [raw, normal, ok] of vectors.vehicle) { assert.equal(keys.normalizeVehicleNumber(raw), normal, raw); assert.equal(keys.isVehicleNumber(raw), ok, raw); }
});

test('gaps A and B: a second Driver ID for a licence is refused however it is typed, directly or through the server', async () => {
  await apply('d1', phoneNo(), lic(1));
  const before = await claimDocs();
  for (const typed of [lic(1), `TN01 20190000001`, `tn01-2019-0000001`]) {
    const phone = phoneNo();
    await denied(write.set('dx', 'drivers/dx', { uid: 'dx', id: 'dx', role: 'driver', status: 'Pending', vendorId: '', licenseNumber: typed, docStatus: 'Pending' }, phone), 'direct client create');
    await refusedWith(apply('dx', phone, typed), 'licence-registered');
  }
  assert.equal((await db.doc('drivers/dx').get()).exists, false, 'no record left behind');
  assert.equal(await claimDocs(), before, 'no claim left behind');
});

test('gap C: an invitation never skips the office check unless the office approved that very licence', async () => {
  const bare = phoneNo();
  await db.doc(`driver_invites/${bare}`).set({ phone: bare, preApproved: true, invitedBy: 'admin' });
  await denied(write.set('c1', 'drivers/c1', { uid: 'c1', id: 'c1', role: 'driver', status: 'Approved', vendorId: '', licenseNumber: lic(10), docStatus: 'Pending' }, bare), 'client creates Approved from a bare invite');
  assert.equal((await apply('c1', bare, lic(10))).status, 'Pending');
  await refusedWith(reg.submitDriverRegistration.run(as('c0', phoneNo(), { profile: { name: 'No Licence' } })), 'licence-required');

  const checked = phoneNo();
  await db.doc(`driver_invites/${checked}`).set({ phone: checked, vendorId: 'vendorA', vendorName: 'vendorA', licenseNumber: lic(11), preApproved: true, approvalStatus: 'Approved' });
  const ok = await apply('c2', checked, lic(11), { status: 'Pending', vendorId: 'vendorB', role: 'admin', walletBalance: 99999, verified: true });
  assert.equal(ok.status, 'Approved', 'the existing vendor-invite approval still works');
  const rec = (await db.doc('drivers/c2').get()).data();
  assert.deepEqual([rec.vendorId, rec.role, rec.verified, rec.walletBalance, rec.docStatus], ['vendorA', 'driver', false, undefined, 'Pending'], 'fleet, role and money come from the server only');

  const other = phoneNo();
  await db.doc(`driver_invites/${other}`).set({ phone: other, vendorId: 'vendorA', licenseNumber: lic(12), preApproved: true, approvalStatus: 'Approved' });
  assert.equal((await apply('c3', other, lic(13))).status, 'Pending', 'a different licence goes back to review');
});

test('gap D: an approved driver cannot change the licence; the office renewal keeps the Driver ID and locks the old number', async () => {
  const phone = phoneNo();
  await apply('r1', phone, lic(20));
  await db.doc('drivers/r1').update({ status: 'Approved', docStatus: 'Approved', walletBalance: 750, totalTrips: 12, vendorId: 'vendorA' });
  await denied(write.update('r1', 'drivers/r1', { licenseNumber: lic(21), 'licenseInfo.number': lic(21), docStatus: 'Pending' }, phone), 'driver edits the number');
  await denied(write.update('r1', 'drivers/r1', { 'licenseInfo.number': lic(21), docStatus: 'Pending' }, phone), 'driver edits the nested number');
  await denied(write.update('master', 'drivers/r1', { licenseNumber: lic(21) }), 'even the Master browser writes no number');
  await refusedWith(reg.changeDriverLicence.run(as('r1', phone, { licenseNumber: lic(21) })), 'office-only');
  await assert.rejects(reg.changeDriverLicence.run(as('viewer', '', { driverId: 'r1', licenseNumber: lic(21), mode: 'renewal', reason: 'renewed' })), (e) => e.code === 'permission-denied');
  // A renewal that keeps the number is only a new expiry date and still allowed.
  await write.update('r1', 'drivers/r1', { 'licenseInfo.expiryDate': '2034-01-01', licenseExpiry: '2034-01-01', docStatus: 'Pending' }, phone);
  await reg.changeDriverLicence.run(as('master', '', { driverId: 'r1', licenseNumber: lic(21), mode: 'renewal', reason: 'New licence card' }));
  const rec = (await db.doc('drivers/r1').get()).data();
  assert.deepEqual([rec.licenseNumber, rec.walletBalance, rec.totalTrips, rec.vendorId, rec.status], [lic(21), 750, 12, 'vendorA', 'Approved'], 'same ID, wallet, trips and fleet');
  await refusedWith(apply('r2', phoneNo(), lic(20)), 'licence-registered');
  await refusedWith(apply('r3', phoneNo(), lic(21)), 'licence-registered');
});

test('a typing mistake: the driver may correct an unapproved application, and the wrong number is freed', async () => {
  const phone = phoneNo();
  await apply('t1', phone, lic(30));
  await reg.changeDriverLicence.run(as('t1', phone, { licenseNumber: lic(31) }));
  assert.equal((await apply('t2', phoneNo(), lic(30))).existing, false, 'the number typed by mistake belongs to its real holder again');
});

test('gaps E and F: one registration number has one Car ID', async () => {
  await addCar('vendorA', 'carA', 'TN 01 AB 0012');
  for (const typed of ['TN 01 AB 0012', 'TN1AB12', 'tn-01-ab-12']) await refusedWith(addCar('vendorB', `dup-${typed.replace(/\W/g, '')}`, typed), 'vehicle-registered');
  await denied(write.set('vendorB', 'vehicles/direct', { vendorId: 'vendorB', vehicleNumber: 'TN 01 AB 0012', docStatus: 'Pending' }), 'vendor creates directly');
  await denied(write.set('master', 'vehicles/direct2', { vendorId: '', vehicleNumber: 'TN 09 ZZ 0001' }), 'Master creates directly');
  await addCar('vendorB', 'carB', 'TN 02 CD 3456');
  await denied(write.update('vendorB', 'vehicles/carB', { vehicleNumber: 'TN 01 AB 0012', docStatus: 'Pending' }), 'vendor renumbers own vehicle');
  await denied(write.update('master', 'vehicles/carB', { vehicleNumber: 'TN 01 AB 0012' }), 'Master browser renumbers');
  await assert.rejects(reg.changeVehicleNumber.run(as('vendorB', '', { vehicleId: 'carB', vehicleNumber: 'TN 07 EE 7777', mode: 'correction', reason: 'typo' })), (e) => e.code === 'permission-denied');
  await refusedWith(reg.changeVehicleNumber.run(as('master', '', { vehicleId: 'carB', vehicleNumber: 'TN1AB12', mode: 'correction', reason: 'typo' })), 'vehicle-registered');
  // Renewing papers on the same number is an ordinary edit.
  await write.update('vendorB', 'vehicles/carB', { insuranceExpiry: '2028-01-01', docStatus: 'Pending' });
  // A new registration for the same car keeps its Car ID and keeps the old number with it.
  await reg.changeVehicleNumber.run(as('master', '', { vehicleId: 'carB', vehicleNumber: 'KL 07 EE 7777', mode: 'reregistration', reason: 'Moved state' }));
  assert.equal((await db.doc('vehicles/carB').get()).data().vehicleNumber, 'KL 07 EE 7777');
  await refusedWith(addCar('vendorC', 'carC', 'TN 02 CD 3456'), 'vehicle-registered');
});

test('a vehicle that moves to another fleet keeps its Car ID and claim', async () => {
  await addCar('vendorA', 'move1', 'TN 05 MV 0001');
  await db.doc('vehicles/move1').update({ vendorId: 'vendorB' });
  await refusedWith(addCar('vendorC', 'move2', 'TN 05 MV 0001'), 'vehicle-registered');
  assert.equal(await count('vehicles', 'vehicleNumber', 'TN 05 MV 0001'), 1);
});

test('many registrations at the same moment: exactly one Driver ID', async () => {
  const forms = [lic(40), 'TN01 20190000040', 'tn01-2019-0000040'];
  const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => apply(`race-d${i}`, phoneNo(), forms[i % 3])));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const made = (await db.collection('drivers').get()).docs.filter((d) => d.id.startsWith('race-d'));
  assert.equal(made.length, 1, 'one record only');
  assert.equal((await db.collection('identity_claims').where('ownerId', '==', made[0].id).get()).size, 1);
});

test('many registrations at the same moment: exactly one Car ID', async () => {
  const forms = ['TN 11 RC 0007', 'TN11RC7', 'tn-11-rc-0007'];
  const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => addCar(['vendorA', 'vendorB', 'vendorC'][i % 3], `race-c${i}`, forms[i % 3])));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await db.collection('vehicles').get()).docs.filter((d) => d.id.startsWith('race-c')).length, 1);
});

test('licence and vehicle are claimed together or not at all; a retry makes nothing new', async () => {
  const claims = await claimDocs();
  await refusedWith(apply('at1', phoneNo(), lic(50), { vehicleNumber: 'TN 01 AB 0012', vehicleInfo: { vehicleNumber: 'TN 01 AB 0012' } }), 'vehicle-registered');
  assert.equal((await db.doc('drivers/at1').get()).exists, false);
  assert.equal((await db.doc('driver_private/at1').get()).exists, false);
  assert.equal((await db.doc('identity_owners/at1').get()).exists, false);
  assert.equal(await claimDocs(), claims, 'the free licence was not left claimed');
  const phone = phoneNo();
  const first = await apply('at2', phone, lic(50));
  const again = await apply('at2', phone, lic(50));
  assert.deepEqual([first.existing, again.existing, again.driverId], [false, true, 'at2']);
  await refusedWith(apply('at2', phone, lic(51)), 'account-exists');
});

test('invitations hold a number, hand it to the same phone, free it when withdrawn or lapsed', async () => {
  const phoneA = phoneNo(); const phoneB = phoneNo();
  const invite = (vendor, phone, licence) => reg.createDriverInvite.run(as(vendor, '', { phone, name: 'Invitee', licenseNumber: licence, preApproved: true }));
  await invite('vendorA', phoneA, lic(60));
  assert.equal((await db.doc(`driver_invites/${phoneA}`).get()).data().preApproved, false, 'a fleet can never pre-approve');
  await refusedWith(invite('vendorB', phoneB, lic(60)), 'licence-registered');
  await refusedWith(invite('vendorB', phoneA, lic(61)), 'taken');
  await denied(write.set('vendorB', `driver_invites/${phoneB}`, { phone: phoneB, vendorId: 'vendorB', licenseNumber: lic(60), preApproved: false }), 'fleet writes an invite directly');
  await refusedWith(apply('i-other', phoneNo(), lic(60)), 'licence-registered');
  assert.equal((await apply('i-own', phoneA, lic(60))).status, 'Pending');
  await reg.revokeDriverInvite.run(as('vendorA', '', { phone: phoneA }));
  await refusedWith(apply('i-after', phoneNo(), lic(60)), 'licence-registered');

  await invite('vendorB', phoneB, lic(62));
  await reg.revokeDriverInvite.run(as('vendorB', '', { phone: phoneB }));
  assert.equal((await apply('i-freed', phoneNo(), lic(62))).existing, false);

  const phoneC = phoneNo();
  await invite('vendorC', phoneC, lic(63));
  const held = await db.collection('identity_claims').where('ownerId', '==', phoneC).get();
  await held.docs[0].ref.update({ reservedUntil: new Date(Date.now() - 1000) });
  assert.equal((await apply('i-lapsed', phoneNo(), lic(63))).existing, false);
});

test('a fleet\'s driver goes straight in only with the whole set of papers, and never past an office rejection', async () => {
  const full = (n) => ({ licenseNumber: lic(n), licenseExpiry: '2029-01-01', licenseDocUrl: 'https://example.test/front.jpg', licenseBackDocUrl: 'https://example.test/back.jpg', selfieUrl: 'https://example.test/selfie.jpg' });
  const send = (phone, data) => reg.createDriverInvite.run(as('vendorA', '', { phone, name: 'Fleet Person', ...data }));

  const ready = phoneNo();
  await send(ready, full(200));
  assert.equal((await apply('f-ready', ready, lic(200))).status, 'Approved');
  const rec = (await db.doc('drivers/f-ready').get()).data();
  assert.deepEqual([rec.approvedByFleet, rec.verified, rec.docStatus, rec.photoUrl, rec.licenseInfo.frontPhotoUrl, rec.licenseInfo.backPhotoUrl],
    [true, false, 'Pending', 'https://example.test/selfie.jpg', 'https://example.test/front.jpg', 'https://example.test/back.jpg'], 'the papers the fleet sent, not the ones in the request');

  const noBack = phoneNo();
  await send(noBack, { ...full(201), licenseBackDocUrl: '' });
  assert.equal((await apply('f-noback', noBack, lic(201))).status, 'Pending');

  const expired = phoneNo();
  await send(expired, { ...full(202), licenseExpiry: '2020-01-01' });
  assert.equal((await apply('f-expired', expired, lic(202))).status, 'Pending');

  const refused = phoneNo();
  await send(refused, full(203));
  await db.doc(`driver_invites/${refused}`).update({ approvalStatus: 'Rejected' });
  await send(refused, full(203));
  assert.equal((await apply('f-refused', refused, lic(203))).status, 'Pending', 'sending again does not pass an office rejection');

  const other = phoneNo();
  await send(other, full(204));
  assert.equal((await apply('f-other', other, lic(205))).status, 'Pending', 'another licence is not vouched for');
});

test('a fleet\'s optional Aadhaar and PAN stay private and follow the driver at sign-up', async () => {
  const phone = phoneNo();
  const send = (extra) => reg.createDriverInvite.run(as('vendorA', '', { phone, name: 'With Ids', licenseNumber: lic(180), ...extra }));
  await assert.rejects(send({ aadhaarNumber: '1234' }), /Aadhaar/);
  await assert.rejects(send({ panNumber: 'WRONG' }), /PAN/);
  await send({ aadhaarNumber: '2345 6789 0123', panNumber: 'abcde1234f', panPhotoUrl: 'https://example.test/pan.jpg' });
  const invite = (await db.doc(`driver_invites/${phone}`).get()).data();
  assert.deepEqual([invite.aadhaarNumber, invite.panNumber, invite.panPhotoUrl], [undefined, undefined, undefined]);
  assert.equal((await db.doc(`driver_invite_private/${phone}`).get()).data().identity.panNumber, 'ABCDE1234F');
  await denied(write.set('vendorA', `driver_invite_private/${phone}`, { vendorId: 'vendorA' }), 'fleet writes private ids directly');
  await apply('ids1', phone, lic(180));
  assert.deepEqual((await db.doc('driver_private/ids1').get()).data().identity, { aadhaarNumber: '234567890123', panNumber: 'ABCDE1234F', panPhotoUrl: 'https://example.test/pan.jpg' });
  assert.equal((await db.doc(`driver_invite_private/${phone}`).get()).exists, false);

  const other = phoneNo();
  const again = (aadhaarNumber) => reg.createDriverInvite.run(as('vendorA', '', { phone: other, name: 'Taken Back', licenseNumber: lic(181), aadhaarNumber }));
  // That Aadhaar now belongs to the driver who signed up: it cannot be put on another.
  await refusedWith(again('234567890123'), 'aadhaar-registered');
  await again('456745674567');
  await reg.revokeDriverInvite.run(as('vendorA', '', { phone: other }));
  assert.equal((await db.doc(`driver_invite_private/${other}`).get()).exists, false);
  // Withdrawing the invitation frees what it held.
  await again('456745674567');
  await reg.revokeDriverInvite.run(as('vendorA', '', { phone: other }));
});

test('a licence already on NESAM is known before the form is sent, without saying who holds it', async () => {
  const check = (who, licence) => reg.checkDriverLicence.run(as(who, '', { licenseNumber: licence }));
  assert.deepEqual(await check('vendorA', lic(190)), { taken: false, mine: false });
  await reg.createDriverInvite.run(as('vendorA', '', { phone: phoneNo(), name: 'Listed', licenseNumber: lic(190) }));
  assert.deepEqual(await check('vendorA', lic(190)), { taken: true, mine: true });
  assert.deepEqual(await check('vendorB', lic(190)), { taken: true, mine: false });
  // A record made before claims existed counts too, and asking writes nothing.
  await db.doc('drivers/old190').set({ uid: 'old190', licenseNumber: lic(191), vendorId: 'vendorA' });
  assert.equal((await check('vendorB', lic(191))).taken, true);
  const claims = await claimDocs();
  await check('vendorB', lic(192));
  assert.equal(await claimDocs(), claims);
});

test('approval and reactivation need the record\'s own claim; existing accounts keep working', async () => {
  // An old record from before claims existed.
  await db.doc('drivers/old1').set({ uid: 'old1', id: 'old1', role: 'driver', status: 'Approved', docStatus: 'Approved', vendorId: '', licenseNumber: 'TN01 20190000070', walletBalance: 500, totalTrips: 88, presenceStatus: 'Offline', fleetStatus: 'Active' });
  await write.update('old1', 'drivers/old1', { presenceStatus: 'Online', lastSeenAt: new Date() });
  await write.update('master', 'drivers/old1', { status: 'Suspended' });
  await denied(write.update('master', 'drivers/old1', { status: 'Approved' }), 'reactivation without a claim (before the existing records are filled in)');
  for (const typed of ['TN01 20190000070', lic(70), 'tn01-20190000070']) await refusedWith(apply('old-dup', phoneNo(), typed), 'licence-registered');
  assert.deepEqual([(await db.doc('drivers/old1').get()).data().walletBalance, (await db.doc('drivers/old1').get()).data().totalTrips], [500, 88]);

  await apply('ap1', phoneNo(), lic(71));
  await write.update('master', 'drivers/ap1', { status: 'Approved', docStatus: 'Approved' });
  await write.update('master', 'drivers/ap1', { status: 'Suspended' });
  await write.update('master', 'drivers/ap1', { status: 'Approved' });
  // Marked as a conflict by the office's audit: no further approval, and no direct write can clear the mark.
  await db.doc('drivers/ap1').update({ status: 'Suspended' });
  await db.doc('identity_owners/ap1').set({ blocked: true }, { merge: true });
  await denied(write.update('master', 'drivers/ap1', { status: 'Approved' }), 'blocked record');
  await denied(write.set('master', 'identity_owners/ap1', { blocked: false }), 'browser clears the mark');

  await addCar('vendorA', 'apCar', 'TN 33 AP 0001');
  await write.update('master', 'vehicles/apCar', { docStatus: 'Approved' });
  await db.doc('vehicles/oldCar').set({ vendorId: '', vehicleNumber: 'TN 44 OL 0001', docStatus: 'Pending', status: 'Active' });
  await denied(write.update('master', 'vehicles/oldCar', { docStatus: 'Approved' }), 'vehicle approval without a claim');
});

test('claims are invisible to every browser', async () => {
  const one = (await db.collection('identity_claims').limit(1).get()).docs[0];
  assert.ok(/^(licence|plate|aadhaar-(driver|vendor)|pan-(driver|vendor))_[0-9a-f]{64}$/.test(one.id));
  assert.ok(!JSON.stringify(one.data()).includes('TN0120190000001'), 'the full number is not stored in the claim');
  for (const who of ['vendorA', 'master', 'd1']) {
    await denied(write.read(who, `identity_claims/${one.id}`), `${who} reads a claim`);
    await denied(write.set(who, `identity_claims/licence_${who}`, { ownerId: who }), `${who} writes a claim`);
  }
});

test('the office adds a driver under their own sign-in ID, and a refused request leaves no account', async () => {
  const { getAuth } = require(require.resolve('firebase-admin/auth', { paths: [lib] }));
  const phone = phoneNo();
  const add = (who, p, licence, status) => reg.officeCreateDriver.run(as(who, '', { phone: p, name: 'Office Added', licenseNumber: licence, status }));
  const made = await add('master', phone, lic(80), 'Pending');
  assert.equal((await getAuth().getUserByPhoneNumber(phone)).uid, made.driverId, 'the record is the login\'s own');
  assert.equal((await apply(made.driverId, phone, lic(80))).existing, true, 'signing in cannot make a second one');
  const second = phoneNo();
  await refusedWith(add('master', second, lic(80), 'Pending'), 'licence-registered');
  await assert.rejects(getAuth().getUserByPhoneNumber(second), (e) => e.code === 'auth/user-not-found');
  await assert.rejects(add('viewer', phoneNo(), lic(81), 'Approved'), (e) => e.code === 'permission-denied');
  await assert.rejects(add('vendorA', phoneNo(), lic(81), 'Approved'), (e) => e.code === 'permission-denied');
});

test('an expired or undated licence cannot be approved, and "Approved" is recorded only when approval was given', async () => {
  const add = (phone, licence, extra) => reg.officeCreateDriver.run(as('master', '', { phone, name: 'Office Added', licenseNumber: licence, ...extra }));
  const refusedPhone = phoneNo();
  await refusedWith(add(refusedPhone, lic(90), { status: 'Approved', approvalStatus: 'Approved', licenseExpiry: '2025-01-20' }), 'licence-expired');
  await refusedWith(add(refusedPhone, lic(90), { status: 'Approved', approvalStatus: 'Approved' }), 'licence-expiry-required');
  await refusedWith(add(refusedPhone, lic(90), { status: 'Approved', licenseExpiry: '20-01-2031' }), 'licence-expiry-required');
  const { getAuth } = require(require.resolve('firebase-admin/auth', { paths: [lib] }));
  await assert.rejects(getAuth().getUserByPhoneNumber(refusedPhone), (e) => e.code === 'auth/user-not-found');
  // On hold it is saved, but never as approved, whatever the request calls it.
  const held = await add(phoneNo(), lic(91), { status: 'Pending', approvalStatus: 'Approved', licenseExpiry: '2025-01-20' });
  const h = (await db.doc(`drivers/${held.driverId}`).get()).data();
  assert.deepEqual([h.status, h.approvalStatus, h.verified, h.docStatus], ['Pending', 'Unapproved', false, 'Pending']);
  const incomplete = await add(phoneNo(), lic(92), { status: 'Pending', approvalStatus: 'Incomplete' });
  assert.equal((await db.doc(`drivers/${incomplete.driverId}`).get()).data().approvalStatus, 'Incomplete');
  const good = await add(phoneNo(), lic(93), { status: 'Approved', approvalStatus: 'Approved', licenseExpiry: '2031-01-01' });
  const g = (await db.doc(`drivers/${good.driverId}`).get()).data();
  assert.deepEqual([g.status, g.approvalStatus, g.verified], ['Approved', 'Approved', true]);
});

test('staff who may only look cannot create, change or pair anything through the server', async () => {
  const partnerRights = { createDriver: true, createVehicle: true, approveDriverDocs: true, approveVehicleDocs: true };
  const modules = (actions) => ({ 'Driver Partners': actions, 'Vendor Drivers': actions, Vehicles: actions });
  const staffId = (name, actions) => ({ role: 'admin', status: 'active', name, staffRole: 'individual', permissions: ['people', 'fleet'], staffAccess: { modules: modules(actions), partnerRights } });
  await db.doc('admins/looker').set(staffId('View only', ['view']));
  await db.doc('admins/worker').set(staffId('Partner desk', ['view', 'create', 'edit', 'approve']));

  await apply('vo-driver', phoneNo(), lic(100));
  await apply('vo-owner', phoneNo(), lic(101), { vehicleNumber: 'TN 66 VO 0001', vehicleInfo: { vehicleNumber: 'TN 66 VO 0001', vehicleType: 'Sedan' } });
  await addCar('vendorA', 'voCar', 'TN 66 VO 0002');
  const invited = phoneNo(); const added = phoneNo();
  const actions = [
    ['createDriverInvite', { phone: invited, name: 'Desk Invite', licenseNumber: lic(102) }],
    ['revokeDriverInvite', { phone: invited }],
    ['officeCreateDriver', { phone: added, name: 'Desk Added', licenseNumber: lic(103), licenseExpiry: '2031-01-01', status: 'Approved' }],
    ['changeDriverLicence', { driverId: 'vo-driver', licenseNumber: lic(104), mode: 'correction', reason: 'typo' }],
    ['registerVehicle', { vehicleId: 'voNew', vehicle: car('TN 66 VO 0003', { docStatus: 'Approved' }) }],
    ['changeVehicleNumber', { vehicleId: 'voCar', vehicleNumber: 'TN 66 VO 0004', mode: 'correction', reason: 'typo' }],
    ['attachDriverVehicle', { driverId: 'vo-owner' }],
  ];
  const claims = await claimDocs();
  // The invitation exists before the view-only attempt to withdraw it.
  await reg.createDriverInvite.run(as('worker', '', actions[0][1]));
  const held = await claimDocs();
  for (const [name, data] of actions) await assert.rejects(reg[name].run(as('looker', '', data)), (e) => e.code === 'permission-denied', `view-only staff must be refused by ${name}`);
  assert.equal(await claimDocs(), held, 'nothing was claimed or freed by a refused request');
  assert.equal(held, claims + 1);
  assert.equal((await db.doc(`driver_invites/${invited}`).get()).exists, true);
  assert.equal((await db.doc('drivers/vo-driver').get()).data().licenseNumber, lic(100));
  assert.equal((await db.doc('vehicles/voCar').get()).data().vehicleNumber, 'TN 66 VO 0002');
  assert.equal((await db.doc('vehicles/voNew').get()).exists, false);
  // The same requests from staff who hold the actions go through, so the refusals above are about the actions.
  for (const [name, data] of actions.slice(1)) await reg[name].run(as('worker', '', data));
});

test('an owner-driver\'s cab is held from sign-up and becomes one vehicle record', async () => {
  const phone = phoneNo();
  await apply('own1', phone, lic(90), { vehicleNumber: 'TN 55 OW 0009', vehicleType: 'Sedan', vehicleInfo: { vehicleNumber: 'TN 55 OW 0009', vehicleType: 'Sedan', capacity: 4 } });
  await refusedWith(addCar('vendorA', 'steal', 'TN55OW9'), 'vehicle-registered');
  const first = await reg.attachDriverVehicle.run(as('master', '', { driverId: 'own1' }));
  const again = await reg.attachDriverVehicle.run(as('master', '', { driverId: 'own1' }));
  assert.deepEqual([first.added, again.added, again.vehicleId], [true, false, first.vehicleId]);
  assert.equal((await db.doc(`vehicles/${first.vehicleId}`).get()).data().docStatus, 'Pending', 'attaching approves nothing');
  await refusedWith(addCar('vendorB', 'steal2', 'TN 55 OW 0009'), 'vehicle-registered');
  await write.update('master', `vehicles/${first.vehicleId}`, { docStatus: 'Approved' });
});

test('what a sign-up may not choose: phone shown, assigned vehicle, a second unclaimed cab number', async () => {
  const phone = phoneNo();
  await apply('x1', phone, lic(110), { phone: '+91 99999 99999', assignedVehicleNumber: 'TN 01 AB 0012', status: 'Approved', walletBalance: 5000, rating: 5, approvalStatus: 'Approved' });
  const rec = (await db.doc('drivers/x1').get()).data();
  assert.deepEqual([rec.phone, rec.assignedVehicleNumber, rec.status, rec.walletBalance, rec.rating, rec.approvalStatus],
    [phone.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2'), undefined, 'Pending', undefined, undefined, undefined]);
  await assert.rejects(apply('x2', phoneNo(), lic(111), { vehicleNumber: 'TN 70 TW 0001', vehicleInfo: { vehicleNumber: 'TN 01 AB 0012' } }), (e) => e.code === 'invalid-argument');
  assert.equal((await db.doc('drivers/x2').get()).exists, false);
});

test('an owner-driver corrects a mistyped cab before approval; afterwards only the office', async () => {
  const phone = phoneNo();
  await apply('k1', phone, lic(120), { vehicleNumber: 'TN71CB0001', vehicleInfo: { vehicleNumber: 'TN71CB0001', rcNumber: 'TN71CB0001' } });
  await denied(write.update('k1', 'drivers/k1', { vehicleNumber: 'TN71CB0002', 'vehicleInfo.vehicleNumber': 'TN71CB0002', docStatus: 'Pending' }, phone), 'driver writes the cab number');
  await refusedWith(reg.changeDriverCab.run(as('k1', phone, { vehicleNumber: 'TN 01 AB 0012' })), 'vehicle-registered');
  await reg.changeDriverCab.run(as('k1', phone, { vehicleNumber: 'TN71CB0002' }));
  const rec = (await db.doc('drivers/k1').get()).data();
  assert.deepEqual([rec.vehicleNumber, rec.vehicleInfo.vehicleNumber, rec.vehicleInfo.rcNumber], ['TN71CB0002', 'TN71CB0002', 'TN71CB0002']);
  await addCar('vendorA', 'freed', 'TN 71 CB 0001');
  await refusedWith(addCar('vendorA', 'taken2', 'TN 71 CB 0002'), 'vehicle-registered');
  // The documents may be sent again with the numbers as they are stored.
  await write.update('k1', 'drivers/k1', { vehicleNumber: 'TN71CB0002', 'vehicleInfo.vehicleNumber': 'TN71CB0002', 'vehicleInfo.insuranceExpiry': '2029-01-01', licenseNumber: lic(120), 'licenseInfo.number': lic(120), license: 'Submitted', docStatus: 'Pending' }, phone);
  await db.doc('drivers/k1').update({ status: 'Approved', docStatus: 'Approved' });
  await refusedWith(reg.changeDriverCab.run(as('k1', phone, { vehicleNumber: 'TN71CB0003' })), 'office-only');
  await assert.rejects(reg.changeDriverCab.run(as('vendorA', '', { driverId: 'k1', vehicleNumber: 'TN71CB0003', reason: 'mine' })), (e) => e.code === 'permission-denied');
  await reg.changeDriverCab.run(as('master', '', { driverId: 'k1', vehicleNumber: 'TN71CB0003', reason: 'Checked the RC' }));
});

test('a first number on an old record is claimed like any other', async () => {
  await db.doc('drivers/blank1').set({ uid: 'blank1', id: 'blank1', role: 'driver', status: 'Approved', docStatus: 'Approved', vendorId: '' });
  await refusedWith(reg.changeDriverLicence.run(as('blank1', '', { licenseNumber: lic(1) })), 'licence-registered');
  await reg.changeDriverLicence.run(as('blank1', '', { licenseNumber: lic(130) }));
  assert.equal((await db.doc('drivers/blank1').get()).data().docStatus, 'Pending', 'it goes back to review');
  await refusedWith(reg.changeDriverLicence.run(as('blank1', '', { licenseNumber: lic(131) })), 'office-only');
});

test('the office adds to a fleet invitation without wiping it, and its history is the server\'s', async () => {
  const phone = phoneNo();
  await reg.createDriverInvite.run(as('vendorA', '', { phone, name: 'Fleet Entered', licenseNumber: lic(140), licenseDocUrl: 'doc' }));
  await reg.createDriverInvite.run(as('master', '', { phone, preApproved: true }));
  const invite = (await db.doc(`driver_invites/${phone}`).get()).data();
  assert.deepEqual([invite.vendorId, invite.licenseNumber, invite.licenseDocUrl, invite.name, invite.preApproved], ['vendorA', lic(140), 'doc', 'Fleet Entered', true]);
  await refusedWith(apply('inv-other', phoneNo(), lic(140)), 'licence-registered');
  assert.equal((await apply('inv-own', phone, lic(140))).status, 'Pending', 'pre-approval without an office licence check changes nothing');

  await reg.registerVehicle.run(as('master', '', { vehicleId: 'histCar', vehicle: car('TN 88 HS 0001', { statusHistory: [{ action: 'forged' }], createdByName: 'someone else' }), entry: { reason: 'RC seen' } }));
  const made = (await db.doc('vehicles/histCar').get()).data();
  assert.deepEqual([made.statusHistory.length, made.statusHistory[0].reason, made.statusHistory[0].byName, made.createdByName], [1, 'RC seen', 'Master', 'Master']);
  await db.doc('drivers/pairedA').set({ uid: 'pairedA', id: 'pairedA', role: 'driver', status: 'Approved', vendorId: '', assignedVehicleId: 'histCar', assignedVehicleNumber: 'TN 88 HS 0001' });
  await reg.changeVehicleNumber.run(as('master', '', { vehicleId: 'histCar', vehicleNumber: 'TN 88 HS 0002', mode: 'correction', reason: 'typed wrong' }));
  assert.equal((await db.doc('drivers/pairedA').get()).data().assignedVehicleNumber, 'TN 88 HS 0002');
  assert.equal((await db.doc('vehicles/histCar').get()).data().statusHistory.length, 2);
});

test('a temporary ID: made by the server, valid only to the fixed day, replaced by the real number', async () => {
  const day = (n) => new Date(Date.now() + n * 86400000 + 330 * 60000).toISOString().slice(0, 10);
  const temp = (extra = {}) => ({ temporary: true, tempValidUntil: day(30), category: 'Sedan', make: 'Test', model: 'Car', insuranceExpiry: day(300), ...extra });
  // Only the office makes one; a fleet partner's request for one is made a normal record and needs a real plate.

  await assert.rejects(reg.registerVehicle.run(as('master', '', { vehicleId: 'tmpPast', vehicle: temp({ tempValidUntil: day(-1) }) })), (e) => e.code === 'invalid-argument');
  await assert.rejects(reg.registerVehicle.run(as('master', '', { vehicleId: 'tmpFar', vehicle: temp({ tempValidUntil: day(400) }) })), (e) => e.code === 'invalid-argument');
  await assert.rejects(reg.registerVehicle.run(as('vendorA', '', { vehicleId: 'tmpVendor', vehicle: temp() })), (e) => e.code === 'invalid-argument');
  assert.equal((await db.doc('vehicles/tmpVendor').get()).exists, false);

  const one = await reg.registerVehicle.run(as('master', '', { vehicleId: 'tmpOne', vehicle: temp({ vehicleNumber: 'TN 01 AB 1234', rcNumber: 'TN01AB1234' }), entry: { reason: 'Invoice seen' } }));
  const two = await reg.registerVehicle.run(as('master', '', { vehicleId: 'tmpTwo', vehicle: temp() }));
  assert.match(one.vehicleNumber, /^TN 00 TR [0-9]{4}$/);
  assert.match(two.vehicleNumber, /^TN 00 TR [0-9]{4}$/);
  assert.notEqual(one.vehicleNumber, two.vehicleNumber);
  const made = (await db.doc('vehicles/tmpOne').get()).data();
  assert.deepEqual([made.vehicleNumber, made.temporary, made.tempValidUntil, made.rcExpiry, made.rcNumber], [one.vehicleNumber, true, day(30), day(30), '']);
  // A retry of the same request finds the same record and makes no second ID.
  const again = await reg.registerVehicle.run(as('master', '', { vehicleId: 'tmpOne', vehicle: temp() }));
  assert.deepEqual([again.existing, again.vehicleNumber], [true, one.vehicleNumber]);

  // The real number replaces it: the temporary ID is gone for good and the vehicle goes back for approval.
  await db.doc('vehicles/tmpOne').update({ docStatus: 'Approved', approvalStatus: 'Approved' });
  await assert.rejects(reg.changeVehicleNumber.run(as('master', '', { vehicleId: 'tmpOne', vehicleNumber: 'TN 00 TR 0099', mode: 'correction', reason: 'RC came' })), (e) => e.code === 'invalid-argument');
  await reg.changeVehicleNumber.run(as('master', '', { vehicleId: 'tmpOne', vehicleNumber: 'TN 09 TT 4321', mode: 'correction', reason: 'RC came' }));
  const real = (await db.doc('vehicles/tmpOne').get()).data();
  assert.deepEqual([real.vehicleNumber, real.temporary, real.tempValidUntil, real.rcExpiry, real.docStatus, real.rcNumber], ['TN 09 TT 4321', false, undefined, undefined, 'Pending', 'TN09TT4321']);
});

test('without the server key nothing registers at all', async () => {
  const key = process.env.IDENTITY_HMAC_KEY;
  delete process.env.IDENTITY_HMAC_KEY;
  try {
    await refusedWith(apply('nokey', phoneNo(), lic(99)), 'identity-not-configured');
    assert.equal((await db.doc('drivers/nokey').get()).exists, false);
  } finally { process.env.IDENTITY_HMAC_KEY = key; }
});

test.after(async () => {
  await Promise.all(appSdk.getApps().map((a) => appSdk.deleteApp(a).catch(() => undefined)));
  await db.terminate();
});

// ── Aadhaar, PAN and fleet applications ──

const numbers = require(path.join(lib, 'identityNumbers.js'));
const withIds = (uid, phone, licence, identity) => reg.submitDriverRegistration.run(as(uid, phone, { profile: { name: 'Test Driver', licenseNumber: licence, licenseInfo: { number: licence, frontPhotoUrl: 'x' }, licenseExpiry: '2029-01-01' }, identity }));
const hold = (uid, data) => numbers.holdIdentityNumbers.run(as(uid, '', data));
const taken = async (uid, data) => (await numbers.checkIdentityNumbers.run(as(uid, '', data))).taken;
const newVendor = (id) => db.doc(`vendors/${id}`).set({ status: 'INCOMPLETE', companyName: id });

test('one Aadhaar and one PAN make one Driver ID', async () => {
  await withIds('ida1', phoneNo(), lic(801), { aadhaarNumber: '234123412346', panNumber: 'ZZZZA1111A' });
  await refusedWith(withIds('ida2', phoneNo(), lic(802), { aadhaarNumber: '2341 2341 2346' }), 'aadhaar-registered');
  await refusedWith(withIds('ida3', phoneNo(), lic(803), { panNumber: 'zzzza1111a' }), 'pan-registered');
  assert.equal((await db.doc('drivers/ida2').get()).exists, false);
  assert.equal((await db.doc('drivers/ida3').get()).exists, false);
});

test('the same person may also be one fleet partner, but not two', async () => {
  await newVendor('idv1');
  await newVendor('idv2');
  await hold('idv1', { side: 'vendor', aadhaar: '234123412346', pan: 'ZZZZA1111A' });
  await refusedWith(hold('idv2', { side: 'vendor', aadhaar: '234123412346' }), 'aadhaar-registered');
  assert.deepEqual(await taken('idv2', { side: 'vendor', aadhaar: '234123412346', pan: 'ZZZZA1111A' }), ['aadhaar', 'pan']);
  // Their own are not reported against them, and saving again is not a refusal.
  assert.deepEqual(await taken('idv1', { side: 'vendor', aadhaar: '234123412346' }), []);
  await hold('idv1', { side: 'vendor', aadhaar: '234123412346', pan: 'ZZZZA1111A' });
});

test('numbers saved before claims existed are still refused', async () => {
  await db.doc('driver_private/oldDriver').set({ identity: { aadhaarNumber: '345634563456' } });
  await db.doc('vendor_kyc/oldVendor').set({ identityProof: { number: 'PQRSX1234Z', panNumber: '' } });
  await newVendor('idv3');
  await refusedWith(withIds('ida4', phoneNo(), lic(804), { aadhaarNumber: '345634563456' }), 'aadhaar-registered');
  await refusedWith(hold('idv3', { side: 'vendor', pan: 'PQRSX1234Z' }), 'pan-registered');
});

test('a vehicle on a fleet application is held, then passes to its Car ID', async () => {
  await newVendor('idv4');
  await newVendor('idv5');
  await hold('idv4', { side: 'vendor', plates: ['TN 19 ZZ 4321'] });
  await refusedWith(hold('idv5', { side: 'vendor', plates: ['TN19ZZ4321'] }), 'vehicle-registered');
  await refusedWith(withIds('ida5', phoneNo(), lic(805), undefined).then(() => reg.changeDriverCab.run(as('ida5', '', { vehicleNumber: 'TN19ZZ4321' }))), 'vehicle-registered');
  await db.doc('vendors/idv4').set({ status: 'APPROVED' }, { merge: true });
  await addCar('idv4', 'held-car', 'TN 19 ZZ 4321');
  assert.equal((await db.doc('vehicles/held-car').get()).data().vendorId, 'idv4');
});

test('a letter O in the licence office code is the same licence', async () => {
  await apply('ido1', phoneNo(), 'TN0120190009999');
  await refusedWith(apply('ido2', phoneNo(), 'TNO120190009999'), 'licence-registered');
});

test('only the Master frees a held number', async () => {
  await newVendor('idv6');
  await assert.rejects(numbers.releaseIdentityNumber.run(as('viewer', '', { kind: 'aadhaar', side: 'vendor', number: '234123412346', reason: 'test' })));
  await numbers.releaseIdentityNumber.run(as('master', '', { kind: 'aadhaar', side: 'vendor', number: '234123412346', reason: 'held in error' }));
  await db.doc('vendor_kyc/idv1').delete();
  await hold('idv6', { side: 'vendor', aadhaar: '234123412346' });
});

test('the Master sees numbers that are on two accounts, without the numbers themselves', async () => {
  await db.doc('driver_private/dupA').set({ identity: { aadhaarNumber: '987698769876' } });
  await db.doc('driver_private/dupB').set({ identity: { aadhaarNumber: '9876 9876 9876' } });
  await db.doc('vendors/dupV1').set({ status: 'INCOMPLETE', fleet: { plates: ['TN55QQ1111'] } });
  await db.doc('vendors/dupV2').set({ status: 'INCOMPLETE', fleet: { plates: ['TN55QQ1111'] } });
  await db.doc('vehicles/dupOwn').set({ vendorId: 'dupV3', vehicleNumber: 'TN 55 QQ 2222' });
  await db.doc('vendors/dupV3').set({ status: 'APPROVED', fleet: { plates: ['TN55QQ2222'] } });
  await assert.rejects(numbers.listDuplicateNumbers.run(as('viewer', '', {})));
  const report = await numbers.listDuplicateNumbers.run(as('master', '', {}));
  const find = (kind, end) => report.duplicates.filter((d) => d.kind === kind && d.ending === end);
  assert.equal(find('aadhaar', '9876')[0].records.length, 2);
  assert.equal(find('plate', '1111')[0].records.length, 2);
  assert.equal(find('plate', '2222').length, 0, 'a fleet and its own vehicle record are one holder');
  assert.ok(!JSON.stringify(report).includes('987698769876'));
});
