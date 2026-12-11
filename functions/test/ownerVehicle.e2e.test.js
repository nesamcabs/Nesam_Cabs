// An owner-driver from "approved, but no duty" to a started Local Duty, with the real admin panel code writing through the
// real firestore.rules as the master account, and the real server functions (demo project — nothing here reaches production).
//
// The driver app keeps the registered vehicle on the driver record only. A duty needs a vehicle record paired with the driver
// and approved, so a driver approved without that step is refused until the office links and approves the vehicle.
//
//   npm run test:e2e:ownervehicle
const test = require('node:test'), assert = require('node:assert/strict');
if (!process.env.FIRESTORE_EMULATOR_HOST || process.env.GCLOUD_PROJECT !== 'demo-nesam') throw Error('Run with demo-nesam emulators only');
const path = require('path'), { createRequire } = require('module');
const requireAdmin = createRequire(path.resolve(__dirname, '../../admin/package.json'));
const appSdk = requireAdmin('firebase/app'), authSdk = requireAdmin('firebase/auth'), fsSdk = requireAdmin('firebase/firestore'), fnSdk = requireAdmin('firebase/functions');
const H = require('./helpers.e2e');
const app = appSdk.initializeApp({ projectId: 'demo-nesam', apiKey: 'fake', authDomain: 'demo-nesam.firebaseapp.com' });
const auth = authSdk.getAuth(app), db = fsSdk.getFirestore(app), functions = fnSdk.getFunctions(app, 'asia-south1');
authSdk.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
fsSdk.connectFirestoreEmulator(db, '127.0.0.1', 8080);
fnSdk.connectFunctionsEmulator(functions, '127.0.0.1', 5001);
const load = require('./adminServiceLoader.cjs')({ app, auth, db, functions, storage: {} });
const P = load('src/domain/partners.ts');
const V = load('src/domain/verificationDocs.ts');

const MASTER = 'ov-master', DRIVER = 'ovOwnerDriver';
const doc = (name) => `https://example.test/${name}.jpg`;
const nextYear = `${new Date().getFullYear() + 2}-12-31`;

