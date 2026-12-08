// A bid is the bidder's payout: assigned by itself when the office switches it on, and paid by an office assignment too.
// Real server calls and transactions. Emulators only.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, TS, call } = H;

const BOSS = 'baBoss', VENDOR = 'baVendor', FLEET = 'baFleetDriver', OWNER = 'baOwnerDriver';
const HOUR = 3600000;
const OPS = 'settings/operations';
const get = async (path) => (await db.doc(path).get()).data();
const later = '2031-01-01';
const bidRule = (rule) => db.doc(OPS).set({ bookingRules: { bidRule: rule } }, { merge: true });

const booking = (id, inHours, extra = {}) => db.doc(`bookings/${id}`).set({
  bookingId: id.toUpperCase(), status: 'Approved', fareVerified: true, tripType: 'One Way', service: 'Outstation', distanceKm: 75, fare: 3000,
  pickup: 'Theni', drop: 'Madurai', pickupLat: 10.01, pickupLng: 77.47, dropLat: 9.92, dropLng: 78.12, pickupAt: TS.fromMillis(Date.now() + inHours * HOUR), createdAt: TS.now(),
  vehicleCategory: 'Sedan', vehicleCategoryId: 'sedan', dutyClass: 'sedan', passengerSeatsRequired: 4, pricing: { model: 'one_way_standard', partner: { mode: 'NORMAL_RATE', basePaise: 200000 } },
  ...extra,
});
/** Published as Bidding: the driver payout is ₹2000, so the offer starts at ₹1800. */
async function publishBidding(id, inHours, driverGroup = 'fleet') {
  await booking(id, inHours);
  const r = await call(BOSS, 'postBookingToMarketplace', { booking: id, mode: 'bid_review', audience: 'drivers', driverGroup, escalation: { enabled: true, ceiling: 2600 } });
  assert.equal(r.ok, true, r.message);
  assert.equal((await get(`marketplace_trips/${id}`)).offeredPayout, 1800);
}
const bid = async (uid, id, rate) => {
  const r = await call(uid, 'submitMarketplaceBid', { tripId: id, rate, note: '' });
  assert.equal(r.ok, true, r.message);
};

test.before(async () => {
  await db.doc('settings/config').set({ smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false });
  await db.doc(`admins/${BOSS}`).set({ name: 'BA Master', role: 'admin', status: 'active', staffRole: 'super_admin' });
  await db.doc(`vendors/${VENDOR}`).set({ status: 'APPROVED', companyName: 'BA Fleet', fleetBidding: true, documents: { identityProof: { files: ['x'] } }, fleet: { rcFiles: ['x'], insuranceFiles: ['x'], fcFiles: ['x'], permitFiles: ['x'], vehiclePhotos: ['x'] } });
  const vehicle = (vendorId, driverId, number) => ({ vendorId, assignedDriverId: driverId, vehicleNumber: number, category: 'Sedan', vehicleClass: 'sedan', seatingCapacity: 4, docStatus: 'Approved', status: 'Active', insuranceExpiry: later, fitnessExpiry: later, permitExpiry: later, pucExpiry: later, rcExpiry: later });
  const driver = (vendorId, vehicleId, name, phone) => ({ status: 'Approved', name, phone, vendorId, presenceStatus: 'Online', assignedVehicleId: vehicleId, vehicleType: 'Sedan', licenseExpiry: later, rating: 4 });
  await db.doc(`drivers/${FLEET}`).set(driver(VENDOR, 'baVeh1', 'BA Fleet Driver', '+919800000001'));
  await db.doc(`drivers/${OWNER}`).set(driver('', 'baVeh2', 'BA Owner Driver', '+919800000002'));
  await db.doc('vehicles/baVeh1').set(vehicle(VENDOR, FLEET, 'TN60BA1'));
  await db.doc('vehicles/baVeh2').set(vehicle('', OWNER, 'TN60BA2'));
  await db.doc('vehicle_categories/sedan').set({ name: 'Sedan', tariffClass: 'sedan', seatingCapacity: 4, status: 'Active' });
});

test('switch off: a bid waits for the office, who pays that amount when they assign the bidder', async () => {
  await publishBidding('ba-office', 8, 'owner');
  await bid(OWNER, 'ba-office', 1500);
  assert.equal((await get('bookings/ba-office')).status, 'Approved');
  const r = await call(BOSS, 'assignIndependentDriver', { tripId: 'ba-office', driverId: OWNER });
  assert.equal(r.ok, true, r.message);
  const b = await get('bookings/ba-office');
  assert.deepEqual([b.assignedDriverId, b.driverPayout, b.payoutSource], [OWNER, 1500, 'bid']);
});

test('switch on: after the waiting time the duty goes to the bid, at the bid amount', async () => {
  await bidRule({ autoAssign: true, waitMinutes: 10, urgentFixed: false });
  await publishBidding('ba-wait', 30);
  await bid(FLEET, 'ba-wait', 1500);
  assert.equal((await get('bookings/ba-wait')).status, 'Approved', 'still waiting for lower bids');
  await db.doc(`marketplace_trips/ba-wait/bids/driver_${FLEET}`).update({ submittedAt: TS.fromMillis(Date.now() - 11 * 60000) });
  await bid(FLEET, 'ba-wait', 1500);
  const b = await get('bookings/ba-wait');
  assert.deepEqual([b.status, b.assignedDriverId, b.assignedVendorId, b.vendorPayout, b.payoutSource], ['Assigned', FLEET, VENDOR, 1500, 'bid']);
});

test('the minute check: the offer rises to a higher bid and assigns it; a close pickup goes out as Fixed payout', async () => {
  await bidRule({ autoAssign: true, waitMinutes: 0, urgentFixed: true });
  await publishBidding('ba-rise', 60);
  await bid(FLEET, 'ba-rise', 2300);
  assert.equal((await get('bookings/ba-rise')).status, 'Approved', 'the offer has not reached ₹2300');
  await db.doc('marketplace_trips/ba-rise').update({ publishedAt: TS.fromMillis(Date.now() - 10 * HOUR) });

  await db.doc(OPS).set({ bookingRules: { autoPublish: { enabled: true, services: { one_way: { enabled: true, mode: 'bid', audience: 'drivers', driverGroup: '' } } } } }, { merge: true });
  await booking('ba-urgent', 1, { autoPublish: { state: 'queued', mode: 'bid', audience: 'drivers', driverGroup: '' } });

  const run = await call(BOSS, 'runBookingAutoCancel', {});
  assert.equal(run.ok, true, run.message);
  const b = await get('bookings/ba-rise');
  assert.deepEqual([b.status, b.vendorPayout, b.payoutSource], ['Assigned', 2300, 'bid']);
  const urgent = await get('marketplace_trips/ba-urgent');
  assert.deepEqual([urgent?.mode, urgent?.offeredPayout], ['accept_offer', 2000]);
});
