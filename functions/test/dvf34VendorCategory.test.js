// DVF-34 (11 Dec 2026): a Nesam Partner assigning its own vehicle is held to the booked cab category, as a driver taking a
// duty himself is. Real callable over the in-memory database (test/support/memoryDb.js); rules are not exercised here.
// Run: npm run build && node --test test/dvf34VendorCategory.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const V = require('../lib/vendorDispatch');
const G = require('../lib/categoryGuard');

const HOUR = 3600000;
const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
const PAPERS = { insuranceExpiry: '2031-01-01', fitnessExpiry: '2031-01-01', permitExpiry: '2031-01-01', pucExpiry: '2031-01-01', rcExpiry: '2031-01-01' };
const car = (number, make, model, category, seats, extra = {}) => ({ vendorId: 'v1', assignedDriverId: '', vehicleNumber: number, make, model, category, seatingCapacity: seats, docStatus: 'Approved', status: 'Active', ...PAPERS, ...extra });

function world(t, { booking = {}, visibility, catalogue = 'Dzire Or Similar · SEDAN' } = {}) {
  const now = Date.now();
  return install(t, {
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': {},
    ...(visibility ? { 'settings/duty_visibility': visibility } : {}),
    'vehicle_categories/cat_sedan': { name: catalogue, seatingCapacity: 4, status: 'Active' },
    'vendors/v1': { status: 'APPROVED', companyName: 'Fleet One' },
    'drivers/dF': { status: 'Approved', name: 'Fleet Driver', phone: '+919800000001', vendorId: 'v1', licenseExpiry: '2031-01-01', docStatus: 'Approved' },
    'vehicles/wagonr': car('TN59AA0001', 'Maruti', 'Wagon R', 'Hatchback', 4),
    'vehicles/dzire': car('TN59AA0002', 'Maruti', 'Dzire', 'Sedan', 4),
    'vehicles/ertiga': car('TN59AA0003', 'Maruti', 'Ertiga', 'SUV', 6),
    'vehicles/blank': car('TN59AA0009', '', '', '', 0),
    'bookings/bk1': {
      bookingId: 'NSM500001', status: 'Confirmed', tripSubStatus: 'Not Started', assignedVendorId: 'v1', fareVerified: true,
      tripType: 'One Way', service: 'Outstation', distanceKm: 120, fare: 3000, pickup: 'Theni', drop: 'Madurai',
      pickupAt: Timestamp.fromMillis(now + 6 * HOUR), date: '2026-12-20', time: '10:00',
      vehicleCategory: 'Dzire Or Similar · SEDAN', vehicleCategoryId: 'cat_sedan', dutyClass: 'sedan', passengerSeatsRequired: 4,
      ...booking,
    },
  });
}
const assign = (vehicleId) => V.vendorAssignDriver.run(request('v1', { bookingId: 'bk1', driverId: 'dF', vehicleId }));
const refusedForCategory = (e) => { assert.equal(e?.details?.code, 'vehicle-category', e?.message); return true; };

test('DVF-34: a hatchback (Wagon R) cannot be put on a Sedan booking by the vendor', async (t) => {
  const db = world(t);
  await assert.rejects(assign('wagonr'), refusedForCategory);
  assert.equal(db.get('bookings/bk1').assignedVehicleId, undefined, 'nothing assigned');
});

test('DVF-34: the booked category (Sedan) is accepted', async (t) => {
  const db = world(t);
  await assign('dzire');
  assert.equal(db.get('bookings/bk1').assignedVehicleId, 'dzire');
  assert.equal(db.get('bookings/bk1').status, 'Assigned');
});

test('DVF-34: a higher category may serve a lower booking unless the office switched that off for fleet drivers', async (t) => {
  const db = world(t);
  await assign('ertiga');
  assert.equal(db.get('bookings/bk1').assignedVehicleId, 'ertiga');
  const off = world(t, { visibility: { cab: { fleet: { ertiga_sedan: false } } } });
  await assert.rejects(assign('ertiga'), refusedForCategory);
  assert.equal(off.get('bookings/bk1').assignedVehicleId, undefined);
});

test('DVF-34: the office’s recorded customer-agreed substitute vehicle is let through', async (t) => {
  const db = world(t, { booking: { vehicleSubstitute: { vehicleId: 'wagonr', agreedBy: 'customer' } } });
  await assign('wagonr');
  assert.equal(db.get('bookings/bk1').assignedVehicleId, 'wagonr');
});

test('DVF-34: the central catalogue name wins over a stale copied name', () => {
  const b = { vehicleCategory: 'Old name', vehicleCategoryId: 'cat_sedan', dutyClass: 'sedan' };
  assert.equal(G.bookedTierOf(b, { catalogueName: 'Dzire Or Similar · SEDAN' }), 'sedan');
  assert.equal(G.bookedTierOf({ vehicleCategory: 'Wagon R Or Similar · HATCHBACK' }, { catalogueName: '' }), 'hatchback');
  assert.equal(G.bookedTierOf({ vehicleCategory: 'Innova Crysta Or Similar · PREMIUM SUV' }, { catalogueName: '' }), 'crysta');
  assert.equal(G.bookedTierOf({ vehicleCategory: 'Tempo Traveller · 12/17 Seater' }, { catalogueName: '' }), 'other');
});

// A record with seats but no category is read as a sedan by the existing class rule (same as a driver's own accept).
test('DVF-34: a vehicle with no recorded category or seats is refused with a clear message', async (t) => {
  world(t);
  await assert.rejects(assign('blank'), (e) => /no vehicle category recorded|vehicle-not-eligible/i.test(`${e.message} ${e?.details?.code}`));
});
