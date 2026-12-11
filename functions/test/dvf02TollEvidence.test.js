// DVF-02 (11 Dec 2026): a toll or parking line reaches the customer's bill only with its receipt photo from this trip, and
// above the office's limit only once the office approved it. In-memory database; Storage answered by a stand-in.
// Run: npm run build && node --test test/dvf02TollEvidence.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const E = require('../lib/domain/tollEvidence');
const T = require('../lib/trips');
const R = require('../lib/tollReview');

const URL = (path) => `https://firebasestorage.googleapis.com/v0/b/demo.firebasestorage.app/o/${encodeURIComponent(path)}?alt=media&token=x`;
const mine = (name) => URL(`drivers/d1/trips/bk1/tolls/${name}.jpg`);
const line = (id, amount, receiptPhotoUrl) => ({ id, name: `Toll: ${id}`, amount, receiptPhotoUrl, uploadedAt: '2026-12-11T10:00:00Z' });
const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });

test('DVF-02 rules: receipt from this trip is billed; none, another trip, another driver, or a missing file is held', () => {
  const tolls = [
    line('ok', 150, mine('a')),
    line('none', 9999, ''),
    line('other-trip', 200, URL('drivers/d1/trips/bk2/tolls/a.jpg')),
    line('other-driver', 200, URL('drivers/d2/trips/bk1/tolls/a.jpg')),
    line('gone', 120, mine('gone')),
    line('big', 3500, mine('big')),
    line('OFFICE-TOLL', 400, ''),
  ];
  const { billed, held } = E.sortTolls(tolls, { driverId: 'd1', bookingId: 'bk1', reviewAbove: 2000, missing: new Set(['drivers/d1/trips/bk1/tolls/gone.jpg']) });
  assert.deepEqual(billed.map((t) => t.id), ['ok', 'OFFICE-TOLL']);
  assert.deepEqual(Object.fromEntries(held.map((h) => [h.id, h.reason])), {
    none: 'no-receipt', 'other-trip': 'receipt-not-for-this-trip', 'other-driver': 'receipt-not-for-this-trip', gone: 'receipt-not-found', big: 'needs-office-approval',
  });
  const approved = E.sortTolls([line('big', 3500, mine('big'))], { driverId: 'd1', bookingId: 'bk1', reviewAbove: 2000, approved: ['big'] });
  assert.deepEqual(approved.billed.map((t) => t.id), ['big']);
});

test('DVF-02 rules: path tricks are refused', () => {
  assert.equal(E.receiptIsForTrip(URL('drivers/d1/trips/bk1/tolls/../../../x.jpg'), 'd1', 'bk1'), false);
  assert.equal(E.receiptIsForTrip('https://evil.example/drivers/d1/trips/bk1/tolls/a.jpg', 'd1', 'bk1'), false);
  assert.equal(E.receiptIsForTrip('drivers/d1/trips/bk1/tolls/a.jpg', 'd1', 'bk1'), true);
  assert.equal(E.tollRulesOf({ tollRules: { reviewAbove: 500 } }).reviewAbove, 500);
  assert.equal(E.tollRulesOf({}).reviewAbove, E.TOLL_REVIEW_ABOVE_DEFAULT);
});

function world(t, booking = {}) {
  const now = Date.now();
  return install(t, {
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': {},
    'admins/fin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Finance' },
    'drivers/d1': { status: 'Approved', name: 'Owner Driver', phone: '+919800000001', vendorId: '', licenseExpiry: '2031-01-01', docStatus: 'Approved' },
    'bookings/bk1': {
      bookingId: 'NSM500003', status: 'Ongoing', tripSubStatus: 'Trip Started', tripStage: 'Trip Started', assignedDriverId: 'd1', fareVerified: true,
      tripType: 'One Way', service: 'Outstation', distanceKm: 120, fare: 3000, paymentMethod: 'Cash', pickup: 'Theni', drop: 'Madurai',
      pickupAt: Timestamp.fromMillis(now - 3 * 3600000), tripStartedAt: Timestamp.fromMillis(now - 2 * 3600000), startOdometer: 1000,
      endOdometerPhoto: 'drivers/d1/trip/bk1/end.jpg', vehicleCategory: 'Sedan', dutyClass: 'sedan', ...booking,
    },
  });
}
const end = () => T.advanceTrip.run(request('d1', { bookingId: 'bk1', to: 'Trip Ended', requestId: `r_${Math.random()}`, platform: 'android', totalKm: 125, flow: 2 }));

test('DVF-02: at Trip End only evidenced tolls are added to what the customer pays; the rest are held for the office', async (t) => {
  T.setReceiptLookup(async (p) => (p.endsWith('gone.jpg') ? 'missing' : 'found'));
  const db = world(t, { tolls: [line('ok', 150, mine('a')), line('none', 9999, ''), line('gone', 120, mine('gone'))] });
  await end();
  const b = db.get('bookings/bk1');
  assert.equal(b.status, 'Completed');
  assert.equal(b.tollCharges, 150, 'only the evidenced receipt is billed');
  assert.deepEqual(b.tollsHeld.map((h) => [h.id, h.reason]), [['none', 'no-receipt'], ['gone', 'receipt-not-found']]);
  assert.equal(b.tollReview.required, true);
  assert.equal(b.tolls.length, 3, 'every line the driver entered is kept on record');
});

test('DVF-02: a Storage error never holds a receipt back by itself', async (t) => {
  T.setReceiptLookup(async () => { throw new Error('storage down'); });
  const db = world(t, { tolls: [line('ok', 150, mine('a'))] });
  await end();
  assert.equal(db.get('bookings/bk1').tollCharges, 150);
  assert.equal(db.get('bookings/bk1').tollReview, undefined);
});

test('DVF-02: a receipt above the limit is billed only after the office approves it (before the trip closes)', async (t) => {
  T.setReceiptLookup(async () => 'found');
  const db = world(t, { tolls: [line('big', 3500, mine('big'))] });
  await assert.rejects(R.approveTripToll.run(request('fin1', { bookingId: 'bk1', tollId: 'big', note: 'ok' })), /short note/);
  await R.approveTripToll.run(request('fin1', { bookingId: 'bk1', tollId: 'big', note: 'Checked the plaza receipt' }));
  assert.deepEqual(db.get('bookings/bk1').tollApprovals, ['big']);
  await end();
  assert.equal(db.get('bookings/bk1').tollCharges, 3500);
  assert.deepEqual(db.get('bookings/bk1').tollsHeld, []);
});

test('DVF-02: a driver cannot approve a receipt, and a closed trip is not changed here', async (t) => {
  world(t, { status: 'Completed', tolls: [line('big', 3500, mine('big'))] });
  await assert.rejects(R.approveTripToll.run(request('d1', { bookingId: 'bk1', tollId: 'big', note: 'my own receipt' })));
  await assert.rejects(R.approveTripToll.run(request('fin1', { bookingId: 'bk1', tollId: 'big', note: 'Checked the receipt' })), (e) => e?.details?.code === 'trip-closed');
});
