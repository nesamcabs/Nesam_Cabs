// Vendor driver duty rules (final):
//   Vendors-only  only the vendor claims it. A vendor driver gets it only once the vendor assigns it (My Trips): never on the
//                 Local Duty board, by taking it, or by a Round Trip request.
//   Drivers-only  an owner driver or a vendor driver takes it; a vendor driver's vendor is paid, once.
// Real callables over the in-memory database (test/support/memoryDb.js); Firestore rules and the emulator are not exercised here.
// Run: npm run build && node --test test/vendorDriverAudience.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const { db: fs } = require('../lib/admin');
const P = require('../lib/domain/priorityScore');
const PD = require('../lib/priorityDispatch');
const M = require('../lib/marketplace');
const C = require('../lib/claims');
const L = require('../lib/localShifts');
const T = require('../lib/driverTripRequests');
const { approveBooking } = require('../lib/bookingOps');
const { runAutoPublish, runQueuedAutoPublishes } = require('../lib/autoPublish');
const { runPeriodicJobs } = require('../lib/jobs');
const { runBookingAutoCancel } = require('../lib/autoCancel');

const HOUR = 3600000;
// Local Duty holds immediate orders only, so its tests book a "Ride now" (pickup minutes away).
const NOW_RENTAL = { trip: 'rental', pickupInMs: 10 * 60000 };
const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
const fails = (...codes) => (e) => { assert.ok(codes.includes(e?.details?.code), `${e?.message} (${e?.details?.code}), expected ${codes.join(' / ')}`); return true; };
const ON = { login: true, online: true, active: true, trip: false };
const OWNERS = ['dA', 'dB', 'dC', 'dD'];
const DOCS = { identityProof: { files: ['x'] } };
const FLEET = { rcFiles: ['x'], insuranceFiles: ['x'], fcFiles: ['x'], permitFiles: ['x'], vehiclePhotos: ['x'] };

const TRIPS = {
  oneWay: { tripType: 'One Way', service: 'Outstation', distanceKm: 75 },
  roundTrip: { tripType: 'Round Trip', service: 'Outstation', distanceKm: 300 },
  rental: { tripType: 'Local Rental', service: 'Local Rental', distanceKm: 40 },
};

function world(t, { trip = 'oneWay', priority = false, autoPublish = {}, status = 'Approved', pickupInMs = 5 * HOUR, waves = false, booking = {} } = {}) {
  const now = Date.now();
  const seed = {
    'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': {
      bookingRules: { autoPublish: { enabled: true, tripTypes: ['all'], mode: 'fixed', audience: 'drivers', ...autoPublish } },
      ...(waves ? { dutyRelease: { enabled: true, ownersAllSeconds: 600, vendorsSeconds: 900, topRatedMin: 4.5 } } : {}),
    },
    'vehicle_categories/sedan': { name: 'Sedan', tariffClass: 'sedan', seatingCapacity: 4, status: 'Active' },
    [PD.CONFIG_DOC]: { ...P.DEFAULT_PRIORITY_SETTINGS, version: 1, services: { local: { enabled: priority, radiusKm: 25 }, airport: { enabled: priority, radiusKm: 40 }, outstation: { enabled: priority, radiusKm: 0 } } },
    'bookings/bk1': {
      bookingId: 'NSM1001', status, fareVerified: true, ...TRIPS[trip], fare: 3000,
      pickup: 'Theni', drop: 'Madurai', pickupLat: 10.01, pickupLng: 77.47, dropLat: 9.92, dropLng: 78.12, date: '2026-12-01', time: '10:00',
      createdAt: Timestamp.fromMillis(now), pickupAt: Timestamp.fromMillis(now + pickupInMs), vehicleCategory: 'Sedan', vehicleCategoryId: 'sedan', dutyClass: 'sedan', passengerSeatsRequired: 4,
      pricing: { model: 'one_way_standard', partner: { mode: 'NORMAL_RATE', basePaise: 200000 } }, ...booking,
    },
    'vendors/v1': { status: 'APPROVED', companyName: 'Fleet One', documents: DOCS, fleet: FLEET },
  };
  for (const id of [...OWNERS, 'dF']) {
    const vendorId = id === 'dF' ? 'v1' : '';
    seed[`drivers/${id}`] = { status: 'Approved', name: `Driver ${id.slice(1)}`, phone: '+919800000000', vendorId, presenceStatus: 'Online', assignedVehicleId: `v_${id}`, vehicleType: 'Sedan', licenseExpiry: '2031-01-01', rating: 3 };
    seed[`vehicles/v_${id}`] = { vendorId, assignedDriverId: id, vehicleNumber: `TN60${id}`, category: 'Sedan', vehicleClass: 'sedan', seatingCapacity: 4, docStatus: 'Approved', status: 'Active', insuranceExpiry: '2031-01-01', fitnessExpiry: '2031-01-01', permitExpiry: '2031-01-01', pucExpiry: '2031-01-01', rcExpiry: '2031-01-01' };
    seed[`driver_presence/${id}`] = { at: Timestamp.fromMillis(now - 10000), lat: 10.01, lng: 77.47 };
    seed[`driver_activity/${id}`] = { lastBeatMs: now - 30000, lastState: ON, days: {} };
    seed[`local_shifts/s_${id}`] = { driverId: id, vendorId, vehicleId: `v_${id}`, status: 'Active', services: ['rental'], endsAt: Timestamp.fromMillis(now + 10 * HOUR), centre: { lat: 10.01, lng: 77.47 }, radiusKm: 10, vehicleClass: 'sedan', verification: { status: 'Submitted' } };
  }
  return install(t, seed);
}

