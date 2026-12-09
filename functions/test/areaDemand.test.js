// The automatic high demand charge (every service) and the Driver app's busy areas.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const L = require('../lib/domain/localPricing');
const T = require('../lib/domain/tariff');
const { priceBooking } = require('../lib/quote');
const { mapCategory } = require('../lib/domain/pricing');
const { countable, busyAreasOf, countForDate, demandFields } = require('../lib/areaDemand');
const { districtPinsOf } = require('../lib/domain/pincodeLookup');
const { finalBillOf } = require('../lib/domain/finalBill');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');

const rule = { minimumFare: 150, baseFare: 100, includedKm: 3, extraPerKm: 20, freeWaitMins: 5, waitPerMin: 2 };
const partnerRule = { minimumFare: 120, baseFare: 80, includedKm: 3, extraPerKm: 15, freeWaitMins: 10, waitPerMin: 1 };
const row = { customerFare: 900, partnerPayout: 700, includedKm: 40, extraKmRate: 14, extraHourRate: 150 };
const fares = { district: { customer: { sedan: rule }, partner: { sedan: partnerRule }, rental: { sedan: { 4: row } } }, zones: {}, areas: {} };
const on = (patch = {}) => { const s = L.defaultSettings(); Object.assign(s.demand, { localEnabled: true, rentalEnabled: true, ...patch }); return s; };

const NOW = new Date('2026-11-25T12:00:00+05:30');
const place = (name, extra = {}) => ({ id: 'pin', name, address: `${name}, Theni, Tamil Nadu 625531`, lat: 10.01, lng: 77.47, type: 'other', pincode: '625531', ...extra });
const tariff = T.parseTariffConfig({ ...CONFIRMED_TARIFF_V2, version: 1, enabled: true });
const context = (settings, bookings) => ({ key: '33~theni', district: 'Theni', pin: '625531', brand: 'nesam', fares: { common: fares }, settings, version: 1, sameDistrict: true, toll: 0, ...(bookings === undefined ? {} : { demand: { bookings, at: NOW.getTime() } }) });
const ride = (settings, bookings, p = {}) => priceBooking({
  category: { ...mapCategory('sedan', { name: 'Sedan', seatingCapacity: 4 }) }, route: { distanceKm: 10, durationMin: 25 }, tripType: 'One Way', pickup: place('Allinagaram'), drop: place('Bus stand', { lat: 10.02 }),
  pickupAt: NOW, tripEndAt: null, tariff, adjustment: null, brand: 'nesam', localFare: context(settings, bookings), ...p,
});
const rental = (settings, bookings) => ride(settings, bookings, { tripType: 'Local Rental', rentalHours: 4, route: { distanceKm: 1, durationMin: 240 } });
const peakLine = (r) => r.breakup.lines.find((l) => l.key === 'peak');

test('it is off until the office switches it on', () => {
  assert.equal(L.defaultSettings().demand.localEnabled, false);
  assert.equal(L.parseSettings({}).demand.rentalEnabled, false);
  assert.equal(ride(L.defaultSettings(), 50).fare.total, ride(L.defaultSettings(), undefined).fare.total);
});

test('Local: the fare rises by the step reached and falls back when the bookings drop', () => {
  const normal = ride(on(), 4);
  assert.equal(normal.fare.subtotal, 240);
  assert.equal(peakLine(normal), undefined);
  const five = ride(on(), 5);
  assert.equal(five.fare.subtotal, 264);
  assert.equal(peakLine(five).label, 'High demand charge');
  assert.equal(peakLine(five).amount, 24);
  assert.equal(ride(on(), 10).fare.subtotal, 288);
  assert.equal(ride(on(), 2).fare.total, normal.fare.total);
});

test('Rental: the package rises the same way', () => {
  assert.equal(rental(on(), 4).fare.subtotal, 900);
  assert.equal(rental(on(), 5).fare.subtotal, 990);
  assert.equal(rental(on(), 5).pricing.partner.basePaise - rental(on(), 4).pricing.partner.basePaise, 9000);
});

