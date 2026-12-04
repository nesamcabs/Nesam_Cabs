// The office's "start your trip" reminder (remindDriverToStart), run against the Firestore emulator with the built code.
//   npm run build && npx firebase-tools@13 emulators:exec --config ../firebase.e2e.json --project demo-nesam --only auth,firestore "node --test test/driverReminder.e2e.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run inside the Firestore emulator only.');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-nesam';

const { db } = require('../lib/admin');
const { remindDriverToStart } = require('../lib/driverReminder');

const ADMIN = 'rm_admin';
const ID = 'rm_booking';
const call = (uid = ADMIN) => remindDriverToStart.run({ data: { bookingId: ID }, auth: { uid, token: {} }, rawRequest: { headers: {} } });
const seed = async (fields = {}) => {
  await db.doc(`admins/${ADMIN}`).set({ role: 'admin', status: 'active', isSuperAdmin: true, adminRole: 'super_admin', name: 'Office' });
  await db.doc(`bookings/${ID}`).set({ bookingId: 'NS-9', status: 'Assigned', tripSubStatus: 'Not Started', assignedDriverId: 'rm_driver', ...fields });
};

test('only the office may remind, once in two minutes, and the trip itself is untouched', async () => {
  await seed();
  await assert.rejects(call('rm_driver'), /admin/i);
  assert.equal((await call()).count, 1);
  await assert.rejects(call(), /less than 2 minutes/i);
  const b = (await db.doc(`bookings/${ID}`).get()).data();
  assert.equal(b.status, 'Assigned');
  assert.equal(b.tripSubStatus, 'Not Started');
  assert.equal(b.startReminder.count, 1);
});

test('a started trip is not reminded', async () => {
  await seed({ status: 'Ongoing', tripSubStatus: 'Trip Started' });
  await assert.rejects(call(), /already started/i);
});