const driverRecord = async (id = DRIVER) => ({ id, ...(await H.db.doc(`drivers/${id}`).get()).data() });
const vehiclesOf = async (id = DRIVER) => (await H.db.collection('vehicles').where('assignedDriverId', '==', id).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const plan = () => H.call(DRIVER, 'createLocalShift', { cityName: 'Theni', services: ['pickup_drop', 'rental'], startsAt: 'now', endsAt: Date.now() + 8 * 3600000 });
const stateNow = async () => {
  const d = await driverRecord();
  return P.ownVehicleState(d, new Map((await vehiclesOf()).map((v) => [v.id, v])));
};

test.before(async () => {
  await H.db.doc(`admins/${MASTER}`).set({ role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Master' });
  try { await H.admin.auth().createUser({ uid: MASTER }); } catch (e) { if (e.code !== 'auth/uid-already-exists') throw e; }
  await authSdk.signInWithCustomToken(auth, await H.admin.auth().createCustomToken(MASTER));
  // As the driver app registers an owner-driver (registrationFields), then approved without a vehicle record.
  await H.db.doc(`drivers/${DRIVER}`).set({
    role: 'driver', name: 'LOKI', phone: '+916000000001', vendorId: '', status: 'Approved', docStatus: 'Approved', verified: true,
    vehicleNumber: 'TN01AB1234', vehicleType: 'Sedan', vehicle: 'Maruti Dzire • TN01AB1234',
    vehicleInfo: {
      vehicleNumber: 'TN01AB1234', rcNumber: 'TN01AB1234', vehicleType: 'Sedan', make: 'Maruti', model: 'Dzire', year: '2023', capacity: 4, fuelType: 'Petrol',
      rcDocUrl: doc('rc'), insuranceDocUrl: doc('insurance'), insuranceExpiry: nextYear, fitnessDocUrl: doc('fc'), fitnessExpiry: nextYear,
      statePermitDocUrl: doc('permit'), permitExpiry: nextYear, frontPhotoUrl: doc('front'),
    },
  });
});

// The client SDK connections keep the process alive until they are closed.
test.after(async () => { await authSdk.signOut(auth); await fsSdk.terminate(db); await H.db.terminate(); await appSdk.deleteApp(app); });

test('before the fix step: the registration number shows, but there is no vehicle and the duty is refused by name', async () => {
  assert.equal(await stateNow(), 'not-linked');
  const r = await plan();
  assert.equal(r.ok, false);
  assert.match(r.message, /has not linked your vehicle TN01AB1234/);
  assert.equal(r.details?.code, 'no-vehicle');
});

test('Link vehicle (the admin code, under the real rules) makes one record and pairs both sides', async () => {
  const note = await P.attachRegisteredVehicle(await driverRecord());
  assert.match(note, /TN ?01 ?AB ?1234 added/i, note);
  const [vehicle, ...others] = await vehiclesOf();
  assert.equal(others.length, 0);
  assert.equal(vehicle.docStatus, 'Pending', 'linking never approves the documents');
  assert.equal(vehicle.vendorId, '');
  assert.equal((await driverRecord()).assignedVehicleId, vehicle.id);
  assert.equal(await stateNow(), 'pending');
  // Pressing it again changes nothing.
  assert.equal(await P.attachRegisteredVehicle(await driverRecord()), null);
  assert.equal((await vehiclesOf()).length, 1);
  const refused = await plan();
  assert.equal(refused.ok, false);
  assert.match(refused.message, /not approved yet/);
});

test('the linked vehicle can be approved in Verification, and then the owner-driver plans a Local Duty', async () => {
  const [vehicle] = await vehiclesOf();
  const docs = V.partnerDocuments('vehicle', vehicle);
  assert.deepEqual(docs.filter((d) => d.required && !V.isUploaded(d)).map((d) => d.label), [], 'no required document is missing from the copy');
  assert.equal(V.readiness(docs, new Set(docs.map((d) => d.key))).blocker, '');
  await P.decideApproval('vehicle', vehicle, 'Approved', '');
  assert.equal(await stateNow(), 'approved');
  const r = await plan();
  assert.equal(r.ok, true, r.message);
  const duty = (await H.db.doc(`local_shifts/${r.data.shiftId}`).get()).data();
  assert.equal(duty.vehicleId, vehicle.id);
  assert.equal(duty.vendorId, '');
});

test('a vehicle the office already added without choosing the driver is paired, not duplicated', async () => {
  await H.db.doc('vehicles/ovExisting').set({ vehicleNumber: 'TN 02 CD 5678', vendorId: '', assignedDriverId: '', docStatus: 'Approved', status: 'Active', category: 'Sedan' });
  await H.db.doc('drivers/ovSecond').set({ role: 'driver', name: 'Second', vendorId: '', status: 'Approved', vehicleNumber: 'TN02CD5678', vehicleType: 'Sedan' });
  assert.match(await P.attachRegisteredVehicle(await driverRecord('ovSecond')), /paired/);
  assert.equal((await driverRecord('ovSecond')).assignedVehicleId, 'ovExisting');
  assert.equal((await H.db.collection('vehicles').get()).docs.filter((d) => String(d.data().vehicleNumber).replace(/\s/g, '') === 'TN02CD5678').length, 1);
});

test('a number registered to another partner is never taken over', async () => {
  await H.db.doc('vehicles/ovVendors').set({ vehicleNumber: 'TN03EF9012', vendorId: 'someVendor', vendorName: 'Kongu Travels', assignedDriverId: 'theirDriver', assignedDriverName: 'Ravi', docStatus: 'Approved', status: 'Active' });
  await H.db.doc('drivers/ovThird').set({ role: 'driver', name: 'Third', vendorId: '', status: 'Approved', vehicleNumber: 'TN03EF9012' });
  assert.match(await P.attachRegisteredVehicle(await driverRecord('ovThird')), /already registered to another partner: Nesam partner Kongu Travels · driver Ravi\./);
  assert.equal((await driverRecord('ovThird')).assignedVehicleId, undefined);
  assert.equal((await H.db.doc('vehicles/ovVendors').get()).data().assignedDriverId, 'theirDriver');

  // A second, free record with the same number does not get round the vendor's one, whichever is read first.
  await H.db.doc('vehicles/aaFreeDuplicate').set({ vehicleNumber: 'TN 03 EF 9012', vendorId: '', assignedDriverId: '', docStatus: 'Pending', status: 'Active' });
  assert.match(await P.attachRegisteredVehicle(await driverRecord('ovThird')), /Nesam partner Kongu Travels/);
  assert.equal((await H.db.doc('vehicles/aaFreeDuplicate').get()).data().assignedDriverId, '');
});

test('who has a number: another driver or a vendor is named; the driver’s own or a free record is not a clash', () => {
  const list = [{ id: 'v1', vehicleNumber: 'TN 04 GH 1111', vendorId: '', assignedDriverId: 'someone', assignedDriverName: 'Kumar' }];
  assert.deepEqual(P.plateHolder('me', 'tn04gh1111', list), { vehicleId: 'v1', holder: 'driver Kumar' });
  assert.equal(P.plateHolder('someone', 'TN04GH1111', list), null);
  assert.equal(P.plateHolder('me', 'TN04GH1111', [{ id: 'v2', number: 'TN04GH1111' }]), null);
  assert.equal(P.plateHolder('me', '', list), null);
});
