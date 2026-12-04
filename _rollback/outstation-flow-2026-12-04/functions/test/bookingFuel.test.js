// Only the fuel the customer or the office chose is saved on a booking (Diesel as well as CNG); nothing chosen stays without
// one. The choice changes nothing the customer or the partner is paid. Real createAdminBooking and createBooking over the
// in-memory database (test/support/memoryDb.js) with local route stubs; Firestore rules and the emulator are not exercised here.
// Run: npm run build && node --test test/bookingFuel.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const ROUTE_PORT = 8791;
process.env.ROUTING_URL = `http://127.0.0.1:${ROUTE_PORT}`;
process.env.GOOGLE_MAPS_API_KEY = '';
process.env.GOOGLE_MAPS_SERVER_KEY = '';
const { install } = require('./support/memoryDb');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');
const { bookedFuelOf, convertedFuelOf } = require('../lib/domain/fuel');
const { createAdminBooking } = require('../lib/adminBookings');
const { createBooking } = require('../lib/commerce');
const { quoteBooking } = require('../lib/quote');
const { gstSignature } = require('../lib/domain/gst');
const { gstinCheckDigit } = require('../lib/domain/gstin');

let routing;
test.before(async () => {
  routing = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ code: 'Ok', routes: [{ distance: 80000, duration: 5400, geometry: { type: 'LineString', coordinates: [] } }] }));
  });
  await new Promise((resolve) => routing.listen(ROUTE_PORT, '127.0.0.1', resolve));
});
test.after(async () => { await new Promise((resolve) => routing.close(resolve)); });

test('only a chosen fuel is recorded; nothing chosen is never read as Diesel', () => {
  assert.equal(bookedFuelOf('cng', 'Sedan'), 'cng');
  assert.equal(bookedFuelOf('diesel', 'Hatchback'), 'diesel');
  for (const none of [undefined, null, '', 'petrol', false, true]) assert.equal(bookedFuelOf(none, 'Sedan'), undefined, String(none));
  assert.equal(bookedFuelOf(undefined, 'CNG Cabs'), undefined, 'never guessed from the vehicle class name');
  assert.equal(bookedFuelOf('diesel', 'Auto'), undefined);
  assert.equal(bookedFuelOf('diesel', 'Bike'), undefined);
});

test('a converted enquiry keeps the fuel that was recorded, and invents none', () => {
  assert.equal(convertedFuelOf({ fuelType: 'cng' }, {}, 'SUV'), 'cng');
  assert.equal(convertedFuelOf({ fuelType: 'cng' }, { fuelType: 'diesel' }, 'SUV'), 'cng', 'the tour was sold on the CNG card');
  assert.equal(convertedFuelOf({}, { fuelType: 'diesel' }, 'SUV'), 'diesel');
  assert.equal(convertedFuelOf({}, { deskTrip: { fuel: 'diesel' } }, 'SUV'), 'diesel', 'chosen on the Quick Fare desk');
  assert.equal(convertedFuelOf({}, { deskTrip: { fuel: null } }, 'SUV'), undefined);
  assert.equal(convertedFuelOf({}, {}, 'SUV'), undefined);
});

