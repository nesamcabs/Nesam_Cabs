// Vendors in Priority Dispatch, the first group of an All-partners duty, Vendor Reliability, the Local Duty rule for immediate
// Local / Rental, and the customer's Ride now / Schedule choice.
// Real callables over the in-memory database (test/support/memoryDb.js). It runs transactions one at a time and does not
// evaluate Firestore rules or indexes: real simultaneous claims, the rules and the indexes need the emulator.
// Run: npm run build && node --test test/vendorPriorityReliability.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const P = require('../lib/domain/priorityScore');
const R = require('../lib/domain/vendorReliability');
const { rideNowOf } = require('../lib/domain/localShift');
const PD = require('../lib/priorityDispatch');
const VR = require('../lib/vendorReliability');
const M = require('../lib/marketplace');
const C = require('../lib/claims');
const L = require('../lib/localShifts');
const V = require('../lib/vendorDispatch');

const HOUR = 3600000;
const MIN = 60000;
const DAY = 24 * HOUR;
const stamp = (ms) => Timestamp.fromMillis(ms);
const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
const fails = (...codes) => (e) => { assert.ok(codes.includes(e?.details?.code), `${e?.message} (${e?.details?.code}), expected ${codes.join(' / ')}`); return true; };
const ON = { login: true, online: true, active: true, trip: false };
const OWNERS = ['dA', 'dB', 'dC', 'dD'];
const DOCS = { identityProof: { files: ['x'] } };
const FLEET = { rcFiles: ['x'], insuranceFiles: ['x'], fcFiles: ['x'], permitFiles: ['x'], vehiclePhotos: ['x'] };
const TRIPS = {
  oneWay: { tripType: 'One Way', service: 'Outstation', distanceKm: 75 },
  rental: { tripType: 'Local Rental', service: 'Local Rental', distanceKm: 40 },
};

function world(t, { trip = 'oneWay', pickupInMs = 5 * HOUR, priority = false, groupSize = 3 } = {}) {
  const now = Date.now();
  const services = Object.fromEntries(['local', 'airport', 'outstation'].map((k) => [k, { enabled: priority, radiusKm: k === 'outstation' ? 0 : 25 }]));
  const seed = {
    'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': { bookingRules: {} },
    'vehicle_categories/sedan': { name: 'Sedan', tariffClass: 'sedan', seatingCapacity: 4, status: 'Active' },
    [PD.CONFIG_DOC]: { ...P.DEFAULT_PRIORITY_SETTINGS, version: 1, groupSize, services },
    'bookings/bk1': {
      bookingId: 'NSM1001', status: 'Approved', fareVerified: true, ...TRIPS[trip], fare: 3000,
      pickup: 'Theni', drop: 'Madurai', pickupLat: 10.01, pickupLng: 77.47, dropLat: 9.92, dropLng: 78.12, date: '2026-12-01', time: '10:00',
      createdAt: stamp(now), pickupAt: stamp(now + pickupInMs), vehicleCategory: 'Sedan', vehicleCategoryId: 'sedan', dutyClass: 'sedan', passengerSeatsRequired: 4,
      pricing: { model: 'one_way_standard', partner: { mode: 'NORMAL_RATE', basePaise: 200000 } },
    },
    'vendors/v1': { status: 'APPROVED', companyName: 'Fleet One', documents: DOCS, fleet: FLEET },
  };
  for (const id of [...OWNERS, 'dF']) {
    const vendorId = id === 'dF' ? 'v1' : '';
    seed[`drivers/${id}`] = { status: 'Approved', name: `Driver ${id.slice(1)}`, phone: '+919800000000', vendorId, presenceStatus: 'Online', assignedVehicleId: `v_${id}`, vehicleType: 'Sedan', licenseExpiry: '2031-01-01', rating: 3 };
    seed[`vehicles/v_${id}`] = { vendorId, assignedDriverId: id, vehicleNumber: `TN60${id}`, category: 'Sedan', vehicleClass: 'sedan', seatingCapacity: 4, docStatus: 'Approved', status: 'Active', insuranceExpiry: '2031-01-01', fitnessExpiry: '2031-01-01', permitExpiry: '2031-01-01', pucExpiry: '2031-01-01', rcExpiry: '2031-01-01' };
    seed[`driver_presence/${id}`] = { at: stamp(now - 10000), lat: 10.01, lng: 77.47 };
    seed[`driver_activity/${id}`] = { lastBeatMs: now - 30000, lastState: ON, days: {} };
    seed[`local_shifts/s_${id}`] = { driverId: id, vendorId, vehicleId: `v_${id}`, status: 'Active', services: ['rental', 'pickup_drop'], endsAt: stamp(now + 10 * HOUR), centre: { lat: 10.01, lng: 77.47 }, radiusKm: 10, vehicleClass: 'sedan', verification: { status: 'Submitted', submittedAt: Timestamp.fromMillis(now - 1000) } };
  }
  return install(t, seed);
}

