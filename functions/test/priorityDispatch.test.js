// Automatic Driver Priority Dispatch: the score, the ranking, time counting, and the whole publish → first group → fallback →
// accept / decline / cancel / manual assignment flow, through the real callables over the in-memory database.
// This is not the Firebase emulator: security rules, indexes and real transaction contention are not exercised here (the
// in-memory store runs transactions one after another, so a concurrent accept is checked for a single winner, not for retries).
// Run: npm run build && node --test test/priorityDispatch.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const P = require('../lib/domain/priorityScore');
const PD = require('../lib/priorityDispatch');
const { postBookingToMarketplace } = require('../lib/marketplace');
const { claimMarketplaceDuty } = require('../lib/claims');
const { cancelBooking, assignDriver } = require('../lib/bookingOps');

const S = P.DEFAULT_PRIORITY_SETTINGS;
const HOUR = 3600000;
const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
const fails = (code) => (e) => { assert.equal(e?.details?.code, code, `${e?.message} (${e?.details?.code})`); return true; };

// ── Score ───────────────────────────────────────────────────────────────────

test('the worked example: 12 trips, 18 eligible hours, 4.8★ × 15 → 24 + 26.25 + 23.625 = 73.875, shown 73.88', () => {
  const s = P.priorityScore({ completedTrips: 12, eligibleHours: 18, ratingSum: 4.8 * 15, ratingCount: 15 }, S);
  assert.equal(s.trips.points, 24);
  assert.equal(s.hours.points, 26.25);
  assert.equal(s.rating.points, 23.625);
  assert.equal(s.total, 73.875);
  assert.equal(s.display, '73.88');
  assert.equal(s.rating.average, 4.8);
});

test('targets cap each part, and a new driver starts from the prior, not from a first rating', () => {
  const full = P.priorityScore({ completedTrips: 50, eligibleHours: 100, ratingSum: 5 * 200, ratingCount: 200 }, S);
  assert.equal(full.trips.points, 40);
  assert.equal(full.hours.points, 35);
  const fresh = P.priorityScore({ completedTrips: 0, eligibleHours: 0, ratingSum: 0, ratingCount: 0 }, S);
  assert.equal(fresh.total, 22.5);
  assert.equal(fresh.rating.average, null, 'no actual rating is invented: the profile says "No ratings yet"');
  // One 5★ review moves the rating part a little (24.75 → 22.5 + 0.416…), not to the top.
  const one = P.priorityScore({ completedTrips: 0, eligibleHours: 0, ratingSum: 5, ratingCount: 1 }, S);
  assert.ok(one.rating.points < 23 && one.rating.points > 22.5, String(one.rating.points));
});

test('equal scores: the driver offered longest ago first (never offered first), then the stable driver ID; display rounding is never used', () => {
  const rows = [
    { driverId: 'b', score: 50, lastOfferedAtMs: 1000 },
    { driverId: 'c', score: 50, lastOfferedAtMs: 500 },
    { driverId: 'a', score: 50, lastOfferedAtMs: 500 },
    { driverId: 'z', score: 50, lastOfferedAtMs: null },
    { driverId: 'x', score: 50.004, lastOfferedAtMs: 9999 },
  ];
  assert.deepEqual(P.rankDrivers(rows).map((r) => r.driverId), ['x', 'z', 'a', 'c', 'b']);
});

test('settings: the three weights must add up to 100, every value has a range', () => {
  const good = { ...S, services: { local: { enabled: true, radiusKm: 25 }, airport: { enabled: false, radiusKm: 40 }, outstation: { enabled: false, radiusKm: 0 } } };
  assert.equal(P.validatePrioritySettings(good).ok, true);
  assert.match(P.validatePrioritySettings({ ...good, weights: { trips: 40, hours: 35, rating: 30 } }).error, /add up to 100/);
  assert.match(P.validatePrioritySettings({ ...good, firstStageSeconds: 5 }).error, /10 to 600/);
  assert.match(P.validatePrioritySettings({ ...good, groupSize: 2.5 }).error, /0 to 20/);
  // Stored settings with a bad sum fall back to the defaults rather than ranking on wrong weights.
  assert.deepEqual(P.prioritySettingsOf({ weights: { trips: 90, hours: 90, rating: 90 } }).weights, S.weights);
});

// ── Time counting ───────────────────────────────────────────────────────────

