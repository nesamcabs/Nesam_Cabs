// A Local / Rental "Ride now" is booked for the current time: no minimum notice, drivers on Local Duty get it at once, it stays
// open until its claim cutoff, and whoever takes it late gets the full no-show wait. Scheduled pickups keep the old rules.
// Real callables over the in-memory database (test/support/memoryDb.js); Firestore rules and the emulator are not exercised here.
// Run: npm run build && node --test test/rideNow.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const { DEFAULT_BOOKING_WINDOW, pickupWindowProblem, rideNowAsked, rideNowWindow } = require('../lib/domain/advanceBooking');
const { pickupGone } = require('../lib/domain/localShift');
const { bookingRulesOf, commitmentFor, lifecycleActionOf } = require('../lib/domain/bookingRules');
const M = require('../lib/marketplace');
const L = require('../lib/localShifts');

const MIN = 60000;
const NOW = new Date('2026-11-29T10:00:00Z');
const at = (min) => new Date(NOW.getTime() + min * MIN);

test('only a Local Pickup & Drop (One Way) or a Rental can be a Ride now', () => {
  assert.equal(rideNowAsked('now', 'One Way'), true);
  assert.equal(rideNowAsked('now', 'Local Rental'), true);
  for (const type of ['Round Trip', 'Multicity', 'Airport Taxi', undefined]) assert.equal(rideNowAsked('now', type), false, String(type));
  assert.equal(rideNowAsked('scheduled', 'One Way'), false);
  assert.equal(rideNowAsked(undefined, 'Local Rental'), false);
});

test('a Ride now is accepted for the current time; every other pickup keeps the 30 minutes', () => {
  const now = rideNowWindow(DEFAULT_BOOKING_WINDOW);
  assert.equal(pickupWindowProblem(at(0), NOW, now), '');
  assert.equal(pickupWindowProblem(at(1), NOW, now), '');
  assert.equal(pickupWindowProblem(at(-10), NOW, now), '', 'arrived late');
  assert.notEqual(pickupWindowProblem(at(-11), NOW, now), '', 'too old');
  assert.notEqual(pickupWindowProblem(at(31 * 1440), NOW, now), '', 'still inside the horizon');
  assert.match(pickupWindowProblem(at(1), NOW), /at least 30 minutes/);
});

test('past its pickup a scheduled duty is gone; a Ride now stays open until its claim cutoff', () => {
  const t = NOW.getTime();
  assert.equal(pickupGone(false, t + MIN, null, t), false);
  assert.equal(pickupGone(false, t, t + 30 * MIN, t), true);
  assert.equal(pickupGone(undefined, t - MIN, t + 30 * MIN, t), true);
  assert.equal(pickupGone(true, t - 5 * MIN, t + 25 * MIN, t), false);
  assert.equal(pickupGone(true, t - 31 * MIN, t - MIN, t), true);
  assert.equal(pickupGone(true, t - 29 * MIN, null, t), false);
  assert.equal(pickupGone(true, t - 31 * MIN, null, t), true);
});

test('the driver no-show wait of a Ride now counts from when the duty was taken', () => {
  const rules = bookingRulesOf({ bookingRules: { graceMinutes: 30, driverNoShowWaitMinutes: 15 } });
  const t = NOW.getTime();
  const taken = commitmentFor('driver', 'dA', 'Driver A', 'accepted', rules, null, t);
  const b = { status: 'Assigned', tripSubStatus: 'Not Started', assignedDriverId: 'dA', pickupAt: Timestamp.fromMillis(t - 25 * MIN), partnerCommitment: taken };
  assert.equal(lifecycleActionOf({ ...b, pickupChoice: 'now' }, rules, t + MIN), null);
  assert.equal(lifecycleActionOf({ ...b, pickupChoice: 'now' }, rules, t + 15 * MIN).failure, 'driver_no_show');
  assert.equal(lifecycleActionOf(b, rules, t + MIN).failure, 'driver_no_show', 'a scheduled pickup keeps its own time');
});

// ── On the driver's Local Duty ───────────────────────────────────────────────

const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
const ON = { login: true, online: true, active: true, trip: false };
const DOCS = { identityProof: { files: ['x'] } };
const FLEET = { rcFiles: ['x'], insuranceFiles: ['x'], fcFiles: ['x'], permitFiles: ['x'], vehiclePhotos: ['x'] };