const publish = (data = {}) => M.postBookingToMarketplace.run(request('admin1', { booking: 'bk1', mode: 'accept_offer', ...data }));
const claim = (uid) => C.claimMarketplaceDuty.run(request(uid, { bookingId: 'bk1' }));
const decline = (uid) => PD.declineDispatchOffer.run(request(uid, { bookingId: 'bk1' }));
const board = (uid) => L.localShiftBoard.run(request(uid, { shiftId: `s_${uid}` }));
const ids = async (uid) => (await board(uid)).orders.map((o) => o.id);
const booking = (db) => db.get('bookings/bk1');
const offerDoc = (db) => db.get('marketplace_trips/bk1');
const dispatchOf = (db) => db.get('priority_dispatch/bk1');
const offersOf = (db) => [...db.store.entries()].filter(([k]) => k.startsWith('dispatch_offers/')).map(([, v]) => v);
const partnerOf = (o) => o.vendorPartyId || o.driverId;
const told = (db, inbox) => db.list(inbox).filter((n) => n.title === 'New trip available' || n.title === 'Priority duty for you').map((n) => n.recipientId).sort();
const edit = (db, path, patch) => db.store.set(path, { ...db.get(path), ...patch });
const winnerRecord = (db) => { const b = booking(db); return JSON.stringify([b.assignedDriverId, b.assignedVendorId, b.driverPayout, b.vendorPayout, b.status, b.partnerCommitment?.partyId, dispatchOf(db)?.acceptedBy]); };

// ── The first group of an All-partners duty ─────────────────────────────────

const row = (id, kind, vendorId = '') => ({ id, kind, vendorId });
const pick = (rows, size, audience = 'all') => P.firstGroupOf(rows, size, audience).map((c) => c.id);
const V1 = row('V1', 'vendor', 'x'), V2 = row('V2', 'vendor', 'y'), F1 = row('F1', 'driver', 'x'), F2 = row('F2', 'driver', 'y'), O1 = row('O1', 'driver'), O2 = row('O2', 'driver');

test('first group: the best of each side, however high the others of one side rank', () => {
  assert.deepEqual(pick([V1, V2, F1, F2, O1, O2], 3), ['V1', 'F1', 'O1']);
});
test('first group: a side with nobody eligible is filled by the best of the rest', () => {
  assert.deepEqual(pick([V1, V2, O1, O2], 3), ['V1', 'V2', 'O1']);
  assert.deepEqual(pick([O1, O2, F1, F2], 3), ['O1', 'O2', 'F1']);
  assert.deepEqual(pick([V1, V2], 3), ['V1', 'V2']);
  assert.deepEqual(pick([], 3), []);
});
test('first group: other group sizes', () => {
  assert.deepEqual(pick([V1, V2, F1, O1, O2], 5), ['V1', 'V2', 'F1', 'O1', 'O2']);
  assert.deepEqual(pick([V1, V2, F1, O1, O2], 4), ['V1', 'V2', 'F1', 'O1']);
  assert.deepEqual(pick([V1, V2, F1, O1], 2), ['V1', 'F1']);
  assert.deepEqual(pick([V1, F1, O1], 0), []);
});
test('first group: Drivers only stays the top N', () => {
  assert.deepEqual(pick([F1, F2, O1, O2], 3, 'drivers'), ['F1', 'F2', 'O1']);
});