const ON = { login: true, online: true, active: true, trip: false };
const beats = (times, state = ON, start = null) => times.reduce((rec, t) => P.creditHeartbeat(rec, t, typeof state === 'function' ? state(t) : state, 180).record, start);

test('heartbeats count time once, even from two phones at once; a stale gap counts nothing', () => {
  const t0 = Date.parse('2026-11-25T04:00:00Z');
  const phoneA = [0, 60, 120, 180].map((s) => t0 + s * 1000);
  const phoneB = [30, 90, 150].map((s) => t0 + s * 1000);
  const both = beats([...phoneA, ...phoneB].sort((a, b) => a - b));
  const day = both.days[P.istDay(t0)];
  assert.equal(day.active, 180, 'three minutes, not six');
  // App closed for 10 minutes (no heartbeats), then back: the gap is a stale session.
  const stale = beats([t0, t0 + 60000, t0 + 11 * 60000, t0 + 12 * 60000]);
  assert.equal(stale.days[P.istDay(t0)].active, 120);
});

test('time on a trip or offline is not Active Duty Hours; login and trip hours are kept apart', () => {
  const t0 = Date.parse('2026-11-25T04:00:00Z');
  // Heartbeats at 0, 60, 120, 180, 240 s. The trip starts between the 60 s and the 120 s heartbeat (the server first sees it at 120 s).
  // A gap is credited to a kind only when the kind was true at BOTH of its ends, so the 60→120 gap, which straddles the change,
  // counts as neither available nor trip time: the conservative choice, nobody is credited time the server cannot vouch for.
  // Available: 0→60 = 60 s. Trip: 120→180 and 180→240 = 120 s. Signed in and online the whole 240 s.
  const state = (t) => (t < t0 + 120000 ? ON : { login: true, online: true, active: false, trip: true });
  const rec = beats([0, 60, 120, 180, 240].map((s) => t0 + s * 1000), state);
  const day = rec.days[P.istDay(t0)];
  assert.deepEqual([day.login, day.online, day.active, day.trip], [240, 240, 60, 120]);
  const offline = beats([0, 60, 120].map((s) => t0 + s * 1000), { login: true, online: false, active: false, trip: false });
  assert.deepEqual([offline.days[P.istDay(t0)].login, offline.days[P.istDay(t0)].active], [120, 0]);
});

test('the score counts at most 8 Active Duty Hours a day over the last 7 India days; midnight splits a heartbeat gap', () => {
  const now = Date.parse('2026-11-29T10:00:00Z');
  const days = {};
  for (let i = 0; i < 9; i++) days[P.istDay(now - i * P.DAY_MS)] = { login: 12 * 3600, online: 11 * 3600, active: (i === 0 ? 10 : 2) * 3600, trip: 3600 };
  const h = P.hoursSummary(days, now, 7, 8);
  assert.equal(h.active, 10 + 6 * 2, 'hours shown are not capped');
  assert.equal(h.eligible, 8 + 6 * 2, 'the score uses the daily cap');
  // 23:59:30 → 00:00:30 India time: 30 s on each day.
  const before = Date.parse('2026-11-28T18:29:30Z');
  const rec = beats([before, before + 60000]);
  assert.equal(rec.days['2026-11-28'].active, 30);
  assert.equal(rec.days['2026-11-29'].active, 30);
});

// ── The flow ────────────────────────────────────────────────────────────────

const DRIVERS = ['dA', 'dB', 'dC', 'dD', 'dE'];
const TRIPS = { dA: 12, dB: 9, dC: 6, dD: 2, dE: 0 };

