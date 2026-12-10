// FIN-09 end to end on local emulators (Auth + Firestore, demo project, made-up records): a completed cash trip whose
// Trip End cash was recorded automatically, finalised in the partner ledger, then corrected because the customer had
// really paid NESAM by UPI. Checks maker-checker, the compensating ledger entry, the wallet, the booking's payment
// figures, an untouched GST invoice, duplicate prevention and a dispute. Runs in npm run test:e2e:corrections.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PROJECT = process.env.GCLOUD_PROJECT || '';
if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw new Error('Run inside local emulators only.');
if (!/^demo-/.test(PROJECT)) throw new Error('A demo- project is required.');
if (process.env.NESAM_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT || process.env.GOOGLE_APPLICATION_CREDENTIALS) throw new Error('No service credentials may be set.');

const lib = path.resolve(__dirname, process.env.CORRECTIONS_LIB || '../lib');
const { db } = require(path.join(lib, 'admin.js'));
// The lib's own copy of the Admin SDK, so the values written are its own Timestamp class.
const { Timestamp } = require(path.join(lib, '..', 'node_modules', 'firebase-admin', 'lib', 'firestore', 'index.js'));
const corr = require(path.join(lib, 'paymentCorrections.js'));
const { recordPayment, voidPayment, derivedPaymentFields } = require(path.join(lib, 'bookingPayments.js'));
const { syncBookingFinance } = require(path.join(lib, 'ledger.js'));

const as = (uid, data) => ({ data, auth: { uid, token: {} } });
const refusedWith = (job, re) => assert.rejects(job, (e) => re.test(String(e.message)), `expected refusal ${re}`);
let seq = 0;
const rid = (p) => `${p}_${Date.now()}_${++seq}`.padEnd(12, 'x');

async function cashTrip(id, driverId, extra = {}) {
  const b = {
    bookingId: `NSM-9${String(++seq).padStart(5, '0')}`, status: 'Completed', fareVerified: true, fare: 3000, paymentMethod: 'Cash',
    fareBreakdown: { gst: 142.86, gstRate: 0.05 }, driverPayout: 2600, assignedDriverId: driverId, assignedDriverName: 'Cash Driver', customerId: 'cust1', customer: 'Test Rider',
    createdAt: Timestamp.fromMillis(Date.now() - 2 * 86400000), invoiceId: `inv_${id}`, invoiceNumber: `NTT/26-27/${id}`, ...extra,
  };
  const txn = {
    id: 'trip_end_cash', bookingId: id, bookingCode: b.bookingId, amount: 3000, method: 'Cash', kind: 'final', status: 'Success', collectorType: 'driver', collectorId: driverId,
    collectorName: 'Cash Driver', paymentDate: Timestamp.fromMillis(Date.now() - 86400000), enteredBy: 'system', enteredByRole: 'system', automatic: true,
  };
  await db.doc(`bookings/${id}`).set({ ...b, ...derivedPaymentFields(b, [txn]).fields, cashAutoRecorded: { amount: 3000, method: 'Cash', paymentId: 'trip_end_cash', collectorId: driverId } });
  await db.doc(`bookings/${id}/payment_transactions/trip_end_cash`).set(txn);
  await db.doc(`invoices/inv_${id}`).set({ bookingId: id, invoiceNumber: b.invoiceNumber, grandTotal: 3000, taxableAmount: 2857.14, gst: 142.86, invoiceStatus: 'Issued' });
  await syncBookingFinance(id);
}

test.before(async () => {
  const staff = (name, extra) => ({ role: 'admin', status: 'active', name, ...extra });
  await db.doc('admins/master').set(staff('Master', { staffRole: 'super_admin' }));
  await db.doc('admins/fin1').set(staff('Finance One', { staffRole: 'finance_desk', permissions: ['finance'] }));
  await db.doc('admins/ops1').set(staff('Operations', { staffRole: 'ops_desk', permissions: ['operations'] }));
  await db.doc('drivers/dc1').set({ name: 'Cash Driver', status: 'Approved', docStatus: 'Approved' });
  await db.doc('drivers/dc2').set({ name: 'Second Driver', status: 'Approved', docStatus: 'Approved' });
});

test('the reported defect: a finalised Trip End cash receipt cannot be voided, and says how to correct it', async () => {
  await cashTrip('fc1', 'dc1');
  const b = (await db.doc('bookings/fc1').get()).data();
  assert.equal(b.finance.schema, 1, 'the trip is financially final');
  assert.equal((await db.doc('wallet_ledger/cash_fc1').get()).data().netAmount, 3000, 'the driver holds ₹3,000 cash in the ledger');
  await refusedWith(voidPayment.run(as('master', { bookingId: 'fc1', paymentId: 'trip_end_cash', reason: 'Customer paid the office by UPI' })), /Correct payment/);
});

