// A customer's local booking must reach the drivers by itself: the real createBooking over the in-memory database, set up as
// the admin panel leaves it (the services carry the admin's names; the minimum notice is the default 30 minutes). Routing and
// Google calls are answered locally; this is not the Firebase emulator, so security rules are not exercised here.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';

const { install } = require('./support/memoryDb');
const { quoteBooking } = require('../lib/quote');
const { createBooking } = require('../lib/commerce');
const { claimMarketplaceDuty } = require('../lib/claims');
const { recordGatewayReceipt } = require('../lib/payments');
const { gstSignature } = require('../lib/domain/gst');
const { gstinCheckDigit } = require('../lib/domain/gstin');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');

const GSTIN = `33ABCDE1234F1Z${gstinCheckDigit('33ABCDE1234F1Z')}`;
const PICKUP = { id: 'pin', type: 'other', name: 'Old Bus Stand', address: 'Old Bus Stand, Theni, Tamil Nadu', lat: 10.0104, lng: 77.4768 };
const DROP = { id: 'pin', type: 'other', name: 'Periyakulam Road', address: 'Periyakulam Road, Theni, Tamil Nadu', lat: 10.0404, lng: 77.4968 };
const MADURAI = { id: 'pin', type: 'other', name: 'Periyar Bus Stand', address: 'Periyar, Madurai, Tamil Nadu', lat: 9.9195, lng: 78.1193 };
const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
/** "Ride now" with the default 30 minutes' notice: the next 5-minute mark after now + 31 minutes. */
const rideNow = () => new Date(Math.ceil((Date.now() + 31 * 60000) / 300000) * 300000).toISOString();