function world(t, { settings = {}, pickupInMs = 5 * HOUR, groupSize = 3 } = {}) {
  const now = Date.now();
  const seed = {
    'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': {},
    'vehicle_categories/sedan': { name: 'Sedan', tariffClass: 'sedan', seatingCapacity: 4, status: 'Active' },
    [PD.CONFIG_DOC]: { ...S, groupSize, version: 3, services: { local: { enabled: true, radiusKm: 25 }, airport: { enabled: true, radiusKm: 40 }, outstation: { enabled: true, radiusKm: 0 } }, ...settings },
    'bookings/bk1': {
      bookingId: 'NSM1001', status: 'Approved', fareVerified: true, tripType: 'One Way', service: 'Outstation', fare: 3000, distanceKm: 75,
      pickup: 'Theni', drop: 'Madurai', pickupLat: 10.01, pickupLng: 77.47, dropLat: 9.92, dropLng: 78.12, date: '2026-12-01', time: '10:00',
      pickupAt: Timestamp.fromMillis(now + pickupInMs), vehicleCategory: 'Sedan', vehicleCategoryId: 'sedan', dutyClass: 'sedan', passengerSeatsRequired: 4,
      pricing: { model: 'one_way_standard', partner: { mode: 'NORMAL_RATE', basePaise: 200000 } },
    },
    'vendors/v1': { status: 'APPROVED', companyName: 'Fleet One', documents: { identityProof: { files: ['x'] } }, fleet: { rcFiles: ['x'], insuranceFiles: ['x'], fcFiles: ['x'], permitFiles: ['x'], vehiclePhotos: ['x'] } },
  };
  for (const id of DRIVERS) {
    seed[`drivers/${id}`] = { status: 'Approved', name: `Driver ${id.slice(1)}`, phone: '+919800000000', vendorId: '', presenceStatus: 'Online', assignedVehicleId: `v_${id}`, licenseExpiry: '2031-01-01' };
    seed[`vehicles/v_${id}`] = { vendorId: '', assignedDriverId: id, vehicleNumber: `TN60${id}`, category: 'Sedan', vehicleClass: 'sedan', seatingCapacity: 4, docStatus: 'Approved', status: 'Active', insuranceExpiry: '2031-01-01', fitnessExpiry: '2031-01-01', permitExpiry: '2031-01-01', pucExpiry: '2031-01-01', rcExpiry: '2031-01-01' };
    seed[`driver_activity/${id}`] = { lastBeatMs: now - 30000, lastState: ON, days: {} };
    for (let i = 0; i < TRIPS[id]; i++) seed[`bookings/done_${id}_${i}`] = { status: 'Completed', assignedDriverId: id, completedAt: Timestamp.fromMillis(now - (i + 1) * HOUR) };
  }
  const db = install(t, seed);
  return { db, now };
}

const publish = (data = {}) => postBookingToMarketplace.run(request('admin1', { booking: 'bk1', mode: 'accept_offer', audience: 'drivers', ...data }));
const claim = (uid) => claimMarketplaceDuty.run(request(uid, { bookingId: 'bk1' }));
const decline = (uid) => PD.declineDispatchOffer.run(request(uid, { bookingId: 'bk1' }));
const offerOf = (db, uid) => db.get(`dispatch_offers/bk1__${uid}`);
const notes = (db, title) => db.list('driver_notifications').filter((n) => n.title === title).map((n) => n.recipientId).sort();
const events = (db) => db.list('priority_dispatch/bk1/events').map((e) => e.type);
const pastDeadline = (db) => db.store.set('priority_dispatch/bk1', { ...db.get('priority_dispatch/bk1'), firstStageEndsAt: Timestamp.fromMillis(Date.now() - 1000) });

test('1. the top three by score (A, B, C) get the duty at the same moment; B accepts first and only B is assigned', async (t) => {
  const { db } = world(t);
  const r = await publish();
  assert.equal(r.priority.groupSize, 3);
  assert.equal(r.priority.firstStageSeconds, 30);
  const m = db.get('marketplace_trips/bk1');
  assert.equal(m.status, 'Dispatching', 'never on the public Open feed');
  assert.equal(m.audience, 'drivers');
  const d = db.get('priority_dispatch/bk1');
  assert.deepEqual(d.groupIds, ['dA', 'dB', 'dC']);
  assert.equal(d.state, 'first_stage');
  assert.equal(d.settingsVersion, 3);
  assert.ok(d.ranking[0].score > d.ranking[1].score && d.ranking[0].display);
  assert.equal(new Set(['dA', 'dB', 'dC'].map((id) => offerOf(db, id).createdAt.toMillis())).size, 1, 'one moment for the whole group');
  assert.equal(offerOf(db, 'dD'), undefined);
  assert.deepEqual(notes(db, 'Priority duty for you'), ['dA', 'dB', 'dC']);
  // D (not in the group) is refused by the server during the first stage, whatever the app shows.
  await assert.rejects(claim('dD'), fails('not-released'));
  const won = await claim('dB');
  assert.equal(won.ok, true);
  const b = db.get('bookings/bk1');
  assert.deepEqual([b.status, b.assignedDriverId, db.get('marketplace_trips/bk1').status, db.get('priority_dispatch/bk1').state], ['Assigned', 'dB', 'Assigned', 'assigned']);
  assert.equal(offerOf(db, 'dB').status, 'Accepted');
  assert.deepEqual([offerOf(db, 'dA').status, offerOf(db, 'dC').status], ['Taken', 'Taken'], 'the others read "Duty already taken"');
  await assert.rejects(claim('dA'), (e) => e.details?.code === 'taken' && /already taken/.test(e.message));
  // B retrying (double tap, refreshed app) gets the same answer.
  assert.deepEqual(await claim('dB'), { ok: true, payout: b.driverPayout, kind: 'driver', already: true });
});

