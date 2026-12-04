// Offer audience (Drivers only / Vendors only) on every partner path, and the Auto Publish retry job. Real callables over the
// in-memory database (test/support/memoryDb.js): Firestore security rules, indexes and real transaction contention are NOT
// exercised here (transactions run one after another).
// Run: npm run build && node --test test/audienceAndRetry.test.js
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

// ── Drivers only ────────────────────────────────────────────────────────────

for (const priority of [false, true]) {
  const label = `Drivers only, priority ${priority ? 'ON' : 'OFF'}`;

  // Option B (29 Nov): eligible Owner Drivers AND Vendor Drivers see and accept a Drivers-only duty; the vendor never does.
  test(`${label}: drivers (owner and vendor drivers) are told, the vendor is not and cannot accept it; a driver can`, async (t) => {
    const db = world(t, { priority });
    await publish({ audience: 'drivers' });
    assert.equal(db.get('marketplace_trips/bk1').status, priority ? 'Dispatching' : 'Open');
    assert.deepEqual(told(db, 'vendor_notifications'), []);
    assert.ok(told(db, 'driver_notifications').length > 0);
    if (priority) assert.ok(db.get('priority_dispatch/bk1').ranking.some((r) => r.driverId === 'dF'), 'the vendor driver is ranked with the owners');
    else assert.ok(told(db, 'driver_notifications').includes('dF'));
    await assert.rejects(claim('v1'), fails('drivers-only'));
    nothingAssigned(db);
    assert.equal((await claim('dA')).kind, 'driver');
  });

  test(`${label}: a vendor driver accepts it and the vendor is the payee`, async (t) => {
    // With priority on, only one driver in the group keeps this test independent of the tie-break order.
    const db = world(t, { priority });
    if (priority) fs.doc(PD.CONFIG_DOC).set({ ...db.get(PD.CONFIG_DOC), groupSize: 0 }, { merge: true });
    await publish({ audience: 'drivers' });
    assert.equal((await claim('dF')).kind, 'driver');
    const b = db.get('bookings/bk1');
    assert.deepEqual([b.assignedDriverId, b.assignedVendorId, b.vendorPayout, b.driverPayout], ['dF', 'v1', 2000, undefined]);
  });

  test(`${label}, Round Trip: a fleet driver cannot request it for the vendor`, async (t) => {
    const db = world(t, { priority, trip: 'roundTrip' });
    await publish({ audience: 'drivers' });
    await assert.rejects(T.requestRoundTripDuty.run(request('dF', { bookingId: 'bk1' })), fails(priority ? 'taken' : 'drivers-only'));
    assert.equal(db.list('driver_trip_requests').length, 0);
    nothingAssigned(db);
  });

  // Rule (29 Nov, final): a vendor driver on Local Duty is offered Drivers-only Local / Rental orders too; with priority on,
  // only once the dispatch offers the duty to them.
  test(`${label}, Local: the owner-driver board lists it; a fleet driver gets it on Local Duty once it is theirs to take`, async (t) => {
    const db = world(t, { priority, trip: 'rental', pickupInMs: 10 * 60000 });
    await publish({ audience: 'drivers' });
    if (priority) {
      // dF is not in the first priority group of this world: not offered yet, and a direct take is refused.
      assert.deepEqual((await board('dF')).orders, []);
      await assert.rejects(take('dF'), fails('not-released'));
    } else assert.deepEqual((await board('dF')).orders.map((o) => o.id), ['bk1']);
    nothingAssigned(db);
    if (!priority) {
      assert.deepEqual((await board('dA')).orders.map((o) => o.id), ['bk1']);
      assert.equal((await take('dA')).ok, true);
      assert.equal(db.get('bookings/bk1').assignedDriverId, 'dA');
      assert.equal(db.get('bookings/bk1').assignedVendorId, undefined);
    }
  });

  test(`${label}, Bidding: a vendor bid is refused, an owner-driver bid is taken and can be awarded`, async (t) => {
    const db = world(t, { priority });
    await bidding({ audience: 'drivers' });
    assert.equal(db.get('marketplace_trips/bk1').status, 'Open', 'bidding never goes through priority dispatch');
    await assert.rejects(bid('v1'), fails('drivers-only'));
    assert.equal((await bid('dB')).ok, true);
    await award('driver_dB');
    assert.equal(db.get('bookings/bk1').assignedDriverId, 'dB');
  });
}