function world(t, { km = 8, operations } = {}) {
  process.env.GOOGLE_MAPS_SERVER_API_KEY = 'test-key';
  t.after(() => { delete process.env.GOOGLE_MAPS_SERVER_API_KEY; });
  t.mock.method(global, 'fetch', async (url) => {
    const u = String(url);
    if (u.includes('/geocode/')) return new Response(JSON.stringify({ status: 'OK', results: [{ address_components: [{ long_name: 'Tamil Nadu', types: ['administrative_area_level_1'] }] }] }));
    return new Response(JSON.stringify({ code: 'Ok', routes: [{ distance: km * 1000, distanceMeters: km * 1000, duration: u.includes('googleapis') ? '1200s' : 1200 }] }));
  });
  return install(t, {
    'settings/config': { companyName: 'Nesam Cabs', gst: GSTIN, address: 'Theni, Tamil Nadu', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/tax_policy': { approved: true, reference: 'Sample approval' },
    ...(operations ? { 'settings/operations': operations } : {}),
    // The office's local rate around Theni (a city-drop zone): without one a local trip cannot be booked at all.
    'business_config/tariff_v2': { ...CONFIRMED_TARIFF_V2, cityDrop: { ...CONFIRMED_TARIFF_V2.cityDrop, zones: [{ id: 'theni', name: 'Theni', lat: 10.02, lng: 77.49, radiusKm: 15 }] }, version: 1, enabled: true },
    'vehicle_categories/sedan': { name: 'Sedan', tariffClass: 'sedan', seatingCapacity: 4, status: 'Active', displayOrder: 1 },
    // The admin panel's default services (admin/src/services/serviceMasterService.ts).
    'services/svc_one_way_taxi': { name: 'One Way Taxi', serviceType: 'One Way Taxi', status: 'Active', onlineBookingEnabled: true, displayOrder: 1 },
    'services/svc_local_rental': { name: 'Local Rental', serviceType: 'Local Rental', status: 'Active', onlineBookingEnabled: true, displayOrder: 4 },
    'services/svc_local_pickup_drop': { name: 'Pickup & Drop', serviceType: 'Local Pickup & Drop', status: 'Active', onlineBookingEnabled: true, displayOrder: 6 },
    'customers/rider': { name: 'Test Rider', phone: '+919800000001', status: 'Approved' },
  });
}

async function book(t, options = {}, { at = rideNow(), id = 'req_localaaaaaaaaaaaaa', drop = DROP, patch = {} } = {}) {
  const db = world(t, options);
  const quote = await quoteBooking.run(request('rider', { tripType: 'One Way', brand: 'nesam', pickup: PICKUP, drop, scheduledAt: at }));
  const q = quote.quotes.find((x) => x.ok);
  assert.ok(q, JSON.stringify(quote.quotes));
  const made = await createBooking.run(request('rider', {
    requestId: id, tripType: 'One Way', brand: 'nesam', bookingSource: 'nesam', categoryId: 'sedan', pickup: PICKUP, drop, scheduledAt: at,
    expectedFare: q.fare.total, expectedGst: gstSignature(q.fare), paymentMethod: 'Cash', termsAccepted: true, couponCode: '', notes: '', ...patch,
  }));
  return { db, made, booking: db.get(`bookings/${made.id}`), offer: db.get(`marketplace_trips/${made.id}`) };
}

test('a "Ride now" local booking is open to drivers as soon as it is made', async (t) => {
  const { booking, offer } = await book(t);
  assert.equal(booking.service, 'Pickup & Drop', 'the admin’s own service name is stored');
  assert.equal(booking.status, 'Approved');
  assert.ok(offer, 'a marketplace duty was published');
  assert.deepEqual([offer.status, offer.tripType, offer.service, offer.mode], ['Open', 'One Way', 'Pickup & Drop', 'accept_offer']);
  assert.ok(offer.offeredPayout > 0);
  assert.equal(offer.vehicleCategory, 'Sedan');
});

test('a local booking for later in the day is open to drivers at once too (they may take it from Bookings)', async (t) => {
  const { offer } = await book(t, {}, { at: new Date(Date.now() + 5 * 3600000).toISOString() });
  assert.equal(offer?.status, 'Open');
});

test('a long drop is not released: the office reviews it', async (t) => {
  const { booking, offer } = await book(t, { km: 140 }, { drop: MADURAI, id: 'req_longaaaaaaaaaaaaaa' });
  assert.equal(booking.status, 'Pending');
  assert.equal(offer, undefined);
});

const DRIVER = 'owner1';
/** An approved owner-driver with an approved Sedan attached, on duty. */
const seedDriver = (db) => {
  db.store.set(`drivers/${DRIVER}`, { status: 'Approved', name: 'Owner Driver', phone: '+919800000002', vendorId: '', vehicleType: 'Sedan', presenceStatus: 'Online', assignedVehicleId: 'veh1', licenseExpiry: '2030-01-01' });
  db.store.set('vehicles/veh1', { vendorId: '', assignedDriverId: DRIVER, vehicleNumber: 'TN60AB1234', category: 'Sedan', vehicleClass: 'sedan', seatingCapacity: 4, docStatus: 'Approved', status: 'Active', insuranceExpiry: '2030-01-01', fitnessExpiry: '2030-01-01', permitExpiry: '2030-01-01', pucExpiry: '2030-01-01', rcExpiry: '2030-01-01' });
};

test('the on-duty owner driver accepts the released duty and the booking is theirs', async (t) => {
  const { db, made } = await book(t);
  seedDriver(db);
  await claimMarketplaceDuty.run(request(DRIVER, { bookingId: made.id }));
  const b = db.get(`bookings/${made.id}`);
  assert.deepEqual([b.status, b.assignedDriverId, b.assignedVendorId ?? '', db.get(`marketplace_trips/${made.id}`).status], ['Assigned', DRIVER, '', 'Assigned']);
});

test('"Pay online" waits for the payment, then the drivers get it', async (t) => {
  const { db, made, booking, offer } = await book(t, {}, { patch: { awaitPayment: true } });
  assert.equal(booking.awaitingOnlinePayment, true);
  assert.equal(offer, undefined, 'not offered before it is paid');
  await recordGatewayReceipt({ bookingId: made.id, paymentId: 'pay_test1', orderId: 'order_test1', amountPaise: Math.round(booking.fare * 100), method: 'upi', source: 'checkout' });
  assert.equal(db.get(`marketplace_trips/${made.id}`)?.status, 'Open');
});

test('an Hourly Rental is released to drivers when booked', async (t) => {
  const db = world(t);
  // The office's 4-hour package for a Sedan.
  const tariff = db.get('business_config/tariff_v2');
  const pack = { customerFare: 1550, partnerPayout: 1000, includedKm: 40, extraKmRate: 25, extraHourRate: 250 };
  db.store.set('business_config/tariff_v2', { ...tariff, brandOverrides: { common: { 'Local Rental': { sedan: { rentalPackages: { 4: pack } } } } } });
  const at = rideNow();
  const trip = { tripType: 'Local Rental', brand: 'nesam', rentalHours: 4, pickup: PICKUP, drop: DROP, scheduledAt: at };
  const quote = await quoteBooking.run(request('rider', trip));
  const q = quote.quotes.find((x) => x.ok);
  assert.ok(q, JSON.stringify(quote.quotes));
  const made = await createBooking.run(request('rider', { ...trip, requestId: 'req_rentalaaaaaaaaaaaa', bookingSource: 'nesam', categoryId: 'sedan', expectedFare: q.fare.total, expectedGst: gstSignature(q.fare), paymentMethod: 'Cash', termsAccepted: true, couponCode: '', notes: '' }));
  const offer = db.get(`marketplace_trips/${made.id}`);
  assert.deepEqual([offer?.status, offer?.tripType, offer?.localDuty], ['Open', 'Local Rental', true]);
});

test('the customer pays exactly the district local rate and km the office set, never the One Way minimum', async (t) => {
  const db = world(t);
  // As Service & Fare Settings → Pickup & Drop saves it for Theni (nesam brand).
  db.store.set('business_config/local_fare_index', { districts: { '33~theni': { state: '33', district: 'Theni', brands: ['nesam'] } } });
  db.store.set('business_config/local_fares_33~theni_nesam', { version: 1, district: { customer: { sedan: { minimumFare: 150, baseFare: 100, includedKm: 3, extraPerKm: 20, freeWaitMins: 5, waitPerMin: 2 } }, partner: { sedan: { minimumFare: 120, baseFare: 80, includedKm: 3, extraPerKm: 15, freeWaitMins: 10, waitPerMin: 1 } } }, zones: {}, areas: {} });
  const theni = (p) => ({ ...p, address: `${p.name}, Theni, Tamil Nadu 625531`, pincode: '625531' });
  const res = await quoteBooking.run(request('rider', { tripType: 'One Way', brand: 'nesam', pickup: theni(PICKUP), drop: theni(DROP), scheduledAt: rideNow() }));
  const q = res.quotes.find((x) => x.categoryId === 'sedan');
  assert.equal(q.ok, true, JSON.stringify(q));
  // 8 km: the ₹150 minimum fare covers the first 3 km + 5 km × ₹20 = ₹250, plus the district's 5% GST. The old base fare is unused.
  assert.deepEqual([q.model, q.includedKm, q.fare.distanceKm, q.extraKmRate, q.fare.total], ['local_pickup_drop', 8, 8, 20, 262.5]);
});