test('2. A declining alone keeps the first stage for B and C', async (t) => {
  const { db } = world(t);
  await publish();
  assert.equal((await decline('dA')).openedToAll, false);
  assert.equal(db.get('priority_dispatch/bk1').state, 'first_stage');
  assert.equal(offerOf(db, 'dA').status, 'Declined');
  await assert.rejects(claim('dD'), fails('not-released'));
  assert.equal((await decline('dA')).already, true, 'a repeated decline is the same decline');
  assert.equal((await claim('dC')).ok, true);
  assert.equal(db.get('bookings/bk1').assignedDriverId, 'dC');
});

test('3a. all three declining opens the duty to the rest at once; the decliners are not offered it again', async (t) => {
  const { db } = world(t);
  await publish();
  await decline('dA');
  await decline('dB');
  const last = await decline('dC');
  assert.equal(last.openedToAll, true);
  const d = db.get('priority_dispatch/bk1');
  assert.deepEqual([d.state, d.openReason, [...d.openIds].sort().join()], ['open_to_all', 'all_declined', 'dD,dE']);
  assert.deepEqual(notes(db, 'New trip available'), ['dD', 'dE']);
  await assert.rejects(claim('dA'), fails('declined'));
  assert.equal((await claim('dE')).ok, true);
});

test('3b. nobody answers: at the deadline the rest get it together, and group members who did not decline can still accept', async (t) => {
  const { db } = world(t);
  await publish();
  await decline('dA');
  // Before the deadline the switch does nothing.
  assert.equal((await PD.advancePriorityDispatch('bk1')).changed, false);
  pastDeadline(db);
  const r = await PD.advancePriorityDispatch('bk1', { source: 'queue' });
  assert.deepEqual([r.state, r.offered], ['open_to_all', 2]);
  assert.equal(new Set(['dD', 'dE'].map((id) => offerOf(db, id).createdAt.toMillis())).size, 1);
  assert.ok(events(db).includes('timeout') && events(db).includes('opened_to_all'));
  assert.deepEqual(db.list('priority_dispatch/bk1/events').find((e) => e.type === 'timeout').driverIds, ['dB', 'dC']);
  // The queue, the app countdown and the sweep all firing again: no second opening, no new offers, no duplicate notifications.
  await PD.advancePriorityDispatch('bk1', { force: true, source: 'tick' });
  await PD.priorityDispatchTick.run(request('dD', { bookingId: 'bk1' }));
  await PD.runPriorityDispatchSweep();
  assert.equal(events(db).filter((e) => e === 'opened_to_all').length, 1);
  assert.deepEqual(notes(db, 'New trip available'), ['dD', 'dE']);
  assert.equal((await claim('dC')).ok, true, 'C from the first group, who did not decline');
});

test('3c. the deadline passed but no job ran yet: the server still lets a second-stage driver accept', async (t) => {
  const { db } = world(t);
  await publish();
  pastDeadline(db);
  assert.equal(offerOf(db, 'dE'), undefined);
  assert.equal((await claim('dE')).ok, true);
  assert.equal(db.get('priority_dispatch/bk1').acceptedBy, 'dE');
  assert.equal(offerOf(db, 'dE').status, 'Accepted');
});

test('4a. an empty first group (size 0) does not wait: every eligible driver gets it at once', async (t) => {
  const { db } = world(t, { groupSize: 0 });
  const r = await publish();
  assert.equal(r.priority.groupSize, 0);
  const d = db.get('priority_dispatch/bk1');
  assert.deepEqual([d.state, d.openReason, d.openIds.length], ['open_to_all', 'empty_group', 5]);
});

