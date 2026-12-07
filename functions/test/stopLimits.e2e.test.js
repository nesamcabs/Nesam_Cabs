// Stops on a trip, end to end on the emulators (demo project only): the usual 3 a day, a longer Round Trip, a One Way trip
// through a stop, and the office changing the numbers on Rules & Limits (which the customer websites read without signing in).
const test = require('node:test');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, call, inHours, place, rid, booking } = H;

const U = { admin: 'stAdmin', cust: 'stCustomer' };
let routing;
const pickup = place('Theni', 10.0104, 77.4768);
const drop = place('Chennai', 13.0827, 80.2707);
const towns = [place('Madurai', 9.9252, 78.1198), place('Trichy', 10.7905, 78.7047), place('Villupuram', 11.9401, 79.4861), place('Salem', 11.6643, 78.146)];

const quote = (tripType, count, over = {}) => call(U.cust, 'quoteBooking', { brand: 'nesam', tripType, pickup, drop, stops: towns.slice(0, count), categoryId: 'st-sedan', scheduledAt: inHours(6), ...over });
const ok = async (promise) => { const r = await promise; assert.equal(r.ok, true, JSON.stringify(r)); return r; };
const refused = async (promise, pattern) => { const r = await promise; assert.equal(r.ok, false, JSON.stringify(r.data)); assert.match(r.message, pattern); };

test.before(async () => {
  routing = await H.startRoutingStub(8765, 80, 90);
  await db.doc('settings/operations').delete();
  await db.doc(`admins/${U.admin}`).set({ role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office', permissions: ['operations', 'finance', 'system'] });
  await db.doc(`customers/${U.cust}`).set({ status: 'Approved', name: 'Stop Customer', phone: '+919876500022', email: 'stop@example.com', walletBalance: 0 });
  await db.doc('settings/config').set({ smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false });
  await db.doc('vehicle_categories/st-sedan').set({ name: 'Sedan', status: 'Active', code: 'sedan', tariffClass: 'sedan', dutyClass: 'sedan', seatingCapacity: 4, seats: 4, displayOrder: 1, fare: { baseFare: 70, baseKm: 2, perKmRate: 16, perMinuteRate: 1.75, minimumFare: 100, nightAllowance: 50, outstationDriverBattaPerDay: 400, outstationPerKmRate: 13 } });
  await ok(call(U.admin, 'saveTariffConfig', { ...CONFIRMED_TARIFF_V2, enabled: true, reason: 'Stop limits fixture' }));
});
test.after(async () => {
  await db.doc('settings/operations').delete();
  await db.doc('public_content/booking_stops').delete();
  if (routing) await new Promise((r) => routing.close(r));
});

test('a One Way trip takes stops, is priced on the road through them and keeps them on the booking', async () => {
  const direct = await ok(quote('One Way', 0));
  const via = await ok(quote('One Way', 2));
  const fareOf = (r) => r.data.quotes.find((q) => q.categoryId === 'st-sedan').fare.total;
  assert.ok(fareOf(via) > fareOf(direct), `${fareOf(via)} vs ${fareOf(direct)}`);

  const base = { requestId: rid('st'), pickup, drop, stops: towns.slice(0, 2), categoryId: 'st-sedan', tripType: 'One Way', paymentMethod: 'Cash', scheduledAt: inHours(6), termsAccepted: true, expectedFare: fareOf(via), notes: '', couponCode: '' };
  await ok(call(U.cust, 'createBooking', base));
  const b = await booking(base.requestId);
  assert.deepEqual(b.stops.map((s) => s.name), ['Madurai', 'Trichy']);
  await refused(call(U.cust, 'createBooking', { ...base, requestId: rid('st'), stops: towns }), /no more than 3 stops/i);
});

test('3 stops a day: One Way, Multicity and a 1-day Round Trip refuse a 4th; a 2-day Round Trip takes it', async () => {
  await ok(quote('One Way', 3));
  await refused(quote('One Way', 4), /no more than 3 stops/i);
  await ok(quote('Multicity', 3, { tripEndAt: inHours(6) }));
  await refused(quote('Multicity', 4, { tripEndAt: inHours(6) }), /no more than 3 stops/i);
  await refused(quote('Round Trip', 4, { tripEndAt: inHours(6) }), /no more than 3 stops/i);
  await ok(quote('Round Trip', 4, { tripEndAt: inHours(30) }));
  await refused(quote('Airport Taxi', 1), /cannot be added/i);
});

test('the office changes the numbers; the websites can read them signed out', async () => {
  const { PARTNER_RULE_LIMITS } = require('../lib/domain/partnerRules');
  const usual = Object.fromEntries(Object.entries(PARTNER_RULE_LIMITS).map(([k, l]) => [k, l.def]));
  await ok(call(U.admin, 'savePartnerRules', { rules: { ...usual, stopsPerDayOneWay: 0, stopsPerDayMulticity: 1 }, expectedVersion: 0 }));
  await refused(quote('One Way', 1), /cannot be added/i);
  await ok(quote('One Way', 0));
  await refused(quote('Multicity', 2, { tripEndAt: inHours(6) }), /no more than 1 stop /i);

  const r = await fetch(`${H.FS}/public_content/booking_stops`);
  assert.equal(r.status, 200);
  const f = (await r.json()).fields;
  assert.deepEqual([f.oneWay.integerValue, f.roundTrip.integerValue, f.multicity.integerValue], ['0', '3', '1']);
});
