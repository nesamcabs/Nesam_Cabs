// The customer cancellation fee the server charges: the published ₹100 / ₹50 amounts and timings.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../lib/domain/customerCancellation');

const MIN = 60000;
const NOW = Date.parse('2026-12-01T10:00:00+05:30');
const at = (ms) => ({ toMillis: () => ms });
const scheduled = (minutesAhead, extra = {}) => ({ tripType: 'One Way', service: 'Outstation', distanceKm: 130, rideTiming: 'scheduled', scheduledAt: at(NOW + minutesAhead * MIN), approvedAt: at(NOW - 60 * MIN), ...extra });
const instant = (extra = {}) => ({ tripType: 'One Way', service: 'Outstation', distanceKm: 130, ...extra });
const local = (extra = {}) => ({ tripType: 'One Way', service: 'Local', distanceKm: 8, rideTiming: 'scheduled', scheduledAt: at(NOW + 5 * MIN), approvedAt: at(NOW), ...extra });
const fee = (b, previous) => C.customerCancellationFee(b, NOW, previous).fee;

test('the amounts and timings are the published ones', () => {
  assert.deepEqual([C.SCHEDULED_CANCELLATION_FEE, C.SCHEDULED_FREE_CANCEL_BEFORE_MS / MIN, C.INSTANT_CANCELLATION_FEE, C.FREE_CANCEL_AFTER_ASSIGN_MS / MIN, C.LOCAL_ARRIVED_CANCELLATION_FEE], [100, 60, 50, 3, 50]);
});

test('they match the constants every customer app shows', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '../../user/app/src/config/constants.ts'), 'utf8');
  const value = (name) => Function(`return ${source.match(new RegExp(`export const ${name} = ([^;]+);`))[1]}`)();
  for (const name of ['SCHEDULED_CANCELLATION_FEE', 'SCHEDULED_FREE_CANCEL_BEFORE_MS', 'INSTANT_CANCELLATION_FEE', 'FREE_CANCEL_AFTER_ASSIGN_MS', 'LOCAL_ARRIVED_CANCELLATION_FEE']) {
    assert.equal(C[name], value(name), name);
  }
});

test('scheduled booking: free more than 1 hour before pickup, ₹100 from 1 hour', () => {
  assert.equal(fee(scheduled(180)), 0);
  assert.equal(fee(scheduled(61)), 0);
  assert.equal(fee(scheduled(60)), 100, 'exactly 1 hour is no longer "more than 1 hour"');
  assert.equal(fee(scheduled(5)), 100);
  assert.equal(fee(scheduled(-30)), 100, 'after the pickup time too');
});

test('scheduled booking still Pending: free however close the pickup is', () => {
  const pending = scheduled(10, { approvedAt: undefined });
  assert.equal(fee(pending), 0);
  assert.equal(fee(scheduled(10, { approvedAt: undefined }), 'Pending'), 0);
  assert.equal(fee(scheduled(10), 'Pending'), 0, 'the previous status decides when it is known');
  for (const s of ['Approved', 'Confirmed', 'Assigned']) assert.equal(fee(pending, s), 100, s);
  // Without a previous status, anything the office or a partner wrote shows it was past Pending.
  for (const mark of [{ assignedDriverId: 'd' }, { assignedVendorId: 'v' }, { assignedAt: at(NOW) }]) assert.equal(fee({ ...pending, ...mark }), 100);
});

test('instant booking: free before a driver and for 3 minutes after, then ₹50', () => {
  assert.equal(fee(instant()), 0);
  assert.equal(fee(instant({ assignedDriverId: 'd' })), 0, 'no assignment time');
  assert.equal(fee(instant({ assignedDriverId: 'd', assignedAt: at(NOW - 2 * MIN) })), 0);
  assert.equal(fee(instant({ assignedDriverId: 'd', assignedAt: at(NOW - 3 * MIN) })), 0, 'exactly 3 minutes is still free');
  assert.equal(fee(instant({ assignedDriverId: 'd', assignedAt: at(NOW - 3 * MIN - 1000) })), 50);
  assert.equal(fee(instant({ assignedAt: at(NOW - 30 * MIN) })), 0, 'released: no driver on it');
});

test('Local and Rental: free until the driver reaches the pickup, then ₹50', () => {
  for (const b of [local(), local({ tripType: 'Local Rental', service: 'Rental', distanceKm: 40 }), local({ service: '', distanceKm: 0 })]) {
    assert.equal(fee(b), 0);
    assert.equal(fee({ ...b, assignedDriverId: 'd', tripStage: 'En Route Pickup' }), 0);
    assert.equal(fee({ ...b, assignedDriverId: 'd', tripStage: 'Reached Pickup' }), 50);
    assert.equal(fee({ ...b, tripStage: 'Reached Pickup' }), 0, 'no driver on it');
  }
});

test('what counts as local is what the apps count as local', () => {
  const ruleOf = (b) => C.customerCancellationFee({ rideTiming: 'scheduled', scheduledAt: at(NOW + MIN), approvedAt: at(NOW), ...b }, NOW).rule;
  assert.equal(ruleOf({ tripType: 'One Way', service: 'Pickup & Drop', distanceKm: 40 }), 'local_before_arrival');
  for (const b of [{ tripType: 'One Way', service: 'Pickup & Drop', distanceKm: 41 }, { tripType: 'One Way', service: 'Airport', distanceKm: 10 }, { tripType: 'Airport Taxi', service: 'Local', distanceKm: 10 }, { tripType: 'Round Trip', service: 'Local', distanceKm: 10 }, { tripType: 'Multicity', service: 'Outstation', distanceKm: 10 }]) {
    assert.equal(ruleOf(b), 'scheduled_late', JSON.stringify(b));
  }
});

test('only a charge the server has settled can be billed', () => {
  const charge = C.settledCancellationCharge;
  assert.equal(charge({ cancellation: { charge: 100 }, cancellationFee: 7 }), 100);
  assert.equal(charge({ cancellation: { charge: 0 }, cancellationFee: 500 }), 0);
  assert.equal(charge({ refund: { status: 'Not Applicable' }, cancellationFee: 50 }), 50, 'an older server record');
  assert.equal(charge({ cancelledBy: 'customer', cancellationFee: 500 }), 0, 'just written by an app: not a charge yet');
});
