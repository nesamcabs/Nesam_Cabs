// "Customer not here" and "Driver is not here" against the real callables. Emulators only (demo project).
//
//   npm run test:e2e:noshow        (needs Java)
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, TS, call } = H;

const DRIVER = 'nsOwnerDriver';
const RIDER = 'nsRider';
const get = async (id) => (await db.doc(`bookings/${id}`).get()).data();
const MIN = 60000;

/** A One Way duty whose driver marked "Reached pickup" `ago` minutes back (pickup at the same moment). */
async function atPickup(id, ago, over = {}) {
  const at = TS.fromMillis(Date.now() - ago * MIN);
  await db.doc(`bookings/${id}`).set({
    bookingId: `NS-${id}`, status: 'Assigned', tripSubStatus: 'Reached Pickup', assignedDriverId: DRIVER, assignedDriverName: 'NS Driver', assignedVendorId: '',
    customerId: RIDER, customer: 'NS Rider', paymentMethod: 'Cash', fare: 1000, fareVerified: true, service: 'One Way', tripType: 'One Way',
    vehicleCategoryId: 'sedan', pickupLat: 13.0827, pickupLng: 80.2707, pickupAt: at, scheduledAt: at, reachedPickupAt: at, createdAt: at, updatedAt: TS.now(), ...over,
  });
}
const close = (id) => call(DRIVER, 'driverCustomerNoShow', { bookingId: id, calledCustomer: true, location: { lat: 13.0836, lng: 80.2707, accuracy: 10 } });

test.before(async () => {
  await db.doc(`drivers/${DRIVER}`).set({ status: 'Approved', vendorId: '', name: 'NS Driver', presenceStatus: 'On Trip' });
  await db.doc('settings/config').set({ smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false });
  await db.doc('settings/operations').set({ bookingRules: { customerNoShowWaitMinutes: 15, customerNoShowCharge: { enabled: true, amounts: { sedan: 150 } } } });
});

test('the driver cannot close before the wait is over', async () => {
  await atPickup('ns1', 5);
  const r = await close('ns1');
  assert.equal(r.ok, false);
  assert.match(r.message, /Wait for the customer until/);
  assert.equal((await get('ns1')).status, 'Assigned');
});

test('after the wait: cancelled, the vehicle’s charge kept from what was paid, the distance recorded', async () => {
  await atPickup('ns2', 20);
  await db.doc('bookings/ns2/payment_transactions/adv').set({ amount: 400, method: 'UPI', kind: 'advance', collectorType: 'admin', status: 'Success' });
  const r = await close('ns2');
  assert.equal(r.ok, true, r.message);
  const b = await get('ns2');
  assert.equal(b.status, 'Cancelled');
  assert.equal(b.cancellationFee, 150);
  assert.equal(b.cancellation.outcome, 'Customer No-Show');
  assert.equal(b.cancellation.charge, 150);
  assert.equal(b.refund.amount, 250);
  assert.ok(b.customerNoShow.location.distanceKm < 0.2);
  assert.equal(b.customerNoShow.calledCustomer, true);
  // A second tap changes nothing.
  assert.equal((await close('ns2')).ok, true);
});

test('a Local ride may be cancelled by the driver only after 5 minutes', async () => {
  const local = { service: 'Local', tripType: 'Local Pickup & Drop' };
  await atPickup('ns6', 3, local);
  assert.match((await close('ns6')).message, /Wait for the customer until/);
  await atPickup('ns7', 6, local);
  const r = await close('ns7');
  assert.equal(r.ok, true, r.message);
  const b = await get('ns7');
  assert.equal(b.status, 'Cancelled');
  assert.equal(b.cancellation.charge, 0, 'no Local no-show charge saved');
});

test('Rental is not closed from the app', async () => {
  await atPickup('ns3', 20, { service: 'Local', tripType: 'Local Rental' });
  const r = await close('ns3');
  assert.equal(r.ok, false);
  assert.match(r.message, /Rental trips/);
});

test("the customer's report stops the driver closing the trip", async () => {
  await atPickup('ns4', 20);
  const stranger = await call('someoneElse', 'reportDriverMissing', { bookingId: 'ns4' });
  assert.equal(stranger.ok, false);
  const r = await call(RIDER, 'reportDriverMissing', { bookingId: 'ns4' });
  assert.equal(r.ok, true, r.message);
  const b = await get('ns4');
  assert.equal(b.driverMissingReport.status, 'Open');
  assert.equal(b.needsAttention.reason, 'driver_missing_report');
  const blocked = await close('ns4');
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /NESAM office/);
  assert.equal((await get('ns4')).status, 'Assigned');
});

test('a Local cancellation by the customer is charged what the office set for the vehicle', async () => {
  await db.doc('settings/operations').set({ bookingRules: { localCancellation: { before: { enabled: true, amounts: { sedan: 30 } }, after: { enabled: true, amounts: { sedan: 80 } }, noShow: { enabled: false, amounts: {} } } } }, { merge: true });
  await atPickup('ns5', 1, { service: 'Local', tripType: 'Local Rental', tripStage: 'Reached Pickup' });
  await db.doc('bookings/ns5').update({ status: 'Cancelled', cancelReason: 'Changed my mind', cancelledBy: 'customer', cancelledAt: TS.now(), cancellationFee: 50 });
  const b = await H.until(async () => { const d = await get('ns5'); return d.cancellation ? d : null; }, { what: 'cancellation record', timeout: 90000 });
  assert.equal(b.cancellation.charge, 80);
  assert.equal(b.cancellationFee, 80);
});
