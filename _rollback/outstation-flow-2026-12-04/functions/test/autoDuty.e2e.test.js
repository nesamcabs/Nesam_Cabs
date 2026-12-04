// The Driver app's On Duty switch on the server: a duty the driver never sets up (createLocalShift { auto: true }), with the
// selfie asked once a day (India time) and the duty area following the driver. Emulators only (demo project).
//
//   npm run test:e2e:autoduty        (needs Java, and the Driver app's node_modules for the upload SDK)
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { storageFor, uploadAsApp } = require('./support/storageClient');
const { admin, db, TS, call } = H;

const HOUR = 3600000;
const U = { owner: 'adOwner', vendor: 'adVendor', fleet: 'adFleetDriver' };
const HERE = { lat: 10.0104, lng: 77.4768, accuracy: 15 };
const THERE = { lat: 9.9252, lng: 78.1198, accuracy: 15 };

const duty = async (id) => (await db.doc(`local_shifts/${id}`).get()).data();
async function ok(uid, name, data) {
  const r = await call(uid, name, data);
  assert.equal(r.ok, true, `${name}: ${r.message}`);
  return r.data;
}
/** Exactly what driver/src/services/localDutyService.ts createAutoDuty sends. */
const goOn = (uid) => ok(uid, 'createLocalShift', { auto: true, cityName: 'Theni', services: ['pickup_drop', 'rental'], startsAt: 'now', endsAt: Date.now() + 16 * HOUR - 5 * 60000 });

async function sendSelfie(uid, shiftId) {
  const session = await ok(uid, 'createCaptureSession', { shiftId, platform: 'web' });
  const c = await ok(uid, 'getSlotChallenge', { sessionId: session.sessionId, slot: 'selfie' });
  await uploadAsApp(await storageFor(admin, uid, 'demo-nesam.firebasestorage.app'), c.storagePath, session.sessionId, 'selfie');
  await ok(uid, 'submitCapturePhoto', { sessionId: session.sessionId, slot: 'selfie', storagePath: c.storagePath, capturedAt: Date.now() });
  await ok(uid, 'finalizeVehicleVerification', { sessionId: session.sessionId });
}

const vehicle = (vendorId, driverId, number) => ({ vendorId, assignedDriverId: driverId, vehicleNumber: number, docStatus: 'Approved', status: 'Active', category: 'Sedan', make: 'Toyota', model: 'Etios', seatingCapacity: 5 });

test.before(async () => {
  await db.doc(`vendors/${U.vendor}`).set({ status: 'Approved', companyName: 'AD Fleet' });
  await db.doc(`drivers/${U.owner}`).set({ status: 'Approved', vendorId: '', assignedVehicleId: 'adOwnVeh', name: 'AD Owner', presenceStatus: 'Offline' });
  await db.doc(`drivers/${U.fleet}`).set({ status: 'Approved', vendorId: U.vendor, assignedVehicleId: 'adFleetVeh', name: 'AD Fleet Driver', presenceStatus: 'Offline' });
  await db.doc('vehicles/adOwnVeh').set(vehicle('', U.owner, 'TN00AD0001'));
  await db.doc('vehicles/adFleetVeh').set(vehicle(U.vendor, U.fleet, 'TN00AD0002'));
});

let first = '';

test('the first On Duty of the day makes a 16-hour duty that cannot start without the selfie', async () => {
  const made = await goOn(U.owner);
  assert.equal(made.verified, false);
  first = made.shiftId;
  const s = await duty(first);
  assert.equal(s.auto, true);
  assert.equal(s.status, 'Scheduled');
  assert.deepEqual(s.services.slice().sort(), ['pickup_drop', 'rental']);
  assert.equal(s.endsAt.toMillis() - s.startsAt.toMillis(), 16 * HOUR);
  const early = await call(U.owner, 'localShiftAction', { shiftId: first, action: 'start', location: HERE });
  assert.equal(early.ok, false);
  assert.match(early.message, /selfie/i);
});

test('after the selfie it starts, the driver is online, and the duty area follows the driver', async () => {
  await sendSelfie(U.owner, first);
  await ok(U.owner, 'localShiftAction', { shiftId: first, action: 'start', location: HERE });
  assert.equal((await duty(first)).status, 'Active');
  assert.equal((await db.doc(`drivers/${U.owner}`).get()).data().presenceStatus, 'Online');
  assert.deepEqual((await duty(first)).centre, { lat: HERE.lat, lng: HERE.lng });
  await ok(U.owner, 'localShiftPing', { shiftId: first, location: THERE });
  assert.deepEqual((await duty(first)).centre, { lat: THERE.lat, lng: THERE.lng });
});

test('Off Duty pauses and On Duty resumes the same duty', async () => {
  await ok(U.owner, 'localShiftAction', { shiftId: first, action: 'pause' });
  assert.equal((await duty(first)).paused, true);
  await ok(U.owner, 'localShiftAction', { shiftId: first, action: 'resume' });
  assert.equal((await duty(first)).paused, false);
});

test('a new duty on the same day carries the selfie and starts at once', async () => {
  await ok(U.owner, 'endLocalShift', { shiftId: first });
  const made = await goOn(U.owner);
  assert.equal(made.verified, true);
  assert.deepEqual((await duty(made.shiftId)).verification.photos, (await duty(first)).verification.photos);
  await ok(U.owner, 'localShiftAction', { shiftId: made.shiftId, action: 'start', location: HERE });
  await ok(U.owner, 'endLocalShift', { shiftId: made.shiftId });
});

test('yesterday’s selfie does not count today', async () => {
  const old = TS.fromMillis(Date.now() - 48 * HOUR);
  const all = await db.collection('local_shifts').where('driverId', '==', U.owner).get();
  for (const d of all.docs) if (d.data().verification) await d.ref.update({ 'verification.submittedAt': old });
  const made = await goOn(U.owner);
  assert.equal(made.verified, false);
  assert.equal((await duty(made.shiftId)).verification, null);
});

test('only a driver’s own switch is automatic, and it stops where a planned duty begins', async () => {
  const startsAt = Date.now() + 3 * HOUR;
  const vendorDenied = await call(U.vendor, 'createLocalShift', { auto: true, driverId: U.fleet, vehicleId: 'adFleetVeh', cityName: 'Theni', services: ['rental'], startsAt, endsAt: startsAt + 4 * HOUR });
  assert.equal(vendorDenied.ok, false);
  assert.equal(vendorDenied.details?.code, 'vendor-local-duty-removed');
  const planned = await ok(U.fleet, 'createLocalShift', { cityName: 'Theni', services: ['rental'], startsAt, endsAt: startsAt + 4 * HOUR });
  assert.equal((await duty(planned.shiftId)).auto, false, 'a scheduled duty is not automatic');
  const made = await goOn(U.fleet);
  const s = await duty(made.shiftId);
  assert.equal(s.vendorId, U.vendor);
  assert.equal(s.endsAt.toMillis(), (await duty(planned.shiftId)).startsAt.toMillis());
});

test('without a linked vehicle the switch says so by name', async () => {
  await db.doc('drivers/adNoVehicle').set({ status: 'Approved', vendorId: '', assignedVehicleId: '', vehicleNumber: 'TN00AD0099', name: 'No Vehicle' });
  const r = await call('adNoVehicle', 'createLocalShift', { auto: true, cityName: 'Theni', services: ['pickup_drop'], startsAt: 'now', endsAt: Date.now() + HOUR * 2 });
  assert.equal(r.ok, false);
  assert.match(r.message, /has not linked your vehicle TN00AD0099/);
});