test('customer paid NESAM by UPI: asked, refused to the asker, approved by a second person, ledger compensated', async () => {
  const before = (await db.doc('wallets/driver_dc1').get()).data();
  await refusedWith(corr.requestPaymentCorrection.run(as('ops1', { requestId: rid('rq'), bookingId: 'fc1', paymentId: 'trip_end_cash', kind: 'paid_to_company', method: 'UPI', reference: 'UPI-55667788', reason: 'Customer paid the office' })), /finance access/);
  await refusedWith(corr.requestPaymentCorrection.run(as('fin1', { requestId: rid('rq'), bookingId: 'fc1', paymentId: 'trip_end_cash', kind: 'paid_to_company', method: 'UPI', reference: 'UPI-55667788', reason: 'short' })), /10 characters/);
  const requestId = rid('rq');
  const asked = await corr.requestPaymentCorrection.run(as('fin1', { requestId, bookingId: 'fc1', paymentId: 'trip_end_cash', kind: 'paid_to_company', method: 'UPI', reference: 'UPI-55667788', reason: 'Customer paid the office by UPI, driver took no cash' }));
  assert.equal(asked.status, 'Requested', 'high-risk: waits for a second person');
  assert.equal(asked.risk.affectsLedger, true);
  // A retry with the same request id is answered, not repeated; a second correction of the same receipt is refused.
  assert.equal((await corr.requestPaymentCorrection.run(as('fin1', { requestId, bookingId: 'fc1', paymentId: 'trip_end_cash', kind: 'paid_to_company', method: 'UPI', reference: 'UPI-55667788', reason: 'Customer paid the office by UPI, driver took no cash' }))).duplicate, true);
  await refusedWith(corr.requestPaymentCorrection.run(as('master', { requestId: rid('rq'), bookingId: 'fc1', paymentId: 'trip_end_cash', kind: 'recorded_in_error', reason: 'Second attempt at the same receipt' })), /waiting for approval/);
  await refusedWith(voidPayment.run(as('master', { bookingId: 'fc1', paymentId: 'trip_end_cash', reason: 'Trying to void while waiting' })), /waiting for approval|Correct payment/);
  // Maker-checker: the asker never approves (and a finance desk without approve rights cannot either).
  await refusedWith(corr.decidePaymentCorrection.run(as('fin1', { correctionId: requestId, decision: 'approve' })), /second person|approve/);
  const applied = await corr.decidePaymentCorrection.run(as('master', { correctionId: requestId, decision: 'approve', note: 'UPI seen in the bank statement' }));
  assert.equal(applied.status, 'Applied');

  const original = (await db.doc('bookings/fc1/payment_transactions/trip_end_cash').get()).data();
  assert.deepEqual([original.status, original.amount, original.method, original.collectorType, original.correctionId], ['Reversed', 3000, 'Cash', 'driver', requestId], 'the original keeps its values');
  const added = (await db.doc(`bookings/fc1/payment_transactions/${requestId}_new`).get()).data();
  assert.deepEqual([added.amount, added.method, added.collectorType, added.reference, added.correctsPaymentId], [3000, 'UPI', 'admin', 'UPI-55667788', 'trip_end_cash']);
  const b = (await db.doc('bookings/fc1').get()).data();
  assert.deepEqual([b.paymentSummary.status, b.paymentSummary.totalPaid, b.paymentSummary.partnerCashHeld, b.paymentSummary.companyCollected], ['Paid', 3000, 0, 3000]);
  assert.equal(b.cashAutoRecorded.reversed, true);
  const entry = (await db.doc(`wallet_ledger/cashcorr_${requestId}`).get()).data();
  assert.deepEqual([entry.type, entry.direction, entry.netAmount, entry.walletId, entry.correctsEntryId], ['cash_correction', 'credit', 3000, 'driver_dc1', 'cash_fc1']);
  assert.equal((await db.doc('wallet_ledger/cash_fc1').get()).data().netAmount, 3000, 'the cash debit itself is never rewritten');
  const after = (await db.doc('wallets/driver_dc1').get()).data();
  assert.equal(after.available - before.available, 3000, 'the driver gets the ₹3,000 back');
  assert.equal(after.cashCollected, 0);
  const inv = (await db.doc('invoices/inv_fc1').get()).data();
  assert.deepEqual([inv.grandTotal, inv.gst, inv.invoiceStatus], [3000, 142.86, 'Issued'], 'the GST invoice is untouched');
  assert.equal(b.invoiceNumber, 'NTT/26-27/fc1');
  // The ledger sync that runs after every booking change does not undo or double the correction.
  await syncBookingFinance('fc1');
  assert.equal((await db.doc('wallet_ledger/cash_fc1').get()).data().netAmount, 3000);
  assert.equal((await db.doc('wallets/driver_dc1').get()).data().available, after.available);
  // Done once only.
  await refusedWith(corr.decidePaymentCorrection.run(as('master', { correctionId: requestId, decision: 'approve' })), /already applied/);
  await refusedWith(corr.requestPaymentCorrection.run(as('master', { requestId: rid('rq'), bookingId: 'fc1', paymentId: 'trip_end_cash', kind: 'recorded_in_error', reason: 'Correcting a corrected receipt' })), /already been corrected/);
  const audit = await db.collection('audit_logs').where('bookingId', '==', 'fc1').get();
  assert.ok(audit.docs.some((d) => d.data().action === 'payment_correction_requested') && audit.docs.some((d) => d.data().action === 'payment_correction_applied'));
});

