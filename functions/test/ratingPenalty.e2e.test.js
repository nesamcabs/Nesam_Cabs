// Rating penalty on the emulator: off by default, office Confirm / Waive, Auto cut, once per trip, and a Fleet
// Driver's charge comes from the vendor's wallet.
const test = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('./helpers.e2e');
const { syncRating } = require('../lib/ratings');
const { applyRatingPenalty } = require('../lib/ratingPenalty');
const fns = require('../lib/index');

const stamp = Date.now();
const office = `rpn_office_${stamp}`;
const driver = `rpn_driver_${stamp}`;
const vendor = `rpn_vendor_${stamp}`;
const fleet = `rpn_fleet_${stamp}`;
const call = (name, data, uid = office) => fns[name].run({ data, auth: { uid, token: {} }, rawRequest: {} });
const get = async (path) => (await db.doc(path).get()).data();
const services = (patch) => Object.fromEntries(['local', 'rental', 'one_way', 'round_trip', 'multicity', 'airport']
  .map((k) => [k, { on: false, one: 100, two: 50, three: 0, ...patch[k] }]));
const save = async (mode, patch) => call('saveRatingPenaltyRules', { mode, services: services(patch), expectedVersion: (await get('settings/operations'))?.ratingPenalty?.version ?? 0 });
const rate = async (id, stars, patch = {}) => {
  await db.doc(`bookings/${id}`).set({ bookingId: `NSM-${id}`, status: 'Completed', tripType: 'One Way', assignedDriverId: driver, rating: stars, ratingReason: 'Rude or unprofessional behaviour', ...patch });
  await syncRating(id);
};

test.before(async () => {
  await db.doc(`admins/${office}`).set({ role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' });
  await db.doc(`drivers/${driver}`).set({ status: 'Approved', name: 'Owner Driver' });
  await db.doc(`vendors/${vendor}`).set({ status: 'Approved', companyName: 'Fleet Co' });
  await db.doc(`drivers/${fleet}`).set({ status: 'Approved', name: 'Fleet Driver', vendorId: vendor });
});

test('nothing is charged while the service is off', async () => {
  const id = `off_${stamp}`;
  await rate(id, 1);
  assert.equal((await get(`driverRatings/${id}`)).penalty, undefined);
  assert.equal(await get(`penalties/rating_${id}`), undefined);
});

test('office mode waits, then Confirm cuts once and Waive cuts nothing', async () => {
  await save('office', { one_way: { on: true, one: 300, two: 150 } });
  const id = `office_${stamp}`;
  await rate(id, 1);
  assert.equal((await get(`driverRatings/${id}`)).penalty.status, 'Waiting');
  assert.equal(await get(`wallet_ledger/penalty_rating_${id}`), undefined);

  await call('decideRatingPenalty', { ratingId: id, decision: 'confirm' });
  const entry = await get(`wallet_ledger/penalty_rating_${id}`);
  assert.deepEqual([entry.netAmount, entry.direction, entry.driverId], [300, 'debit', driver]);
  assert.equal((await get(`penalties/rating_${id}`)).status, 'Deducted');
  await assert.rejects(call('decideRatingPenalty', { ratingId: id, decision: 'confirm' }), /already applied/);

  const waived = `waive_${stamp}`;
  await rate(waived, 2);
  assert.equal((await get(`driverRatings/${waived}`)).penalty.amount, 150);
  await call('decideRatingPenalty', { ratingId: waived, decision: 'waive' });
  assert.equal((await get(`driverRatings/${waived}`)).penalty.status, 'Waived');
  assert.equal(await get(`wallet_ledger/penalty_rating_${waived}`), undefined);
});

test('auto cut takes it at once, from the vendor for a Fleet Driver, and never twice', async () => {
  await save('auto', { local: { on: true, one: 120 } });
  const id = `auto_${stamp}`;
  await rate(id, 1, { tripType: 'Local', assignedDriverId: fleet, assignedVendorId: vendor });
  const penalty = await get(`penalties/rating_${id}`);
  assert.deepEqual([penalty.amount, penalty.vendorId, penalty.driverId, penalty.dutyDriverId], [120, vendor, '', fleet]);
  assert.equal((await get(`wallet_ledger/penalty_rating_${id}`)).vendorId, vendor);
  await applyRatingPenalty(id);
  await syncRating(id);
  assert.equal((await db.collection('wallet_ledger').where('penaltyId', '==', `rating_${id}`).get()).size, 1);

  // Three stars is ₹0 here, and five stars is never charged.
  for (const stars of [3, 5]) {
    const free = `free${stars}_${stamp}`;
    await rate(free, stars, { tripType: 'Local' });
    assert.equal(await get(`penalties/rating_${free}`), undefined);
  }
});

test('only the office with penalty access can change or decide', async () => {
  await assert.rejects(call('saveRatingPenaltyRules', { mode: 'auto', services: services({}) }, driver));
  await assert.rejects(call('decideRatingPenalty', { ratingId: `office_${stamp}`, decision: 'confirm' }, driver));
  await assert.rejects(save('office', { local: { on: true, one: -1 } }), /whole rupees/);
});
