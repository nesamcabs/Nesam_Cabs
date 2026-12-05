// "Pay to confirm" end to end on the emulators (demo project only). No payment gateway here: a captured payment is stood
// in for by the same server function the gateway callback and the webhook call (creditRecharge).
//
//   npm run test:e2e:paytoconfirm
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, TS, call, rest, until } = H;

const { creditRecharge } = require('../lib/partnerOps');
const { expireDutyPayment, runDutyPaymentJobs, settleDutyPayments } = require('../lib/dutyPayments');

const HOUR = 3600000;
const U = { payer: 'ptcPayer', other: 'ptcOther', old: 'ptcOld' };
const vehicle = (driverId, number) => ({ vendorId: '', assignedDriverId: driverId, vehicleNumber: number, docStatus: 'Approved', status: 'Active', category: 'Sedan', make: 'Toyota', model: 'Etios', seatingCapacity: 4, insuranceExpiry: '2031-01-01', permitExpiry: '2031-01-01', fitnessExpiry: '2031-01-01' });
const booking = async (id) => (await db.doc(`bookings/${id}`).get()).data();
const wallet = async (uid) => (await db.doc(`wallets/driver_${uid}`).get()).data()?.available ?? 0;

async function seedWallet(uid, amount) {
  const stamp = TS.now();
  await db.doc(`wallet_ledger/seed_${uid}`).set({ schema: 2, actorType: 'driver', actorId: uid, walletId: `driver_${uid}`, driverId: uid, type: 'office_adjustment', direction: 'credit', netAmount: amount, grossAmount: amount, status: 'available', createdAt: stamp });
  await db.doc(`wallets/driver_${uid}`).set({ available: amount });
}

/** A ₹2,000 cash duty paying the driver ₹1,500: NESAM's share is ₹500. */
async function duty(id, days) {
  await db.doc(`bookings/${id}`).set({ bookingId: id.toUpperCase(), status: 'Approved', tripType: 'One Way', service: 'Outstation', vehicleCategory: 'Sedan', paymentMethod: 'Cash', fare: 2000, fareVerified: true, distanceKm: 160, pickup: 'Theni', drop: 'Madurai', pickupAt: TS.fromMillis(Date.now() + days * 24 * HOUR), customer: 'PTC Customer' });
  await db.doc(`marketplace_trips/${id}`).set({ status: 'Open', mode: 'accept_offer', audience: 'all', offeredPayout: 1500, publishedAt: TS.fromMillis(Date.now() - HOUR) });
}

const claim = (uid, id, extra = { payToConfirm: true }) => call(uid, 'claimMarketplaceDuty', { bookingId: id, ...extra });

/** What createDutyPayment + a captured Razorpay payment leave behind. */
async function pay(uid, bookingId, orderId, amount) {
  await db.doc(`wallet_recharges/${orderId}`).set({ orderId, partyType: 'driver', partyId: uid, partyName: uid, driverId: uid, amount, amountPaise: amount * 100, status: 'created', dutyBookingId: bookingId });
  await creditRecharge(orderId, `pay_${orderId}`, 'driver', uid);
}

test.before(async () => {
  await db.doc('settings/operations').set({ partnerRules: { minDutyWallet: 1000 } });
  await db.doc('settings/updates').set({ payToConfirm: { on: true, minutes: 30, penalty: 500 } });
  let n = 0;
  for (const uid of Object.values(U)) {
    n++;
    await db.doc(`drivers/${uid}`).set({ status: 'Approved', vendorId: '', assignedVehicleId: `veh_${uid}`, name: uid, presenceStatus: 'Online' });
    await db.doc(`vehicles/veh_${uid}`).set(vehicle(uid, `TN00PT000${n}`));
    await seedWallet(uid, 200);
  }
});
test.after(async () => { await db.terminate(); });

test('an app that cannot show the payment keeps the old wallet minimum', async () => {
  await duty('ptc_old', 3);
  const r = await claim(U.old, 'ptc_old', {});
  assert.equal(r.ok, false);
  assert.match(r.message, /wallet needs at least/);
});

test('a low wallet may take the duty and owes only the shortfall', async () => {
  await duty('ptc_a', 5);
  const r = await claim(U.payer, 'ptc_a');
  assert.equal(r.ok, true, r.message);
  assert.equal(r.data.payToConfirm.amount, 300);
  const b = await booking('ptc_a');
  assert.deepEqual([b.status, b.payToConfirm.status, b.payToConfirm.share, b.payToConfirm.amount, b.payToConfirm.penalty], ['Assigned', 'pending', 500, 300, 500]);
  const start = await call(U.payer, 'advanceTrip', { bookingId: 'ptc_a', to: 'Reached Pickup', platform: 'web' });
  assert.equal(start.ok, false);
  assert.match(start.message, /Pay for this duty first/);
});