test('the driver gets the part set on each step', () => {
  const base = (r) => r.pricing.partner.basePaise;
  const extraFor = (driverPercent) => {
    const s = on({ steps: [{ bookings: 5, percent: 10, driverPercent }] });
    return base(ride(s, 5)) - base(ride(s, 4));
  };
  assert.equal(extraFor(10), 2400);
  assert.equal(extraFor(8), 1920 - 20); // ₹19.20 is paid as whole rupees
  assert.equal(extraFor(5), 1200);
  assert.equal(extraFor(0), 0);
  // The customer pays the same whatever the driver's part is.
  assert.equal(ride(on({ steps: [{ bookings: 5, percent: 10, driverPercent: 0 }] }), 5).fare.subtotal, 264);
  // A saved step without a driver's part gives the driver all of it.
  assert.equal(L.parseDemand({ steps: [{ bookings: 5, percent: 10 }] }).steps[0].driverPercent, 10);
});

test('never above the cap, and never on a trip booked for later', () => {
  assert.equal(rental(on({ maxCap: 40 }), 10).fare.subtotal, 940);
  const later = new Date(NOW.getTime() + 61 * 60000);
  assert.equal(ride(on(), 10, { pickupAt: later }).fare.subtotal, 240);
  assert.equal(ride(on(), 10, { pickupAt: new Date(NOW.getTime() + 59 * 60000) }).fare.subtotal, 288);
});

test('settings that make no sense are refused', () => {
  const problem = (patch) => L.settingsProblem(on(patch));
  assert.equal(problem({}), '');
  assert.match(problem({ windowMins: 5 }), /10 to 180/);
  const step = (bookings, percent, driverPercent = percent) => ({ bookings, percent, driverPercent });
  assert.match(problem({ steps: [step(1, 10)] }), /at least 2 bookings/);
  assert.match(problem({ steps: [step(5, 80)] }), /1 to 50%/);
  assert.match(problem({ steps: [step(5, 10, 12)] }), /driver cannot get more/);
  assert.match(problem({ steps: [step(10, 20), step(5, 30)] }), /more bookings/);
  assert.match(problem({ maxCap: 0 }), /most extra/);
});

test('one customer counts once per area; cancelled bookings do not count', () => {
  const b = (id, data) => ({ id, data: { pickupPin: '625531', status: 'Pending', pickupLat: 10.011, pickupLng: 77.471, pickupAreaName: 'Allinagaram', ...data } });
  const rows = countable([b('1', { customerId: 'a' }), b('2', { customerId: 'a' }), b('3', { customerId: 'b' }), b('4', { customerId: 'c', status: 'Cancelled' }), b('5', { customerId: 'd', pickupPin: undefined })]);
  assert.equal(rows.length, 2);
  assert.deepEqual(busyAreasOf(rows, 5), [{ pin: '625531', name: 'Allinagaram', lat: 10.01, lng: 77.47, bookings: 2, level: 'busy' }]);
  assert.deepEqual(busyAreasOf(rows.slice(0, 1), 5), []);
});

test('a booking keeps the PIN code and a locality, never the street address', () => {
  const local = { pin: '625531', district: 'Theni', sameDistrict: true };
  assert.deepEqual(demandFields('12 North Street, Allinagaram, Theni, Tamil Nadu 625531', local), { pickupPin: '625531', pickupAreaName: 'Allinagaram' });
  assert.deepEqual(demandFields('12 North Street, Theni, Tamil Nadu', local), { pickupPin: '625531', pickupAreaName: 'Theni' });
  assert.deepEqual(demandFields('x', { ...local, sameDistrict: false }), {});
  assert.deepEqual(demandFields('x', null), {});
  assert.deepEqual(demandFields('x', null, '600001'), { pickupPin: '600001' });
});

// ── One Way, Round Trip, Multicity, Airport ─────────────────────────────────