test('4b. for a pickup that is soon, a stale session or an offline driver is not eligible; a new driver ranks on the prior', async (t) => {
  const { db, now } = world(t, { pickupInMs: 40 * 60000 });
  db.store.set('driver_activity/dA', { lastBeatMs: now - 20 * 60000, lastState: ON, days: {} }); // app closed 20 minutes ago
  db.store.set('drivers/dB', { ...db.get('drivers/dB'), presenceStatus: 'Offline' });
  db.store.set('drivers/dX', { status: 'Approved', name: 'New Driver', vendorId: '', presenceStatus: 'Online', assignedVehicleId: 'v_dX', licenseExpiry: '2031-01-01' });
  db.store.set('vehicles/v_dX', { ...db.get('vehicles/v_dE'), assignedDriverId: 'dX', vehicleNumber: 'TN60X' });
  db.store.set('driver_activity/dX', { lastBeatMs: now - 10000, lastState: ON, days: {} });
  const r = await PD.previewPriorityRanking.run(request('admin1', { booking: 'NSM1001' }));
  assert.equal(r.requireOnline, true);
  const why = Object.fromEntries(r.excluded.map((x) => [x.driverId, x.reason]));
  assert.match(why.dA, /stale/);
  assert.match(why.dB, /Not online/);
  const x = r.eligible.find((e) => e.driverId === 'dX');
  assert.equal(x.score, 22.5);
  assert.equal(x.ratingAverage, null);
  assert.deepEqual(r.group, r.eligible.slice(0, 3).map((e) => e.driverId), 'the group is the top three of the eligible');
  assert.equal(db.get('marketplace_trips/bk1'), undefined, 'a preview never publishes');
  assert.equal(db.get('priority_dispatch/bk1'), undefined);
});

test('4d. vendor drivers are ranked with owner-drivers: their vehicle must be their own vendor\'s, the vendor approved and verified', async (t) => {
  const { db, now } = world(t);
  db.store.set('drivers/dF', { status: 'Approved', name: 'Fleet Driver', vendorId: 'v1', presenceStatus: 'Online', assignedVehicleId: 'v_dF', licenseExpiry: '2031-01-01' });
  db.store.set('vehicles/v_dF', { ...db.get('vehicles/v_dE'), vendorId: 'v1', assignedDriverId: 'dF', vehicleNumber: 'TN60F' });
  db.store.set('driver_activity/dF', { lastBeatMs: now - 10000, lastState: ON, days: {} });
  db.store.set('drivers/dG', { status: 'Approved', name: 'Other Fleet', vendorId: 'v2', presenceStatus: 'Online', assignedVehicleId: 'v_dG', licenseExpiry: '2031-01-01' });
  db.store.set('vehicles/v_dG', { ...db.get('vehicles/v_dE'), vendorId: 'v1', assignedDriverId: 'dG', vehicleNumber: 'TN60G' });
  db.store.set('vendors/v2', { status: 'SUSPENDED' });
  db.store.set('vendors/v3', { status: 'APPROVED', companyName: 'No Papers' });
  db.store.set('drivers/dH', { status: 'Approved', name: 'Unverified Fleet', vendorId: 'v3', presenceStatus: 'Online', assignedVehicleId: 'v_dH', licenseExpiry: '2031-01-01' });
  db.store.set('vehicles/v_dH', { ...db.get('vehicles/v_dE'), vendorId: 'v3', assignedDriverId: 'dH', vehicleNumber: 'TN60H' });
  let r = await PD.previewPriorityRanking.run(request('admin1', { booking: 'bk1' }));
  const f = r.eligible.find((e) => e.driverId === 'dF');
  assert.equal(f.vendorId, 'v1');
  assert.match(r.excluded.find((x) => x.driverId === 'dG').reason, /vendor is not approved/);
  assert.match(r.excluded.find((x) => x.driverId === 'dH').reason, /documents are not verified/);
});

/** Fleet driver dF of vendor v1, a strong history so they are in the first group. */
function addFleetDriver(db, now) {
  db.store.set('drivers/dF', { status: 'Approved', name: 'Fleet Driver', phone: '+919800000009', vendorId: 'v1', presenceStatus: 'Online', assignedVehicleId: 'v_dF', licenseExpiry: '2031-01-01' });
  db.store.set('vehicles/v_dF', { ...db.get('vehicles/v_dE'), vendorId: 'v1', assignedDriverId: 'dF', vehicleNumber: 'TN60F' });
  db.store.set('driver_activity/dF', { lastBeatMs: now - 10000, lastState: ON, days: {} });
  for (let i = 0; i < 20; i++) db.store.set(`bookings/done_dF_${i}`, { status: 'Completed', assignedDriverId: 'dF', completedAt: Timestamp.fromMillis(now - (i + 1) * HOUR) });
}

