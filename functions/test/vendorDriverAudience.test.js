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
    seed[`local_shifts/s_${id}`] = { driverId: id, vendorId, vehicleId: `v_${id}`, status: 'Active', services: ['rental'], endsAt: Timestamp.fromMillis(now + 10 * HOUR), centre: { lat: 10.01, lng: 77.47 }, radiusKm: 10, vehicleClass: 'sedan', verification: { status: 'Submitted', submittedAt: Timestamp.fromMillis(now - 1000) } };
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

// ── Category rule, immediate work and the vendor's Local Duty (30 Nov 2026) ─────────────────────────────

const booked = (vehicleCategory, dutyClass, passengerSeatsRequired = 4) => ({ vehicleCategory, vehicleCategoryId: '', dutyClass, passengerSeatsRequired });
const drives = (id, category, make, model, seatingCapacity, vehicleClass) =>
  fs.doc(`vehicles/v_${id}`).update({ category, make, model, seatingCapacity, vehicleClass });
const ertiga = (id) => drives(id, 'SUV', 'Maruti', 'Ertiga', 6, 'suv6');
const carens = (id) => drives(id, 'SUV', 'Kia', 'Carens', 6, 'suv6');
const { assignDriver } = require('../lib/bookingOps');

const shown = (settings) => fs.doc('settings/duty_visibility').set(settings);

test('CATEGORY an Ertiga owner does not take a Kia Carens duty, may view it when the office allows, and a Carens owner takes it', async (t) => {
  const db = world(t, { booking: booked('Kia Carens or Similar MUV', 'suv6', 6) });
  await ertiga('dA'); await carens('dB'); await publish({ audience: 'drivers' });
  await assert.rejects(claim('dA'), (e) => { assert.match(e.message, /cannot take this duty/); return fails('vehicle-not-eligible')(e); });
  await shown({ viewAbove: true });
  await assert.rejects(claim('dA'), (e) => { assert.match(e.message, /only view this duty/); return fails('vehicle-not-eligible')(e); });
  nothingAssigned(db);
  await claim('dB');
  assert.equal(db.get('bookings/bk1').assignedDriverId, 'dB');
});

test('CATEGORY a fleet driver takes a category below the paired vehicle, unless the office switches it off', async (t) => {
  const db = world(t, { booking: booked('Dzire or Similar Sedan', 'sedan') });
  await ertiga('dA'); await ertiga('dF'); await publish({ audience: 'drivers' });
  await shown({ cab: { fleet: { ertiga_sedan: false } } });
  await assert.rejects(claim('dF'), (e) => { assert.match(e.message, /paired vehicle/); return fails('vehicle-not-eligible')(e); });
  nothingAssigned(db);
  await shown({});
  await claim('dF');
  assert.equal(db.get('bookings/bk1').assignedDriverId, 'dF');
});

test('CATEGORY only drivers who may take a duty are told about it', async (t) => {
  const db = world(t, { booking: booked('Dzire or Similar Sedan', 'sedan') });
  await ertiga('dF'); await ertiga('dA');
  await drives('dB', 'Hatchback', 'Maruti', 'Wagon R', 4, 'sedan');
  await publish({ audience: 'drivers' });
  assert.deepEqual(told(db, 'driver_notifications'), ['dA', 'dC', 'dD', 'dF']);
});

test('CATEGORY the Local Duty board and taking from it follow the same rule', async (t) => {
  world(t, { ...NOW_RENTAL, booking: booked('Dzire or Similar Sedan', 'sedan') });
  await ertiga('dF'); await publish({ audience: 'drivers' });
  await shown({ cab: { fleet: { ertiga_sedan: false } } });
  assert.deepEqual(await ids('dF'), []);
  await assert.rejects(take('dF'), fails('vehicle-not-eligible'));
  assert.deepEqual(await ids('dA'), ['bk1']);
  await shown({});
  assert.deepEqual(await ids('dF'), ['bk1']);
});

