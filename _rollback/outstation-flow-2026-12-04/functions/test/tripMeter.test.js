// The Local ride meter: GPS distance, the billing rules (15 minutes grace, 1 km tolerance) and rental extra hours in the fare.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../lib/domain/tripMeter');
const T = require('../lib/domain/tariff');
const { applyFareGst } = require('../lib/fareGstPricing');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');

const START = Date.parse('2026-12-03T10:00:00+05:30');
const KM_PER_DEG = 111.195;
/** A car driving north: `km` in total, one reading every `everyS` seconds over `minutes`. */
const drive = (km, minutes, everyS = 30, fromS = 0, from = 0) => {
  const n = Math.round((minutes * 60) / everyS);
  return Array.from({ length: n + 1 }, (_, i) => ({ t: START + (fromS + i * everyS) * 1000, lat: 11 + (from + (km * i) / n) / KM_PER_DEG, lng: 77, acc: 10 }));
};
const measure = (points, minutes) => M.measureTrack(M.cleanPoints(points, START, START + minutes * 60000), START, START + minutes * 60000);

test('a continuous drive is added up and marked good', () => {
  const m = measure(drive(8, 20), 20);
  assert.ok(Math.abs(m.km - 8) <= 0.1, `km ${m.km}`);
  assert.equal(m.quality, 'good');
  assert.equal(m.gapKm, 0);
});

test('a standing car, a GPS jump, rough readings and mock readings add nothing', () => {
  const still = Array.from({ length: 40 }, (_, i) => ({ t: START + i * 30000, lat: 11 + (i % 2) * 0.00008, lng: 77, acc: 10 }));
  assert.equal(measure(still, 20).km, 0);
  const path = drive(4, 10);
  const jumped = [...path, { t: START + 305000, lat: 11.5, lng: 77, acc: 10 }, { t: START + 306000, lat: 11.02, lng: 77, acc: 500 }, { t: START + 307000, lat: 12, lng: 77, mock: true }];
  const m = measure(jumped, 10);
  assert.ok(Math.abs(m.km - 4) <= 0.2, `km ${m.km}`);
  assert.equal(m.mocked, 1);
  assert.match(M.meterReviewReason(m), /Mock/);
});

test('a long silence is estimated and marked partial; no readings is none', () => {
  const m = measure([...drive(2, 4), ...drive(2, 4, 30, 1200, 8)], 24);
  assert.equal(m.quality, 'partial');
  assert.ok(m.gapKm > 7, `gap ${m.gapKm}`);
  assert.equal(measure([], 20).quality, 'none');
  assert.match(M.meterReviewReason(measure([], 20)), /No GPS/);
});

test('Pickup & Drop keeps the booked km unless a sound record is more than 1 km longer', () => {
  const good = (km) => ({ km, quality: 'good' });
  assert.deepEqual(M.billedKm('pickup_drop', 5, 5, good(5.9)), { km: 5, basis: 'booked' });
  assert.deepEqual(M.billedKm('pickup_drop', 5, 5, good(6)), { km: 5, basis: 'booked' });
  assert.deepEqual(M.billedKm('pickup_drop', 5, 5, good(6.4)), { km: 6.4, basis: 'gps' });
  assert.deepEqual(M.billedKm('pickup_drop', 5, 5, good(3)), { km: 5, basis: 'booked' });
  assert.deepEqual(M.billedKm('pickup_drop', 5, 5, { km: 12, quality: 'partial' }), { km: 5, basis: 'booked' });
  assert.deepEqual(M.billedKm('rental', 40, 40, { km: 0, quality: 'none' }), { km: 40, basis: 'included' });
  assert.deepEqual(M.billedKm('rental', 40, 40, { km: 46, quality: 'partial' }), { km: 46, basis: 'gps' });
});

test('rental extra hours: 15 minutes free, then every started hour', () => {
  for (const [used, extra] of [[200, 0], [240, 0], [255, 0], [256, 1], [300, 1], [301, 2], [310, 2]]) assert.equal(M.rentalExtraHours(used, 4), extra, `${used} min`);
  assert.equal(M.rentalExtraHours(999, 0), 0);
});

const rentalQuote = () => {
  const pkg = { customerFare: 900, partnerPayout: 700, includedKm: 40, extraKmRate: 15, extraHourRate: 150, gstMode: 'excluded', enabled: true };
  const cfg = T.parseTariffConfig({ ...CONFIRMED_TARIFF_V2, rentalPackages: { sedan: { minHours: 1, packages: { 4: pkg } } }, version: 1 });
  return T.quoteRentalPackage({ config: cfg, tariffClass: 'sedan', hours: 4, tripType: 'One Way', routeKm: 1, durationMin: 1, pickupMs: START });
};

test('rental extra hours and km are added to the fare, and the partner gets the package’s share of them', () => {
  const q = rentalQuote();
  const plain = T.finalizeFare({ pricing: q.pricing, totalKm: 40, endMs: START });
  const over = T.finalizeFare({ pricing: q.pricing, totalKm: 46, endMs: START, extraHours: 1 });
  assert.equal(plain.fare.timeFare, 0);
  assert.equal(over.fare.timeFare, 150);
  assert.equal(over.extraTimePaise, 15000);
  assert.equal(over.fare.taxableAmount, 900 + 150 + 6 * 15);
  assert.equal(over.fare.total, Math.round((900 + 150 + 90) * (1 + q.pricing.gstRate) * 100) / 100);
  // ₹700 of a ₹900 package: the partner has the same 7/9 of the ₹150 hour and the ₹90 of km.
  assert.equal(plain.partnerPaise, 70000);
  assert.equal(over.partnerPaise, 70000 + Math.round((15000 + 9000) * (700 / 900)));
});

test('with GST inside the price an extra hour costs exactly the entered rate', () => {
  const q = rentalQuote();
  const inclusive = applyFareGst({ ...q, pricing: { ...q.pricing } }, { supplierState: '33', placeOfSupply: '33', split: 'CGST + SGST', rate: 0.05, mode: 'included' });
  const plain = T.finalizeFare({ pricing: inclusive.pricing, totalKm: 40, endMs: START });
  const over = T.finalizeFare({ pricing: inclusive.pricing, totalKm: 40, endMs: START, extraHours: 2 });
  assert.equal(Math.round((over.fare.total - plain.fare.total) * 100) / 100, 300);
});
