// Base fare (Extra charges → Base fare): a fixed amount that covers the first X km; km beyond it use the per-km rate.
// Off, or no amount for the vehicle = the fare is exactly what it was.
// Run: npm run build && node --test test/baseFare.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../lib/domain/tariff');
const B = require('../lib/domain/baseFare');
const { multicityBookingAmounts } = require('../lib/domain/multicitySnapshot');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');

const cfg = { ...T.parseTariffConfig({ ...CONFIRMED_TARIFF_V2, version: 1, enabled: true }) };
const IST = (s) => Date.parse(`${s}+05:30`);
const PICK = IST('2026-10-20T10:00:00');

// Sedan: customer ₹15 / km + ₹400 bata a day, partner ₹13.50 / km + ₹300 (see tariff.test.js).
const doc = (over = {}) => B.parseBaseFare({
  enabled: { 'One Way': true, 'Round Trip': true, Multicity: true, 'Airport Taxi': true },
  rates: { sedan: { 'One Way': { customer: 2000, partner: 1700, km: 100 }, 'Round Trip': { customer: 3000, partner: 2500, km: 200 }, Multicity: { customer: 3000, partner: 2500, km: 200 }, 'Airport Taxi': { customer: 900, partner: 700, km: 25 } } },
  version: 4, ...over,
});

test('parse: only usable rows and the four services survive; off or missing = no base fare', () => {
  const c = B.parseBaseFare({ enabled: { 'One Way': true, Local: true }, rates: { sedan: { 'One Way': { customer: 2000, partner: 1700, km: 100 }, 'Round Trip': { customer: 0, partner: 1, km: 1 } }, auto: { 'One Way': { customer: 5, partner: 5, km: 5 } } } });
  assert.deepEqual(c.enabled, { 'One Way': true });
  assert.deepEqual(Object.keys(c.rates), ['sedan']);
  assert.deepEqual(Object.keys(c.rates.sedan), ['One Way']);
  assert.deepEqual(B.baseFareFor(c, 'One Way', 'sedan'), { customer: 2000, partner: 1700, km: 100 });
  assert.equal(B.baseFareFor(c, 'Round Trip', 'sedan'), null);
  assert.equal(B.baseFareFor(c, 'One Way', 'suv'), null);
  assert.equal(B.baseFareFor(c, 'One Way', null), null);
  assert.equal(B.baseFareFor(null, 'One Way', 'sedan'), null);
  // A service switched off ignores its amounts.
  assert.equal(B.baseFareFor(doc({ enabled: { 'One Way': false } }), 'One Way', 'sedan'), null);
});

const oneWay = (routeKm, baseFare) => T.quoteOneWay({ config: cfg, tariffClass: 'sedan', tripType: 'One Way', routeKm, durationMin: 400, pickupMs: PICK, baseFare });

test('one way: off gives the old fare to the paise', () => {
  const plain = oneWay(300);
  assert.equal(plain.pricing.packagePaise / 100, 4900);
  assert.equal(plain.pricing.baseFare, undefined);
  assert.equal(plain.fare.baseFare, 0);
  assert.equal(oneWay(300, null).pricing.packagePaise, plain.pricing.packagePaise);
});

test('one way: base fare covers the first km, the rest is at the per-km rate, bata as before', () => {
  const bf = B.baseFareFor(doc(), 'One Way', 'sedan');
  const q = oneWay(300, bf);
  // 2000 + 200 km × 15 + 400 bata
  assert.equal(q.pricing.packagePaise / 100, 5400);
  assert.deepEqual(q.pricing.baseFare, bf);
  assert.equal(q.fare.baseFare, 2000);
  assert.equal(q.fare.distanceFare, 3000);
  assert.equal(q.fare.driverAllowance, 400);
  assert.equal(q.fare.baseFare + q.fare.distanceFare + q.fare.driverAllowance + q.fare.minimumFareAdjustment, 5400);
  assert.equal(q.fare.gst, 270);
  assert.equal(q.fare.total, 5670);
  // Partner: 1700 + 200 × 13.50 + 300 bata
  assert.equal(q.pricing.partner.basePaise / 100, 4700);
});

test('one way: the 130 km minimum still applies, on top of the base fare', () => {
  const q = oneWay(90, B.baseFareFor(doc(), 'One Way', 'sedan'));
  // billed 130 km: 2000 + 30 × 15 + 400
  assert.equal(q.pricing.includedKm, 130);
  assert.equal(q.pricing.packagePaise / 100, 2850);
  assert.equal(q.pricing.partner.basePaise / 100, 1700 + 405 + 300);
  assert.equal(q.fare.baseFare + q.fare.distanceFare + q.fare.driverAllowance + q.fare.minimumFareAdjustment, 2850);
});

test('one way: a base fare that covers more than the minimum is charged whole, with no negative line', () => {
  const q = oneWay(60, { customer: 3500, partner: 3000, km: 200 });
  assert.equal(q.pricing.packagePaise / 100, 3900);
  for (const k of ['baseFare', 'distanceFare', 'minimumFareAdjustment', 'driverAllowance']) assert.ok(q.fare[k] >= 0, k);
  assert.equal(q.fare.baseFare + q.fare.distanceFare + q.fare.driverAllowance + q.fare.minimumFareAdjustment, 3900);
});