const publish = (data = {}) => M.postBookingToMarketplace.run(request('admin1', { booking: 'bk1', mode: 'accept_offer', ...data }));
const bidding = (data = {}) => publish({ mode: 'bid_review', escalation: { enabled: true, ceiling: 2600 }, ...data });
const claim = (uid) => C.claimMarketplaceDuty.run(request(uid, { bookingId: 'bk1' }));
const bid = (uid, rate = 2200) => C.submitMarketplaceBid.run(request(uid, { tripId: 'bk1', rate, autoAcceptConsent: true }));
const award = (bidId) => M.awardMarketplaceBid.run(request('admin1', { tripId: 'bk1', bidId }));
const board = (uid) => L.localShiftBoard.run(request(uid, { shiftId: `s_${uid}` }));
const take = (uid) => L.takeLocalOrder.run(request(uid, { shiftId: `s_${uid}`, bookingId: 'bk1' }));
const told = (db, inbox) => db.list(inbox).filter((n) => n.title === 'New trip available' || n.title === 'Priority duty for you').map((n) => n.recipientId).sort();
const nothingAssigned = (db) => { const b = db.get('bookings/bk1'); assert.deepEqual([b.status, b.assignedDriverId, b.assignedVendorId], ['Approved', undefined, undefined]); };

const V = require('../lib/vendorDispatch');
const assign = () => V.vendorAssignDriver.run(request('v1', { bookingId: 'bk1', driverId: 'dF', vehicleId: 'v_dF' }));
const ids = async (uid) => (await board(uid)).orders.map((o) => o.id);
const payee = (db) => { const b = db.get('bookings/bk1'); return [b.assignedDriverId, b.assignedVendorId, b.vendorPayout, b.driverPayout]; };

test('RULE1a vendors-only open Local/Rental: a vendor driver does not see or take it', async (t) => {
  const db = world(t, { trip: 'rental' }); await publish({ audience: 'vendors' });
  assert.deepEqual(await ids('dF'), []);
  await assert.rejects(take('dF'), fails('vendors-only'));
  nothingAssigned(db);
});

test('RULE1b vendors-only claimed by the vendor, not yet assigned: a vendor driver does not see or take it', async (t) => {
  const db = world(t, { trip: 'rental' }); await publish({ audience: 'vendors' }); await claim('v1');
  assert.deepEqual(await ids('dF'), []);
  await assert.rejects(take('dF'), fails('vendors-only'));
  assert.equal(db.get('bookings/bk1').assignedDriverId, undefined);
});

test('RULE1c vendors-only: once the vendor assigns it, it is the vendor driver’s trip', async (t) => {
  const db = world(t, { trip: 'rental' }); await publish({ audience: 'vendors' }); await claim('v1'); await assign();
  assert.deepEqual(payee(db), ['dF', 'v1', 2000, undefined]);
  assert.equal(db.get('bookings/bk1').status, 'Assigned');
});