test('Drivers only: an earlier vendor bid cannot be awarded and an earlier round-trip request cannot be approved', async (t) => {
  const db = world(t, { trip: 'roundTrip' });
  await publish({ audience: 'all', mode: 'accept_offer' });
  const filed = await T.requestRoundTripDuty.run(request('dF', { bookingId: 'bk1' }));
  await bidding({ audience: 'all' });
  await bid('v1');
  await bidding({ audience: 'drivers' });
  await assert.rejects(award('vendor_v1'), fails('drivers-only'));
  db.store.set('marketplace_trips/bk1', { ...db.get('marketplace_trips/bk1'), status: 'Open' });
  await assert.rejects(T.decideDriverTripRequest.run(request('v1', { requestId: filed.requestId, decision: 'approve' })), fails('drivers-only'));
  nothingAssigned(db);
});

// ── Vendors only ────────────────────────────────────────────────────────────

for (const priority of [false, true]) {
  test(`Vendors only, priority ${priority ? 'ON' : 'OFF'}: only vendors are told; an owner-driver cannot accept; a vendor can at once, even with release waves`, async (t) => {
    const db = world(t, { priority, waves: true });
    await publish({ audience: 'vendors' });
    assert.deepEqual([db.get('marketplace_trips/bk1').status, db.get('marketplace_trips/bk1').audience], ['Open', 'vendors']);
    assert.equal(db.get('priority_dispatch/bk1'), undefined);
    assert.deepEqual(told(db, 'driver_notifications'), []);
    assert.deepEqual(told(db, 'vendor_notifications'), ['v1']);
    await assert.rejects(claim('dA'), fails('vendors-only'));
    await assert.rejects(M.assignIndependentDriver.run(request('admin1', { tripId: 'bk1', driverId: 'dA' })), fails('vendors-only'));
    nothingAssigned(db);
    assert.equal((await claim('v1')).kind, 'vendor');
  });
}

test('Vendors only: an old notification does not let an owner-driver in after the audience changed', async (t) => {
  const db = world(t);
  await publish({ audience: 'all' });
  assert.ok(told(db, 'driver_notifications').includes('dA'), 'told while it was open to all');
  await publish({ audience: 'vendors' });
  await assert.rejects(claim('dA'), fails('vendors-only'));
  nothingAssigned(db);
});

// Rule (29 Nov, final): only the vendor claims a Vendors-only duty; its driver gets it once the vendor assigns it.
test('Vendors only, Local: neither an owner-driver nor a fleet driver sees or takes it', async (t) => {
  const db = world(t, { trip: 'rental' });
  await publish({ audience: 'vendors' });
  for (const id of ['dA', 'dF']) {
    assert.deepEqual((await board(id)).orders, []);
    await assert.rejects(take(id), fails('vendors-only'));
  }
  nothingAssigned(db);
});

test('Vendors only, Bidding: an owner-driver bid is refused and cannot be awarded; the vendor bid works', async (t) => {
  const db = world(t);
  await bidding({ audience: 'all' });
  await bid('dA');
  await bidding({ audience: 'vendors' });
  await assert.rejects(bid('dB'), fails('vendors-only'));
  await assert.rejects(award('driver_dA'), fails('vendors-only'));
  assert.equal((await bid('v1')).ok, true);
  await award('vendor_v1');
  assert.equal(db.get('bookings/bk1').assignedVendorId, 'v1');
});

test('Audience all keeps the existing rules: both sides can bid, and an unstamped older offer is stamped all', async (t) => {
  const db = world(t);
  await bidding();
  assert.equal((await bid('dA')).ok, true);
  assert.equal((await bid('v1')).ok, true);
  const { audience, ...legacy } = db.get('marketplace_trips/bk1');
  db.store.set('marketplace_trips/bk1', legacy);
  assert.deepEqual(await M.backfillOfferAudience(), { checked: 1, updated: 1 });
  assert.equal(db.get('marketplace_trips/bk1').audience, 'all');
});

// ── Local release keeps its hands off ───────────────────────────────────────

const local = { autoReleaseEligible: true };

test('local release does not overwrite a priority dispatch or announce it to everyone', async (t) => {
  const db = world(t, { priority: true, trip: 'rental', booking: local });
  await publish({ audience: 'drivers' });
  const before = told(db, 'driver_notifications');
  assert.deepEqual(await M.releaseLocalBooking('bk1', 'before_pickup'), { released: false, reason: 'priority dispatch' });
  assert.equal(db.get('marketplace_trips/bk1').status, 'Dispatching');
  assert.deepEqual(told(db, 'driver_notifications'), before);
});

