// A One Way trip with the newer driver app, end to end on the Auth, Firestore, Functions and Storage emulators with the real
// rules (demo project — nothing here can reach production): the start photos with the odometer, the ending odometer photo,
// the kilometre check, the payment recorded by itself, and the wait before that money can be withdrawn.
//
//   npm run test:e2e:outstation        (needs Java, and the Driver app's node_modules for the client SDK)
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { storageFor, cameraJpeg, uploadAsApp } = require('./support/storageClient');
const { admin, db, TS, call, until, rid } = H;

const BUCKET = 'demo-nesam.firebasestorage.app';
const DRIVER = 'ocDriver';
const get = async (path) => (await db.doc(path).get()).data();

async function ok(name, data) {
  const r = await call(DRIVER, name, data);
  assert.equal(r.ok, true, `${name}: ${r.message} ${JSON.stringify(r.details ?? {})}`);
  return r.data;
}
async function refused(name, data, code) {
  const r = await call(DRIVER, name, data);
  assert.equal(r.ok, false, `${name} should be refused, got ${JSON.stringify(r.data)}`);
  if (code) assert.equal(r.details?.code, code, `${name}: ${r.message}`);
  return r;
}

async function photo(sessionId, slot) {
  const c = await ok('getSlotChallenge', { sessionId, slot });
  await uploadAsApp(await storageFor(admin, DRIVER, BUCKET), c.storagePath, sessionId, slot, cameraJpeg());
  await ok('submitCapturePhoto', { sessionId, slot, storagePath: c.storagePath, capturedAt: Date.now() });
  return c.storagePath;
}

const booking = (over = {}) => ({
  bookingId: 'OC-1', status: 'Ongoing', tripSubStatus: 'Trip Started', assignedDriverId: DRIVER, assignedDriverName: 'OC Driver', assignedVendorId: '',
  customerId: '', customer: 'OC Customer', paymentMethod: 'Cash', fare: 1000, fareVerified: true, driverPayout: 800, distanceKm: 500, service: 'One Way', tripType: 'One Way',
  tripStartedAt: TS.fromMillis(Date.now() - 3600000), createdAt: TS.fromMillis(Date.now() - 7200000), updatedAt: TS.now(), ...over,
});
const end = (id, over = {}) => ({ bookingId: id, to: 'Trip Ended', totalKm: 500, tolls: [], flow: 2, requestId: rid('end'), ...over });
async function endPhoto(id) {
  const s = await ok('createCaptureSession', { bookingId: id, phase: 'end', platform: 'web' });
  assert.deepEqual(s.slots.map((x) => x.slot), ['odometer']);
  return photo(s.sessionId, 'odometer');
}

test.before(async () => {
  await db.doc(`drivers/${DRIVER}`).set({ status: 'Approved', vendorId: '', name: 'OC Driver', presenceStatus: 'On Trip' });
  await db.doc(`driver_private/${DRIVER}`).set({ bank: { upiId: 'oc@upi' } });
  await db.doc('settings/config').set({ smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false });
  await db.doc('settings/operations').set({ partnerRules: { minPayout: 100 } });
});

test('1. the start check asks a newer app for the odometer photo too; an older app is asked as before', async () => {
  await db.doc('bookings/oc0').set(booking({ status: 'Assigned', tripSubStatus: 'Not Started', assignedVehicleId: '' }));
  const old = await ok('createCaptureSession', { bookingId: 'oc0', planOnly: true, platform: 'web' });
  assert.deepEqual(old.slots.map((x) => x.slot), ['selfie', 'front']);
  const s = await ok('createCaptureSession', { bookingId: 'oc0', odometerPhoto: true, platform: 'web' });
  assert.deepEqual(s.slots.map((x) => x.slot), ['selfie', 'front', 'odometer']);
  await photo(s.sessionId, 'selfie');
  await photo(s.sessionId, 'front');
  const missing = await refused('finalizeVehicleVerification', { sessionId: s.sessionId, odometerReading: 48210 });
  assert.match(missing.message, /Odometer/);
  const odo = await photo(s.sessionId, 'odometer');
  await ok('finalizeVehicleVerification', { sessionId: s.sessionId, odometerReading: 48210 });
  const b = await get('bookings/oc0');
  assert.equal(b.startOdometerPhoto, odo);
  assert.equal(b.startOdometer, 48210);
});

test('2. a trip cannot be closed without the ending odometer photo, and the photo goes on the booking', async () => {
  await db.doc('bookings/oc1').set(booking());
  await refused('advanceTrip', end('oc1'), 'end-photo-required');
  const path = await endPhoto('oc1');
  assert.equal((await get('bookings/oc1')).endOdometerPhoto, path);
});

