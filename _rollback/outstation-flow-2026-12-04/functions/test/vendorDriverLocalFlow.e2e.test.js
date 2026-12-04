// End-to-end emulator verification of an on-duty vendor driver receiving user-booked Local / Rental duties:
//   1. Open flow: customer books "Ride now" Local Pickup & Drop -> marketplace_trips is Open (audience: all) ->
//      vendor driver reads paired vehicle & queries marketplace_trips (status IN + audience IN) through real firestore.rules,
//      sees it on localShiftBoard, and claims it (vendor is payee).
//   2. Priority (Dispatching) flow: when local priority is enabled, missing vendor docs excludes the vendor driver;
//      with complete vendor docs, dispatch_offers is created and readable by the vendor driver through real firestore.rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');
const L = require('../lib/domain/localPricing');
const { db, TS, call, rest, tokenFor, FS, rid, bookAs, booking, market } = H;

const U = {
  admin: 'vdLocalAdmin',
  vendor: 'vdLocalVendor',
  drv: 'vdLocalDriver',
  cust: 'vdLocalCust',
};
const PICKUP = { lat: 10.0104, lng: 77.4768 };
const DROP = { lat: 10.032, lng: 77.495 };
const HERE = { lat: 10.012, lng: 77.478, accuracy: 15 };
const spot = (name, pin, lat, lng) => ({ name, address: `${name}, Theni, Tamil Nadu ${pin}`, lat, lng, type: 'other' });
const DOCS = { identityProof: { files: ['id.jpg'] } };
const FLEET = { rcFiles: ['rc.jpg'], insuranceFiles: ['ins.jpg'], fcFiles: ['fc.jpg'], permitFiles: ['per.jpg'], vehiclePhotos: ['car.jpg'] };

let stub;
let shiftId = '';

async function ok(uid, name, data) {
  const r = await call(uid, name, data);
  assert.equal(r.ok, true, `${name}: ${r.message}`);
  return r.data;
}