test('VISIBILITY a kind switched off for fleet drivers is not listed or taken by them; a Nesam Driver still takes it', async (t) => {
  const db = world(t, NOW_RENTAL); await publish({ audience: 'drivers' });
  await shown({ show: { fleet: { rental_now: false } } });
  assert.deepEqual(await ids('dF'), []);
  await assert.rejects(take('dF'), fails('duty-type-off'));
  await assert.rejects(claim('dF'), fails('duty-type-off'));
  nothingAssigned(db);
  await claim('dA');
  assert.equal(db.get('bookings/bk1').assignedDriverId, 'dA');
});

test('VISIBILITY immediate work reaches Nesam Partners once the office switches it on', async (t) => {
  const db = world(t, NOW_RENTAL);
  await shown({ show: { partner: { rental_now: true } } });
  await publish({ audience: 'all' });
  assert.deepEqual(told(db, 'vendor_notifications'), ['v1']);
  await claim('v1');
  assert.equal(db.get('bookings/bk1').assignedVendorId, 'v1');
});

test('VISIBILITY a kind switched off for Nesam Partners cannot be published to them only or taken by them', async (t) => {
  const db = world(t, NOW_RENTAL);
  await fs.doc('bookings/bk1').update({ pickupAt: Timestamp.fromMillis(Date.now() + 5 * HOUR) });
  await shown({ show: { partner: { rental_later: false } } });
  await assert.rejects(publish({ audience: 'vendors' }), fails('duty-type-off'));
  await publish({ audience: 'all' });
  await assert.rejects(claim('v1'), fails('duty-type-off'));
  assert.deepEqual(told(db, 'vendor_notifications'), []);
  nothingAssigned(db);
});

test('IMMEDIATE a vendor cannot take immediate work, and is not told about it', async (t) => {
  const db = world(t, NOW_RENTAL); await publish({ audience: 'all' });
  await assert.rejects(claim('v1'), fails('drivers-only-now'));
  nothingAssigned(db);
  assert.deepEqual(told(db, 'vendor_notifications'), []);
});

test('IMMEDIATE immediate work cannot be published to vendors only; a scheduled Rental can, and the vendor takes it', async (t) => {
  const db = world(t, NOW_RENTAL);
  await assert.rejects(publish({ audience: 'vendors' }), fails('drivers-only-now'));
  await fs.doc('bookings/bk1').update({ pickupAt: Timestamp.fromMillis(Date.now() + 5 * HOUR) });
  await publish({ audience: 'vendors' });
  await claim('v1');
  assert.equal(db.get('bookings/bk1').assignedVendorId, 'v1');
});

test('LOCAL DUTY a vendor cannot plan one', async (t) => {
  world(t, NOW_RENTAL);
  await assert.rejects(L.createLocalShift.run(request('v1', { driverId: 'dF', vehicleId: 'v_dF', cityName: 'Theni', services: ['rental'] })), fails('vendor-local-duty-removed'));
});

test('LOCAL DUTY a driver who also has a vendor record still goes on duty', async (t) => {
  const db = world(t, NOW_RENTAL);
  await fs.doc('local_shifts/s_dA').update({ status: 'Ended' });
  await fs.doc('vendors/dA').set({ status: 'Pending', companyName: 'Also a vendor' });
  const made = await L.createLocalShift.run(request('dA', { auto: true, cityName: 'Theni', services: ['pickup_drop', 'rental'] }));
  assert.equal(db.get(`local_shifts/${made.shiftId}`).driverId, 'dA');
});

test('LOCAL DUTY On Duty retires a duty the vendor had planned and never started', async (t) => {
  const db = world(t, NOW_RENTAL);
  await fs.doc('local_shifts/s_dF').update({ status: 'Scheduled', createdByRole: 'vendor', startsAt: Timestamp.fromMillis(Date.now() + 30 * 60000) });
  const made = await L.createLocalShift.run(request('dF', { auto: true, cityName: 'Theni', services: ['pickup_drop', 'rental'] }));
  assert.equal(db.get('local_shifts/s_dF').status, 'Cancelled');
  assert.equal(db.get(`local_shifts/${made.shiftId}`).createdByRole, 'driver');
});

