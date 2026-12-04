// The photo check end to end, against the Auth, Firestore, Functions and Storage emulators with the real firestore.rules and
// storage.rules (demo project — nothing here can reach production). Photos are uploaded with the apps' own Firebase SDK.
//
// The apps upload to `<project>.firebasestorage.app`, while the Functions emulator's default bucket is `<project>.appspot.com`.
// So every successful submit here also runs the case of a server whose default bucket is not the one the apps use.
//
//   npm run test:e2e:selfie        (needs Java, and the Driver app's node_modules for the client SDK)
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { storageFor, cameraJpeg, uploadAsApp } = require('./support/storageClient');
const { admin, db, call } = H;

const BUCKET = 'demo-nesam.firebasestorage.app';
const U = { vendor: 'scVendor', drv: 'scDriver', other: 'scOtherDriver', tripDrv: 'scTripDriver', rider: 'scRider', stranger: 'scStranger' };
const TRIP = 'scTripBooking';

const as = (uid) => storageFor(admin, uid, BUCKET);
const fileOf = (path) => admin.storage().bucket(BUCKET).file(path);

async function ok(uid, name, data) {
  const r = await call(uid, name, data);
  assert.equal(r.ok, true, `${name}: ${r.message} ${JSON.stringify(r.details ?? {})}`);
  return r.data;
}

/** `name` must be refused with this callable status and, when given, this machine reason. */
async function refused(uid, name, data, status, reason) {
  const r = await call(uid, name, data);
  assert.equal(r.ok, false, `${name} should be refused, got ${JSON.stringify(r.data)}`);
  assert.equal(r.status, status, `${name}: ${r.message}`);
  if (reason) assert.equal(r.details?.reason, reason, `${name}: ${r.message}`);
  return r;
}

const denied = (promise) => assert.rejects(promise, (err) => err.code === 'storage/unauthorized');

const vehicle = (vendorId, driverId, number) => ({ vendorId, assignedDriverId: driverId, vehicleNumber: number, docStatus: 'Approved', status: 'Active', category: 'Sedan', make: 'Toyota', model: 'Etios', seatingCapacity: 5 });

async function planDuty(driverId, _vehicleId) {
  // Drivers go on Local Duty themselves; vendors can no longer create local shifts.
  const denied = await call(U.vendor, 'createLocalShift', { driverId, vehicleId: _vehicleId, cityName: 'Theni', services: ['pickup_drop', 'rental'], startsAt: 'now', endsAt: Date.now() + 6 * 3600000, radiusKm: 15, note: '' });
  assert.equal(denied.ok, false);
  assert.equal(denied.details?.code, 'vendor-local-duty-removed');
  const made = await ok(driverId, 'createLocalShift', { cityName: 'Theni', services: ['pickup_drop', 'rental'], startsAt: 'now', endsAt: Date.now() + 6 * 3600000, radiusKm: 15, note: '' });
  return made.shiftId;
}

/** The app's steps up to the upload: a session, then the server's path for one photo. */
async function openSlot(uid, sessionId, slot) {
  const c = await ok(uid, 'getSlotChallenge', { sessionId, slot });
  return { sessionId, slot, storagePath: c.storagePath, capturedAt: Date.now() };
}

test.before(async () => {
  await db.doc(`vendors/${U.vendor}`).set({ status: 'Approved', companyName: 'SC Fleet' });
  for (const [uid, veh, number] of [[U.drv, 'scVeh', 'TN00SC0001'], [U.other, 'scVeh2', 'TN00SC0002'], [U.tripDrv, 'scVeh3', 'TN00SC0003']]) {
    await db.doc(`drivers/${uid}`).set({ status: 'Approved', vendorId: U.vendor, assignedVehicleId: veh, name: uid });
    await db.doc(`vehicles/${veh}`).set(vehicle(U.vendor, uid, number));
  }
});

let shiftId = '';
let sessionId = '';
let selfie;
let selfieBytes;

test('S1. a local duty session asks for the selfie alone', async () => {
  shiftId = await planDuty(U.drv, 'scVeh');
  const session = await ok(U.drv, 'createCaptureSession', { shiftId, platform: 'web' });
  assert.deepEqual(session.slots.map((s) => s.slot), ['selfie']);
  sessionId = session.sessionId;
  await refused(U.drv, 'submitCapturePhoto', { sessionId, slot: 'selfie', storagePath: 'drivers/x' }, 'INVALID_ARGUMENT', 'challenge-missing');
  selfie = await openSlot(U.drv, sessionId, 'selfie');
  assert.match(selfie.storagePath, new RegExp(`^drivers/${U.drv}/shifts/${shiftId}/verification/${sessionId}/selfie-\\d+\\.jpg$`));
});