test('one way: trip end bills only the km beyond the quoted km, at the per-km rate; the partner likewise', () => {
  const q = oneWay(300, B.baseFareFor(doc(), 'One Way', 'sedan'));
  const final = T.finalizeFare({ pricing: q.pricing, totalKm: 310, endMs: IST('2026-10-20T20:00:00') });
  assert.equal(final.extraKm, 10);
  assert.equal(final.extraKmPaise / 100, 150);
  assert.equal(final.fare.subtotal, 5550);
  assert.equal(final.partnerPaise / 100, 4700 + 135);
  // A shorter trip never reduces the booked fare.
  assert.equal(T.finalizeFare({ pricing: q.pricing, totalKm: 250, endMs: IST('2026-10-20T20:00:00') }).fare.subtotal, 5400);
});

const roundTrip = (baseFare) => T.quoteRoundTrip({ config: cfg, tariffClass: 'sedan', tripType: 'Round Trip', routeKm: 200, durationMin: 300, pickupMs: PICK, endMs: IST('2026-10-21T20:00:00'), baseFare });

test('round trip: off is unchanged; on covers the first km of the whole trip, bata per day', () => {
  const plain = roundTrip(null);
  const on = roundTrip(B.baseFareFor(doc(), 'Round Trip', 'sedan'));
  const rate = plain.pricing.customerRatePaise, bata = plain.pricing.customerBataPaise * plain.pricing.days;
  const billable = plain.pricing.includedKm;
  assert.equal(on.pricing.includedKm, billable);
  assert.equal(on.pricing.packagePaise, 300000 + T.kmAmountPaise(billable - 200, rate) + bata);
  assert.equal(on.fare.baseFare, 3000);
  const l = on.fare;
  assert.equal(Math.round((l.baseFare + l.distanceFare + l.driverAllowance + l.minimumFareAdjustment) * 100), on.pricing.packagePaise);
  assert.equal(on.pricing.partner.basePaise, 250000 + T.kmAmountPaise(billable - 200, plain.pricing.partner.ratePaise) + plain.pricing.partner.bataPaise * plain.pricing.days);
});

test('airport: the base fare replaces the airport base amounts and the km they cover', () => {
  const rates = T.completeAirportRates(cfg, 'sedan') ?? { customerBase: 800, partnerBase: 600, includedKm: 20, extraKmRate: 18, partnerExtraKmRate: 15 };
  const input = { config: cfg, tariffClass: 'sedan', tripType: 'One Way', rates, routeKm: 40, durationMin: 60, pickupMs: PICK, endMs: null };
  const plain = T.quoteAirport(input);
  const q = T.quoteAirport({ ...input, baseFare: B.baseFareFor(doc(), 'Airport Taxi', 'sedan') });
  const extra = T.kmAmountPaise(15, T.paise(rates.extraKmRate));
  assert.equal(q.pricing.packagePaise, 90000 + extra);
  assert.equal(q.fare.baseFare, 900);
  assert.equal(q.pricing.partner.basePaise, 70000 + T.kmAmountPaise(15, T.paise(rates.partnerExtraKmRate)));
  assert.equal(q.pricing.includedKm, 40);
  assert.notEqual(q.pricing.packagePaise, plain.pricing.packagePaise);
});

test('multicity: base fare in the quote, the booking snapshot and trip-end billing', () => {
  const rates = { customerRate: 17, partnerRate: 13, customerBata: 400, partnerBata: 300, minKmPerDay: 250, extraKmRate: 20 };
  const endMs = IST('2026-10-21T18:00:00');
  const meta = { tariffVersion: 8, tariffClass: 'sedan', brand: 'nesam', pickupMs: PICK, endMs, durationMin: 600, gst: null };
  const base = { rates, totalKm: 420, days: 2, gstRate: 0.05 };
  for (const included of [false, true]) {
    const plain = T.quoteMulticity({ ...base, gstIncluded: included });
    const q = T.quoteMulticity({ ...base, gstIncluded: included, baseFare: B.baseFareFor(doc(), 'Multicity', 'sedan') });
    // billable 500 km (250 × 2): 3000 + 300 × 17 + 800 bata
    assert.equal(q.distancePaise, 300000 + 300 * 1700);
    assert.equal(q.packagePaise, q.distancePaise + 80000);
    assert.equal(q.partnerPaise, 250000 + 300 * 1300 + 60000);
    assert.notEqual(q.packagePaise, plain.packagePaise);
    const { fare, pricing } = multicityBookingAmounts(q, meta);
    assert.equal(fare.total * 100, q.totalPaise);
    assert.equal(Math.round((fare.baseFare + fare.distanceFare + fare.driverAllowance) * 100), q.taxablePaise);
    assert.ok(pricing.baseFare);
    const final = T.finalizeFare({ pricing, totalKm: 420, endMs });
    assert.equal(final.fare.total, fare.total);
    assert.equal(final.partnerPaise, q.partnerPaise);
  }
  // No base fare: the snapshot has none, and the distance line is the whole distance.
  const plain = T.quoteMulticity({ ...base, gstIncluded: false });
  const amounts = multicityBookingAmounts(plain, meta);
  assert.equal(amounts.pricing.baseFare, undefined);
  assert.equal(amounts.fare.baseFare, 0);
});