test('a small correction before the ledger holds the cash applies at once for someone who may approve, and the sync follows it', async () => {
  // Not yet paid in full: no cash debit in the ledger yet.
  await cashTrip('fc2', 'dc2', { fare: 3500 });
  assert.equal((await db.doc('wallet_ledger/cash_fc2').get()).exists, false);
  await db.doc('settings/trip_payments').set({ correctionApprovalAbove: 5000 }, { merge: true });
  const out = await corr.requestPaymentCorrection.run(as('master', { requestId: rid('rq'), bookingId: 'fc2', paymentId: 'trip_end_cash', kind: 'amount_corrected', amount: 2500, reason: 'Driver collected ₹2,500, not ₹3,000' }));
  assert.equal(out.status, 'Applied');
  const b = (await db.doc('bookings/fc2').get()).data();
  assert.deepEqual([b.paymentSummary.totalPaid, b.paymentSummary.balanceDue, b.paymentSummary.partnerCashHeld], [2500, 1000, 2500]);
  await recordPayment.run(as('master', { requestId: rid('pay'), bookingId: 'fc2', amount: 1000, method: 'UPI', reference: 'UPI-0001', collectorType: 'admin' }));
  await syncBookingFinance('fc2');
  assert.equal((await db.doc('wallet_ledger/cash_fc2').get()).data().netAmount, 2500, 'the cash debit is the corrected cash');
  await db.doc('settings/trip_payments').set({ correctionApprovalAbove: 2000 }, { merge: true });
});

test('a dispute flags the receipt without moving money; closed books send the correction to a second person', async () => {
  await cashTrip('fc3', 'dc1');
  const dispute = rid('rq');
  await corr.requestPaymentCorrection.run(as('fin1', { requestId: dispute, bookingId: 'fc3', paymentId: 'trip_end_cash', kind: 'dispute', reason: 'Customer says they paid by UPI to the driver' }));
  await corr.decidePaymentCorrection.run(as('master', { correctionId: dispute, decision: 'approve', note: 'Checking with the driver' }));
  const b = (await db.doc('bookings/fc3').get()).data();
  assert.equal(b.paymentDispute.open, true);
  assert.equal(b.paymentSummary.totalPaid, 3000, 'nothing moved');
  assert.equal((await db.doc('bookings/fc3/payment_transactions/trip_end_cash').get()).data().status, 'Success');
  // Books closed through yesterday: only the Master closes them; a later correction needs a second person.
  await refusedWith(corr.setFinancePeriodLock.run(as('fin1', { lockedThrough: '2026-12-01', reason: 'Month end' })), /Master/);
  const yesterday = new Date(Date.now() + 5.5 * 3600000 - 86400000).toISOString().slice(0, 10);
  await corr.setFinancePeriodLock.run(as('master', { lockedThrough: yesterday, reason: 'Books closed for the test' }));
  const resolve = rid('rq');
  const r = await corr.requestPaymentCorrection.run(as('master', { requestId: resolve, bookingId: 'fc3', paymentId: 'trip_end_cash', kind: 'method_changed', method: 'UPI', reference: 'UPI-99887766', reason: 'Dispute settled: customer paid the driver by UPI' }));
  assert.equal(r.status, 'Requested');
  assert.equal(r.risk.afterPeriodClose, true);
  await refusedWith(corr.decidePaymentCorrection.run(as('master', { correctionId: resolve, decision: 'approve' })), /second person/);
  await corr.decidePaymentCorrection.run(as('master', { correctionId: resolve, decision: 'reject', note: 'Wrong method chosen' }));
  assert.equal((await db.doc('bookings/fc3/payment_transactions/trip_end_cash').get()).data().correctionPending, undefined, 'a rejection frees the receipt');
  await corr.setFinancePeriodLock.run(as('master', { lockedThrough: '', reason: 'Reopened after the test' }));
});

test.after(async () => { await db.terminate(); });