for (const taker of ['v1', 'dF', 'owner']) {
  test(`All partners with priority: vendor, vendor driver and owner driver are offered together; ${taker} wins alone`, async (t) => {
    const db = world(t, { priority: true }); await publish({ audience: 'all' });
    const d = dispatchOf(db);
    const owner = d.groupIds.find((id) => OWNERS.includes(id));
    assert.deepEqual([d.groupIds.length, d.groupIds.includes('v1'), d.groupIds.includes('dF'), !!owner], [3, true, true, true], d.groupIds.join());
    const offers = offersOf(db);
    assert.deepEqual(offers.map(partnerOf).sort(), [...d.groupIds].sort());
    assert.deepEqual(offers.map((o) => [o.stage, o.status]), [[1, 'Offered'], [1, 'Offered'], [1, 'Offered']]);
    for (const field of ['createdAt', 'firstStageEndsAt']) {
      for (const o of offers) assert.equal(typeof o[field]?.toMillis?.(), 'number', field);
      assert.equal(new Set(offers.map((o) => o[field].toMillis())).size, 1, field);
    }
    // A vendor's offer never reads as a driver's (firestore.rules).
    const vendorOffer = offers.find((o) => o.vendorPartyId === 'v1');
    assert.deepEqual([vendorOffer.driverId, vendorOffer.partnerType], ['', 'vendor']);
    for (const id of d.groupIds) assert.ok(d.ranking.some((r) => r.driverId === id && r.rank >= 1), id);
    await assert.rejects(claim(OWNERS.find((id) => id !== owner)), fails('not-released'));
    const winner = taker === 'owner' ? owner : taker;
    await claim(winner);
    assert.equal(dispatchOf(db).acceptedBy, winner);
    const before = winnerRecord(db);
    for (const id of ['v1', 'dF', owner].filter((x) => x !== winner)) {
      // The vendor asking again for a duty its own driver took is told it is already theirs.
      if (winner === 'dF' && id === 'v1') assert.equal((await claim(id)).already, true);
      else await assert.rejects(claim(id), undefined, id);
      assert.equal(winnerRecord(db), before, id);
    }
  });
}

test('All partners with priority: with no eligible vendor, the free place goes to another eligible driver', async (t) => {
  const db = world(t, { priority: true }); edit(db, 'vendors/v1', { documents: {}, fleet: {} });
  await publish({ audience: 'all' });
  const g = dispatchOf(db).groupIds;
  assert.equal(g.length, 3, g.join());
  assert.ok(!g.includes('v1'));
});

test('Drivers only with priority: no vendor, the top three drivers of the ranking', async (t) => {
  const db = world(t, { priority: true }); await publish({ audience: 'drivers' });
  const d = dispatchOf(db);
  assert.deepEqual(d.groupIds, d.ranking.slice(0, 3).map((r) => r.driverId));
  assert.ok(d.ranking.every((r) => r.kind === 'driver'));
  await assert.rejects(claim('v1'));
});

test('Bidding with priority on stays the bidding flow', async (t) => {
  const db = world(t, { priority: true });
  await M.postBookingToMarketplace.run(request('admin1', { booking: 'bk1', mode: 'bid_review', audience: 'all', escalation: { enabled: true, ceiling: 2600 } }));
  assert.equal(dispatchOf(db), undefined);
  assert.notEqual(offerDoc(db).status, 'Dispatching');
});

// ── Decline and fallback ────────────────────────────────────────────────────

