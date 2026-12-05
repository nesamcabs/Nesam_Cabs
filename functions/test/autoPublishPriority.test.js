// Auto Publish and Driver Priority Dispatch share one publish step (marketplace.ts publishDuty): approval → queued → published,
// the first group, the fallback, one winner, and Bidding on its own flow. Real callables over the in-memory database
// (test/support/memoryDb.js): security rules, indexes and real transaction contention are not exercised (transactions run one
// after another, so "at the same time" is checked for a single result, not for Firestore retries).
// Run: npm run build && node --test test/autoPublishPriority.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const P = require('../lib/domain/priorityScore');
const PD = require('../lib/priorityDispatch');
const { postBookingToMarketplace } = require('../lib/marketplace');
const { claimMarketplaceDuty, submitMarketplaceBid } = require('../lib/claims');
const { approveBooking, autoApproveIfEnabled } = require('../lib/bookingOps');
const { runAutoPublish } = require('../lib/autoPublish');

const HOUR = 3600000;
const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
const fails = (code) => (e) => { assert.equal(e?.details?.code, code, `${e?.message} (${e?.details?.code})`); return true; };
const ON = { login: true, online: true, active: true, trip: false };
const DRIVERS = ['dA', 'dB', 'dC', 'dD', 'dE'];
const TRIPS = { dA: 12, dB: 9, dC: 6, dD: 2, dE: 0 };

