// A fleet (vendor) driver bids on a bidding duty and the office awards it: real server calls and transactions. Emulators only.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, TS, call } = H;

const BOSS = 'fbBoss', VENDOR = 'fbVendor', DRIVER = 'fbFleetDriver', ID = 'fbBooking';
const get = async (path) => (await db.doc(path).get()).data();
const { driverDutyAccess } = require('../lib/domain/cabTier');

/** The Driver app's own list query, run as the driver through the security rules. */
async function openDutiesFor(uid) {
  const r = await fetch(`${H.FS}:runQuery`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await H.tokenFor(uid)}` },
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'marketplace_trips' }], where: { compositeFilter: { op: 'AND', filters: [
      { fieldFilter: { field: { fieldPath: 'status' }, op: 'IN', value: { arrayValue: { values: [{ stringValue: 'Open' }, { stringValue: 'Bidding' }] } } } },
      { fieldFilter: { field: { fieldPath: 'audience' }, op: 'IN', value: { arrayValue: { values: [{ stringValue: 'all' }, { stringValue: 'drivers' }] } } } },
    ] } } } }),
  });
  const body = await r.json();
  return { status: r.status, rows: Array.isArray(body) ? body.filter((x) => x.document).map((x) => x.document.name.split('/').pop()) : [] };
}
const HOUR = 3600000;

test.before(async () => {
  const later = '2031-01-01';
  await db.doc('settings/config').set({ smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false });
  await db.doc(`admins/${BOSS}`).set({ name: 'FB Master', role: 'admin', status: 'active', staffRole: 'super_admin' });
  await db.doc(`vendors/${VENDOR}`).set({ status: 'APPROVED', companyName: 'FB Fleet', documents: { identityProof: { files: ['x'] } }, fleet: { rcFiles: ['x'], insuranceFiles: ['x'], fcFiles: ['x'], permitFiles: ['x'], vehiclePhotos: ['x'] } });
  await db.doc(`drivers/${DRIVER}`).set({ status: 'Approved', name: 'FB Driver', phone: '+919800000000', vendorId: VENDOR, presenceStatus: 'Online', assignedVehicleId: 'fbVeh', vehicleType: 'Sedan', licenseExpiry: later, rating: 4 });
  await db.doc('vehicles/fbVeh').set({ vendorId: VENDOR, assignedDriverId: DRIVER, vehicleNumber: 'TN60FB1', category: 'Sedan', vehicleClass: 'sedan', seatingCapacity: 4, docStatus: 'Approved', status: 'Active', insuranceExpiry: later, fitnessExpiry: later, permitExpiry: later, pucExpiry: later, rcExpiry: later });
  await db.doc('vehicle_categories/sedan').set({ name: 'Sedan', tariffClass: 'sedan', seatingCapacity: 4, status: 'Active' });
  await db.doc(`bookings/${ID}`).set({
    bookingId: 'FB-1', status: 'Approved', fareVerified: true, tripType: 'One Way', service: 'Outstation', distanceKm: 75, fare: 3000,
    pickup: 'Theni', drop: 'Madurai', pickupLat: 10.01, pickupLng: 77.47, dropLat: 9.92, dropLng: 78.12, pickupAt: TS.fromMillis(Date.now() + 8 * HOUR), createdAt: TS.now(),
    vehicleCategory: 'Sedan', vehicleCategoryId: 'sedan', dutyClass: 'sedan', passengerSeatsRequired: 4, pricing: { model: 'one_way_standard', partner: { mode: 'NORMAL_RATE', basePaise: 200000 } },
  });
});

test('the fleet driver bids, the office awards it, and the vendor is paid and answers for the trip', async () => {
  const posted = await call(BOSS, 'postBookingToMarketplace', { booking: ID, mode: 'bid_review', audience: 'drivers', driverGroup: 'fleet', escalation: { enabled: true, ceiling: 2600 } });
  assert.equal(posted.ok, true, posted.message);
  // The duty reaches the fleet driver: the list query, their paired vehicle and the category rule.
  const list = await openDutiesFor(DRIVER);
  assert.equal(list.status, 200, 'the fleet driver may list open duties');
  assert.deepEqual(list.rows, [ID]);
  assert.equal((await H.rest(DRIVER, 'vehicles/fbVeh')).status, 200, 'the fleet driver reads their paired vehicle');
  assert.equal((await H.rest(DRIVER, `vendors/${VENDOR}`)).status, 200, 'the fleet driver reads their vendor (the bidding switch)');
  const offer = await get(`marketplace_trips/${ID}`);
  assert.equal(driverDutyAccess({ vendorId: VENDOR }, await get('vehicles/fbVeh'), offer), 'accept');

  // Bidding follows the vendor's own switch.
  const off = await call(DRIVER, 'submitMarketplaceBid', { tripId: ID, rate: 2300, note: 'Ready' });
  assert.deepEqual([off.ok, off.details?.code], [false, 'fleet-bidding-off']);
  assert.equal((await call(DRIVER, 'setFleetBidding', { enabled: true, acceptResponsibility: true })).ok, false, 'a driver cannot switch it');
  assert.equal((await call(VENDOR, 'setFleetBidding', { enabled: true })).ok, false, 'the responsibility must be accepted');
  const on = await call(VENDOR, 'setFleetBidding', { enabled: true, acceptResponsibility: true });
  assert.equal(on.ok, true, on.message);
  assert.equal((await get(`vendors/${VENDOR}`)).fleetBidding, true);
  assert.equal((await H.clientPatch(VENDOR, `vendors/${VENDOR}`, { fleetBidding: false })).ok, false, 'only the server writes the switch');
  const placed = await call(DRIVER, 'submitMarketplaceBid', { tripId: ID, rate: 2300, note: 'Ready' });
  assert.equal(placed.ok, true, placed.message);
  const bid = await get(`marketplace_trips/${ID}/bids/driver_${DRIVER}`);
  assert.deepEqual([bid.bidderType, bid.fleetVendorId, bid.fleetVendorName, bid.vendorId], ['driver', VENDOR, 'FB Fleet', '']);
  assert.equal((await H.rest(DRIVER, `marketplace_trips/${ID}/bids/driver_${DRIVER}`)).status, 200, 'the driver reads their own bid');
  const awarded = await call(BOSS, 'awardMarketplaceBid', { tripId: ID, bidId: `driver_${DRIVER}` });
  assert.equal(awarded.ok, true, awarded.message);
  const b = await get(`bookings/${ID}`);
  assert.deepEqual([b.status, b.assignedDriverId, b.assignedVendorId, b.vendorPayout, b.driverPayout, b.payoutSource], ['Assigned', DRIVER, VENDOR, 2300, undefined, 'bid']);
  const told = (await db.collection('vendor_notifications').where('recipientId', '==', VENDOR).get()).docs.map((d) => d.data().title);
  assert.ok(told.includes('Your driver’s bid was accepted'), told.join(' | '));
});