test('S2. submitting before anything is uploaded is a missing file, and the instruction stays usable', async () => {
  const r = await refused(U.drv, 'submitCapturePhoto', selfie, 'FAILED_PRECONDITION', 'photo-not-found');
  assert.match(r.message, /not finished uploading/);
});

test('S3. the storage rules let only this driver upload to this path, with this session’s camera tags', async () => {
  await denied(uploadAsApp(await as(U.other), selfie.storagePath, sessionId, 'selfie'));
  await denied(uploadAsApp(await as(U.drv), selfie.storagePath, 'someOtherSession', 'selfie'));
  await denied(uploadAsApp(await as(U.drv), selfie.storagePath, sessionId, 'selfie', cameraJpeg(), { source: 'gallery' }));
  await denied(uploadAsApp(await as(U.drv), selfie.storagePath, sessionId, 'selfie', Buffer.alloc(2000, 1)));
  assert.equal((await fileOf(selfie.storagePath).exists())[0], false, 'a refused upload leaves nothing behind');
});

test('S4. another driver cannot submit this session, and the path cannot be swapped', async () => {
  selfieBytes = cameraJpeg();
  await uploadAsApp(await as(U.drv), selfie.storagePath, sessionId, 'selfie', selfieBytes);
  await refused(U.other, 'submitCapturePhoto', selfie, 'PERMISSION_DENIED', 'session-not-yours');
  await refused(U.stranger, 'submitCapturePhoto', selfie, 'PERMISSION_DENIED', 'driver-not-active');
  await refused(U.drv, 'submitCapturePhoto', { ...selfie, storagePath: `drivers/${U.other}/kyc/selfie.jpg` }, 'INVALID_ARGUMENT', 'path-mismatch');
  await refused(U.drv, 'submitCapturePhoto', { ...selfie, slot: 'passport' }, 'INVALID_ARGUMENT', 'invalid-slot');
  await refused(U.drv, 'submitCapturePhoto', { ...selfie, sessionId: '../x' }, 'INVALID_ARGUMENT', 'invalid-id');
});

test('S5. the uploaded selfie is accepted, once; the duty check finishes with no odometer and the duty starts', async () => {
  assert.equal((await fileOf(selfie.storagePath).exists())[0], true);
  assert.equal((await ok(U.drv, 'submitCapturePhoto', selfie)).accepted, true);
  await refused(U.drv, 'submitCapturePhoto', selfie, 'FAILED_PRECONDITION', 'instruction-used');
  await ok(U.drv, 'finalizeVehicleVerification', { sessionId });
  const duty = (await db.doc(`local_shifts/${shiftId}`).get()).data();
  assert.equal(duty.verification.status, 'Submitted');
  assert.deepEqual(duty.verification.photos, { selfie: selfie.storagePath, front: '', rear: '', interior: '' });
  assert.equal(duty.startOdometer, undefined);
  await refused(U.drv, 'submitCapturePhoto', selfie, 'FAILED_PRECONDITION', 'session-closed');
  await ok(U.drv, 'localShiftAction', { shiftId, action: 'start', location: { lat: 10.02, lng: 77.48, accuracy: 20 } });
});

test('S6. the finished check cannot be submitted again, and an old photo file is refused on a new duty', async () => {
  await refused(U.drv, 'createCaptureSession', { shiftId, platform: 'web' }, 'FAILED_PRECONDITION');
  const second = await planDuty(U.other, 'scVeh2');
  const session = await ok(U.other, 'createCaptureSession', { shiftId: second, platform: 'web' });
  const again = await openSlot(U.other, session.sessionId, 'selfie');
  await uploadAsApp(await as(U.other), again.storagePath, session.sessionId, 'selfie', selfieBytes);
  await refused(U.other, 'submitCapturePhoto', again, 'FAILED_PRECONDITION', 'photo-reused');

  // A file that reached storage without the camera tags (put there past the rules) is still refused by the server.
  const tagged = await openSlot(U.other, session.sessionId, 'selfie');
  await fileOf(tagged.storagePath).save(cameraJpeg(), { contentType: 'image/jpeg', resumable: false, metadata: { metadata: { source: 'gallery' } } });
  await refused(U.other, 'submitCapturePhoto', tagged, 'FAILED_PRECONDITION', 'metadata-mismatch');
});