test('4e. a vendor driver in the first group accepts a priority Drivers-only duty: the trip is theirs, the vendor is paid once', async (t) => {
  const { db, now } = world(t);
  addFleetDriver(db, now);
  await publish();
  assert.ok(db.get('priority_dispatch/bk1').groupIds.includes('dF'));
  assert.deepEqual(notes(db, 'Priority duty for you').includes('dF'), true);
  assert.equal(db.list('vendor_notifications').length, 0, 'the vendor panel is not told about the offer');
  const r = await claim('dF');
  assert.equal(r.ok, true);
  const b = db.get('bookings/bk1');
  assert.deepEqual([b.status, b.assignedDriverId, b.assignedVehicleId, b.assignedVendorId, b.vendorPayout, b.driverPayout], ['Assigned', 'dF', 'v_dF', 'v1', 2000, undefined]);
  assert.equal(db.get('marketplace_trips/bk1').assignedDriverId, 'dF');
  assert.equal(db.get('priority_dispatch/bk1').acceptedBy, 'dF');
  assert.equal(offerOf(db, 'dA').status, 'Taken');
  assert.deepEqual(await claim('dF'), { ok: true, payout: 2000, kind: 'driver', already: true });
  await assert.rejects(claimMarketplaceDuty.run(request('v1', { bookingId: 'bk1' })), fails('taken'));
});

test('4f. with priority off a vendor driver accepts a Drivers-only or All-partners duty directly, never a Vendors-only one, and cannot bid', async (t) => {
  const off = { local: { enabled: false, radiusKm: 25 }, airport: { enabled: false, radiusKm: 40 }, outstation: { enabled: false, radiusKm: 0 } };
  await t.test('vendors', async (tt) => {
    const { db, now } = world(tt, { settings: { services: off } });
    addFleetDriver(db, now);
    await publish({ audience: 'vendors' });
    await assert.rejects(claim('dF'), fails('vendors-only'));
    assert.equal(db.get('bookings/bk1').status, 'Approved');
  });
  // Rule (29 Nov, final): All eligible partners — owner drivers, vendor drivers and vendors all take part.
  await t.test('all', async (tt) => {
    const { db, now } = world(tt, { settings: { services: off } });
    addFleetDriver(db, now);
    await publish({ audience: 'all' });
    assert.equal(db.list('driver_notifications').some((n) => n.recipientId === 'dF'), true, 'told about an All-partners duty');
    assert.equal((await claim('dF')).ok, true);
    const b = db.get('bookings/bk1');
    assert.deepEqual([b.assignedDriverId, b.assignedVendorId, b.vendorPayout, b.driverPayout], ['dF', 'v1', 2000, undefined]);
    // The duty is already that vendor's: asking again answers "already yours" and changes nothing.
    assert.equal((await claimMarketplaceDuty.run(request('v1', { bookingId: 'bk1' }))).already, true);
    assert.deepEqual([db.get('bookings/bk1').assignedDriverId, db.get('bookings/bk1').vendorPayout], ['dF', 2000]);
  });
  const { db, now } = world(t, { settings: { services: off } });
  addFleetDriver(db, now);
  await publish();
  assert.equal(db.list('driver_notifications').some((n) => n.recipientId === 'dF'), true, 'told about a Drivers-only duty');
  assert.equal(db.list('vendor_notifications').length, 0);
  await assert.rejects(claimMarketplaceDuty.run(request('v1', { bookingId: 'bk1' })), fails('drivers-only'));
  assert.equal((await claim('dF')).ok, true);
  assert.equal(db.get('bookings/bk1').assignedVendorId, 'v1');
});

test('4g. a vendor driver whose vendor documents are missing, or whose car is not their vendor\'s, cannot accept', async (t) => {
  const off = { local: { enabled: false, radiusKm: 25 }, airport: { enabled: false, radiusKm: 40 }, outstation: { enabled: false, radiusKm: 0 } };
  const { db, now } = world(t, { settings: { services: off } });
  addFleetDriver(db, now);
  await publish();
  db.store.set('vehicles/v_dF', { ...db.get('vehicles/v_dF'), vendorId: 'v9' });
  await assert.rejects(claim('dF'), /does not belong to this partner/);
  db.store.set('vehicles/v_dF', { ...db.get('vehicles/v_dF'), vendorId: 'v1' });
  db.store.set('vendors/v1', { status: 'APPROVED', companyName: 'Fleet One' });
  await assert.rejects(claim('dF'), fails('documents-required'));
});