test('a vendor that declines cannot claim; when the whole group declines the rest get the duty at once', async (t) => {
  const db = world(t, { priority: true }); await publish({ audience: 'all' });
  const group = [...dispatchOf(db).groupIds];
  await decline('v1');
  await assert.rejects(claim('v1'), fails('declined'));
  assert.equal(dispatchOf(db).state, 'first_stage');
  for (const id of group.filter((x) => x !== 'v1')) await decline(id);
  const d = dispatchOf(db);
  assert.deepEqual([d.state, d.openReason], ['open_to_all', 'all_declined']);
  const second = offersOf(db).filter((o) => o.stage === 2 && o.status === 'Offered');
  assert.deepEqual(second.map(partnerOf).sort(), OWNERS.filter((id) => !group.includes(id)).sort());
  assert.equal(new Set(second.map((o) => o.createdAt.toMillis())).size, 1);
  await claim(partnerOf(second[0]));
  assert.equal(dispatchOf(db).state, 'assigned');
});

test('when the first stage times out the duty opens to everyone left, and the group can still accept', async (t) => {
  const db = world(t, { priority: true }); await publish({ audience: 'all' });
  const d = dispatchOf(db);
  const waiting = OWNERS.filter((id) => !d.groupIds.includes(id));
  const r = await PD.advancePriorityDispatch('bk1', { nowMs: d.firstStageEndsAt.toMillis() + 1 });
  assert.deepEqual([r.state, r.offered], ['open_to_all', waiting.length]);
  await claim('v1');
  assert.equal(booking(db).assignedVendorId, 'v1');
});

// ── Vendor Reliability ──────────────────────────────────────────────────────

test('reliability: under 5 records a measure is not enough data, and only the ranking starts it at 75', () => {
  const none = R.reliabilityOf({ good: 0, total: 0 }, { good: 0, total: 0 });
  assert.deepEqual([none.completion.rate, none.onTime.rate, none.score, none.rankingScore], [null, null, null, 75]);
  const four = R.reliabilityOf({ good: 4, total: 4 }, { good: 0, total: 4 });
  assert.deepEqual([four.completion.rate, four.onTime.rate, four.score, four.rankingScore], [null, null, null, 75]);
  const half = R.reliabilityOf({ good: 5, total: 5 }, { good: 0, total: 0 });
  assert.deepEqual([half.completion.rate, half.score, half.rankingScore], [100, null, 90]);
  const full = R.reliabilityOf({ good: 4, total: 5 }, { good: 3, total: 5 });
  assert.deepEqual([full.completion.rate, full.onTime.rate, full.score, full.rankingScore], [80, 60, 72, 72]);
});

test('reliability completion: completed and partner-fault duties count; customer and office cancellations do not', () => {
  const now = Date.now();
  const since = now - R.RELIABILITY_DAYS * DAY;
  const of = (b) => R.completionRecordsOf('b', b, since).map((r) => [r.vendorId, r.completed]);
  const recent = stamp(now - DAY), old = stamp(now - 31 * DAY);
  assert.deepEqual(of({ status: 'Completed', assignedVendorId: 'v1', completedAt: recent }), [['v1', true]]);
  assert.deepEqual(of({ status: 'Completed', assignedVendorId: 'v1', completedAt: old }), []);
  assert.deepEqual(of({ status: 'Cancelled', assignedVendorId: 'v1', cancellation: { at: recent, fault: 'driver' } }), [['v1', false]]);
  for (const fault of ['customer', 'company', '', undefined]) assert.deepEqual(of({ status: 'Cancelled', assignedVendorId: 'v1', cancellation: { at: recent, fault } }), [], String(fault));
  assert.deepEqual(of({ status: 'Approved', failures: [{ party: 'vendor', partyId: 'v2', at: recent }, { party: 'driver', partyId: 'dA', at: recent }, { party: 'vendor', partyId: 'v2', at: old }] }), [['v2', false]]);
});