test('3. 5000 km for a 500 km trip is refused; 700 asks first', async () => {
  await refused('previewTripEnd', { bookingId: 'oc1', totalKm: 5000, tolls: [] }, 'km-blocked');
  const asks = await ok('previewTripEnd', { bookingId: 'oc1', totalKm: 700, tolls: [] });
  assert.deepEqual([asks.kmCheck, asks.bookedKm, asks.autoRecord], ['confirm', 500, true]);
  const fine = await ok('previewTripEnd', { bookingId: 'oc1', totalKm: 500, tolls: [] });
  assert.deepEqual([fine.kmCheck, fine.fare, fine.toCollect, fine.autoRecord], ['ok', 1000, 1000, true]);
  await refused('advanceTrip', end('oc1', { totalKm: 5000 }), 'km-blocked');
  await refused('advanceTrip', end('oc1', { totalKm: 700 }), 'km-confirm');
  assert.equal((await get('bookings/oc1')).status, 'Ongoing');
});

test('3b. the bill the driver collects against: extra kilometres, their amount, GST and the total', async () => {
  await db.doc('bookings/ocBill').set(booking({
    bookingId: 'OC-BILL', fare: 1050, fareBreakdown: { distanceFare: 1000, taxableAmount: 1000, gstRate: 0.05, gst: 50, total: 1050, subtotal: 1000, perKmRate: 10, distanceKm: 500 },
    pricing: { schema: 2, source: 'legacy_category', model: 'legacy_category', quotedKm: 500, includedKm: 500, extraKmRatePaise: 1000 },
  }));
  const p = await ok('previewTripEnd', { bookingId: 'ocBill', totalKm: 520, tolls: [] });
  assert.deepEqual([p.fare, p.coveredKm, p.extraKm, p.paid, p.toCollect], [1260, 500, 20, 0, 1260]);
  assert.deepEqual(p.bill.lines.map((l) => [l.key, l.amount]), [['distance', 1000], ['extraKm', 200]]);
  assert.deepEqual([p.bill.tax, p.bill.total], [[{ label: 'GST (5%)', amount: 60 }], 1260]);
  await db.doc('bookings/ocBill').delete();
});

test('4. closing records the cash by itself: the wallet owes 200, so nothing is held', async () => {
  await ok('advanceTrip', end('oc1', { collectedBy: 'Cash' }));
  const b = await get('bookings/oc1');
  assert.deepEqual([b.status, b.paymentStatus, b.cashAutoRecorded.method, b.cashAutoRecorded.amount], ['Completed', 'Paid', 'Cash', 1000]);
  await until(async () => get('wallet_ledger/cash_oc1'), { what: 'cash debit' });
  const wallet = await until(async () => { const w = await get(`wallets/driver_${DRIVER}`); return w && w.available === -200 ? w : null; }, { what: 'wallet −200' });
  assert.equal(wallet.available, -200);
});

test('5. a confirmed unusual distance closes the trip, flags the fare for the office and still records the money', async () => {
  await db.doc('bookings/oc2').set(booking({ bookingId: 'OC-2' }));
  await endPhoto('oc2');
  await ok('advanceTrip', end('oc2', { totalKm: 700, kmConfirmed: true, collectedBy: 'Cash' }));
  const b = await get('bookings/oc2');
  assert.equal(b.status, 'Completed');
  assert.equal(b.fareReview.required, true);
  assert.match(b.fareReview.reason, /700 km against 500 km/);
  assert.deepEqual([b.paymentStatus, b.cashAutoRecorded.method], ['Paid', 'Cash']);
});

test('6. a UPI payment to the driver is recorded too', async () => {
  await db.doc('bookings/oc3').set(booking({ bookingId: 'OC-3', paymentMethod: 'UPI' }));
  await endPhoto('oc3');
  await ok('advanceTrip', end('oc3', { collectedBy: 'UPI' }));
  const b = await get('bookings/oc3');
  assert.deepEqual([b.paymentStatus, b.cashAutoRecorded.method, b.paymentSummary.partnerCashHeld], ['Paid', 'UPI', 1000]);
});

test('7. money of a trip just ended cannot be withdrawn until the wait is over', async () => {
  const OWED = 'ocOnline';
  await db.doc(`drivers/${OWED}`).set({ status: 'Approved', vendorId: '', name: 'OC Online' });
  await db.doc(`driver_private/${OWED}`).set({ bank: { upiId: 'owed@upi' } });
  const entry = { schema: 2, walletId: `driver_${OWED}`, actorType: 'driver', actorId: OWED, type: 'trip_earning', direction: 'credit', netAmount: 800, grossAmount: 1000, status: 'available', bookingId: 'ocX', createdAt: TS.now() };
  await db.doc('wallet_ledger/trip_ocX').set(entry);
  const ask = () => call(OWED, 'requestPartnerPayout', { requestId: rid('pay'), role: 'driver', amount: 500, method: 'UPI' });
  const early = await ask();
  assert.equal(early.ok, false);
  assert.equal(early.details?.code, 'withdraw-hold', early.message);
  await db.doc('wallet_ledger/trip_ocX').update({ createdAt: TS.fromMillis(Date.now() - 6 * 3600000) });
  const later = await ask();
  assert.equal(later.ok, true, later.message);
});