test('local release never widens an earlier audience, and leaves queued or held Auto Publish bookings alone', async (t) => {
  const db = world(t, { trip: 'rental', booking: local });
  for (const state of ['queued', 'review']) {
    db.store.set('bookings/bk1', { ...db.get('bookings/bk1'), autoPublish: { state, mode: 'fixed', audience: 'vendors' } });
    assert.equal((await M.releaseLocalBooking('bk1', 'before_pickup')).reason, 'auto publish pending');
    assert.equal(db.get('marketplace_trips/bk1'), undefined);
  }
  db.store.set('bookings/bk1', { ...db.get('bookings/bk1'), autoPublish: undefined });
  db.store.set('marketplace_trips/bk1', { status: 'Closed', audience: 'vendors' });
  assert.equal((await M.releaseLocalBooking('bk1', 'before_pickup')).released, true);
  assert.equal(db.get('marketplace_trips/bk1').audience, 'vendors');
  assert.deepEqual(told(db, 'driver_notifications'), []);
});

// ── Auto Publish retry ──────────────────────────────────────────────────────

/** Makes the next `count` transactions fail like an unreachable database, after letting `skip` of them through. */
function breakTransactions(t, count, skip = 0) {
  const inner = fs.runTransaction;
  let seen = 0;
  t.mock.method(fs, 'runTransaction', (fn) => {
    seen += 1;
    return seen > skip && seen <= skip + count ? Promise.reject(Object.assign(new Error('UNAVAILABLE: connection lost'), { code: 14 })) : inner(fn);
  });
}
const queued = { autoPublish: { state: 'queued', mode: 'fixed', audience: 'drivers', attempts: 0 } };
const ap = (db) => db.get('bookings/bk1').autoPublish;
const publications = (db) => db.list('bookings/bk1/events').filter((e) => e.type === 'posted_to_marketplace');
const adminNotes = (db) => db.list('admin_notifications').filter((n) => /NSM1001/.test(n.title));
const due = (db) => db.store.set('bookings/bk1', { ...db.get('bookings/bk1'), autoPublish: { ...ap(db), nextAttemptAt: Timestamp.fromMillis(Date.now() - 1000) } });
const onceEach = (list) => assert.equal(new Set(list).size, list.length, `told twice: ${list}`);

test('a passing fault at approval keeps the booking in To publish, queued, and the job publishes it once when the retry is due', async (t) => {
  const db = world(t, { status: 'Pending' });
  breakTransactions(t, 1, 1); // the approval commits, the publish does not
  const r = await approveBooking.run(request('admin1', { bookingId: 'bk1' }));
  assert.deepEqual([r.published, r.autoPublish.state], [false, 'queued']);
  assert.deepEqual([db.get('bookings/bk1').status, ap(db).state, ap(db).attempts], ['Approved', 'queued', 1]);
  assert.ok(ap(db).nextAttemptAt.toMillis() > Date.now());
  assert.equal(db.get('marketplace_trips/bk1'), undefined);
  assert.deepEqual(told(db, 'driver_notifications'), []);
  assert.equal((await runQueuedAutoPublishes()).published, 0, 'not before the retry is due');
  assert.equal((await runQueuedAutoPublishes(Date.now() + 61000)).published, 1);
  assert.deepEqual([ap(db).state, ap(db).notified, publications(db).length], ['published', true, 1]);
  const first = told(db, 'driver_notifications');
  assert.ok(first.length);
  onceEach(first);
  await runQueuedAutoPublishes(Date.now() + HOUR);
  assert.deepEqual(told(db, 'driver_notifications'), first);
  assert.equal(publications(db).length, 1);
});

test('two runs failing together count as one attempt; five failed attempts hand it to the office once, with the reason', async (t) => {
  const db = world(t, { booking: queued });
  const inner = fs.runTransaction;
  let publishFails = true;
  // Only the publish transaction fails (it is the one reading the commission policy etc.); the failure record is saved.
  let n = 0;
  t.mock.method(fs, 'runTransaction', (fn) => (publishFails && String(fn).includes('loadCommissionPolicy') ? Promise.reject(Object.assign(new Error('UNAVAILABLE'), { code: 14, n: n++ })) : inner(fn)));
  await Promise.all([runAutoPublish('bk1'), runAutoPublish('bk1'), runQueuedAutoPublishes()]);
  assert.deepEqual([ap(db).state, ap(db).attempts], ['queued', 1]);
  for (let i = 2; i <= 5; i++) { due(db); await runQueuedAutoPublishes(); }
  assert.deepEqual([ap(db).state, ap(db).attempts, ap(db).reason], ['review', 5, 'Publish review required']);
  assert.equal(db.get('bookings/bk1').status, 'Approved');
  assert.equal(adminNotes(db).length, 1);
  publishFails = false;
  due(db);
  assert.equal((await runQueuedAutoPublishes()).published, 0, 'held for the office: not retried');
  await publish({ audience: 'drivers', republish: false });
  assert.deepEqual([ap(db).state, publications(db).length], ['manual', 1]);
});

