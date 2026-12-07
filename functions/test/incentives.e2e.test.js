// Run on the Firestore emulator only (demo-nesam): the payout run writes wallet money.
const test = require('node:test');
const assert = require('node:assert/strict');
if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run this against the Firestore emulator only.');
const { db } = require('../lib/admin');
const { runIncentives, getMyIncentives } = require('../lib/incentives');

const NOW = Date.UTC(2026, 11, 9, 4, 30); // Wed 9 Dec 2026: last week is 30 Nov to 6 Dec, last month November
const inWeek = new Date(Date.UTC(2026, 11, 2, 6, 0));
const inNovember = new Date(Date.UTC(2026, 10, 10, 6, 0));

async function trip(id, role, partnerId, at, extra = {}) {
  await db.doc(`bookings/${id}`).set({
    status: 'Completed', completedAt: at, tripType: 'One Way', finance: { partnerType: role, partnerId },
    ...(role === 'driver' ? { assignedDriverId: partnerId } : { assignedVendorId: partnerId }), ...extra,
  });
}
const entries = async () => (await db.collection('wallet_ledger').get()).docs.map((d) => [d.id, d.data().netAmount]).sort();

test('pays each earned incentive once, and respects penalty, block and no-failure rules', async () => {
  for (const id of ['good', 'fined', 'blocked', 'failed']) {
    await db.doc(`drivers/${id}`).set({ name: id, status: 'Approved' });
    for (let i = 0; i < 3; i++) await trip(`${id}${i}`, 'driver', id, inWeek);
  }
  await db.doc('vendors/fleet').set({ companyName: 'Fleet', status: 'APPROVED' });
  for (let i = 0; i < 3; i++) await trip(`v${i}`, 'vendor', 'fleet', inWeek);
  for (let i = 0; i < 3; i++) await db.doc(`driverRatings/good${i}`).set({ driverId: 'good', stars: 5, createdAt: inWeek });
  await db.doc('penalties/p1').set({ driverId: 'fined', vendorId: '', status: 'Pending', createdAt: inWeek });
  // A duty the driver gave up that week.
  await db.doc('bookings/lost').set({
    status: 'Approved', tripType: 'One Way', lastFailure: { at: inWeek },
    failures: [{ party: 'driver', partyId: 'failed', at: require('firebase-admin/firestore').Timestamp.fromDate(inWeek), commitmentId: 'c1' }],
  });
  await db.doc('settings/updates').set({
    incentive: { plans: {
      trips: { on: true, vendors: true, tiers: [{ at: 3, bonus: 500 }] },
      star: { on: true, minRated: 3, bonus: 300 },
      noCancel: { on: true, vendors: true, minTrips: 3, bonus: 200 },
    } },
    incentiveBlocks: { '2026-11-30': ['blocked'] },
  });

  const first = await runIncentives(NOW);
  assert.equal(first.week.skipped, '');
  assert.equal(first.month.skipped, 'off');
  const expected = [
    ['incentive_2026-11-30_driver_failed', 500],
    ['incentive_2026-11-30_driver_good', 500],
    ['incentive_2026-11-30_driver_good_noCancel', 200],
    ['incentive_2026-11-30_driver_good_star', 300],
    ['incentive_2026-11-30_vendor_fleet', 500],
    ['incentive_2026-11-30_vendor_fleet_noCancel', 200],
  ].sort();
  assert.deepEqual(await entries(), expected);

  const again = await runIncentives(NOW);
  assert.equal(again.week.skipped, 'already done');
  // Even if the run marker is lost, the fixed entry ids stop a second payment.
  await db.doc('incentive_runs/2026-11-30').delete();
  assert.equal((await runIncentives(NOW)).week.paid, 0);
  assert.deepEqual(await entries(), expected);
});

test('monthly score bonus', async () => {
  await db.doc('drivers/star').set({ name: 'star', status: 'Approved' });
  for (let i = 0; i < 6; i++) await trip(`n${i}`, 'driver', 'star', inNovember);
  await db.doc('settings/updates').set({ incentive: { plans: { trips: { on: false }, score: { on: true, minTrips: 6, tiers: [{ at: 50, bonus: 700 }] } } } });
  const r = await runIncentives(NOW);
  assert.equal(r.month.paid, 1);
  assert.equal((await db.doc('wallet_ledger/incentive_2026-11_driver_star_score').get()).data().netAmount, 700);
  assert.equal((await runIncentives(NOW)).month.skipped, 'already done');
});

test('a driver sees only the incentives that are theirs, with progress', async () => {
  const now = new Date();
  await db.doc('drivers/me').set({ name: 'me', status: 'Approved' });
  await db.doc('drivers/other').set({ name: 'other', status: 'Approved' });
  await db.doc('drivers/hired').set({ name: 'hired', status: 'Approved', vendorId: 'fleet' });
  for (let i = 0; i < 2; i++) await trip(`mine${i}`, 'driver', 'me', now);
  await db.doc('settings/updates').set({ incentive: { plans: {
    trips: { on: true, tiers: [{ at: 2, bonus: 500 }, { at: 5, bonus: 900 }] },
    onTime: { on: true, who: 'selected', driverIds: ['other'] },
  } } });
  const see = (uid) => getMyIncentives.run({ auth: { uid, token: {} }, data: {} });
  const mine = await see('me');
  assert.equal(mine.month, null);
  assert.deepEqual(mine.week.items.map((i) => [i.kind, i.done, i.earned]), [['trips', 2, 500]]);
  assert.deepEqual((await see('other')).week.items.map((i) => i.kind), ['trips', 'onTime']);
  assert.deepEqual(await see('hired'), { week: null, month: null });
});