test('reliability on-time assignment: named in time, named late, missed, or never due', () => {
  const now = Date.now();
  const due = { assignBy: stamp(now - HOUR) };
  const open = { assignBy: stamp(now + HOUR) };
  assert.equal(R.assignmentOutcomeOf({ ...due, assignedAt: stamp(now - 2 * HOUR) }, {}, now).onTime, true);
  assert.equal(R.assignmentOutcomeOf({ ...due, assignedAt: stamp(now - MIN) }, {}, now).onTime, false);
  assert.equal(R.assignmentOutcomeOf(due, { status: 'Confirmed' }, now).onTime, false);
  assert.equal(R.assignmentOutcomeOf(open, { status: 'Confirmed' }, now), null);
  assert.equal(R.assignmentOutcomeOf({ ...due, closedAt: stamp(now - 2 * HOUR) }, {}, now), null, 'taken back before it fell due');
  assert.equal(R.assignmentOutcomeOf(due, { status: 'Cancelled', cancelledAt: stamp(now - 2 * HOUR) }, now), null, 'cancelled before it fell due');
  assert.equal(R.assignmentOutcomeOf(due, { status: 'Cancelled', cancelledAt: stamp(now - MIN) }, now).onTime, false);
});

test('a vendor’s accept opens the assign-by record and naming a driver in time meets it', async (t) => {
  const db = world(t); await publish({ audience: 'all' }); await claim('v1');
  const opened = booking(db).vendorAssignmentDuty.v1;
  assert.equal(opened.via, 'accept');
  assert.ok(opened.assignBy.toMillis() > Date.now());
  assert.equal(opened.assignedAt, undefined);
  await V.vendorAssignDriver.run(request('v1', { bookingId: 'bk1', driverId: 'dF', vehicleId: 'v_dF' }));
  assert.equal(booking(db).vendorAssignmentDuty.v1.assignedBy, 'vendor');
  const r = (await VR.loadVendorReliability(['v1'])).get('v1');
  assert.deepEqual([r.onTime.good, r.onTime.total, r.completion.total], [1, 1, 0]);
});

test('a duty a vendor driver accepts directly needs no assignment, and counts for the vendor’s completion', async (t) => {
  const db = world(t); await publish({ audience: 'all' }); await claim('dF');
  assert.equal(booking(db).vendorAssignmentDuty, undefined);
  edit(db, 'bookings/bk1', { status: 'Completed', completedAt: stamp(Date.now() - MIN) });
  const r = (await VR.loadVendorReliability(['v1'])).get('v1');
  assert.deepEqual([r.completion.good, r.completion.total, r.onTime.total], [1, 1, 0]);
});

test('the vendor profile read: office only, with the rates and the records behind them', async (t) => {
  const db = world(t);
  for (let i = 0; i < 5; i++) db.store.set(`bookings/done${i}`, { status: 'Completed', assignedVendorId: 'v1', completedAt: stamp(Date.now() - DAY) });
  const r = await VR.getVendorReliability.run(request('admin1', { vendorId: 'v1' }));
  assert.deepEqual([r.windowDays, r.completion.rate, r.completion.total, r.onTime.rate, r.score, r.rankingScore], [30, 100, 5, null, null, 90]);
  await assert.rejects(VR.getVendorReliability.run(request('v1', { vendorId: 'v1' })));
});

// ── Immediate Local / Rental needs a running Local Duty ─────────────────────

const RIDE_NOW = { trip: 'rental', pickupInMs: 10 * MIN };
/** dB has no duty, dC drives another category, dD works another area; dA and dF are ready. */
const unready = (db) => {
  db.store.delete('local_shifts/s_dB');
  edit(db, 'local_shifts/s_dC', { vehicleClass: 'suv' });
  edit(db, 'local_shifts/s_dD', { centre: { lat: 11.34, lng: 77.72 } });
};

test('an immediate Rental is pushed only to drivers whose running Local Duty serves it', async (t) => {
  const db = world(t, RIDE_NOW); unready(db); await publish({ audience: 'drivers' });
  assert.deepEqual(told(db, 'driver_notifications'), ['dA', 'dF']);
});

