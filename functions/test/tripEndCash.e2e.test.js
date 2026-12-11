// A cash trip is Paid everywhere the moment the driver ends it: the booking, the receipt list and the driver's wallet.
// Emulators only (demo project).
//
//   npm run test:e2e:tripcash        (needs Java)
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, TS, call, until, rid } = H;

const DRIVER = 'tcOwnerDriver';
const get = async (path) => (await db.doc(path).get()).data();
const txns = async (id) => (await db.collection(`bookings/${id}/payment_transactions`).get()).docs.map((d) => ({ id: d.id, ...d.data() }));

/** A trip on the road, as the server leaves it after "Trip Started". */
async function onTheRoad(id, over = {}) {
  await db.doc(`bookings/${id}`).set({
    bookingId: `TC-${id}`, status: 'Ongoing', tripSubStatus: 'Trip Started', assignedDriverId: DRIVER, assignedDriverName: 'TC Driver', assignedVendorId: '',
    customerId: '', customer: 'TC Customer', paymentMethod: 'Cash', fare: 1000, fareVerified: true, driverPayout: 800, service: 'One Way', tripType: 'One Way',
    tripStartedAt: TS.fromMillis(Date.now() - 3600000), createdAt: TS.fromMillis(Date.now() - 7200000), updatedAt: TS.now(), ...over,
  });
}
const endTrip = (id, requestId = rid('end')) => call(DRIVER, 'advanceTrip', { bookingId: id, to: 'Trip Ended', flow: 2, totalKm: 12, tolls: [], requestId });
async function ended(id) {
  const r = await endTrip(id);
  assert.equal(r.ok, true, `advanceTrip: ${r.message}`);
  return get(`bookings/${id}`);
}

test.before(async () => {
  await db.doc(`drivers/${DRIVER}`).set({ status: 'Approved', vendorId: '', name: 'TC Driver', presenceStatus: 'On Trip', photoCheckTest: true });
  await db.doc('settings/config').set({ smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false });
});

test('ending a cash trip records the cash: booking, receipt, wallet and the driver’s notice all agree', async () => {
  await onTheRoad('tc1');
  const b = await ended('tc1');
  assert.equal(b.status, 'Completed');
  assert.equal(b.paymentStatus, 'Paid');
  assert.equal(b.payment, 'Paid');
  assert.equal(b.paymentSummary.balanceDue, 0);
  assert.equal(b.paymentSummary.partnerCashHeld, 1000);
  assert.equal(b.cashAutoRecorded.amount, 1000);
  assert.ok(b.paidAt, 'paidAt');
  const list = await txns('tc1');
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].id, list[0].amount, list[0].method, list[0].collectorType, list[0].collectorId], ['trip_end_cash', 1000, 'Cash', 'driver', DRIVER]);
  assert.equal((await get('payments/tc1_trip_end_cash')).amount, 1000);
  const notes = (await db.collection('driver_notifications').where('recipientId', '==', DRIVER).get()).docs.map((d) => d.data().title);
  assert.ok(notes.some((t) => /Collect .*1,000 cash/.test(t)), notes.join(' | '));
  const cash = await until(async () => get('wallet_ledger/cash_tc1'), { what: 'cash debit' });
  assert.equal(cash.netAmount, 1000);
  assert.equal(cash.direction, 'debit');
  const earn = await until(async () => { const e = await get('wallet_ledger/trip_tc1'); return e?.status === 'available' ? e : null; }, { what: 'earning available' });
  assert.equal(earn.netAmount, 800);
});

test('a repeated Trip End and a second cash entry change nothing', async () => {
  await endTrip('tc1');
  assert.equal((await txns('tc1')).length, 1);
  const again = await call(DRIVER, 'recordPayment', { bookingId: 'tc1', amount: 10, method: 'Cash', requestId: rid('again') });
  assert.equal(again.ok, false);
  assert.match(again.message, /already fully paid/i);
});

test('only the balance is recorded after an advance the office received', async () => {
  await onTheRoad('tc2');
  await db.doc('bookings/tc2/payment_transactions/adv').set({ amount: 250, method: 'UPI', kind: 'advance', collectorType: 'admin', status: 'Success' });
  const b = await ended('tc2');
  assert.equal(b.paymentStatus, 'Paid');
  assert.equal(b.cashAutoRecorded.amount, 750);
  assert.equal(b.paymentSummary.partnerCashHeld, 750);
  assert.equal(b.paymentSummary.companyCollected, 250);
  const cash = await until(async () => get('wallet_ledger/cash_tc2'), { what: 'cash debit' });
  assert.equal(cash.netAmount, 750);
});