test('RULE1d vendors-only Round Trip: a vendor driver cannot request it', async (t) => {
  const db = world(t, { trip: 'roundTrip' }); await publish({ audience: 'vendors' });
  await assert.rejects(T.requestRoundTripDuty.run(request('dF', { bookingId: 'bk1' })), fails('vendors-only'));
  assert.equal(db.list('driver_trip_requests').length, 0);
});

test('RULE2a drivers-only Local/Rental: a vendor driver accepts it directly; the vendor is the only payee', async (t) => {
  const db = world(t, { trip: 'rental' }); await publish({ audience: 'drivers' }); await claim('dF');
  assert.deepEqual(payee(db), ['dF', 'v1', 2000, undefined]);
});

test('RULE2b drivers-only Local/Rental on Local Duty: a vendor driver sees and takes it; the vendor is the only payee, once', async (t) => {
  const db = world(t, NOW_RENTAL); await publish({ audience: 'drivers' });
  assert.deepEqual(await ids('dF'), ['bk1']);
  await take('dF');
  assert.deepEqual(payee(db), ['dF', 'v1', 2000, undefined]);
  assert.equal(db.get('marketplace_trips/bk1').status, 'Assigned');
  await assert.rejects(take('dF'));
  await assert.rejects(claim('v1'));
  assert.deepEqual(payee(db), ['dF', 'v1', 2000, undefined]);
});

test('KEEP an office-given fleet order (never published) stays on the vendor driver’s Local Duty board', async (t) => {
  world(t, { trip: 'rental', status: 'Confirmed', booking: { assignedVendorId: 'v1', assignedVendorName: 'Fleet One', vendorPayout: 2000 } });
  assert.deepEqual(await ids('dF'), ['bk1']);
});

test('KEEP an owner driver’s board: drivers-only is listed and taken with the driver as payee', async (t) => {
  const db = world(t, NOW_RENTAL); await publish({ audience: 'drivers' });
  assert.deepEqual(await ids('dA'), ['bk1']);
  await take('dA');
  const b = db.get('bookings/bk1');
  assert.deepEqual([b.assignedDriverId, b.assignedVendorId, b.driverPayout, b.vendorPayout], ['dA', undefined, 2000, undefined]);
});

test('PRIORITY drivers-only Local: a vendor driver offered the duty sees it on Local Duty and takes it once', async (t) => {
  const db = world(t, { ...NOW_RENTAL, priority: true });
  // No first group of owners only: the duty is offered to every eligible driver at once.
  fs.doc(PD.CONFIG_DOC).set({ ...db.get(PD.CONFIG_DOC), groupSize: 0 }, { merge: true });
  await publish({ audience: 'drivers' });
  assert.equal(db.get('marketplace_trips/bk1').status, 'Dispatching');
  assert.deepEqual(await ids('dF'), ['bk1']);
  assert.deepEqual(await ids('dA'), ['bk1'], 'an immediate order lives on Local Duty: every offered driver finds it there');
  await take('dF');
  assert.deepEqual(payee(db), ['dF', 'v1', 2000, undefined]);
  assert.equal(db.get('priority_dispatch/bk1').acceptedBy, 'dF');
  assert.equal(db.get('marketplace_trips/bk1').status, 'Assigned');
  await assert.rejects(claim('dA'));
});

test('OFFLINE a vendor driver sees and takes nothing', async (t) => {
  const db = world(t, NOW_RENTAL); await publish({ audience: 'drivers' });
  await fs.doc('drivers/dF').update({ presenceStatus: 'Offline' });
  assert.deepEqual(await ids('dF'), []);
  await assert.rejects(take('dF'), fails('offline'));
  nothingAssigned(db);
});

test('ALL audience: a vendor driver’s Local Duty board lists it as before, taken for the vendor', async (t) => {
  const db = world(t, NOW_RENTAL); await publish({ audience: 'all' });
  assert.deepEqual(await ids('dF'), ['bk1']);
  await take('dF');
  assert.deepEqual(payee(db), ['dF', 'v1', 2000, undefined]);
});