test('4c. a vendor never gets a driver-only duty: not on its feed, refused on accept, also with priority off', async (t) => {
  const { db } = world(t, { settings: { services: { local: { enabled: false, radiusKm: 25 }, airport: { enabled: false, radiusKm: 40 }, outstation: { enabled: false, radiusKm: 0 } } } });
  await publish();
  const m = db.get('marketplace_trips/bk1');
  assert.deepEqual([m.status, m.audience], ['Open', 'drivers'], 'priority off: the existing open post, for drivers only');
  assert.equal(db.get('priority_dispatch/bk1'), undefined);
  await assert.rejects(claimMarketplaceDuty.run(request('v1', { bookingId: 'bk1' })), fails('drivers-only'));
  assert.equal((await claim('dD')).ok, true, 'any eligible driver takes it as before');
});

test('5a. two accepts at the same time: exactly one driver gets it', async (t) => {
  const { db } = world(t);
  await publish();
  const res = await Promise.allSettled([claim('dA'), claim('dC'), claim('dB')]);
  assert.equal(res.filter((x) => x.status === 'fulfilled').length, 1);
  assert.ok(res.filter((x) => x.status === 'rejected').every((x) => x.reason.details?.code === 'taken'));
  assert.equal(db.list('priority_dispatch/bk1/events').filter((e) => e.type === 'accepted').length, 1);
});

test('5b. publishing again while it is being dispatched changes nothing: same cycle, group, timer and notifications', async (t) => {
  const { db } = world(t);
  await publish();
  const before = db.get('priority_dispatch/bk1');
  const again = await publish();
  assert.equal(again.duplicate, true);
  const after = db.get('priority_dispatch/bk1');
  assert.deepEqual([after.cycle, after.groupIds, after.firstStageEndsAt.toMillis()], [before.cycle, before.groupIds, before.firstStageEndsAt.toMillis()]);
  assert.deepEqual(notes(db, 'Priority duty for you'), ['dA', 'dB', 'dC']);
});

test('5c. a cancelled booking ends the offers and the timer; a late accept or the deadline job does nothing', async (t) => {
  const { db } = world(t);
  await publish();
  await cancelBooking.run(request('admin1', { bookingId: 'bk1', reason: 'Customer called to cancel' }));
  assert.equal(db.get('priority_dispatch/bk1').state, 'cancelled');
  assert.deepEqual(['dA', 'dB', 'dC'].map((id) => offerOf(db, id).status), ['Withdrawn', 'Withdrawn', 'Withdrawn']);
  await assert.rejects(claim('dA'), fails('taken'));
  pastDeadline(db);
  assert.equal((await PD.advancePriorityDispatch('bk1')).changed, false);
  assert.equal(offerOf(db, 'dD'), undefined);
});

test('5d. the office assigns a driver by hand: the offers end and the history records who, when and why', async (t) => {
  const { db } = world(t);
  await publish();
  await assignDriver.run(request('admin1', { bookingId: 'bk1', driverId: 'dE', reason: 'Customer asked for this driver' }));
  const d = db.get('priority_dispatch/bk1');
  assert.equal(d.state, 'manual');
  assert.equal(d.manual.driverId, 'dE');
  assert.ok(events(db).includes('manual_assigned'));
  assert.equal(offerOf(db, 'dA').status, 'Taken');
  await assert.rejects(claim('dB'), fails('taken'));
});

test('5e. past the booking\'s acceptance cutoff with nobody: the cycle is Unassigned and the office is told', async (t) => {
  const { db } = world(t, { pickupInMs: 5 * HOUR });
  await publish();
  db.store.set('bookings/bk1', { ...db.get('bookings/bk1'), claimCutoffAt: Timestamp.fromMillis(Date.now() - 1000) });
  await PD.runPriorityDispatchSweep();
  assert.equal(db.get('priority_dispatch/bk1').state, 'unassigned');
  assert.equal(db.get('bookings/bk1').priorityDispatch.state, 'unassigned');
  assert.equal(offerOf(db, 'dA').status, 'Expired');
  assert.ok(db.list('admin_notifications').some((n) => /^Unassigned/.test(n.title)));
});