test('a UPI trip, a company bill and unreviewed extras are left unpaid', async () => {
  await onTheRoad('tc3', { paymentMethod: 'UPI' });
  await onTheRoad('tc4', { businessAccountId: 'acme', businessBilledTo: 'Company pays' });
  await onTheRoad('tc5', { extraUsage: { schema: 1, revision: 1, status: 'submitted', usage: { stops: null, hill: true, carrier: false } } });
  for (const id of ['tc3', 'tc4', 'tc5']) {
    const b = await ended(id);
    assert.equal(b.status, 'Completed', id);
    assert.notEqual(b.paymentStatus, 'Paid', id);
    assert.equal(b.cashAutoRecorded, undefined, id);
    assert.equal((await txns(id)).length, 0, id);
  }
});

test('extra charges can still be approved on an auto-recorded trip, but not on one paid by hand', async () => {
  await db.doc('admins/tcAdmin').set({ role: 'admin', status: 'active', staffRole: 'super_admin', name: 'TC Office', permissions: ['operations', 'finance', 'compliance', 'fleet', 'people', 'system'] });
  const extraUsage = { schema: 1, revision: 1, status: 'submitted', usage: { stops: null, hill: true, carrier: false } };
  await db.doc('bookings/tc1').update({ extraUsage });
  const auto = await call('tcAdmin', 'reviewExtraUsage', { bookingId: 'tc1', revision: 1, decision: 'approve' });
  assert.doesNotMatch(String(auto.message), /already paid/i, 'the paid guard no longer stops an auto-recorded trip');
  await onTheRoad('tc6', { status: 'Completed', payment: 'Paid', paymentStatus: 'Paid', extraUsage });
  const manual = await call('tcAdmin', 'reviewExtraUsage', { bookingId: 'tc6', revision: 1, decision: 'approve' });
  assert.equal(manual.ok, false);
  assert.match(manual.message, /already paid/i);
});

test('charges added later become a balance; once the driver records them the wallet debit follows the cash', async () => {
  // What an approval writes on the booking: the approved extra, which the server adds to the amount due.
  await db.doc('bookings/tc1').update({ extraCharges: { schema: 1, revision: 1, status: 'approved', customer: { totalPaise: 15000 } }, updatedAt: TS.now() });
  await until(async () => { const b = await get('bookings/tc1'); return b.paymentStatus === 'Partially Paid' && b.paymentSummary.balanceDue === 150; }, { what: 'new balance' });
  assert.equal((await get('wallet_ledger/cash_tc1')).netAmount, 1000);
  const more = await call(DRIVER, 'recordPayment', { bookingId: 'tc1', amount: 150, method: 'Cash', requestId: rid('extra') });
  assert.equal(more.ok, true, more.message);
  const cash = await until(async () => { const e = await get('wallet_ledger/cash_tc1'); return e.netAmount === 1150 ? e : null; }, { what: 'cash debit 1150' });
  assert.equal(cash.grossAmount, 1150);
  const wallet = await until(async () => { const w = await get(`wallets/driver_${DRIVER}`); return w && w.cashCollected === 1900 ? w : null; }, { what: 'wallet cash 1150 + 750' });
  assert.equal(wallet.cashCollected, 1900);
});

test('with the office switch off a cash trip stays unpaid, and back on it records again', async () => {
  const set = db.doc('settings/trip_payments');
  await set.set({ autoRecordCash: false });
  await onTheRoad('tcOff');
  const off = await ended('tcOff');
  assert.notEqual(off.paymentStatus, 'Paid');
  assert.equal((await txns('tcOff')).length, 0);
  await set.set({ autoRecordCash: true });
  await onTheRoad('tcOn', { fareReview: { required: true } });
  assert.equal((await ended('tcOn')).cashAutoRecorded.amount, 1000);
});

test('a Local or Rental ride records by itself, Cash or UPI, with the server’s own pickup wait on it', async () => {
  const wait = { schema: 1, revision: 1, status: 'submitted', submittedRole: 'system', usage: { stops: [{ stopId: 'pickup', waitedMinutes: 0 }], hill: false, carrier: false } };
  const rides = [
    ['tcLocalCash', { service: 'Local Pickup & Drop', paymentMethod: 'Cash' }, 'Cash'],
    ['tcLocalUpi', { service: 'Local Pickup & Drop', paymentMethod: 'UPI' }, 'UPI'],
    ['tcRentalUpi', { service: 'Rental', tripType: 'Local Rental', paymentMethod: 'UPI' }, 'UPI'],
  ];
  for (const [id, over, method] of rides) {
    await onTheRoad(id, { ...over, extraUsage: wait });
    const b = await ended(id);
    assert.equal(b.paymentStatus, 'Paid', id);
    assert.deepEqual([b.cashAutoRecorded.amount, b.cashAutoRecorded.method], [1000, method], id);
    assert.equal(b.paymentSummary.partnerCashHeld, 1000, id);
  }
  // A company that pays the bill still settles with the office.
  await onTheRoad('tcLocalCompany', { service: 'Local Pickup & Drop', paymentMethod: 'UPI', businessAccountId: 'acme', businessBilledTo: 'Company pays' });
  assert.equal((await ended('tcLocalCompany')).cashAutoRecorded, undefined);
});