test('OFFICE another category is assigned only with the customer’s approval on record', async (t) => {
  const db = world(t, { booking: booked('Innova Crysta', 'crysta', 7) });
  await drives('dA', 'SUV', 'Toyota', 'Innova', 7, 'innova7');
  const give = (extra = {}) => assignDriver.run(request('admin1', { bookingId: 'bk1', driverId: 'dA', vehicleId: 'v_dA', reason: '', ...extra }));
  await assert.rejects(give(), fails('vehicle-not-eligible'));
  await assert.rejects(give({ customerApprovedVehicle: true, reason: 'ok' }), /who agreed/);
  nothingAssigned(db);
  await give({ customerApprovedVehicle: true, reason: 'Customer agreed on the 4:10 PM call' });
  const b = db.get('bookings/bk1');
  assert.deepEqual([b.assignedDriverId, b.vehicleSubstitute.vehicleId, b.vehicleSubstitute.bookedCategory, b.vehicleSubstitute.customerApproved], ['dA', 'v_dA', 'Innova Crysta', true]);
});

// ── Driver verification (Admin): selfies a day for each service ──
const selfieRules = (driverSelfie) => fs.doc('settings/operations').set({ driverSelfie }, { merge: true });
const selfieAgo = (uid, ms) => fs.doc(`local_shifts/s_${uid}`).update({ 'verification.submittedAt': Timestamp.fromMillis(Date.now() - ms) });

const rule = (mode, on = true) => ({ on, mode });
const localRules = (pickup_drop, rental) => selfieRules({ enabled: true, local: { pickup_drop, rental }, version: 1 });

test('SELFIE a Rental order is refused once a ride has used the duty selfie, and taken after a new one', async (t) => {
  const db = world(t, NOW_RENTAL); await publish({ audience: 'drivers' });
  await localRules(rule('day'), rule('duty'));
  await selfieAgo('dF', 2 * HOUR);
  await fs.doc('local_shifts/s_dF').update({ selfieUsedAt: Timestamp.fromMillis(Date.now() - HOUR) });
  // Still listed on the board, so the driver sees it; taking it asks for the new selfie first.
  assert.deepEqual(await ids('dF'), ['bk1']);
  await assert.rejects(take('dF'), fails('verification-required'));
  await selfieAgo('dF', 60000);
  await take('dF');
  assert.deepEqual(payee(db), ['dF', 'v1', 2000, undefined]);
  // That ride has used it: the next one is due from the moment this selfie was taken.
  const s = db.get('local_shifts/s_dF');
  assert.ok(s.selfieUsedAt.toMillis() > s.verification.submittedAt.toMillis());
  assert.equal(s.selfieDueAt.toMillis(), s.verification.submittedAt.toMillis());
  await assert.rejects(L.localShiftAction.run(request('dF', { shiftId: 's_dF', action: 'pause' })).then(() => L.localShiftAction.run(request('dF', { shiftId: 's_dF', action: 'resume' }))), fails('verification-required'));
});

test('SELFIE once a day: a ride does not use it up', async (t) => {
  const db = world(t, NOW_RENTAL); await publish({ audience: 'drivers' });
  await localRules(rule('day'), rule('day'));
  await selfieAgo('dF', 60000);
  await fs.doc('local_shifts/s_dF').update({ selfieUsedAt: Timestamp.now() });
  await take('dF');
  assert.ok(db.get('local_shifts/s_dF').selfieDueAt.toMillis() > Date.now());
});

test('SELFIE switched off: no selfie is needed to go on duty or to take an order', async (t) => {
  const db = world(t, NOW_RENTAL); await publish({ audience: 'drivers' });
  await selfieRules({ enabled: false, version: 1 });
  await fs.doc('local_shifts/s_dA').update({ status: 'Ended' });
  const made = await L.createLocalShift.run(request('dA', { auto: true, cityName: 'Theni', services: ['pickup_drop', 'rental'] }));
  assert.equal(made.verified, true);
  assert.equal(db.get(`local_shifts/${made.shiftId}`).selfieDueAt, null);
  await fs.doc('local_shifts/s_dF').update({ verification: null });
  await take('dF');
  assert.deepEqual(payee(db), ['dF', 'v1', 2000, undefined]);
});

