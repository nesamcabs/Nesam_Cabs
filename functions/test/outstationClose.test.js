// Closing a typed-kilometre trip: the kilometre check, the wait before a trip's money can be withdrawn, and the payment
// recorded when the driver says how it was received. Pure rules (run after `npm run build`).
const test = require('node:test');
const assert = require('node:assert');
const { kmCheck } = require('../lib/domain/kmCheck');
const { heldTripMoney } = require('../lib/domain/withdrawHold');
const { tripEndCash } = require('../lib/domain/tripEndCash');

test('700 for a 500 km trip asks, 5000 is refused, ordinary figures pass', () => {
  assert.equal(kmCheck(500, 500).level, 'ok');
  assert.equal(kmCheck(580, 500).level, 'ok');
  assert.equal(kmCheck(700, 500).level, 'confirm');
  assert.equal(kmCheck(300, 500).level, 'confirm');
  assert.equal(kmCheck(5000, 500).level, 'block');
});

test('a short transfer is not stopped over a few km', () => {
  assert.equal(kmCheck(19, 15).level, 'ok');
  assert.equal(kmCheck(40, 15).level, 'confirm');
  assert.equal(kmCheck(200, 15).level, 'block');
});

test('a round trip may be driven up to its package coverage; no booked distance checks nothing', () => {
  assert.equal(kmCheck(600, 420, 600).level, 'ok');
  assert.equal(kmCheck(800, 420, 600).level, 'confirm');
  assert.equal(kmCheck(900, 0, 0).level, 'ok');
});

const at = (ms) => ({ toMillis: () => ms });
const NOW = 1_800_000_000_000;
const earning = (bookingId, amount, ageHours) => ({ bookingId, type: 'trip_earning', direction: 'credit', status: 'available', netAmount: amount, createdAt: at(NOW - ageHours * 3600000) });
const cash = (bookingId, amount) => ({ bookingId, type: 'cash_collected', direction: 'debit', status: 'completed', netAmount: amount });

test('money of a trip under 5 hours old is held, older money is not', () => {
  assert.deepEqual(heldTripMoney([earning('a', 800, 1)], NOW, 5), { held: 800, releaseAtMs: NOW + 4 * 3600000 });
  assert.equal(heldTripMoney([earning('a', 800, 6)], NOW, 5).held, 0);
  assert.equal(heldTripMoney([earning('a', 800, 1)], NOW, 0).held, 0);
});

test('only what the trip leaves in the wallet is held: 800 earned with 700 cash holds 100, with 1000 cash holds nothing', () => {
  assert.equal(heldTripMoney([earning('a', 800, 1), cash('a', 700)], NOW, 5).held, 100);
  assert.equal(heldTripMoney([earning('a', 800, 1), cash('a', 1000)], NOW, 5).held, 0);
  // A cash trip never eats into another trip's hold.
  assert.equal(heldTripMoney([earning('a', 800, 1), cash('a', 1000), earning('b', 500, 2)], NOW, 5).held, 500);
});

test('the trip-completed email lists what was run and how the fare is made up; nothing before the trip ends', () => {
  const { finalBillRows } = require('../lib/customerComms');
  assert.deepEqual(finalBillRows({}), []);
  const rows = Object.fromEntries(finalBillRows({
    finalFare: { totalKm: 650, quotedKm: 500, extraKm: 150, days: 1 },
    fareBreakdown: { baseFare: 0, distanceFare: 8450, driverAllowance: 400, nightCharge: 0, discount: 100, gst: 437.5 },
  }));
  assert.deepEqual([rows['Distance run'], rows['Distance booked'], rows['Extra distance']], ['650 km', '500 km', '150 km']);
  assert.ok(rows['Distance charge'] && rows['Driver allowance'] && rows.Discount && rows.GST);
  assert.equal(rows['Night allowance'], undefined);
});

const done = { status: 'Completed',paymentMethod: 'UPI', fareVerified: true, fare: 1000, tollCharges: 0 };

test('a UPI payment is recorded only when the driver confirms it was received', () => {
  assert.equal(tripEndCash(done, []).skip, 'not-cash');
  assert.equal(tripEndCash(done, [], true).amount, 1000);
  assert.equal(tripEndCash({ ...done, fareReview: { required: true } }, [], true).skip, 'fare-review');
  assert.equal(tripEndCash({ ...done, businessAccountId: 'x', businessBilledTo: 'Company' }, [], true).skip, 'company-pays');
});