async function runQuery(uid, structuredQuery) {
  const r = await fetch(`${FS}:runQuery`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await tokenFor(uid)}` },
    body: JSON.stringify({ structuredQuery }),
  });
  const body = await r.json();
  return {
    status: r.status,
    ids: Array.isArray(body) ? body.filter((x) => x.document).map((x) => x.document.name.split('/').pop()) : [],
    body,
  };
}

test.before(async () => {
  stub = await H.startRoutingStub(8765, 12, 30);
  const fare = { baseFare: 70, baseKm: 2, perKmRate: 16, perMinuteRate: 1.75, minimumFare: 100, nightAllowance: 50, outstationDriverBattaPerDay: 400, outstationPerKmRate: 13 };
  await db.doc('vehicle_categories/sedan').set({ name: 'Sedan', status: 'Active', code: 'sedan', dutyClass: 'sedan', seatingCapacity: 4, displayOrder: 1, fare });
  await db.doc(`admins/${U.admin}`).set({ role: 'admin', status: 'active', staffRole: 'super_admin', name: 'VD Admin', permissions: ['operations', 'fleet', 'pricing', 'system'] });
  await db.doc(`customers/${U.cust}`).set({ status: 'Approved', name: 'Local Rider', phone: '+919876543211', email: 'lr@example.com', walletBalance: 0 });
  await db.doc(`vendors/${U.vendor}`).set({ status: 'APPROVED', companyName: 'nesam travels', documents: DOCS, fleet: FLEET });
  await db.doc(`drivers/${U.drv}`).set({
    status: 'Approved', vendorId: U.vendor, vendorName: 'nesam travels', assignedVehicleId: 'vdVeh', assignedVehicleNumber: 'TN60VD0001',
    name: 'VD Driver', phone: '+919876500001', presenceStatus: 'Online', fleetStatus: 'Active', licenseExpiry: '2032-01-01', city: 'Theni',
  });
  await db.doc('vehicles/vdVeh').set({
    vendorId: U.vendor, assignedDriverId: U.drv, vehicleNumber: 'TN60VD0001', docStatus: 'Approved', status: 'Active',
    category: 'Sedan', vehicleClass: 'sedan', make: 'Maruti Suzuki', model: 'Dzire', seatingCapacity: 4,
    insuranceExpiry: '2032-01-01', fitnessExpiry: '2032-01-01', permitExpiry: '2032-01-01', pucExpiry: '2032-01-01', rcExpiry: '2032-01-01',
  });
  await ok(U.admin, 'saveTariffConfig', { ...CONFIRMED_TARIFF_V2, enabled: true, reason: 'Emulator setup' });
  await ok(U.admin, 'saveLocalFares', {
    brand: 'common',
    state: '33',
    district: 'Theni',
    reason: 'Emulator local fares setup',
    fares: {
      data: {
        district: {
          customer: { sedan: { minimumFare: 150, baseFare: 100, includedKm: 3, extraPerKm: 20, freeWaitMins: 5, waitPerMin: 2 } },
          partner: { sedan: { minimumFare: 120, baseFare: 80, includedKm: 3, extraPerKm: 15, freeWaitMins: 10, waitPerMin: 1 } },
        },
        zones: {},
        areas: {},
      },
      expectedVersion: 0,
    },
    geo: { data: { zones: [], tamil: {} }, expectedVersion: 0 },
    settings: { data: L.defaultSettings(), expectedVersion: 0 },
  });

  const created = await ok(U.drv, 'createLocalShift', {
    auto: true, cityName: 'Theni', services: ['pickup_drop', 'rental'], startsAt: 'now',
    endsAt: Date.now() + 8 * 3600000,
  });
  shiftId = created.shiftId;
  await db.doc(`local_shifts/${shiftId}`).update({ verification: { status: 'Submitted', submittedAt: TS.now() } });
  await ok(U.drv, 'localShiftAction', { shiftId, action: 'start', location: HERE });
  await ok(U.drv, 'driverPresencePing', { location: HERE });
  await ok(U.drv, 'driverActivityPing', {});
});

test.after(async () => {
  stub.closeAllConnections?.();
  await new Promise((r) => stub.close(r));
});

test('Open flow: on-duty vendor driver sees paired vehicle, queries marketplace_trips, sees order on localShiftBoard, and claims it', async () => {
  assert.equal((await rest(U.drv, 'vehicles/vdVeh')).status, 200);

  const b = await bookAs(U.cust, {
    pickup: spot('Koduvilarpatti', '625531', PICKUP.lat, PICKUP.lng),
    drop: spot('Theni Bus Stand', '625531', DROP.lat, DROP.lng),
    pickupChoice: 'now',
    scheduledAt: new Date(Date.now() + 35 * 60000).toISOString(),
  });
  assert.equal(b.ok, true, JSON.stringify(b));
  const id = b.requestId;

  const m = await market(id);
  assert.equal(m.status, 'Open');
  assert.equal(m.audience, 'all');

  // Exact query used by driverService.ts subscribeToOpenMarketplace
  const q = await runQuery(U.drv, {
    from: [{ collectionId: 'marketplace_trips' }],
    where: {
      compositeFilter: {
        op: 'AND',
        filters: [
          { fieldFilter: { field: { fieldPath: 'status' }, op: 'IN', value: { arrayValue: { values: [{ stringValue: 'Open' }, { stringValue: 'Bidding' }] } } } },
          { fieldFilter: { field: { fieldPath: 'audience' }, op: 'IN', value: { arrayValue: { values: [{ stringValue: 'all' }, { stringValue: 'drivers' }] } } } },
        ],
      },
    },
  });
  assert.equal(q.status, 200, JSON.stringify(q.body));
  assert.ok(q.ids.includes(id), `Expected ${id} in ${JSON.stringify(q.ids)}`);

  const board = await ok(U.drv, 'localShiftBoard', { shiftId, location: HERE });
  assert.ok(board.orders.some((o) => o.id === id), `Expected ${id} on localShiftBoard`);

  const claimed = await ok(U.drv, 'claimMarketplaceDuty', { bookingId: id });
  assert.equal(claimed.ok, true);
  const bk = await booking(id);
  assert.equal(bk.status, 'Assigned');
  assert.equal(bk.assignedDriverId, U.drv);
  assert.equal(bk.assignedVendorId, U.vendor);
});

test('Priority Dispatching flow: missing vendor docs excludes vendor driver; complete vendor docs delivers dispatch_offers', async () => {
  await db.doc('dispatch_config/priority').set({
    version: 1,
    groupSize: 0,
    firstStageSeconds: 30,
    onlineWithinMinutes: 45,
    staleSeconds: 300,
    services: { local: { enabled: true, radiusKm: 25 }, airport: { enabled: false, radiusKm: 40 }, outstation: { enabled: false, radiusKm: 0 } },
  });

  // 1. Vendor documents incomplete -> driver excluded from dispatch_offers
  await db.doc(`vendors/${U.vendor}`).update({ fleet: { rcFiles: ['rc.jpg'] } });
  const b1 = await bookAs(U.cust, {
    pickup: spot('Koduvilarpatti', '625531', PICKUP.lat, PICKUP.lng),
    drop: spot('Theni Bus Stand', '625531', DROP.lat, DROP.lng),
    pickupChoice: 'now',
    scheduledAt: new Date(Date.now() + 35 * 60000).toISOString(),
  });
  assert.equal(b1.ok, true, JSON.stringify(b1));
  assert.equal((await market(b1.requestId)).status, 'Dispatching');
  assert.equal((await db.doc(`dispatch_offers/${b1.requestId}__${U.drv}`).get()).exists, false);

  // 2. Vendor documents complete -> dispatch_offers created and readable under firestore.rules
  await db.doc(`vendors/${U.vendor}`).update({ fleet: FLEET });
  await ok(U.drv, 'driverPresencePing', { location: HERE });
  await ok(U.drv, 'driverActivityPing', {});
  const b2 = await bookAs(U.cust, {
    pickup: spot('Koduvilarpatti', '625531', PICKUP.lat, PICKUP.lng),
    drop: spot('Theni Bus Stand', '625531', DROP.lat, DROP.lng),
    pickupChoice: 'now',
    scheduledAt: new Date(Date.now() + 35 * 60000).toISOString(),
  });
  assert.equal(b2.ok, true, JSON.stringify(b2));
  assert.equal((await market(b2.requestId)).status, 'Dispatching');
  assert.equal((await db.doc(`dispatch_offers/${b2.requestId}__${U.drv}`).get()).exists, true);

  const dq = await runQuery(U.drv, {
    from: [{ collectionId: 'dispatch_offers' }],
    where: { fieldFilter: { field: { fieldPath: 'driverId' }, op: 'EQUAL', value: { stringValue: U.drv } } },
    orderBy: [{ field: { fieldPath: 'updatedAt' }, direction: 'DESCENDING' }],
    limit: 30,
  });
  assert.equal(dq.status, 200, JSON.stringify(dq.body));
  assert.ok(dq.ids.includes(`${b2.requestId}__${U.drv}`), `Expected dispatch offer in ${JSON.stringify(dq.ids)}`);

  const board = await ok(U.drv, 'localShiftBoard', { shiftId, location: HERE });
  assert.ok(board.orders.some((o) => o.id === b2.requestId), `Expected ${b2.requestId} on localShiftBoard`);
});