test('the payment keeps the duty and cannot be withdrawn before the trip', async () => {
  await pay(U.payer, 'ptc_a', 'order_ptc_a', 300);
  assert.equal((await booking('ptc_a')).payToConfirm.status, 'paid');
  assert.equal(await wallet(U.payer), 500);
  assert.equal((await db.doc('duty_payments/order_ptc_a').get()).data().status, 'paid');
  assert.equal((await rest(U.payer, 'duty_payments/order_ptc_a')).status, 200);
  assert.equal((await rest(U.other, 'duty_payments/order_ptc_a')).status, 403);
  const out = await call(U.payer, 'requestPartnerPayout', { role: 'driver', amount: 500, method: 'UPI', requestId: 'ptcpayoutrequest0001' });
  assert.equal(out.ok, false);
  assert.match(out.message, /kept for the cash duties|Available balance is ₹0/);
});

test('a second duty does not count the same money twice', async () => {
  await duty('ptc_b', 8);
  const r = await claim(U.payer, 'ptc_b');
  assert.equal(r.ok, true, r.message);
  assert.equal(r.data.payToConfirm.amount, 500);
});

test('time over: the duty goes back and the penalty leaves the wallet', async () => {
  await db.doc('bookings/ptc_b').update({ 'payToConfirm.payBy': TS.fromMillis(Date.now() - 60000) });
  // As the periodic job does it when online payment is set up (this process has no keys).
  await expireDutyPayment('ptc_b', Date.now(), true);
  const b = await booking('ptc_b');
  assert.equal(b.assignedDriverId, '');
  assert.equal(b.payToConfirm.status, 'missed');
  assert.equal(b.lastFailure.kind, 'payment_missed');
  assert.equal((await db.doc('marketplace_trips/ptc_b').get()).data().excludedPartners.includes(U.payer), true);
  assert.equal(await wallet(U.payer), 0);
  const pens = await db.collection('penalties').where('entityId', '==', U.payer).get();
  assert.deepEqual(pens.docs.map((d) => [d.data().amount, d.data().status]), [[500, 'Deducted']]);
  // Running again changes nothing.
  await expireDutyPayment('ptc_b', Date.now(), true);
  assert.equal(await wallet(U.payer), 0);
});

test('cancelled by someone else: the payment is marked to go back to the bank', async () => {
  await duty('ptc_c', 12);
  assert.equal((await claim(U.other, 'ptc_c')).ok, true);
  await pay(U.other, 'ptc_c', 'order_ptc_c', 300);
  await db.doc('bookings/ptc_c').update({ status: 'Cancelled' });
  // The emulator has no payment keys, so the refund waits as due; with keys the periodic job sends it.
  await settleDutyPayments('ptc_c', false);
  const p = await until(async () => { const d = (await db.doc('duty_payments/order_ptc_c').get()).data(); return d.status !== 'paid' ? d : null; }, { timeout: 8000, what: 'settled' });
  assert.equal(p.status, 'refund_due');
  assert.equal((await booking('ptc_c')).payToConfirm.open, false);
});

test('money that arrives after the time is over does not take the duty back', async () => {
  await duty('ptc_d', 16);
  assert.equal((await claim(U.old, 'ptc_d')).ok, true);
  await db.doc('bookings/ptc_d').update({ 'payToConfirm.payBy': TS.fromMillis(Date.now() - 60000) });
  // With no payment keys nobody could have paid: the duty goes back without a penalty.
  await runDutyPaymentJobs();
  assert.equal((await db.collection('penalties').where('entityId', '==', U.old).get()).size, 0);
  await pay(U.old, 'ptc_d', 'order_ptc_d', 300);
  assert.equal((await db.doc('duty_payments/order_ptc_d').get()).data().status, 'refund_due');
  assert.equal((await booking('ptc_d')).assignedDriverId, '');
});

test('the full ledger: the partner gets their own only while the office has switched it on', async () => {
  const off = await call(U.payer, 'partnerLedgerReport', { file: false });
  assert.equal(off.ok, false);
  assert.match(off.message, /not opened the ledger download/);
  await db.doc('settings/updates').set({ ledgerAccess: { driver: true } }, { merge: true });
  const mine = await call(U.payer, 'partnerLedgerReport', {});
  assert.equal(mine.ok, true, mine.message);
  assert.equal(mine.data.closing, await wallet(U.payer));
  assert.ok(mine.data.rows.some((r) => r.penalty === 500));
  assert.ok(mine.data.rows.every((r) => !r.fare), 'only the office sees the customer fare');
  // A partner cannot ask for another's, whatever they send.
  const other = await call(U.other, 'partnerLedgerReport', { role: 'driver', partnerId: U.payer });
  assert.equal(other.ok, false);
  assert.equal(other.status, 'PERMISSION_DENIED');
  await db.doc('admins/ptcMaster').set({ role: 'admin', status: 'active', name: 'PTC Master', staffRole: 'super_admin' });
  const office = await call('ptcMaster', 'partnerLedgerReport', { role: 'driver', partnerId: U.payer });
  assert.equal(office.ok, true, office.message);
  assert.equal(office.data.closing, mine.data.closing);
  const file = await call(U.payer, 'partnerLedgerReport', { file: true });
  assert.equal(file.ok, true, file.message);
  const csv = await (await fetch(file.data.url)).text();
  assert.match(csv, /NESAM ledger statement/);
  assert.match(csv, /PTC_B/);
});
