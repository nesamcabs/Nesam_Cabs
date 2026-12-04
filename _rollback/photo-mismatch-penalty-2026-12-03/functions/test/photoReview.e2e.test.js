// The office's check of trip photos (reviewTripPhotos), run against the emulators with the built code.
//   npm run build && npx firebase-tools@13 emulators:exec --config ../firebase.e2e.json --project demo-nesam --only auth,firestore "node --test test/photoReview.e2e.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run inside the Firestore emulator only.');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-nesam';

const { db } = require('../lib/admin');
const { reviewTripPhotos } = require('../lib/photoReview');

const ADMIN = 'pr_admin';
const DRIVER = 'pr_driver';
const ID = 'pr_booking';
const SELFIE = `drivers/${DRIVER}/trips/${ID}/verification/s1/selfie-1.jpg`;

const call = (data, uid = ADMIN) => reviewTripPhotos.run({ data: { bookingId: ID, sessionId: 's1', ...data }, auth: { uid, token: {} }, rawRequest: { headers: {} } });
const ver = async () => (await db.doc(`vehicle_verifications/${ID}`).get()).data();
const booking = async () => (await db.doc(`bookings/${ID}`).get()).data();

async function seed(tripSubStatus = 'Not Started') {
  await db.doc(`admins/${ADMIN}`).set({ role: 'admin', status: 'active', isSuperAdmin: true, adminRole: 'super_admin', name: 'Office' });
  await db.doc(`bookings/${ID}`).set({ bookingId: 'NS-1', status: tripSubStatus === 'Trip Started' ? 'Ongoing' : 'Assigned', tripSubStatus, assignedDriverId: DRIVER, vehicleVerification: { status: 'Submitted' } });
  await db.doc(`vehicle_verifications/${ID}`).set({ bookingId: ID, driverId: DRIVER, sessionId: 's1', status: 'Submitted', driverSelfiePhoto: SELFIE, vehicleFrontPhoto: 'front.jpg' });
  await db.doc(`driver_selfies/${DRIVER}`).set({ path: SELFIE });
}

test('only an office account may mark, and "wrong" needs a reason', async () => {
  await seed();
  await assert.rejects(call({ part: 'vehicle', verdict: 'ok' }, DRIVER), /admin/i);
  await assert.rejects(call({ part: 'vehicle', verdict: 'wrong' }), /what is wrong/i);
});

test('wrong before the start sends the check back; correcting the mistake restores it', async () => {
  await seed();
  assert.equal((await call({ part: 'vehicle', verdict: 'wrong', note: 'Not the assigned vehicle' })).retake, true);
  assert.equal((await ver()).status, 'Rejected');
  assert.equal((await booking()).vehicleVerification.status, 'Rejected');
  // The selfie was not refused, so it is still today's selfie.
  assert.equal((await db.doc(`driver_selfies/${DRIVER}`).get()).exists, true);
  assert.equal((await call({ part: 'vehicle', verdict: 'ok' })).retake, false);
  assert.equal((await ver()).status, 'Submitted');
  assert.equal((await booking()).vehicleVerification.status, 'Submitted');
});

test('a refused selfie is not reused for other trips', async () => {
  await seed();
  await call({ part: 'selfie', verdict: 'wrong', note: 'Face does not match this driver' });
  assert.equal((await db.doc(`driver_selfies/${DRIVER}`).get()).exists, false);
});

test('after the trip has started a "wrong" is only recorded', async () => {
  await seed('Trip Started');
  assert.equal((await call({ part: 'vehicle', verdict: 'wrong', note: 'Not the assigned vehicle' })).retake, false);
  assert.equal((await ver()).status, 'Submitted');
  assert.equal((await ver()).review.vehicle.verdict, 'wrong');
});

test('photos retaken since the office opened them cannot take the old decision', async () => {
  await seed();
  await db.doc(`vehicle_verifications/${ID}`).update({ sessionId: 's2' });
  await assert.rejects(call({ part: 'vehicle', verdict: 'ok' }), /new photos/i);
});