test('SELFIE a new duty carries a selfie only while no ride has used it, when every duty is asked', async (t) => {
  const db = world(t, NOW_RENTAL);
  await localRules(rule('duty'), rule('day'));
  await fs.doc('local_shifts/s_dA').update({ status: 'Ended', startsAt: Timestamp.fromMillis(Date.now() - HOUR) });
  await selfieAgo('dA', 60000);
  await fs.doc('local_shifts/s_dA').update({ selfieUsedAt: Timestamp.now() });
  const both = await L.createLocalShift.run(request('dA', { auto: true, cityName: 'Theni', services: ['pickup_drop', 'rental'] }));
  assert.equal(both.verified, false);
  await assert.rejects(L.localShiftAction.run(request('dA', { shiftId: both.shiftId, action: 'start' })), fails('verification-required'));
  await fs.doc(`local_shifts/${both.shiftId}`).update({ status: 'Cancelled' });
  // Not used by a ride: it carries.
  await fs.doc('local_shifts/s_dA').update({ selfieUsedAt: null });
  const fresh = await L.createLocalShift.run(request('dA', { auto: true, cityName: 'Theni', services: ['pickup_drop'] }));
  assert.equal(fresh.verified, true);
  assert.ok(db.get(`local_shifts/${fresh.shiftId}`).selfieDueAt.toMillis() > Date.now());
});

test('SELFIE resuming a duty after a ride used its selfie asks for a new one', async (t) => {
  world(t, NOW_RENTAL);
  await localRules(rule('duty'), rule('duty'));
  await selfieAgo('dA', HOUR);
  await fs.doc('local_shifts/s_dA').update({ paused: true, pausedAt: Timestamp.now(), selfieUsedAt: Timestamp.now() });
  await assert.rejects(L.localShiftAction.run(request('dA', { shiftId: 's_dA', action: 'resume' })), fails('verification-required'));
  await selfieAgo('dA', 0);
  await new Promise((r) => setTimeout(r, 5));
  await fs.doc('local_shifts/s_dA').update({ selfieUsedAt: Timestamp.fromMillis(Date.now() - HOUR) });
  await L.localShiftAction.run(request('dA', { shiftId: 's_dA', action: 'resume' }));
});

// ── Send to: any of Vendors, Vendor drivers and Owner drivers (1 Dec 2026) ──────────────────────────────

const OWNERS_ONLY = { audience: 'drivers', driverGroup: 'owner' };
const FLEET_ONLY = { audience: 'drivers', driverGroup: 'fleet' };

test('SEND TO owner drivers only: a vendor driver is not told, does not see or take it; an owner driver does', async (t) => {
  const db = world(t, NOW_RENTAL); await publish(OWNERS_ONLY);
  assert.equal(db.get('marketplace_trips/bk1').driverGroup, 'owner');
  assert.deepEqual(told(db, 'driver_notifications'), OWNERS);
  assert.deepEqual(told(db, 'vendor_notifications'), []);
  assert.deepEqual(await ids('dF'), []);
  await assert.rejects(take('dF'), fails('owner-drivers-only'));
  await assert.rejects(claim('dF'), fails('owner-drivers-only'));
  await assert.rejects(claim('v1'), fails('vendors-only', 'drivers-only'));
  nothingAssigned(db);
  await claim('dA');
  assert.equal(db.get('bookings/bk1').assignedDriverId, 'dA');
});

test('SEND TO vendor drivers only: an owner driver does not see or take it; a vendor driver does and the vendor is paid', async (t) => {
  const db = world(t, NOW_RENTAL); await publish(FLEET_ONLY);
  assert.deepEqual(told(db, 'driver_notifications'), ['dF']);
  assert.deepEqual(await ids('dA'), []);
  await assert.rejects(take('dA'), fails('vendor-drivers-only'));
  await assert.rejects(claim('dA'), fails('vendor-drivers-only'));
  nothingAssigned(db);
  await take('dF');
  assert.deepEqual(payee(db), ['dF', 'v1', 2000, undefined]);
});