/** A local Rental booked "now": its pickup is the moment it was booked, `agoMs` before this. */
function world(t, { agoMs = MIN, pickupChoice = 'now' } = {}) {
  const now = Date.now();
  const seed = {
    'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': { bookingRules: {} },
    'vehicle_categories/sedan': { name: 'Sedan', tariffClass: 'sedan', seatingCapacity: 4, status: 'Active' },
    'bookings/bk1': {
      bookingId: 'NSM1001', status: 'Pending', fareVerified: true, fare: 900, autoReleaseEligible: true, pickupChoice,
      tripType: 'Local Rental', service: 'Local Rental', distanceKm: 40, rentalHours: 4,
      pickup: 'Theni', drop: 'Theni', pickupLat: 10.01, pickupLng: 77.47, dropLat: 10.01, dropLng: 77.47, date: '2026-12-01', time: '10:00',
      createdAt: Timestamp.fromMillis(now - agoMs), pickupAt: Timestamp.fromMillis(now - agoMs),
      vehicleCategory: 'Sedan', vehicleCategoryId: 'sedan', dutyClass: 'sedan', passengerSeatsRequired: 4,
      pricing: { model: 'rental_package', rentalHours: 4, partner: { mode: 'NORMAL_RATE', basePaise: 60000 } },
    },
    'vendors/v1': { status: 'APPROVED', companyName: 'Fleet One', documents: DOCS, fleet: FLEET },
  };
  // dA is an owner driver, dF a vendor's driver.
  for (const [id, vendorId] of [['dA', ''], ['dF', 'v1']]) {
    seed[`drivers/${id}`] = { status: 'Approved', name: `Driver ${id.slice(1)}`, phone: '+919800000000', vendorId, presenceStatus: 'Online', assignedVehicleId: `v_${id}`, vehicleType: 'Sedan', licenseExpiry: '2031-01-01', rating: 3 };
    seed[`vehicles/v_${id}`] = { vendorId, assignedDriverId: id, vehicleNumber: `TN60${id}`, category: 'Sedan', vehicleClass: 'sedan', seatingCapacity: 4, docStatus: 'Approved', status: 'Active', insuranceExpiry: '2031-01-01', fitnessExpiry: '2031-01-01', permitExpiry: '2031-01-01', pucExpiry: '2031-01-01', rcExpiry: '2031-01-01' };
    seed[`driver_presence/${id}`] = { at: Timestamp.fromMillis(now - 10000), lat: 10.01, lng: 77.47 };
    seed[`driver_activity/${id}`] = { lastBeatMs: now - 30000, lastState: ON, days: {} };
    seed[`local_shifts/s_${id}`] = { driverId: id, vendorId, vehicleId: `v_${id}`, status: 'Active', services: ['rental', 'pickup_drop'], endsAt: Timestamp.fromMillis(now + 10 * 60 * MIN), centre: { lat: 10.01, lng: 77.47 }, radiusKm: 10, vehicleClass: 'sedan', verification: { status: 'Submitted', submittedAt: Timestamp.fromMillis(now - 1000) } };
  }
  return install(t, seed);
}

const orders = async (uid) => (await L.localShiftBoard.run(request(uid, { shiftId: `s_${uid}` }))).orders;
const take = (uid) => L.takeLocalOrder.run(request(uid, { shiftId: `s_${uid}`, bookingId: 'bk1' }));

for (const [who, id] of [['an owner driver', 'dA'], ['a vendor driver', 'dF']]) {
  test(`a Ride now booked for the current time is on the Local Duty of ${who}, not shown late, and can be taken`, async (t) => {
    const db = world(t);
    assert.equal((await M.releaseLocalBooking('bk1', 'instant')).released, true);
    assert.equal(db.get('marketplace_trips/bk1').rideNow, true);
    const [order] = await orders(id);
    assert.deepEqual([order?.id, order?.overdue, order?.pickupAtMs >= Date.now() - 5000], ['bk1', false, true]);
    await take(id);
    assert.deepEqual([db.get('bookings/bk1').status, db.get('bookings/bk1').assignedDriverId], ['Assigned', id]);
  });
}

test('a Ride now nobody took by its claim cutoff leaves Local Duty and cannot be taken', async (t) => {
  const db = world(t);
  await M.releaseLocalBooking('bk1', 'instant');
  db.store.set('marketplace_trips/bk1', { ...db.get('marketplace_trips/bk1'), claimCutoffAt: Timestamp.fromMillis(Date.now() - MIN) });
  assert.deepEqual(await orders('dA'), []);
  await assert.rejects(take('dA'), (e) => e?.details?.code === 'expired');
});

test('a scheduled booking whose pickup has passed is still not offered', async (t) => {
  world(t, { pickupChoice: 'scheduled' });
  await M.releaseLocalBooking('bk1', 'instant');
  assert.deepEqual(await orders('dA'), []);
});