const outRule = (patch = {}) => ({ ...L.defaultTripDemand(), enabled: true, steps: [{ bookings: 5, percent: 10, driverPercent: 8 }], maxCap: 5000, ...patch });
const demandOf = (bookings, patch) => ({ rule: outRule(patch), bookings, at: NOW.getTime(), pin: '625531' });
const far = (p = {}) => priceBooking({
  category: { ...mapCategory('sedan', { name: 'Sedan', seatingCapacity: 4 }) }, route: { distanceKm: 200, durationMin: 240 }, tripType: 'One Way',
  pickup: place('Theni'), drop: place('Chennai', { lat: 13.08, lng: 80.27, pincode: '600001' }), pickupAt: NOW, tripEndAt: null, tariff, adjustment: null, brand: 'nesam', ...p,
});
const roundTrip = (p = {}) => far({ tripType: 'Round Trip', tripEndAt: new Date(NOW.getTime() + 10 * 3600000), ...p });

for (const [name, trip] of [['One Way', far], ['Round Trip', roundTrip]]) {
  test(`${name}: the fare rises while the pickup area is busy, and the lines still add up`, () => {
    const normal = trip();
    const busy = trip({ tripDemand: demandOf(5) });
    assert.equal(trip({ tripDemand: demandOf(4) }).fare.total, normal.fare.total);
    const included = normal.fare.gstDetails?.mode === 'included';
    const extra = Math.round((included ? normal.fare.total : normal.fare.subtotal) * 0.1);
    assert.ok(extra > 0);
    // The customer pays 10% more.
    assert.ok(Math.abs(busy.fare.total - normal.fare.total * 1.1) < 1);
    assert.ok(Math.abs(busy.fare.total - busy.fare.taxableAmount - busy.fare.gst) < 0.02);
    assert.equal(busy.breakup.packageTotal, busy.fare.total);
    assert.equal(busy.breakup.lines.find((l) => l.key === 'peak').label, 'High demand charge');
    assert.equal(busy.pricing.partner.basePaise - normal.pricing.partner.basePaise, Math.round(extra * 0.8) * 100);
  });
}

test('the charge booked with the trip stays on the final bill', () => {
  const normal = far(), busy = far({ tripDemand: demandOf(5) });
  const end = { totalKm: busy.pricing.quotedKm + 20, endMs: NOW.getTime() + 5 * 3600000 };
  const a = T.finalizeFare({ pricing: normal.pricing, ...end }), b = T.finalizeFare({ pricing: busy.pricing, ...end });
  assert.equal(b.fare.demandCharge, busy.pricing.demand.amount);
  assert.ok(Math.abs(b.fare.subtotal - a.fare.subtotal - busy.pricing.demand.amount) < 0.02);
  assert.equal(b.partnerPaise - a.partnerPaise, busy.pricing.partner.demandPaise);
  const bill = finalBillOf(b.fare, b.fare.total, { km: 20, amount: b.extraKmPaise / 100 });
  assert.equal(bill.lines.find((l) => l.key === 'peak').label, 'High demand charge');
});

test('only a pickup within the set hours, and never above the cap', () => {
  const normal = far();
  const tomorrow = new Date(NOW.getTime() + 25 * 3600000);
  assert.equal(far({ pickupAt: tomorrow, tripDemand: demandOf(9) }).pricing.demand, undefined);
  assert.ok(far({ pickupAt: tomorrow, tripDemand: demandOf(9, { withinHours: 48 }) }).pricing.demand);
  const capped = far({ tripDemand: demandOf(9, { maxCap: 100 }) });
  assert.equal(capped.pricing.demand.grossAmount ?? capped.pricing.demand.amount, 100);
});

test('each service and brand has its own rule; all brands is the fallback; off until saved', () => {
  const rules = L.parseTripDemand({ rules: { common: { 'One Way': outRule() }, nesam: { 'Airport Taxi': outRule({ maxCap: 50 }) }, x: { Local: outRule() } } });
  assert.equal(L.tripDemandRuleOf(rules, 'nesam', 'One Way').enabled, true);
  assert.equal(L.tripDemandRuleOf(rules, 'nesam', 'Airport Taxi').maxCap, 50);
  assert.equal(L.tripDemandRuleOf(rules, 'people_taxi', 'Airport Taxi').enabled, false);
  assert.equal(L.tripDemandRuleOf(rules, 'nesam', 'Multicity').enabled, false);
  assert.equal(rules.x, undefined);
  assert.equal(L.tripDemandProblem(outRule()), '');
  assert.match(L.tripDemandProblem(outRule({ withinHours: 0 })), /1 to 168 hours/);
});