function world(t, { autoPublish = {}, autoApprove = false, autoApproveOff, status = 'Pending', priority = true } = {}) {
  const now = Date.now();
  const seed = {
    'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': { bookingRules: { autoApprove, ...(autoApproveOff ? { autoApproveOff } : {}), autoPublish: { enabled: true, tripTypes: ['all'], mode: 'fixed', audience: 'drivers', ...autoPublish } } },
    'vehicle_categories/sedan': { name: 'Sedan', tariffClass: 'sedan', seatingCapacity: 4, status: 'Active' },
    [PD.CONFIG_DOC]: { ...P.DEFAULT_PRIORITY_SETTINGS, version: 1, services: { local: { enabled: priority, radiusKm: 25 }, airport: { enabled: priority, radiusKm: 40 }, outstation: { enabled: priority, radiusKm: 0 } } },
    'bookings/bk1': {
      bookingId: 'NSM1001', status, fareVerified: true, tripType: 'One Way', service: 'Outstation', fare: 3000, distanceKm: 75,
      pickup: 'Theni', drop: 'Madurai', pickupLat: 10.01, pickupLng: 77.47, dropLat: 9.92, dropLng: 78.12, date: '2026-12-01', time: '10:00',
      pickupAt: Timestamp.fromMillis(now + 5 * HOUR), vehicleCategory: 'Sedan', vehicleCategoryId: 'sedan', dutyClass: 'sedan', passengerSeatsRequired: 4,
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
  return install(t, seed);
}

const approve = () => approveBooking.run(request('admin1', { bookingId: 'bk1' }));
const manual = (data = {}) => postBookingToMarketplace.run(request('admin1', { booking: 'bk1', mode: 'accept_offer', audience: 'drivers', republish: false, ...data }));
const claim = (uid) => claimMarketplaceDuty.run(request(uid, { bookingId: 'bk1' }));
const notes = (db, title) => db.list('driver_notifications').filter((n) => n.title === title).map((n) => n.recipientId).sort();
const dispatchEvents = (db, type) => db.list('priority_dispatch/bk1/events').filter((e) => e.type === type);
const published = (db) => db.list('bookings/bk1/events').filter((e) => e.type === 'posted_to_marketplace');
const queue = (db) => db.store.set('bookings/bk1', { ...db.get('bookings/bk1'), autoPublish: { state: 'queued', mode: 'fixed', audience: 'drivers', attempts: 0 } });
const pastDeadline = (db) => db.store.set('priority_dispatch/bk1', { ...db.get('priority_dispatch/bk1'), firstStageEndsAt: Timestamp.fromMillis(Date.now() - 1000) });

/** One dispatch cycle, one publication, the first group told once, each at the same moment. */
function assertDispatchedOnce(db) {
  const m = db.get('marketplace_trips/bk1');
  assert.deepEqual([m.status, m.audience, m.mode, m.offeredPayout], ['Dispatching', 'drivers', 'accept_offer', 2000]);
  const d = db.get('priority_dispatch/bk1');
  assert.deepEqual([d.cycle, d.state, d.groupIds], [1, 'first_stage', ['dA', 'dB', 'dC']]);
  assert.equal(dispatchEvents(db, 'published').length, 1);
  assert.equal(published(db).length, 1);
  assert.deepEqual(notes(db, 'Priority duty for you'), ['dA', 'dB', 'dC']);
  assert.deepEqual(notes(db, 'New trip available'), [], 'no ordinary announcement beside the priority one');
  assert.equal(new Set(['dA', 'dB', 'dC'].map((id) => db.get(`dispatch_offers/bk1__${id}`).createdAt.toMillis())).size, 1);
  assert.equal(db.get('dispatch_offers/bk1__dD'), undefined);
  assert.equal(db.get('bookings/bk1').priorityDispatch.state, 'first_stage');
}

test('manual approval with Auto Publish on: Fixed payout + Drivers starts one priority dispatch; the customer fare is unchanged', async (t) => {
  const db = world(t);
  const r = await approve();
  assert.equal(r.published, true);
  assertDispatchedOnce(db);
  const b = db.get('bookings/bk1');
  assert.deepEqual([b.status, b.autoPublish.state, b.fare, b.publishAudience], ['Approved', 'published', 3000, 'drivers']);
  assert.deepEqual([published(db)[0].auto, published(db)[0].mode, published(db)[0].audience], [true, 'fixed', 'drivers']);
  // The same event again (a retry, a duplicate delivery) changes nothing.
  assert.equal((await runAutoPublish('bk1')).state, 'skipped');
  assertDispatchedOnce(db);
});

test('Auto Approve with Auto Publish on takes the same path', async (t) => {
  const db = world(t, { autoApprove: true });
  assert.equal(await autoApproveIfEnabled('bk1'), true);
  assertDispatchedOnce(db);
});

test('Auto Approve skips a service switched off; the office can still approve it, and other services are not affected', async (t) => {
  const db = world(t, { autoApprove: true, autoApproveOff: ['one_way'] });
  assert.equal(await autoApproveIfEnabled('bk1'), false);
  assert.equal(db.get('bookings/bk1').status, 'Pending');
  assert.equal(db.get('marketplace_trips/bk1'), undefined);
  assert.equal((await approve()).published, true);
  assertDispatchedOnce(db);
});

test('Auto Approve still takes a service that is on when another one is switched off', async (t) => {
  const db = world(t, { autoApprove: true, autoApproveOff: ['rental', 'airport'] });
  assert.equal(await autoApproveIfEnabled('bk1'), true);
  assertDispatchedOnce(db);
});

test('Auto Publish off: approval publishes nothing; a booking already waiting is never published by the system', async (t) => {
  const db = world(t, { autoPublish: { enabled: false } });
  const r = await approve();
  assert.equal(r.published, false);
  assert.equal(db.get('bookings/bk1').autoPublish, undefined);
  db.store.set('settings/operations', { bookingRules: { autoPublish: { enabled: true, tripTypes: ['all'], mode: 'fixed', audience: 'drivers' } } });
  assert.equal((await runAutoPublish('bk1')).state, 'skipped');
  assert.equal(db.get('marketplace_trips/bk1'), undefined);
  await manual();
  assertDispatchedOnce(db);
  assert.equal(published(db)[0].auto, false);
});

for (const first of ['manual', 'auto']) {
  test(`manual and automatic publish at the same time (${first} first): one publication, one dispatch`, async (t) => {
    const db = world(t, { status: 'Approved' });
    queue(db);
    const calls = first === 'manual' ? [manual(), runAutoPublish('bk1')] : [runAutoPublish('bk1'), manual()];
    const res = await Promise.allSettled(calls);
    assert.ok(res.every((x) => x.status === 'fulfilled'), res.map((x) => x.reason?.message).join());
    assertDispatchedOnce(db);
    assert.ok(['published', 'manual'].includes(db.get('bookings/bk1').autoPublish.state));
  });
}

test('a repeated manual publish while dispatching is a duplicate; a different payout is refused', async (t) => {
  const db = world(t, { status: 'Approved' });
  const one = await manual();
  assert.equal(one.priority.groupSize, 3);
  assert.equal((await manual()).duplicate, true);
  await assert.rejects(manual({ payout: 2100 }), fails('dispatching'));
  assertDispatchedOnce(db);
});

test('fallback: nobody accepts in time, so every remaining eligible driver gets it at once; then exactly one is assigned', async (t) => {
  const db = world(t);
  await approve();
  await assert.rejects(claim('dD'), fails('not-released'));
  assert.equal((await PD.advancePriorityDispatch('bk1')).changed, false, 'not before the deadline');
  pastDeadline(db);
  const r = await PD.advancePriorityDispatch('bk1', { source: 'sweep' });
  assert.deepEqual([r.state, r.offered], ['open_to_all', 2]);
  assert.equal(new Set(['dD', 'dE'].map((id) => db.get(`dispatch_offers/bk1__${id}`).createdAt.toMillis())).size, 1);
  assert.deepEqual(notes(db, 'New trip available'), ['dD', 'dE']);
  const res = await Promise.allSettled([claim('dD'), claim('dE'), claim('dA')]);
  assert.equal(res.filter((x) => x.status === 'fulfilled').length, 1);
  assert.ok(res.filter((x) => x.status === 'rejected').every((x) => x.reason.details?.code === 'taken'));
  const b = db.get('bookings/bk1');
  assert.equal(b.status, 'Assigned');
  assert.equal(b.assignedDriverId, db.get('priority_dispatch/bk1').acceptedBy);
  assert.equal(b.fare, 3000);
});

test('concurrent accepts in the first stage of an auto-published duty: one winner, outsiders refused', async (t) => {
  const db = world(t);
  await approve();
  const res = await Promise.allSettled([claim('dC'), claim('dA'), claim('dB'), claim('dE')]);
  assert.equal(res.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(db.get('bookings/bk1').assignedDriverId, 'dC');
  assert.equal(dispatchEvents(db, 'accepted').length, 1);
  await assert.rejects(claimMarketplaceDuty.run(request('v1', { bookingId: 'bk1' })), (e) => ['taken', 'drivers-only'].includes(e.details?.code));
});

test('Bidding to Drivers keeps its own flow: an open post with escalation, driver bids, no priority dispatch, no vendor bid', async (t) => {
  const db = world(t, { autoPublish: { mode: 'bid' } });
  assert.equal((await approve()).published, true);
  const m = db.get('marketplace_trips/bk1');
  assert.deepEqual([m.status, m.mode, m.audience, m.startOffer, m.ceiling, m.escalation.enabled], ['Open', 'bid_review', 'drivers', 1800, 2000, true], 'starts 10% below the driver payout, which is the most');
  assert.equal(m.priority, undefined);
  assert.equal(db.get('priority_dispatch/bk1'), undefined);
  await assert.rejects(submitMarketplaceBid.run(request('v1', { tripId: 'bk1', rate: 1900, autoAcceptConsent: true })), fails('drivers-only'));
  assert.equal((await submitMarketplaceBid.run(request('dD', { tripId: 'bk1', rate: 1900 }))).ok, true);
  assert.equal(db.get('marketplace_trips/bk1').status, 'Bidding');
  assert.equal(db.get('bookings/bk1').status, 'Approved', 'a bid assigns nobody');
});

test('priority off for the service, or a Vendors audience: the ordinary open post, no dispatch', async (t) => {
  const db = world(t, { priority: false });
  await approve();
  assert.deepEqual([db.get('marketplace_trips/bk1').status, db.get('marketplace_trips/bk1').audience], ['Open', 'drivers']);
  assert.equal(db.get('priority_dispatch/bk1'), undefined);
});

test('Vendors audience never starts a driver dispatch', async (t) => {
  const db = world(t, { autoPublish: { audience: 'vendors' } });
  await approve();
  assert.deepEqual([db.get('marketplace_trips/bk1').status, db.get('marketplace_trips/bk1').audience], ['Open', 'vendors']);
  assert.equal(db.get('priority_dispatch/bk1'), undefined);
  assert.deepEqual(notes(db, 'Priority duty for you'), []);
  assert.deepEqual(notes(db, 'New trip available'), []);
});

// ── The two switches, in all four combinations ─────────────────────────────
for (const mode of ['fixed', 'bid']) {
  for (const autoApprove of [false, true]) {
    for (const autoPublishOn of [false, true]) {
      test(`Auto Approve ${autoApprove ? 'ON' : 'OFF'} + Auto Publish ${autoPublishOn ? 'ON' : 'OFF'} (${mode})`, async (t) => {
        const db = world(t, { autoApprove, autoPublish: { enabled: autoPublishOn, mode }, priority: false });
        // What happens to a new booking by itself.
        assert.equal(await autoApproveIfEnabled('bk1'), autoApprove);
        assert.equal(db.get('bookings/bk1').status, autoApprove ? 'Approved' : 'Pending');
        assert.equal(!!db.get('marketplace_trips/bk1'), autoApprove && autoPublishOn);
        // With Auto Approve off the office presses Approve.
        if (!autoApprove) assert.equal((await approve()).published, autoPublishOn);
        assert.equal(!!db.get('marketplace_trips/bk1'), autoPublishOn);
        // With Auto Publish off it waits in To publish until the office publishes it.
        if (!autoPublishOn) {
          assert.equal(db.get('bookings/bk1').autoPublish, undefined);
          await manual({ mode: mode === 'bid' ? 'bid_review' : 'accept_offer', ...(mode === 'bid' ? { escalation: { enabled: true, ceiling: 2400 } } : {}) });
        }
        assert.equal(db.get('marketplace_trips/bk1').mode, mode === 'bid' ? 'bid_review' : 'accept_offer');
        assert.deepEqual([published(db).length, published(db)[0].auto, published(db)[0].mode, published(db)[0].audience], [1, autoPublishOn, mode, 'drivers']);
        assert.equal(db.get('bookings/bk1').fare, 3000);
      });
    }
  }
}

// ── A payout with paise ────────────────────────────────────────────────────
test('a saved payout of ₹5,338.02 is published exactly, kept on an edit that does not change it, and refused as a typed override with paise', async (t) => {
  const db = world(t, { status: 'Approved', autoPublish: { enabled: false }, priority: false });
  db.store.set('bookings/bk1', { ...db.get('bookings/bk1'), fare: 8000, fareBreakdown: { total: 8000, gst: 381 }, pricing: { model: 'one_way_standard', partner: { mode: 'NORMAL_RATE', basePaise: 533802 } } });
  const first = await manual();
  assert.equal(first.offeredPayout, 5338.02);
  assert.equal(db.get('marketplace_trips/bk1').offeredPayout, 5338.02);
  // Changing only the terms: the drawer sends keepPayout, never a rounded amount.
  const edit = await postBookingToMarketplace.run(request('admin1', { booking: 'bk1', mode: 'accept_offer', keepPayout: true, note: 'Terms updated by office' }));
  assert.equal(edit.offeredPayout, 5338.02);
  assert.equal(db.get('marketplace_trips/bk1').audience, 'drivers', 'an edit keeps the audience');
  await assert.rejects(postBookingToMarketplace.run(request('admin1', { booking: 'bk1', mode: 'accept_offer', payout: 5338.5, note: 'typed with paise' })), /whole rupees/);
  assert.equal(db.get('marketplace_trips/bk1').offeredPayout, 5338.02);
  const b = db.get('bookings/bk1');
  assert.deepEqual([b.fare, b.fareBreakdown], [8000, { total: 8000, gst: 381 }], 'the customer fare and GST are untouched');
});

test('publishing never recalculates the customer side, and a first Publish cannot overwrite an automatic one', async (t) => {
  const db = world(t, { priority: false });
  const money = { fare: 3000, fareBreakdown: { total: 3000, taxableAmount: 2857.14, gst: 142.86, gstRate: 0.05 }, paymentPlan: { option: 'part', percent: 20, advanceAmount: 600 }, paymentStatus: 'Unpaid' };
  db.store.set('bookings/bk1', { ...db.get('bookings/bk1'), ...money });
  await approve();
  await assert.rejects(manual({ mode: 'bid_review', audience: 'vendors', escalation: { enabled: true, ceiling: 2500 } }), fails('already-published'));
  assert.deepEqual([db.get('marketplace_trips/bk1').mode, db.get('marketplace_trips/bk1').audience], ['accept_offer', 'drivers']);
  const b = db.get('bookings/bk1');
  for (const [k, v] of Object.entries(money)) assert.deepEqual(b[k], v, k);
});
