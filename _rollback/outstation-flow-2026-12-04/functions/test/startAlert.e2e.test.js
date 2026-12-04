// "Trip not started" alerts (runStartAlerts), run against the Firestore emulator with the built code.
const test = require('node:test');
const assert = require('node:assert/strict');

if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run inside the Firestore emulator only.');
process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-nesam';

const { db } = require('../lib/admin');
const { runStartAlerts, checkStartAlerts } = require('../lib/startAlerts');

const NOW = Date.now();
const MIN = 60000;
const book = (id, f) => db.doc(`bookings/${id}`).set({ bookingId: id, status: 'Assigned', tripSubStatus: 'Not Started', assignedDriverId: 'sa_driver', ...f });
const flagged = async (id) => Boolean((await db.doc(`bookings/${id}`).get()).data().startAlert);

test('only late, unstarted trips are alerted, once, and only while switched on', async () => {
  // Pickup 5 minutes from now: with 15 min reporting, the reporting time passed 10 minutes ago.
  await book('sa_late', { pickupAt: new Date(NOW + 5 * MIN) });
  await book('sa_early', { pickupAt: new Date(NOW + 60 * MIN) });
  await book('sa_waiting', { pickupAt: new Date(NOW - 30 * MIN), tripSubStatus: 'Reached Pickup' });
  await book('sa_otp', { pickupAt: new Date(NOW - 30 * MIN), tripSubStatus: 'Reached Pickup', boardingVerifiedAt: new Date(NOW - 20 * MIN) });
  await book('sa_old', { pickupAt: new Date(NOW - 3 * 86400000) });
  await db.doc('settings/operations').set({ bookingRules: { startAlert: { enabled: false, afterMinutes: 5 } } });
  assert.equal((await runStartAlerts(NOW)).alerted, 0);
  await db.doc('settings/operations').set({ bookingRules: { startAlert: { enabled: true, afterMinutes: 5 } } });
  assert.equal((await runStartAlerts(NOW)).alerted, 2);
  assert.deepEqual(await Promise.all(['sa_late', 'sa_early', 'sa_waiting', 'sa_otp', 'sa_old'].map(flagged)), [true, false, false, true, false]);
  assert.equal((await runStartAlerts(NOW + MIN)).alerted, 0);
});

test('an open admin panel sends what is due into the office notifications; a driver cannot ask', async () => {
  await db.doc('admins/sa_admin').set({ role: 'admin', status: 'active', isSuperAdmin: true, adminRole: 'super_admin', name: 'Office' });
  await book('sa_panel', { pickupAt: new Date(Date.now()) });
  const ask = (uid) => checkStartAlerts.run({ data: {}, auth: { uid, token: {} }, rawRequest: { headers: {} } });
  await assert.rejects(ask('sa_driver'), /admin/i);
  assert.ok((await ask('sa_admin')).alerted >= 1);
  const all = await db.collection('admin_notifications').get();
  assert.ok(all.docs.some((d) => d.data().title === 'Trip not started' && d.data().bookingId === 'sa_panel'));
});