// ── Travel date (advance bookings) ──────────────────────────────────────────

const days = (n) => new Date(NOW.getTime() + n * 86400000);
const dateRule = (patch = {}) => outRule({ enabled: false, ...patch, date: { enabled: true, withinDays: 7, steps: [{ bookings: 10, percent: 10, driverPercent: 10 }, { bookings: 20, percent: 20, driverPercent: 20 }] } });
const seen = (dateBookings, rule = dateRule(), bookings = 0) => ({ rule, bookings, dateBookings, at: NOW.getTime(), pin: '625531' });

test('travel date: a busy date costs more, other dates do not', () => {
  const trip = (dateBookings) => far({ pickupAt: days(5), tripDemand: seen(dateBookings) });
  const normal = far({ pickupAt: days(5) });
  assert.equal(trip(9).fare.total, normal.fare.total);
  assert.ok(Math.abs(trip(10).fare.total - normal.fare.total * 1.1) < 1);
  assert.ok(Math.abs(trip(20).fare.total - normal.fare.total * 1.2) < 1);
  assert.equal(trip(10).pricing.demand.byDate, true);
  assert.equal(trip(10).breakup.lines.find((l) => l.key === 'peak').detail, 'Many bookings for your travel date');
});

test('travel date: booked early enough pays no extra', () => {
  assert.ok(far({ pickupAt: days(7), tripDemand: seen(30) }).pricing.demand);
  assert.equal(far({ pickupAt: days(8), tripDemand: seen(30) }).pricing.demand, undefined);
});

test('last-minute and travel date together: only the higher one is charged', () => {
  const both = dateRule({ enabled: true, steps: [{ bookings: 5, percent: 15, driverPercent: 15 }] });
  const normal = far();
  const price = (bookings, dateBookings) => far({ tripDemand: seen(dateBookings, both, bookings) });
  assert.ok(Math.abs(price(5, 10).fare.total - normal.fare.total * 1.15) < 1);
  assert.equal(price(5, 10).pricing.demand.byDate, undefined);
  assert.ok(Math.abs(price(5, 20).fare.total - normal.fare.total * 1.2) < 1);
  assert.equal(price(5, 20).pricing.demand.byDate, true);
});

test('travel date counts advance bookings of the district once per customer, never local rides', () => {
  const b = (id, data) => ({ id, data: { pickupPin: '625531', status: 'Pending', tripType: 'One Way', customerId: id, ...data } });
  const pins = districtPinsOf('625531');
  assert.ok(pins.has('625534') && pins.size > 10);
  assert.equal(countForDate([
    b('a'), b('b', { pickupPin: '625534', tripType: 'Round Trip' }), b('c', { pickupPin: undefined, pickupAddress: 'North St, Cumbum, Tamil Nadu 625516' }),
    b('d', { customerId: 'a' }), b('e', { status: 'Cancelled' }), b('f', { tripType: 'Local Rental' }), b('g', { autoReleaseEligible: true }), b('h', { pickupPin: '600001' }),
  ], pins), 3);
});

test('travel date settings are checked, and off until saved', () => {
  assert.equal(L.parseTripDemand({ rules: { nesam: { 'One Way': { enabled: true } } } }).nesam['One Way'].date.enabled, false);
  assert.equal(L.tripDemandProblem(dateRule()), '');
  assert.match(L.tripDemandProblem({ ...dateRule(), date: { ...dateRule().date, withinDays: 0 } }), /1 to 365 days/);
  assert.equal(L.daysAhead(Date.parse('2026-11-25T23:50:00+05:30'), Date.parse('2026-11-26T00:10:00+05:30')), 1);
});