test('SEND TO vendors and owner drivers: the vendor claims it, and its driver gets it only when the vendor assigns it', async (t) => {
  const db = world(t, { trip: 'rental' }); await publish({ audience: 'all', driverGroup: 'owner' });
  await assert.rejects(claim('dF'), fails('owner-drivers-only'));
  await claim('v1');
  assert.equal(db.get('bookings/bk1').publishDriverGroup, 'owner');
  assert.deepEqual(await ids('dF'), []);
  await assert.rejects(take('dF'), fails('owner-drivers-only'));
  assert.equal(db.get('bookings/bk1').assignedDriverId, undefined);
  await assign();
  assert.equal(db.get('bookings/bk1').assignedDriverId, 'dF');
});

test('SEND TO vendors and owner drivers: a vendor driver cannot request the Round Trip', async (t) => {
  const db = world(t, { trip: 'roundTrip' }); await publish({ audience: 'all', driverGroup: 'owner' });
  await assert.rejects(T.requestRoundTripDuty.run(request('dF', { bookingId: 'bk1' })), fails('owner-drivers-only'));
  assert.equal(db.list('driver_trip_requests').length, 0);
});

test('SEND TO vendors and vendor drivers: an owner driver is refused', async (t) => {
  const db = world(t, { trip: 'rental' }); await publish({ audience: 'all', driverGroup: 'fleet' });
  await assert.rejects(claim('dA'), fails('vendor-drivers-only'));
  await claim('v1');
  assert.equal(db.get('bookings/bk1').assignedVendorId, 'v1');
});

test('SEND TO all three: no group is stored', async (t) => {
  const db = world(t, { trip: 'rental' }); await publish({ audience: 'all', driverGroup: '' });
  assert.equal(db.get('marketplace_trips/bk1').driverGroup, undefined);
});

test('SEND TO Driver priority offers only the chosen kind of driver', async (t) => {
  const db = world(t, { ...NOW_RENTAL, priority: true }); await publish(OWNERS_ONLY);
  const d = db.get('priority_dispatch/bk1');
  assert.equal(d.eligibleCount, OWNERS.length);
  assert.ok(!d.ranking.some((r) => r.driverId === 'dF'));
});

test('SEND TO Auto Publish sends the saved choice, all three included', async (t) => {
  for (const choice of [OWNERS_ONLY, FLEET_ONLY, { audience: 'all', driverGroup: '' }]) {
    await t.test(`${choice.audience}/${choice.driverGroup || 'both'}`, async (st) => {
      const db = world(st, { status: 'Pending', autoPublish: choice });
      await approveBooking.run(request('admin1', { bookingId: 'bk1' }));
      await runAutoPublish('bk1');
      const offer = db.get('marketplace_trips/bk1');
      assert.deepEqual([offer.status, offer.audience, offer.driverGroup ?? ''], ['Open', choice.audience, choice.driverGroup]);
      assert.equal(db.get('bookings/bk1').autoPublish.state, 'published');
    });
  }
});

test('SEND TO bidding for vendor drivers alone: the fleet driver bids, and the vendor is paid and answers for it', async (t) => {
  const db = world(t);
  await bidding(FLEET_ONLY);
  assert.deepEqual(told(db, 'driver_notifications'), ['dF']);
  // The vendor's switch is off until the vendor turns it on.
  await assert.rejects(bid('dF', 2300), fails('fleet-bidding-off'));
  db.store.set('vendors/v1', { ...db.get('vendors/v1'), fleetBidding: true });
  await assert.rejects(bid('dA'), fails('vendor-drivers-only'));
  await assert.rejects(bid('v1'), fails('drivers-only'));
  assert.equal((await bid('dF', 2300)).ok, true);
  const placed = db.get('marketplace_trips/bk1/bids/driver_dF');
  assert.deepEqual([placed.bidderType, placed.driverId, placed.vendorId, placed.fleetVendorId, placed.fleetVendorName], ['driver', 'dF', '', 'v1', 'Fleet One']);
  nothingAssigned(db);
  await award('driver_dF');
  assert.deepEqual(payee(db), ['dF', 'v1', 2300, undefined]);
  const b = db.get('bookings/bk1');
  assert.deepEqual([b.status, b.payoutSource, b.assignedVehicleId], ['Assigned', 'bid', 'v_dF']);
  assert.equal(db.list('vendor_notifications').some((n) => n.recipientId === 'v1' && n.title === 'Your driver’s bid was accepted'), true);
});