for (const [name, options, reason] of [
  ['no partner payout and no commission settings', { booking: { ...queued, pricing: { model: 'one_way_standard' } } }, 'Payout review required'],
  ['a payout above the customer fare', { booking: { ...queued, pricing: { model: 'one_way_standard', partner: { mode: 'NORMAL_RATE', basePaise: 900000 } } } }, 'Payout review required'],
  ['bidding that would already be closed', { booking: { autoPublish: { state: 'queued', mode: 'bid', audience: 'drivers' } }, pickupInMs: HOUR }, 'Bidding setup required'],
  ['an unverified fare', { booking: { ...queued, fareVerified: false } }, 'Fare verification required'],
]) {
  test(`${name}: stays in To publish with "${reason}", is not retried, and nobody is told`, async (t) => {
    const db = world(t, options);
    assert.equal((await runAutoPublish('bk1')).state, 'review');
    assert.deepEqual([db.get('bookings/bk1').status, ap(db).state, ap(db).reason], ['Approved', 'review', reason]);
    assert.ok(ap(db).detail);
    assert.equal(db.get('marketplace_trips/bk1'), undefined);
    assert.equal(db.list('bookings/bk1/events').filter((e) => e.type === 'auto_publish_failed' && e.reason === reason).length, 1);
    await Promise.all([runQueuedAutoPublishes(Date.now() + HOUR), runAutoPublish('bk1')]);
    assert.equal(adminNotes(db).length, 1);
    assert.deepEqual([told(db, 'driver_notifications'), told(db, 'vendor_notifications')], [[], []]);
    assert.equal(db.get('bookings/bk1').fare, 3000);
  });
}

for (const priority of [false, true]) {
  test(`duplicate jobs, a retry and a manual publish at once (priority ${priority ? 'ON' : 'OFF'}): one publication, one set of notices`, async (t) => {
    const db = world(t, { priority, booking: queued });
    const res = await Promise.allSettled([
      runQueuedAutoPublishes(), runQueuedAutoPublishes(), runAutoPublish('bk1'), publish({ audience: 'drivers', republish: false }), runAutoPublish('bk1'),
    ]);
    // The office's publish either wins or is told it is already published.
    for (const r of res) if (r.status === 'rejected') assert.equal(r.reason.details?.code, 'already-published', r.reason.message);
    await runQueuedAutoPublishes(Date.now() + HOUR);
    assert.equal(publications(db).length, 1);
    const sent = told(db, 'driver_notifications');
    assert.ok(sent.length);
    onceEach(sent);
    assert.deepEqual(told(db, 'vendor_notifications'), []);
    if (priority) assert.equal(db.list('priority_dispatch/bk1/events').filter((e) => e.type === 'published').length, 1);
  });
}

test('a notice that could not be stored after the publish is sent by the job, and only to those not yet told', async (t) => {
  const db = world(t, { booking: { autoPublish: { state: 'queued', mode: 'fixed', audience: 'vendors' } } });
  const inner = fs.collection;
  let broken = true;
  t.mock.method(fs, 'collection', (path) => {
    const c = inner(path);
    if (path !== 'vendor_notifications' || !broken) return c;
    return { ...c, doc: (id) => ({ ...c.doc(id), create: async () => { throw Object.assign(new Error('UNAVAILABLE'), { code: 14 }); } }) };
  });
  assert.equal((await runAutoPublish('bk1')).state, 'published');
  assert.deepEqual([ap(db).notified, told(db, 'vendor_notifications')], [false, []]);
  broken = false;
  await runQueuedAutoPublishes();
  assert.deepEqual([ap(db).notified, told(db, 'vendor_notifications')], [true, ['v1']]);
  // A process that stopped after sending but before recording it: the next run sends nothing twice.
  db.store.set('bookings/bk1', { ...db.get('bookings/bk1'), autoPublish: { ...ap(db), notified: false } });
  await Promise.all([runQueuedAutoPublishes(), runQueuedAutoPublishes()]);
  assert.deepEqual(told(db, 'vendor_notifications'), ['v1']);
  assert.deepEqual(told(db, 'driver_notifications'), []);
  assert.equal(publications(db).length, 1);
});

test('the real job runner retries a queued booking', async (t) => {
  const db = world(t, { booking: queued });
  t.mock.method(console, 'error', () => {});
  const report = await runPeriodicJobs();
  assert.equal(report.autoPublish.published, 1, JSON.stringify(report.autoPublish));
  assert.deepEqual([ap(db).state, publications(db).length], ['published', 1]);
});

test("the open admin panel's minute check retries a queued booking too", async (t) => {
  const db = world(t, { booking: queued });
  t.mock.method(console, 'error', () => {});
  const r = await runBookingAutoCancel.run(request('admin1', {}));
  assert.equal(r.autoPublish.published, 1, JSON.stringify(r.autoPublish));
  assert.equal(publications(db).length, 1);
});
