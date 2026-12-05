// "Online drivers appear on the rider's map", checked on the emulators with the real firestore.rules (demo project — nothing
// here can reach production): an online driver's app sends its position with driverPresencePing, and a signed-out-style rider
// asking nearbyLocalDrivers sees that cab — only while the driver is online, approved, in an approved vehicle and not driving.
//   npm run test:e2e:nearby
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, TS, call, rest } = H;

const PICKUP = { lat: 10.0104, lng: 77.4768 };
const HERE = { lat: 10.015123, lng: 77.480234, accuracy: 15 };
const vehicle = (vendorId, driverId, over = {}) => ({ vendorId, assignedDriverId: driverId, vehicleNumber: 'TN00NB0001', docStatus: 'Approved', status: 'Active', category: 'Sedan', seatingCapacity: 5, ...over });
const driver = (over = {}) => ({ status: 'Approved', presenceStatus: 'Online', vendorId: '', assignedVehicleId: '', name: 'NB Driver', vehicleNumber: 'TN00NB0002', vehicleType: 'Sedan', ...over });

async function ok(uid, name, data) {
  const r = await call(uid, name, data);
  assert.equal(r.ok, true, `${name}: ${r.message}`);
  return r.data;
}
const ping = (uid, location = HERE) => ok(uid, 'driverPresencePing', { location });
/** The rider's map. The server keeps its list for 15 s, so wait that out after a change. */
async function riders(mode = 'pickup_drop') {
  await new Promise((r) => setTimeout(r, 15500));
  return ok('nbRider', 'nearbyLocalDrivers', { ...PICKUP, mode });
}

test.before(async () => {
  await db.doc('drivers/nbOwner').set(driver());
  await db.doc('drivers/nbAuto').set(driver({ vehicleType: 'Auto' }));
  await db.doc('drivers/nbAhead').set(driver({ presenceStatus: 'On Trip' }));
  await db.doc('bookings/nbLater').set({ status: 'Assigned', assignedDriverId: 'nbAhead', tripSubStatus: 'Not Started' });
  await db.doc('drivers/nbDriving').set(driver({ presenceStatus: 'On Trip' }));
  await db.doc('bookings/nbNow').set({ status: 'Ongoing', assignedDriverId: 'nbDriving', tripSubStatus: 'Trip Started' });
  await db.doc('drivers/nbOffline').set(driver({ presenceStatus: 'Offline' }));
  await db.doc('drivers/nbPending').set(driver({ status: 'Pending' }));
  await db.doc('drivers/nbSuspended').set(driver({ fleetStatus: 'Suspended' }));
  await db.doc('drivers/nbNoCar').set(driver({ vendorId: 'nbVendor', vehicleNumber: '' }));
  await db.doc('drivers/nbBadCar').set(driver({ vendorId: 'nbVendor', assignedVehicleId: 'nbVeh' }));
  await db.doc('vehicles/nbVeh').set(vehicle('nbVendor', 'nbBadCar', { docStatus: 'Pending' }));
});

test('an online driver’s ping is accepted; the others are told why riders cannot see them', async () => {
  for (const uid of ['nbOwner', 'nbAuto', 'nbAhead', 'nbDriving']) assert.deepEqual(await ping(uid), { ok: true, visible: true, reason: '' });
  const why = async (uid, pattern) => {
    const r = await ping(uid);
    assert.equal(r.visible, false, uid);
    assert.match(r.reason, pattern);
    assert.equal((await db.doc(`driver_presence/${uid}`).get()).exists, false, `${uid} has no stored position`);
  };
  await why('nbOffline', /Go online/);
  await why('nbPending', /not active/);
  await why('nbSuspended', /not active/);
  await why('nbNoCar', /pair a vehicle/);
  await why('nbBadCar', /not approved/);
  const stranger = await call('nbRider', 'driverPresencePing', { location: HERE });
  assert.equal(stranger.ok, false);
});

test('riders see online drivers who are free, as a rounded position and a kind only', async () => {
  const seen = await riders();
  // The owner, the auto and the driver whose booking is still ahead; not the one driving now.
  assert.equal(seen.count, 3, JSON.stringify(seen));
  assert.deepEqual(seen.drivers.map((d) => d.kind).sort(), ['auto', 'cab', 'cab']);
  assert.deepEqual(Object.keys(seen.drivers[0]).sort(), ['kind', 'lat', 'lng']);
  assert.deepEqual([seen.drivers[0].lat, seen.drivers[0].lng], [10.015, 77.48]);
  assert.equal((await riders('rental')).count, 3);
  const far = await ok('nbRider', 'nearbyLocalDrivers', { lat: 13.0827, lng: 80.2707, mode: 'pickup_drop' });
  assert.equal(far.count, 0);
});

test('going offline, or an old position, takes the driver off the map', async () => {
  await db.doc('drivers/nbOwner').update({ presenceStatus: 'Offline' });
  await db.doc('driver_presence/nbAuto').update({ at: TS.fromMillis(Date.now() - 11 * 60000) });
  const seen = await riders();
  assert.equal(seen.count, 1, JSON.stringify(seen));
});

test('a driver on a running local duty appears once, follows the duty, and is hidden on a break', async () => {
  const inHour = TS.fromMillis(Date.now() + 3600000);
  const old = TS.fromMillis(Date.now() - 30 * 60000);
  await db.doc('local_shifts/nbShift').set({ status: 'Active', driverId: 'nbAhead', services: ['pickup_drop'], vehicleClass: 'sedan', endsAt: inHour, paused: false, lastLocation: { lat: HERE.lat, lng: HERE.lng, at: old } });
  // The duty page's position is old, but the online app is still sending one: shown once.
  await ping('nbAhead');
  assert.equal((await riders()).count, 1);
  assert.equal((await riders('rental')).count, 0, 'the duty does not take rentals');
  await db.doc('local_shifts/nbShift').update({ paused: true });
  assert.equal((await riders()).count, 0);
});

test('with the office switch off the rider is told so and sees nobody; on again shows them', async () => {
  await db.doc('local_shifts/nbShift').update({ paused: false });
  await db.doc('settings/operations').set({ partnerRules: { showNearbyDrivers: 0 } }, { merge: true });
  assert.deepEqual(await riders(), { off: true, count: 0, nearestKm: null, drivers: [] });
  await db.doc('settings/operations').set({ partnerRules: { showNearbyDrivers: 1 } }, { merge: true });
  const seen = await riders();
  assert.equal(seen.off, undefined);
  assert.equal(seen.count, 1, JSON.stringify(seen));
});

test('no client can read or write the stored positions', async () => {
  for (const uid of ['nbAhead', 'nbRider']) {
    assert.equal((await rest(uid, 'driver_presence/nbAhead')).status, 403);
  }
});