test('T1. a normal trip needs the selfie, the vehicle front and the odometer reading', async () => {
  await db.doc(`bookings/${TRIP}`).set({
    id: TRIP, bookingId: 'NT-SC-1', status: 'Assigned', tripStage: 'Assigned', tripSubStatus: 'Not Started', customerId: U.rider,
    assignedDriverId: U.tripDrv, assignedVehicleId: 'scVeh3', assignedVehicleNumber: 'TN00SC0003',
  });
  const session = await ok(U.tripDrv, 'createCaptureSession', { bookingId: TRIP, platform: 'web' });
  assert.deepEqual(session.slots.map((s) => s.slot), ['selfie', 'front']);
  const paths = {};
  const shoot = async (slot) => {
    const photo = await openSlot(U.tripDrv, session.sessionId, slot);
    assert.match(photo.storagePath, new RegExp(`^drivers/${U.tripDrv}/trips/${TRIP}/verification/`));
    await uploadAsApp(await as(U.tripDrv), photo.storagePath, session.sessionId, slot);
    await ok(U.tripDrv, 'submitCapturePhoto', photo);
    paths[slot] = photo.storagePath;
  };
  await shoot('selfie');
  await refused(U.tripDrv, 'finalizeVehicleVerification', { sessionId: session.sessionId }, 'INVALID_ARGUMENT');
  await refused(U.tripDrv, 'finalizeVehicleVerification', { sessionId: session.sessionId, odometerReading: 48210 }, 'FAILED_PRECONDITION');
  await shoot('front');
  await ok(U.tripDrv, 'finalizeVehicleVerification', { sessionId: session.sessionId, odometerReading: 48210 });
  const b = (await db.doc(`bookings/${TRIP}`).get()).data();
  assert.equal(b.startOdometer, 48210);
  assert.equal(b.preTrip.odometerReading, 48210);
  assert.equal(b.driverSelfiePhoto, paths.selfie);
  assert.equal(b.vehicleFrontPhoto, paths.front);
  assert.equal(b.vehicleRearPhoto, '');
  assert.equal(b.vehicleInteriorPhoto, '');
});

test('T2. test mode: only a driver the office flagged may finish a trip check without photos', async () => {
  const TEST_DRV = 'scTestDriver';
  const TEST_TRIP = 'scTestTrip';
  await db.doc(`drivers/${TEST_DRV}`).set({ status: 'Approved', name: TEST_DRV, photoCheckTest: true });
  for (const [uid, id] of [[TEST_DRV, TEST_TRIP], [U.tripDrv, 'scNoTestTrip']]) {
    await db.doc(`bookings/${id}`).set({
      id, bookingId: `NT-${id}`, status: 'Assigned', tripStage: 'Assigned', tripSubStatus: 'Not Started', customerId: U.rider,
      assignedDriverId: uid, assignedVehicleId: 'scVeh3', assignedVehicleNumber: 'TN00SC0003',
    });
  }
  // A driver without the flag is refused, and nothing is saved.
  const plain = await ok(U.tripDrv, 'createCaptureSession', { bookingId: 'scNoTestTrip', platform: 'web' });
  await refused(U.tripDrv, 'finalizeVehicleVerification', { sessionId: plain.sessionId, odometerReading: 100, skipPhotos: true }, 'PERMISSION_DENIED', 'test-mode-off');
  assert.equal((await db.doc('bookings/scNoTestTrip').get()).data().vehicleVerification, undefined);
  // The flagged driver finishes it with the odometer alone.
  const session = await ok(TEST_DRV, 'createCaptureSession', { bookingId: TEST_TRIP, platform: 'web' });
  await refused(TEST_DRV, 'finalizeVehicleVerification', { sessionId: session.sessionId, skipPhotos: true }, 'INVALID_ARGUMENT');
  await ok(TEST_DRV, 'finalizeVehicleVerification', { sessionId: session.sessionId, odometerReading: 48210, skipPhotos: true });
  const b = (await db.doc(`bookings/${TEST_TRIP}`).get()).data();
  assert.equal(b.startOdometer, 48210);
  assert.equal(b.vehicleVerification.status, 'Submitted');
  assert.equal(b.vehicleVerification.testSkip, true);
  assert.equal(b.vehicleVerification.flagged, false);
  assert.equal(b.driverSelfiePhoto, '');
  assert.equal((await db.doc(`vehicle_verifications/${TEST_TRIP}`).get()).data().testSkip, true);
});