test('6. priority switched off for the service: the existing publish to every partner still works', async (t) => {
  const { db } = world(t, { settings: { services: { local: { enabled: true, radiusKm: 25 }, airport: { enabled: true, radiusKm: 40 }, outstation: { enabled: false, radiusKm: 0 } } } });
  const r = await postBookingToMarketplace.run(request('admin1', { booking: 'bk1', mode: 'accept_offer' }));
  assert.equal(r.priority, undefined);
  assert.deepEqual([db.get('marketplace_trips/bk1').status, db.get('marketplace_trips/bk1').audience], ['Open', 'all']);
  assert.equal((await claimMarketplaceDuty.run(request('v1', { bookingId: 'bk1' }))).kind, 'vendor');
});

test('settings are saved with version, who, when and why; preview can try unsaved values', async (t) => {
  const { db } = world(t);
  const body = { ...S, services: { local: { enabled: true, radiusKm: 20 }, airport: { enabled: false, radiusKm: 40 }, outstation: { enabled: true, radiusKm: 0 } } };
  await assert.rejects(PD.savePriorityDispatchSettings.run(request('admin1', { settings: { ...body, weights: { trips: 50, hours: 35, rating: 25 } }, reason: 'Trying new weights' })), /add up to 100/);
  await assert.rejects(PD.savePriorityDispatchSettings.run(request('admin1', { settings: body, reason: '' })), /reason/);
  const r = await PD.savePriorityDispatchSettings.run(request('admin1', { settings: body, reason: 'Start with Local and Outstation', expectedVersion: 3 }));
  assert.equal(r.version, 4);
  const hist = db.list('dispatch_config_history')[0];
  assert.deepEqual([hist.version, hist.byName, hist.reason, hist.previous.version], [4, 'Office', 'Start with Local and Outstation', 3]);
  assert.ok(db.list('audit_logs').some((a) => a.action === 'priority_dispatch_settings_saved'));
  const p = await PD.previewPriorityRanking.run(request('admin1', { booking: 'bk1', settings: { ...body, groupSize: 2 } }));
  assert.equal(p.group.length, 2);
});

test('a review the office leaves out of the score (with a reason, audited) no longer counts', async (t) => {
  const { db, now } = world(t);
  db.store.set('driverRatings/bk_old', { driverId: 'dE', stars: 1, createdAt: Timestamp.fromMillis(now - 2 * P.DAY_MS), bookingId: 'bk_old' });
  const before = (await PD.previewPriorityRanking.run(request('admin1', { booking: 'bk1' }))).eligible.find((e) => e.driverId === 'dE');
  await assert.rejects(PD.setRatingScoreExclusion.run(request('admin1', { ratingId: 'bk_old', excluded: true, reason: 'no' })), /reason/);
  await PD.setRatingScoreExclusion.run(request('admin1', { ratingId: 'bk_old', excluded: true, reason: 'Customer rated the wrong trip' }));
  const after = (await PD.previewPriorityRanking.run(request('admin1', { booking: 'bk1' }))).eligible.find((e) => e.driverId === 'dE');
  assert.equal(before.ratingCount, 1);
  assert.equal(after.ratingCount, 0);
  assert.ok(after.score > before.score);
  assert.equal(db.get('driverRatings/bk_old').scoreExclusion.reason, 'Customer rated the wrong trip');
  assert.ok(db.list('audit_logs').some((a) => a.action === 'driver_rating_excluded_from_score'));
});

test('the activity heartbeat reads the state on the server: a trip in hand is trip time, not available duty time', async (t) => {
  const { db, now } = world(t);
  db.store.set('driver_activity/dA', { lastBeatMs: now - 60000, lastState: ON, days: {} });
  db.store.set('bookings/running', { status: 'Ongoing', assignedDriverId: 'dA', tripSubStatus: 'Trip Started' });
  const r = await PD.driverActivityPing.run(request('dA', { deviceId: 'x' }));
  assert.deepEqual(r.state, { login: true, online: true, active: false, trip: true });
  const day = db.get('driver_activity/dA').days[P.istDay(Date.now())];
  assert.equal(day.active ?? 0, 0);
  assert.ok(day.login >= 59 && day.login <= 61);
});
