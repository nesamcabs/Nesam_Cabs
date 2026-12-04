// The office's check of trip photos (reviewTripPhotos), run against the emulators with the built code.
//   npm run build && npx firebase-tools@13 emulators:exec --config ../firebase.e2e.json --project demo-nesam --only auth,firestore "node --test test/photoReview.e2e.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run inside the Firestore emulator only.');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-nesam';

const { db } = require('../lib/admin');
const { reviewTripPhotos, decidePhotoMismatch } = require('../lib/photoReview');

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

// ── Wrong driver / vehicle penalty ──────────────────────────────────────────
const VENDOR = 'pr_vendor';
const decide = (data) => decidePhotoMismatch.run({ data: { bookingId: ID, driverId: DRIVER, callNote: 'Driver agreed on the phone', ...data }, auth: { uid: ADMIN, token: {} }, rawRequest: { headers: {} } });
const penalty = async () => (await db.doc(`penalties/photo_${ID}_${DRIVER}`).get()).data();
const wrongVehicle = () => call({ part: 'vehicle', verdict: 'wrong', note: 'Not the assigned vehicle' });

async function seedRule(rule, vendorId = '') {
  await db.doc(`penalties/photo_${ID}_${DRIVER}`).delete();
  await seed();
  await db.doc(`drivers/${DRIVER}`).set({ name: 'Kumar', vendorId });
  await db.doc(`vendors/${VENDOR}`).set({ companyName: 'Kumar Travels' });
  await db.doc('settings/operations').set({ bookingRules: { photoMismatch: { enabled: true, amount: 500, mode: 'automatic', reason: 'Driver or vehicle did not match.', tripTypes: ['all'], warnings: 0, ...rule } } });
}

test('no case while the rule is off', async () => {
  await seedRule({ enabled: false });
  assert.equal((await wrongVehicle()).penaltyCase, false);
  assert.equal((await ver()).mismatchOpen, false);
});

test('marking it correct again drops the case', async () => {
  await seedRule({});
  assert.equal((await wrongVehicle()).penaltyCase, true);
  await call({ part: 'vehicle', verdict: 'ok' });
  assert.equal((await ver()).mismatchOpen, false);
  await assert.rejects(decide({ decision: 'apply', spokeDriver: true }), /already closed/i);
});

test('nothing is charged before the calls, and a fleet driver\'s partner pays the saved amount once', async () => {
  await seedRule({}, VENDOR);
  await wrongVehicle();
  assert.equal((await penalty()), undefined);
  await assert.rejects(decide({ decision: 'apply', spokeDriver: false, spokePartner: true }), /call the driver/i);
  await assert.rejects(decide({ decision: 'apply', spokeDriver: true }), /call the nesam partner/i);
  // Automatic: an amount sent by the page is ignored.
  assert.equal((await decide({ decision: 'apply', spokeDriver: true, spokePartner: true, amount: 9 })).amount, 500);
  const p = await penalty();
  assert.equal(p.entityType, 'Vendor');
  assert.equal(p.entityId, VENDOR);
  assert.equal(p.driverId, '');
  assert.equal(p.amount, 500);
  assert.equal(p.status, 'Pending');
  assert.equal((await ver()).mismatchOpen, false);
  await assert.rejects(decide({ decision: 'apply', spokeDriver: true, spokePartner: true }), /already closed/i);
});

test('manual takes the office amount; the case survives a retake', async () => {
  await seedRule({ mode: 'manual' });
  await wrongVehicle();
  // A retake writes the record with merge, exactly like the recorder does.
  await db.doc(`vehicle_verifications/${ID}`).set({ sessionId: 's2', status: 'Submitted' }, { merge: true });
  assert.equal((await ver()).mismatch[DRIVER].status, 'Open');
  await assert.rejects(decide({ decision: 'apply', spokeDriver: true }), /whole rupees/i);
  assert.equal((await decide({ decision: 'apply', spokeDriver: true, amount: 250 })).amount, 250);
  assert.equal((await penalty()).entityType, 'Driver');
});