test('T3. other duties follow the office: once a day carries the day’s selfie, off asks the vehicle front alone', async () => {
  const daySelfie = (await db.doc(`bookings/${TRIP}`).get()).data().driverSelfiePhoto;
  const run = async (id, rule, expected) => {
    await db.doc('settings/operations').set({ driverSelfie: { trip: { one_way: rule } } }, { merge: true });
    await db.doc(`bookings/${id}`).set({
      id, bookingId: `NT-${id}`, tripType: 'One Way', distanceKm: 180, status: 'Assigned', tripStage: 'Assigned', tripSubStatus: 'Not Started', customerId: U.rider,
      assignedDriverId: U.tripDrv, assignedVehicleId: 'scVeh3', assignedVehicleNumber: 'TN00SC0003',
    });
    const plan = await ok(U.tripDrv, 'createCaptureSession', { bookingId: id, platform: 'web', planOnly: true });
    assert.deepEqual([plan.sessionId, plan.slots.map((s) => s.slot)], ['', ['front']]);
    const session = await ok(U.tripDrv, 'createCaptureSession', { bookingId: id, platform: 'web' });
    const front = await openSlot(U.tripDrv, session.sessionId, 'front');
    await uploadAsApp(await as(U.tripDrv), front.storagePath, session.sessionId, 'front');
    await ok(U.tripDrv, 'submitCapturePhoto', front);
    await ok(U.tripDrv, 'finalizeVehicleVerification', { sessionId: session.sessionId, odometerReading: 48300 });
    const b = (await db.doc(`bookings/${id}`).get()).data();
    assert.deepEqual([b.driverSelfiePhoto, b.vehicleFrontPhoto, b.startOdometer], [expected, front.storagePath, 48300]);
  };
  await run('scDayTrip', { on: true, mode: 'day' }, daySelfie);
  await run('scOffTrip', { on: false, mode: 'duty' }, '');
  await db.doc('settings/operations').set({ driverSelfie: { trip: { one_way: { on: true, mode: 'duty' } } } }, { merge: true });
});

// The Admin SDK's getDownloadURL cannot work against the Storage emulator (it sends no credentials there), so these two run
// the real customerDriverPhotos function in this process and stand in for the link signing alone. The stand-in answers only
// for an object that really exists, and names the bucket and path it was asked to sign.
async function riderPhotos(uid, bookingId) {
  const storage = require('firebase-admin/storage');
  const original = storage.getDownloadURL;
  storage.getDownloadURL = async (file) => {
    assert.equal((await file.exists())[0], true);
    return `signed:${file.bucket.name}/${file.name}`;
  };
  try {
    return await require('../lib/vehicleVerification').customerDriverPhotos.run({ data: { bookingId }, auth: { uid, token: {} } });
  } finally {
    storage.getDownloadURL = original;
  }
}

test('C1. the rider gets the trip’s selfie and car photo; nobody else does', async () => {
  const b = (await db.doc(`bookings/${TRIP}`).get()).data();
  const photos = await riderPhotos(U.rider, TRIP);
  assert.equal(photos.selfieUrl, `signed:${BUCKET}/${b.driverSelfiePhoto}`);
  assert.equal(photos.carUrl, `signed:${BUCKET}/${b.vehicleFrontPhoto}`);
  await assert.rejects(riderPhotos(U.stranger, TRIP), (e) => e.code === 'not-found');
  await refused(U.stranger, 'customerDriverPhotos', { bookingId: TRIP }, 'NOT_FOUND');
});

test('C2. on a local duty ride the rider gets the duty selfie and no car photo; a foreign path gives nothing', async () => {
  const booking = db.doc('bookings/scLocalRide');
  await booking.set({ status: 'Assigned', customerId: U.rider, assignedDriverId: U.drv, preTrip: { driverSelfie: selfie.storagePath, vehicleFront: '', shiftId } });
  const photos = await riderPhotos(U.rider, booking.id);
  assert.equal(photos.selfieUrl, `signed:${BUCKET}/${selfie.storagePath}`);
  assert.equal(photos.carUrl, '');
  await booking.update({ 'preTrip.driverSelfie': `drivers/${U.tripDrv}/trips/${TRIP}/verification/x/selfie-1.jpg` });
  assert.equal((await riderPhotos(U.rider, booking.id)).selfieUrl, '');
});

test('K1. KYC and vehicle document uploads work as before, for their own driver only', async () => {
  const { createRequire } = require('node:module');
  const path = require('node:path');
  const { ref, uploadBytes } = createRequire(path.resolve(__dirname, '../../driver/package.json'))('firebase/storage');
  const mine = await as(U.drv);
  for (const folder of ['kyc', 'vehicle']) {
    const at = `drivers/${U.drv}/${folder}/scan-${Date.now()}.jpg`;
    await uploadBytes(ref(mine, at), cameraJpeg(), { contentType: 'image/jpeg' });
    assert.equal((await fileOf(at).exists())[0], true);
    await denied(uploadBytes(ref(await as(U.other), `drivers/${U.drv}/${folder}/theirs.jpg`), cameraJpeg(), { contentType: 'image/jpeg' }));
  }
});