test('an immediate Rental cannot be accepted without such a duty; with one, the order joins the duty', async (t) => {
  const db = world(t, RIDE_NOW); unready(db); await publish({ audience: 'drivers' });
  await assert.rejects(claim('dB'), /Go on duty/);
  await assert.rejects(claim('dC'), /category/);
  await assert.rejects(claim('dD'), /duty area/);
  assert.equal(booking(db).assignedDriverId, undefined);
  await claim('dA');
  assert.deepEqual([booking(db).assignedDriverId, booking(db).localShiftId], ['dA', 's_dA']);
});

test('an immediate Rental’s priority ranking holds only drivers on a duty that serves it', async (t) => {
  const db = world(t, { ...RIDE_NOW, priority: true }); unready(db); await publish({ audience: 'drivers' });
  const d = dispatchOf(db);
  assert.deepEqual(d.ranking.map((r) => r.driverId).sort(), ['dA', 'dF']);
  const why = Object.fromEntries(d.excluded.map((x) => [x.driverId, x.reason]));
  assert.match(why.dB, /Go on duty/);
  assert.match(why.dC, /category/);
  assert.match(why.dD, /duty area/);
  assert.deepEqual(await ids('dA'), ['bk1'], 'an offered driver also finds it on Local Duty');
});

test('a scheduled Rental needs no Local Duty to accept', async (t) => {
  const db = world(t, { trip: 'rental', pickupInMs: 48 * HOUR }); db.store.delete('local_shifts/s_dA');
  await publish({ audience: 'drivers' }); await claim('dA');
  assert.equal(booking(db).assignedDriverId, 'dA');
});

test('a driver outside the first group does not see a priority order on Local Duty until it opens to them', async (t) => {
  const db = world(t, { ...RIDE_NOW, priority: true, groupSize: 1 }); await publish({ audience: 'drivers' });
  const d = dispatchOf(db);
  const first = d.groupIds[0];
  const other = [...OWNERS, 'dF'].find((id) => id !== first);
  assert.deepEqual(await ids(first), ['bk1']);
  assert.deepEqual(await ids(other), []);
  await PD.advancePriorityDispatch('bk1', { nowMs: d.firstStageEndsAt.toMillis() + 1 });
  assert.deepEqual(await ids(other), ['bk1']);
});

test('an order handed back on Local Duty goes out by priority again when it is on', async (t) => {
  const db = world(t, RIDE_NOW); await publish({ audience: 'drivers' });
  await L.takeLocalOrder.run(request('dA', { shiftId: 's_dA', bookingId: 'bk1' }));
  edit(db, PD.CONFIG_DOC, { services: { local: { enabled: true, radiusKm: 25 }, airport: { enabled: false, radiusKm: 40 }, outstation: { enabled: false, radiusKm: 0 } } });
  await L.releaseLocalOrder.run(request('dA', { shiftId: 's_dA', bookingId: 'bk1', reason: 'vehicle problem' }));
  assert.equal(offerDoc(db).status, 'Dispatching');
  assert.deepEqual([booking(db).assignedDriverId, dispatchOf(db).state], [undefined, 'first_stage']);
  // As with priority off, handing back does not bar that driver from the duty.
});

// ── Ride now or Schedule ────────────────────────────────────────────────────

test('the customer’s Ride now / Schedule choice decides; without it the notice does', () => {
  const now = Date.now();
  const at = (over) => ({ createdAt: stamp(now), ...over });
  assert.equal(rideNowOf(at({ pickupChoice: 'scheduled' }), now + 10 * MIN, 30), false);
  assert.equal(rideNowOf(at({ pickupChoice: 'now' }), now + 35 * MIN, 30), true);
  assert.equal(rideNowOf(at({ pickupChoice: 'now' }), now + 5 * HOUR, 30), false);
  assert.equal(rideNowOf(at({}), now + 35 * MIN, 30), true);
  assert.equal(rideNowOf(at({}), now + 2 * HOUR, 30), false);
  assert.equal(rideNowOf({ pickupChoice: 'now' }, null, 30), true);
  assert.equal(rideNowOf({}, now, 30), undefined);
});