const TARIFF = JSON.parse(JSON.stringify(CONFIRMED_TARIFF_V2));
TARIFF.oneWay.classes.suv.cng = { customerRate: 16, customerBata: 400, partnerRate: 14, partnerBata: 300 };
const place = (name, lat, lng) => ({ name, address: `${name}, Tamil Nadu`, lat, lng, type: 'other', source: 'search' });
const request = (data) => ({ auth: { uid: 'admin1', token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
const body = (id, extra) => {
  const pickup = place('Theni', 10.0104, 77.4768), drop = place('Madurai', 9.9195, 78.1193);
  return { pickup, drop, pickupPoint: pickup, dropPoint: drop, tripType: 'One Way', scheduledAt: new Date(Date.now() + 5 * 3600000).toISOString(), categoryId: 'cng-suv', customerName: 'Fuel Rider', customerPhone: '+919000000002', paymentMethod: 'Cash', termsAccepted: true, brand: 'nesam', requestId: id, ...extra };
};

test('office: explicit CNG and explicit Diesel are saved, no choice stays unspecified; the quote and payout are what they were', async (t) => {
  const db = install(t, {
    'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'settings/config': { smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': {},
    'business_config/commission': { base: 'taxable', global: { rate: 10 }, version: 1 },
    'business_config/tariff_v2': { ...TARIFF, version: 1, enabled: true },
    'vehicle_categories/cng-suv': { name: 'SUV', status: 'Active', tariffClass: 'suv', seatingCapacity: 6, cngEnabled: true },
  });
  t.mock.method(console, 'warn', () => {});
  const results = {};
  for (const [key, extra] of [['cng', { fuelType: 'cng' }], ['diesel', { fuelType: 'diesel' }], ['none', {}]]) {
    const quoted = await createAdminBooking.run(request(body(`fuel_quote_${key}_000001`, { ...extra, quoteOnly: true })));
    const created = await createAdminBooking.run(request(body(`fuel_book_${key}_000001`, { ...extra, expectedFare: quoted.quote.total })));
    const saved = db.get(`bookings/${created.id}`);
    assert.equal(saved.fuelType, key === 'none' ? undefined : key);
    assert.equal(saved.fare, quoted.quote.total);
    assert.equal(saved.fareBreakdown.total, quoted.quote.total);
    results[key] = { saved, quoted, partner: db.get(`booking_pricing_private/${created.id}`) };
  }
  assert.ok(results.cng.saved.fare < results.diesel.saved.fare, 'each is still priced on its own card');
  assert.equal(results.diesel.saved.pricing.fuelType, undefined, 'the saved tariff snapshot is unchanged');
  // Saying "Diesel" and saying nothing are the same price and the same partner payout.
  assert.equal(results.diesel.quoted.quote.total, results.none.quoted.quote.total);
  assert.deepEqual(results.diesel.saved.pricing, results.none.saved.pricing);
  assert.ok(results.diesel.partner?.partner, 'the partner side is stored privately');
  assert.deepEqual(results.diesel.partner.partner, results.none.partner.partner);
});

// Customer web and the customer app send the same createBooking request (user/app/src/services/rideService.ts); they differ
// only in the booking source they name.
for (const [client, source] of [['customer web', { brand: 'nesam', bookingSource: 'nesam', source: 'nesam' }], ['customer app', {}]]) {
  test(`${client}: explicit CNG and explicit Diesel are saved, no choice stays unspecified, and the fare is the quoted one`, async (t) => {
    process.env.GOOGLE_MAPS_SERVER_API_KEY = 'test-key';
    t.after(() => { delete process.env.GOOGLE_MAPS_SERVER_API_KEY; });
    t.mock.method(global, 'fetch', async (url) => {
      const u = String(url);
      if (u.includes('/geocode/')) return new Response(JSON.stringify({ status: 'OK', results: [{ address_components: [{ long_name: 'Tamil Nadu', types: ['administrative_area_level_1'] }] }] }));
      return new Response(JSON.stringify({ code: 'Ok', routes: [{ distance: 80000, distanceMeters: 80000, duration: u.includes('googleapis') ? '5400s' : 5400 }] }));
    });
    t.mock.method(console, 'warn', () => {});
    const gstin = `33ABCDE1234F1Z${gstinCheckDigit('33ABCDE1234F1Z')}`;
    const db = install(t, {
      'settings/config': { companyName: 'Nesam Cabs', gst: gstin, address: 'Theni, Tamil Nadu', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
      'settings/tax_policy': { approved: true, reference: 'Sample approval' },
      'business_config/tariff_v2': { ...TARIFF, version: 1, enabled: true },
      'vehicle_categories/cng-suv': { name: 'SUV', status: 'Active', tariffClass: 'suv', seatingCapacity: 6, cngEnabled: true, displayOrder: 1 },
      'services/svc_one_way_taxi': { name: 'One Way Taxi', serviceType: 'One Way Taxi', status: 'Active', onlineBookingEnabled: true, displayOrder: 1 },
      'customers/rider': { name: 'Test Rider', phone: '+919800000001', status: 'Approved' },
    });
    const rider = (data) => ({ auth: { uid: 'rider', token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
    const pickup = place('Theni', 10.0104, 77.4768), drop = place('Madurai', 9.9195, 78.1193);
    const at = new Date(Date.now() + 8 * 3600000).toISOString();
    const quote = await quoteBooking.run(rider({ tripType: 'One Way', ...source, pickup, drop, scheduledAt: at }));
    const entry = quote.quotes.find((x) => x.ok);
    assert.ok(entry?.cng, JSON.stringify(quote.quotes));
    for (const [key, extra, fare] of [['cng', { fuelType: 'cng' }, entry.cng.fare], ['diesel', { fuelType: 'diesel' }, entry.fare], ['none', {}, entry.fare]]) {
      const made = await createBooking.run(rider({
        requestId: `req_${key}_aaaaaaaaaaaaaaaa`, tripType: 'One Way', ...source, categoryId: 'cng-suv', pickup, drop, scheduledAt: at,
        expectedFare: fare.total, expectedGst: gstSignature(fare), paymentMethod: 'Cash', termsAccepted: true, couponCode: '', notes: '', ...extra,
      }));
      const saved = db.get(`bookings/${made.id}`);
      assert.equal(saved.fuelType, key === 'none' ? undefined : key, key);
      assert.equal(saved.fare, fare.total, key);
    }
    const partner = (key) => db.get(`booking_pricing_private/req_${key}_aaaaaaaaaaaaaaaa`).partner;
    assert.ok(partner('diesel'), 'the partner side is stored privately');
    assert.deepEqual(partner('diesel'), partner('none'), 'the same partner payout whether or not Diesel was said');
  });
}