test('closing without a penalty charges nothing', async () => {
  await seedRule({});
  await wrongVehicle();
  await decide({ decision: 'none' });
  assert.equal(await penalty(), undefined);
  assert.equal((await ver()).mismatch[DRIVER].status, 'NoPenalty');
});

test('one call refuses both photos; asking only for a retake opens no penalty case', async () => {
  await seedRule({});
  const both = [{ part: 'selfie', verdict: 'wrong', note: 'Face is not clear' }, { part: 'vehicle', verdict: 'wrong', note: 'Not the assigned vehicle' }];
  const r = await call({ marks: both, retakeOnly: true });
  assert.equal(r.retake, true);
  assert.equal(r.penaltyCase, false);
  assert.equal((await ver()).review.selfie.verdict, 'wrong');
  assert.equal((await ver()).review.vehicle.verdict, 'wrong');
  assert.equal((await ver()).mismatchOpen, false);
  await seedRule({});
  assert.equal((await call({ marks: both })).penaltyCase, true);
  assert.deepEqual(Object.keys((await ver()).mismatch[DRIVER].parts).sort(), ['selfie', 'vehicle']);
});

test('one wrong and one correct, and no retake once the trip has started', async () => {
  await seedRule({});
  await call({ marks: [{ part: 'selfie', verdict: 'ok' }, { part: 'vehicle', verdict: 'wrong', note: 'Not the assigned vehicle' }] });
  assert.deepEqual(Object.keys((await ver()).mismatch[DRIVER].parts), ['vehicle']);
  await seed('Trip Started');
  await assert.rejects(call({ marks: [{ part: 'vehicle', verdict: 'wrong', note: 'Blurred' }], retakeOnly: true }), /already started/i);
});

test('once the customer OTP is entered the driver is not sent back', async () => {
  await seedRule({});
  await db.doc(`bookings/${ID}`).update({ tripSubStatus: 'Reached Pickup', boardingVerifiedAt: new Date() });
  await assert.rejects(call({ marks: [{ part: 'vehicle', verdict: 'wrong', note: 'Blurred' }], retakeOnly: true }), /OTP is already entered/i);
  const r = await wrongVehicle();
  assert.equal(r.retake, false);
  assert.equal(r.penaltyCase, true);
  assert.equal((await ver()).status, 'Submitted');
  assert.equal((await booking()).vehicleVerification.status, 'Submitted');
});

test('three times the same mistake is a warning; the fourth opens the penalty case', async () => {
  await seedRule({ warnings: 3 });
  const log = async () => (await db.doc(`drivers/${DRIVER}`).get()).data().photoMistakes;
  const retake = (sessionId) => db.doc(`vehicle_verifications/${ID}`).set({ sessionId, status: 'Submitted' }, { merge: true });
  const wrong = (sessionId, note = 'Not the assigned vehicle') => call({ sessionId, part: 'vehicle', verdict: 'wrong', note });
  for (const n of [1, 2, 3]) {
    await retake(`s${n}`);
    const r = await wrong(`s${n}`);
    assert.equal(r.warning, n);
    assert.equal(r.penaltyCase, false);
  }
  // Marking the same photo again does not count twice.
  assert.equal((await wrong('s3')).warning, 3);
  assert.equal(Object.keys(await log()).length, 3);
  // A different mistake starts its own count.
  await retake('s4');
  assert.equal((await wrong('s4', 'Number plate is not readable')).warning, 1);
  await retake('s5');
  const fourth = await wrong('s5');
  assert.equal(fourth.penaltyCase, true);
  assert.equal(fourth.warning, 0);
  assert.equal((await ver()).mismatch[DRIVER].parts.vehicle.count, 4);
  // Correcting an office mistake takes it out of the count and drops the case.
  await call({ sessionId: 's5', part: 'vehicle', verdict: 'ok' });
  assert.equal(Object.keys(await log()).length, 4);
  assert.equal((await ver()).mismatchOpen, false);
});
