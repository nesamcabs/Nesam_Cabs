// Who answers for a duty and who is paid (29 Nov, final): an owner driver's own ID, or a vendor driver's Vendor ID, kept on the
// booking when the duty is taken, so a penalty always follows the booking. Also: partners released from a duty, All-partners
// duties for vendor drivers, which local duties are "immediate", and bids staying private.
// Real callables over the in-memory database (test/support/memoryDb.js); Firestore rules and the emulator are not exercised here.
// Run: npm run build && node --test test/partnerResponsibility.test.js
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
const O = require('../lib/partnerOps');
const { settleOverdueBooking } = require('../lib/bookingLifecycle');
const { buildFinanceSnapshot } = require('../lib/domain/finance');

const HOUR = 3600000;
const MIN = 60000;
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
  localDrop: { tripType: 'One Way', service: 'Pickup & Drop', distanceKm: 8, dropLat: 10.05, dropLng: 77.5 },
};

function world(t, { trip = 'oneWay', pickupInMs = 5 * HOUR, bookedAgoMs = 0, minLead } = {}) {
  const now = Date.now();
  const seed = {
    'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': { bookingRules: {}, ...(minLead === undefined ? {} : { bookingMinLeadMinutes: minLead }) },
    'vehicle_categories/sedan': { name: 'Sedan', tariffClass: 'sedan', seatingCapacity: 4, status: 'Active' },
    [PD.CONFIG_DOC]: { ...P.DEFAULT_PRIORITY_SETTINGS, version: 1, services: { local: { enabled: false, radiusKm: 25 }, airport: { enabled: false, radiusKm: 40 }, outstation: { enabled: false, radiusKm: 0 } } },
    'bookings/bk1': {
      bookingId: 'NSM1001', status: 'Approved', fareVerified: true, fare: 3000,
      pickup: 'Theni', drop: 'Madurai', pickupLat: 10.01, pickupLng: 77.47, dropLat: 9.92, dropLng: 78.12, date: '2026-12-01', time: '10:00',
      createdAt: Timestamp.fromMillis(now - bookedAgoMs), pickupAt: Timestamp.fromMillis(now + pickupInMs),
      vehicleCategory: 'Sedan', vehicleCategoryId: 'sedan', dutyClass: 'sedan', passengerSeatsRequired: 4,
      pricing: { model: 'one_way_standard', partner: { mode: 'NORMAL_RATE', basePaise: 200000 } },
      ...TRIPS[trip],
    },
    'vendors/v1': { status: 'APPROVED', companyName: 'Fleet One', documents: DOCS, fleet: FLEET },
  };
  for (const id of [...OWNERS, 'dF']) {
    const vendorId = id === 'dF' ? 'v1' : '';
    seed[`drivers/${id}`] = { status: 'Approved', name: `Driver ${id.slice(1)}`, phone: '+919800000000', vendorId, presenceStatus: 'Online', assignedVehicleId: `v_${id}`, vehicleType: 'Sedan', licenseExpiry: '2031-01-01', rating: 3 };
    seed[`vehicles/v_${id}`] = { vendorId, assignedDriverId: id, vehicleNumber: `TN60${id}`, category: 'Sedan', vehicleClass: 'sedan', seatingCapacity: 4, docStatus: 'Approved', status: 'Active', insuranceExpiry: '2031-01-01', fitnessExpiry: '2031-01-01', permitExpiry: '2031-01-01', pucExpiry: '2031-01-01', rcExpiry: '2031-01-01' };
    seed[`driver_presence/${id}`] = { at: Timestamp.fromMillis(now - 10000), lat: 10.01, lng: 77.47 };
    seed[`driver_activity/${id}`] = { lastBeatMs: now - 30000, lastState: ON, days: {} };
    seed[`local_shifts/s_${id}`] = { driverId: id, vendorId, vehicleId: `v_${id}`, status: 'Active', services: ['rental', 'pickup_drop'], endsAt: Timestamp.fromMillis(now + 10 * HOUR), centre: { lat: 10.01, lng: 77.47 }, radiusKm: 10, vehicleClass: 'sedan', verification: { status: 'Submitted', submittedAt: Timestamp.fromMillis(now - 1000) } };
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
const told = (db, inbox) => db.list(inbox).filter((n) => n.title === 'New trip available').map((n) => n.recipientId).sort();
const nothingAssigned = (db) => { const b = db.get('bookings/bk1'); assert.deepEqual([b.status, b.assignedDriverId, b.assignedVendorId], ['Approved', undefined, undefined]); };

const RIDE_NOW = { trip: 'rental', pickupInMs: 10 * MIN };
const ids = async (uid) => (await board(uid)).orders.map((o) => o.id);
const booking = (db) => db.get('bookings/bk1');
const offerDoc = (db) => db.get('marketplace_trips/bk1');
const liable = (db) => { const c = booking(db).partnerCommitment; return c ? [c.party, c.partyId] : null; };
const exclude = (db, ...partners) => db.store.set('marketplace_trips/bk1', { ...offerDoc(db), excludedPartners: partners });
const toldBy = (db, tag) => [...db.store.entries()].filter(([k, v]) => /_notifications\//.test(k) && String(v.dedupeKey || '').includes(tag)).map(([, v]) => v.recipientId).sort();
const penalties = (db) => db.list('penalties').map((p) => [p.entityType, p.entityId, p.amount]);
// Booking Rules & Penalties in force when the duty is taken (its terms are frozen on the booking).
const withPenaltyRules = (db) => db.store.set('settings/operations', { bookingRules: { graceMinutes: 120, driverNoShowWaitMinutes: 30, penalties: { driverNoShow: { enabled: true, amount: 200 } } } });

// ── Released partners ───────────────────────────────────────────────────────

test('a partner released from a duty cannot see or take it again on Local Duty, and is not told when it is republished', async (t) => {
  const db = world(t, RIDE_NOW); await publish({ audience: 'drivers' }); exclude(db, 'dA', 'v1');
  for (const id of ['dA', 'dF']) {
    assert.deepEqual(await ids(id), [], `${id} board`);
    await assert.rejects(take(id), fails('taken'));
  }
  await assert.rejects(claim('dA'), fails('taken'));
  await M.announceToPartners('bk1', booking(db), offerDoc(db), 'all', 4.5, 'republish_check');
  assert.deepEqual(toldBy(db, 'republish_check'), ['dB', 'dC', 'dD'], 'not the released owner driver, nor the released vendor’s driver');
  nothingAssigned(db);
});

// ── The responsible ID on the booking, and the one payee ────────────────────

for (const [how, taker] of [['Accept', claim], ['Local Duty take', take]]) {
  test(`${how}: an owner driver answers with their own ID and is the payee`, async (t) => {
    const db = world(t, RIDE_NOW); await publish({ audience: 'drivers' }); await taker('dA');
    assert.deepEqual(liable(db), ['driver', 'dA']);
    const f = buildFinanceSnapshot(booking(db));
    assert.deepEqual([f.partnerType, f.partnerId, f.partnerPayout], ['driver', 'dA', 2000]);
  });
  test(`${how}: a vendor driver’s duty is answered for by, and paid once to, the Vendor ID`, async (t) => {
    const db = world(t, RIDE_NOW); await publish({ audience: 'drivers' }); await taker('dF');
    assert.deepEqual(liable(db), ['vendor', 'v1']);
    assert.equal(booking(db).assignedDriverId, 'dF');
    const f = buildFinanceSnapshot(booking(db));
    assert.deepEqual([f.partnerType, f.partnerId, f.partnerPayout, booking(db).driverPayout], ['vendor', 'v1', 2000, undefined]);
  });
}

test('handing back an owner driver’s Local Duty order clears who answered for it', async (t) => {
  const db = world(t, RIDE_NOW); await publish({ audience: 'drivers' }); await take('dA');
  await L.releaseLocalOrder.run(request('dA', { shiftId: 's_dA', bookingId: 'bk1', reason: 'vehicle problem' }));
  assert.equal(liable(db), null);
  assert.equal(offerDoc(db).status, 'Open');
});

test('a vendor’s cancellation of its driver’s accepted duty is raised against the Vendor ID', async (t) => {
  const db = world(t, { trip: 'oneWay', pickupInMs: 48 * HOUR }); await publish({ audience: 'drivers' }); await claim('dF');
  const why = { bookingId: 'bk1', reason: 'vehicle', details: 'The vehicle has broken down' };
  await assert.rejects(O.requestDutyCancellation.run(request('dF', why)), /vendor manages changes/);
  await O.requestDutyCancellation.run(request('v1', why));
  assert.deepEqual([booking(db).cancellationRequest.partyType, booking(db).cancellationRequest.partyId], ['vendor', 'v1']);
});

test('an owner driver no-show is penalised on the owner driver’s ID kept on the booking', async (t) => {
  const db = world(t, RIDE_NOW); withPenaltyRules(db); await publish({ audience: 'drivers' }); await claim('dA');
  await settleOverdueBooking('bk1', Date.now() + 50 * MIN);
  assert.deepEqual(penalties(db), [['Driver', 'dA', 200]]);
});

test('a vendor driver’s no-show is charged to the Vendor ID, never the driver, and the duty is taken back', async (t) => {
  const db = world(t, RIDE_NOW); withPenaltyRules(db); await publish({ audience: 'drivers' }); await claim('dF');
  assert.match(await settleOverdueBooking('bk1', Date.now() + 50 * MIN), /^driver_no_show:/);
  assert.deepEqual(penalties(db), [['Vendor', 'v1', 200]]);
  assert.equal(booking(db).assignedDriverId, '');
  assert.equal(booking(db).assignedVendorId, '');
  // Running the job again charges nothing more.
  await settleOverdueBooking('bk1', Date.now() + 60 * MIN);
  assert.equal(penalties(db).length, 1);
});

test('a vendor’s duty accepted without a No-Show amount stays with the office', async (t) => {
  const db = world(t, RIDE_NOW);
  // The waiting time is set, the No-Show penalty is off.
  db.store.set('settings/operations', { bookingRules: { graceMinutes: 120, driverNoShowWaitMinutes: 30 } });
  await publish({ audience: 'drivers' }); await claim('dF');
  assert.equal(await settleOverdueBooking('bk1', Date.now() + 50 * MIN), 'attention:driver_no_show_review');
  assert.deepEqual(penalties(db), []);
  assert.deepEqual(liable(db), ['vendor', 'v1']);
  assert.equal(booking(db).assignedDriverId, 'dF', 'nothing is taken away');
});

test('the office cannot raise a penalty on a vendor’s driver: it goes to the vendor', async (t) => {
  const db = world(t, RIDE_NOW);
  const { issuePenalty } = require('../lib/penalties');
  const raise = (party, partyId) => issuePenalty.run(request('admin1', { party, partyId, category: 'No Show at Pickup', reason: 'Did not reach the pickup point', amount: 150, incidentDate: '2026-11-30' }));
  await assert.rejects(raise('Driver', 'dF'), fails('vendor-driver'));
  assert.deepEqual(penalties(db), []);
  await raise('Vendor', 'v1');
  await raise('Driver', 'dA');
  assert.deepEqual(penalties(db).sort(), [['Driver', 'dA', 150], ['Vendor', 'v1', 150]]);
});

// ── Round Trip request ──────────────────────────────────────────────────────

const ask = () => T.requestRoundTripDuty.run(request('dF', { bookingId: 'bk1' }));
const approve = (requestId) => T.decideDriverTripRequest.run(request('v1', { requestId, decision: 'approve' }));

test('approving a Round Trip request pays the vendor once and puts the Vendor ID on the booking', async (t) => {
  const db = world(t, { trip: 'roundTrip' }); await publish({ audience: 'all' });
  const r = await ask(); await approve(r.requestId);
  assert.deepEqual([booking(db).assignedDriverId, booking(db).vendorPayout, booking(db).driverPayout, booking(db).payoutSource], ['dF', 2000, undefined, 'offered']);
  assert.deepEqual(liable(db), ['vendor', 'v1']);
  assert.deepEqual([offerDoc(db).status, offerDoc(db).assignedVendorId], ['Assigned', 'v1']);
  const f = buildFinanceSnapshot(booking(db));
  assert.deepEqual([f.partnerType, f.partnerId, f.partnerPayout], ['vendor', 'v1', 2000]);
  await assert.rejects(approve(r.requestId));
});

test('a Round Trip request obeys the claim rules: released partner, closed offer, unread vendor penalty', async (t) => {
  const db = world(t, { trip: 'roundTrip' }); await publish({ audience: 'all' });
  const clean = offerDoc(db);
  exclude(db, 'v1');
  await assert.rejects(ask(), fails('taken'));
  db.store.set('marketplace_trips/bk1', { ...clean, cutoffAt: Timestamp.fromMillis(Date.now() - 1000) });
  await assert.rejects(ask(), fails('expired'));
  db.store.set('marketplace_trips/bk1', clean);
  const r = await ask();
  db.store.set('penalties/p1', { vendorId: 'v1', requiresAcknowledgement: true, acknowledged: false });
  await assert.rejects(approve(r.requestId), fails('penalty-ack'));
  nothingAssigned(db);
});

// ── All eligible partners ───────────────────────────────────────────────────

for (const trip of ['oneWay', 'roundTrip', 'rental']) {
  test(`All partners, ${trip}: owner drivers, vendor drivers and vendors are all told; a vendor driver can accept`, async (t) => {
    const db = world(t, { trip }); await publish({ audience: 'all' });
    assert.ok(['dA', 'dF'].every((id) => told(db, 'driver_notifications').includes(id)));
    assert.deepEqual(told(db, 'vendor_notifications'), ['v1']);
    await claim('dF');
    assert.deepEqual([booking(db).assignedDriverId, booking(db).assignedVendorId, booking(db).vendorPayout, booking(db).driverPayout], ['dF', 'v1', 2000, undefined]);
    await assert.rejects(claim('dA'), fails('taken'));
  });
}

test('All partners: a vendor with an unread penalty cannot take the duty through its driver', async (t) => {
  const db = world(t); await publish({ audience: 'all' });
  db.store.set('penalties/p1', { vendorId: 'v1', requiresAcknowledgement: true, acknowledged: false });
  await assert.rejects(claim('dF'), fails('penalty-ack'));
  await assert.rejects(claim('dF'), /Your fleet partner has a penalty notice/);
  await assert.rejects(claim('v1'), fails('penalty-ack'));
  nothingAssigned(db);
});

// The apps cannot show or acknowledge these, so blocking on them would stop the partner for good.
for (const status of ['Disputed', 'Paid', 'Deducted', 'Waived']) {
  test(`A ${status} penalty that was never acknowledged does not stop a new duty`, async (t) => {
    const db = world(t); await publish({ audience: 'all' });
    db.store.set('penalties/p1', { vendorId: 'v1', status, requiresAcknowledgement: true, acknowledged: false });
    await claim('v1');
    assert.equal(booking(db).assignedVendorId, 'v1');
  });
}

test('A pending unread penalty still stops the duty when a settled one is listed first', async (t) => {
  const db = world(t); await publish({ audience: 'all' });
  db.store.set('penalties/p1', { vendorId: 'v1', status: 'Waived', requiresAcknowledgement: true, acknowledged: false });
  db.store.set('penalties/p2', { vendorId: 'v1', status: 'Pending', requiresAcknowledgement: true, acknowledged: false });
  await assert.rejects(claim('v1'), fails('penalty-ack'));
  nothingAssigned(db);
});

test('Vendors only: a vendor driver is not told and cannot accept', async (t) => {
  const db = world(t); await publish({ audience: 'vendors' });
  assert.ok(!told(db, 'driver_notifications').includes('dF'));
  await assert.rejects(claim('dF'), fails('vendors-only'));
  nothingAssigned(db);
});

test('simultaneous accepts of one All-partners duty leave one winner and one payee', async (t) => {
  // The in-memory database runs transactions one at a time; real contention needs the Firestore emulator.
  const db = world(t); await publish({ audience: 'all' });
  const out = await Promise.allSettled([claim('dA'), claim('dF'), claim('dB')]);
  assert.equal(out.filter((r) => r.status === 'fulfilled').length, 1);
  const b = booking(db);
  assert.equal([b.driverPayout, b.vendorPayout].filter((x) => x === 2000).length, 1);
});

// ── Immediate and scheduled local duties ────────────────────────────────────

const DAY_AGO = 24 * HOUR;
const boardCases = [
  ['a Ride now Rental', { trip: 'rental', pickupInMs: 35 * MIN }, true],
  ['a Ride now Rental when the office asks for 60 minutes’ notice', { trip: 'rental', pickupInMs: 66 * MIN, minLead: 60 }, true],
  ['a Rental booked well beyond a 60-minute minimum notice', { trip: 'rental', pickupInMs: 3 * HOUR, minLead: 60 }, false],
  ['a scheduled Rental, even 10 minutes before pickup', { trip: 'rental', pickupInMs: 10 * MIN, bookedAgoMs: DAY_AGO }, false],
  ['a scheduled Rental hours ahead', { trip: 'rental', pickupInMs: 5 * HOUR }, false],
  ['a scheduled Pickup & Drop hours ahead', { trip: 'localDrop', pickupInMs: 5 * HOUR }, false],
  ['a scheduled Pickup & Drop in its last 15 minutes', { trip: 'localDrop', pickupInMs: 10 * MIN, bookedAgoMs: DAY_AGO }, true],
];

for (const [what, options, listed] of boardCases) {
  test(`Local Duty ${listed ? 'lists' : 'does not list'} ${what}, for owner and vendor drivers alike`, async (t) => {
    world(t, options);
    await publish({ audience: 'drivers' });
    for (const id of ['dA', 'dF']) assert.deepEqual(await ids(id), listed ? ['bk1'] : [], id);
    if (!listed) { await assert.rejects(take('dA'), fails('scheduled')); await assert.rejects(take('dF'), fails('scheduled')); }
  });
}

test('an offline owner driver or vendor driver sees and takes nothing on Local Duty', async (t) => {
  const db = world(t, RIDE_NOW); await publish({ audience: 'drivers' });
  for (const id of ['dA', 'dF']) {
    await fs.doc(`drivers/${id}`).update({ presenceStatus: 'Offline' });
    assert.deepEqual(await ids(id), []);
    await assert.rejects(take(id), fails('offline'));
  }
  nothingAssigned(db);
});

// ── Bids stay private, the duty stays open ──────────────────────────────────

test('after a bid the offer carries no bid amount, stays readable as Bidding and takes further bids', async (t) => {
  const db = world(t); await bidding({ audience: 'drivers' });
  db.store.set('marketplace_trips/bk1', { ...offerDoc(db), lastCounterRate: 1900 });
  await bid('dA', 2200);
  assert.deepEqual([offerDoc(db).status, offerDoc(db).lastCounterRate], ['Bidding', undefined]);
  await bid('dB', 2300);
  await award('driver_dB');
  assert.deepEqual([booking(db).assignedDriverId, booking(db).driverPayout, liable(db)], ['dB', 2300, ['driver', 'dB']]);
});
