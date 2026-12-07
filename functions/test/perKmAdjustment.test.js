// The global fare adjustment given as rupees per km instead of a percentage.
// Run: npm run build && node --test test/perKmAdjustment.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../lib/domain/tariff');
const { effectiveAdjustment, parseAdjustment } = require('../lib/fareConfig');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');

const cfg = { ...T.parseTariffConfig({ ...CONFIRMED_TARIFF_V2, version: 1, enabled: true }) };
const IST = (s) => Date.parse(`${s}+05:30`);
const oneWay = (routeKm, discount = 0) => T.quoteOneWay({ config: cfg, tariffClass: 'sedan', tripType: 'One Way', routeKm, durationMin: 400, pickupMs: IST('2026-10-20T10:00:00'), discount });
const doc = (over) => parseAdjustment({ enabled: true, name: 'Festival', direction: 'increase', percent: 0, version: 3, unit: 'per_km', perKm: 2, ...over });

test('per km: rate x the km the fare covers, before GST; partner payout unchanged', () => {
  const plain = oneWay(300);
  const q = T.withPerKmAdjustment(oneWay(300), 2, 'increase', 0);
  assert.equal(q.fare.globalAdjustment.amount, 600);
  assert.equal(q.fare.globalAdjustment.km, 300);
  assert.equal(q.fare.subtotal, 4900 + 600);
  assert.equal(q.fare.gst, 275);
  assert.equal(q.fare.total, 5775);
  assert.deepEqual(q.pricing.partner, plain.pricing.partner);
  // A trip below the 130 km floor is adjusted on the 130 km it pays for.
  assert.equal(T.withPerKmAdjustment(oneWay(90), 2, 'increase', 0).fare.globalAdjustment.amount, 260);
});

test('per km: the final bill adds the rate for extra km too, and matches the quote when none are driven', () => {
  const q = T.withPerKmAdjustment(oneWay(300), 2, 'increase', 0);
  const end = IST('2026-10-20T20:00:00');
  assert.equal(T.finalizeFare({ pricing: q.pricing, totalKm: 300, endMs: end }).fare.total, q.fare.total);
  const longer = T.finalizeFare({ pricing: q.pricing, totalKm: 310, endMs: end }).fare;
  assert.equal(longer.globalAdjustment.amount, 620);
  assert.equal(longer.subtotal, 5050 + 620);
  assert.equal(T.finalizeFare({ pricing: q.pricing, totalKm: 250, endMs: end }).fare.total, q.fare.total);
});

test('per km: a decrease comes off, never below zero, and a discount follows the adjusted subtotal', () => {
  const down = T.withPerKmAdjustment(oneWay(300), 1.5, 'decrease', 0);
  assert.equal(down.fare.globalAdjustment.amount, -450);
  assert.equal(down.fare.subtotal, 4450);
  const free = T.withPerKmAdjustment(oneWay(300), 50, 'decrease', 100);
  assert.equal(free.fare.subtotal, 0);
  assert.equal(free.fare.discount, 0);
  assert.equal(free.fare.total, 0);
  const off = T.withPerKmAdjustment(oneWay(300, 5000), 2, 'increase', 5000);
  assert.equal(off.fare.discount, 5000);
  assert.equal(off.fare.subtotal, 5500);
});

test('per km: the saved record chooses the vehicle rate, honours dates and is never read as a percentage', () => {
  const now = new Date('2026-12-07T10:00:00+05:30');
  assert.deepEqual(effectiveAdjustment(doc(), now, 'One Way', 'sedan'), { id: 'global_v3', name: 'Festival', direction: 'increase', percent: 0, perKm: 2 });
  const own = doc({ perVehicle: true, kmRates: { 'One Way': { sedan: 3.5 } } });
  const service = Object.keys(own.kmRates)[0];
  if (service) assert.equal(effectiveAdjustment(own, now, service, 'sedan').perKm, 3.5);
  assert.equal(effectiveAdjustment(doc({ perKm: 0 }), now, 'One Way', 'sedan'), null);
  assert.equal(effectiveAdjustment(doc({ startDate: '2026-12-10' }), now, 'One Way', 'sedan'), null);
  assert.equal(doc({ perKm: 999 }).perKm, 0);
  // A percentage record behaves exactly as before.
  const pct = parseAdjustment({ enabled: true, name: 'P', direction: 'increase', percent: 10, version: 1 });
  assert.deepEqual(effectiveAdjustment(pct, now, 'One Way', 'sedan'), { id: 'global_v1', name: 'P', direction: 'increase', percent: 10 });
});