test('SEND TO a fleet driver’s bid is not awarded after they leave that vendor', async (t) => {
  const db = world(t);
  await bidding(FLEET_ONLY);
  db.store.set('vendors/v1', { ...db.get('vendors/v1'), fleetBidding: true });
  await bid('dF');
  db.store.set('vendors/v1', { ...db.get('vendors/v1'), fleetBidding: false });
  await assert.rejects(award('driver_dF'), fails('fleet-bidding-off'));
  nothingAssigned(db);
  db.store.set('vendors/v1', { ...db.get('vendors/v1'), fleetBidding: true });
  db.store.set('drivers/dF', { ...db.get('drivers/dF'), vendorId: '' });
  await assert.rejects(award('driver_dF'), /no longer an approved/);
  nothingAssigned(db);
});

// The vendor's "Driver duties" switch (vendors/{id}.fleetDuties): on unless switched off.
const dutiesSwitch = (db, on) => db.store.set('vendors/v1', { ...db.get('vendors/v1'), fleetDuties: on });

test('DUTIES OFF an open duty: the fleet driver is not told and cannot accept; owner drivers are untouched', async (t) => {
  const db = world(t);
  dutiesSwitch(db, false);
  await publish();
  assert.deepEqual(told(db, 'driver_notifications'), [...OWNERS].sort());
  await assert.rejects(claim('dF'), fails('fleet-duties-off'));
  nothingAssigned(db);
  dutiesSwitch(db, true);
  assert.equal((await claim('dF')).ok, true);
});

test('DUTIES OFF Local Duty: the board is empty and the order cannot be taken', async (t) => {
  const db = world(t, NOW_RENTAL);
  await publish();
  assert.deepEqual(await ids('dF'), ['bk1']);
  dutiesSwitch(db, false);
  assert.deepEqual(await ids('dF'), []);
  await assert.rejects(take('dF'), fails('fleet-duties-off'));
  nothingAssigned(db);
  assert.deepEqual(await ids('dA'), ['bk1']);
});

test('DUTIES OFF bids: none is placed, and one placed before is not awarded', async (t) => {
  const db = world(t);
  await bidding();
  db.store.set('vendors/v1', { ...db.get('vendors/v1'), fleetBidding: true });
  await bid('dF');
  dutiesSwitch(db, false);
  await assert.rejects(bid('dF', 2100), fails('fleet-duties-off'));
  await assert.rejects(award('driver_dF'), fails('fleet-duties-off'));
  nothingAssigned(db);
});

test('DUTIES OFF priority dispatch leaves the fleet driver out', async (t) => {
  const db = world(t, { priority: true });
  dutiesSwitch(db, false);
  await publish();
  const d = db.get('priority_dispatches/bk1') ?? db.get('dispatch/bk1');
  assert.ok(!db.list('dispatch_offers').some((o) => o.driverId === 'dF'), 'no offer for the fleet driver');
  if (d) assert.ok(!d.ranking.some((r) => r.driverId === 'dF'));
});

test('DUTIES OFF the vendor still assigns the driver themselves', async (t) => {
  const db = world(t, { trip: 'rental' });
  dutiesSwitch(db, false);
  await publish({ audience: 'vendors' });
  await claim('v1');
  await assign();
  assert.equal(db.get('bookings/bk1').assignedDriverId, 'dF');
});
