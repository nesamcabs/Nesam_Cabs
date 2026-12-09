// The automatic high demand charge (Local and Rental) and the Driver app's busy areas.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const L = require('../lib/domain/localPricing');
const T = require('../lib/domain/tariff');
const { priceBooking } = require('../lib/quote');
const { mapCategory } = require('../lib/domain/pricing');
const { countable, busyAreasOf, demandFields } = require('../lib/areaDemand');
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

test('the partner gets their share of the extra', () => {
  const base = (r) => r.pricing.partner.basePaise;
  assert.equal(base(ride(on(), 5)) - base(ride(on(), 4)), 2400);
  assert.equal(base(ride(on({ partnerShare: 50 }), 5)) - base(ride(on({ partnerShare: 50 }), 4)), 1200);
  assert.equal(base(ride(on({ partnerShare: 0 }), 5)), base(ride(on({ partnerShare: 0 }), 4)));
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
  assert.match(problem({ steps: [{ bookings: 1, percent: 10 }] }), /at least 2 bookings/);
  assert.match(problem({ steps: [{ bookings: 5, percent: 80 }] }), /1 to 50%/);
  assert.match(problem({ steps: [{ bookings: 10, percent: 20 }, { bookings: 5, percent: 30 }] }), /more bookings/);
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
});
