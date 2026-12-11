// FIN-09 payment-correction rules (functions/src/domain/paymentCorrection.ts) and the licence date duty checks trust
// (DVF-01, domain/eligibility.ts). Pure functions on the compiled lib.
const test = require('node:test');
const assert = require('node:assert/strict');
const { planCorrection, ledgerCash, istDay, CorrectionRefused } = require('../lib/domain/paymentCorrection');
const { walletTotals } = require('../lib/domain/finance');
const { heldTripMoney } = require('../lib/domain/withdrawHold');
const { trustedLicenceExpiry, licenceDateUnderReview } = require('../lib/domain/eligibility');

const NOW = Date.parse('2026-12-11T10:00:00+05:30');
const cash = { id: 'trip_end_cash', amount: 3000, method: 'Cash', status: 'Success', collectorType: 'driver', collectorId: 'd1', paymentDate: Date.parse('2026-12-10T18:00:00+05:30') };
const base = { original: cash, receipts: [cash], balanceDueBefore: 0, lockedThrough: '', approvalAbove: 2000, ledgerHoldsCash: false, nowMs: NOW };
const refused = (fn, re) => assert.throws(fn, (e) => e instanceof CorrectionRefused && re.test(e.message));

test('customer paid NESAM directly: the driver cash is reversed and an office receipt takes its place', () => {
  const p = planCorrection({ ...base, kind: 'paid_to_company', newMethod: 'UPI', newReference: 'UPI-778899', newPaymentDate: Date.parse('2026-12-10T19:00:00+05:30') });
  assert.equal(p.reverse, true);
  assert.deepEqual([p.add.amount, p.add.method, p.add.collector], [3000, 'UPI', 'company']);
  assert.equal(p.risk.overLimit, true, '₹3,000 is above the ₹2,000 limit');
  assert.equal(p.risk.highRisk, true);
  refused(() => planCorrection({ ...base, kind: 'paid_to_company', newMethod: 'UPI', newReference: '' }), /reference/);
  refused(() => planCorrection({ ...base, kind: 'paid_to_company', newMethod: 'Wallet' }), /UPI, Bank Transfer or Cash/);
});

test('recorded in error: only reversed, the customer owes the money again', () => {
  const p = planCorrection({ ...base, kind: 'recorded_in_error', approvalAbove: 5000 });
  assert.deepEqual([p.reverse, p.add, p.risk.highRisk], [true, null, false]);
});

test('method changed: same collector and amount, new method; partner cash held does not move', () => {
  const p = planCorrection({ ...base, kind: 'method_changed', newMethod: 'UPI', newReference: 'UPI-1234', approvalAbove: 5000 });
  assert.deepEqual([p.add.amount, p.add.method, p.add.collector], [3000, 'UPI', 'original']);
  refused(() => planCorrection({ ...base, kind: 'method_changed', newMethod: 'Cash' }), /really used/);
});

test('duplicate entry and wrong amount', () => {
  const twin = { ...cash, id: 'pay_2' };
  const p = planCorrection({ ...base, kind: 'duplicate_entry', receipts: [cash, twin], duplicateOfId: 'pay_2', approvalAbove: 5000 });
  assert.deepEqual([p.reverse, p.add], [true, null]);
  refused(() => planCorrection({ ...base, kind: 'duplicate_entry', duplicateOfId: 'trip_end_cash' }), /duplicates/);
  refused(() => planCorrection({ ...base, kind: 'duplicate_entry', receipts: [cash, { ...twin, amount: 2500 }], duplicateOfId: 'pay_2' }), /different amounts/);
  const a = planCorrection({ ...base, kind: 'amount_corrected', newAmount: 2500, approvalAbove: 5000 });
  assert.deepEqual([a.add.amount, a.add.method, a.add.collector], [2500, 'Cash', 'original']);
  refused(() => planCorrection({ ...base, kind: 'amount_corrected', newAmount: 3000 }), /same as recorded/);
  refused(() => planCorrection({ ...base, kind: 'amount_corrected', newAmount: 3500 }), /more than the customer owes/);
});

test('a dispute only flags the receipt; nothing moves', () => {
  const p = planCorrection({ ...base, kind: 'dispute', ledgerHoldsCash: true, approvalAbove: 5000 });
  assert.deepEqual([p.reverse, p.add, p.flagOnly, p.risk.affectsLedger], [false, null, true, false]);
});

test('settled ledger, closed books and the limit make it high-risk; closed periods are never written into', () => {
  const settled = planCorrection({ ...base, kind: 'recorded_in_error', ledgerHoldsCash: true, approvalAbove: 5000 });
  assert.equal(settled.risk.affectsLedger, true);
  assert.equal(settled.risk.highRisk, true);
  const closed = planCorrection({ ...base, kind: 'method_changed', newMethod: 'UPI', newReference: 'UPI-1234', lockedThrough: '2026-12-10', approvalAbove: 5000 });
  assert.equal(closed.risk.afterPeriodClose, true);
  assert.equal(istDay(closed.add.paymentDateMs), istDay(NOW), 'the new receipt posts today, in the open period');
  refused(() => planCorrection({ ...base, kind: 'paid_to_company', newMethod: 'UPI', newReference: 'UPI-1', newPaymentDate: Date.parse('2026-12-09T12:00:00+05:30'), lockedThrough: '2026-12-10' }), /books are closed/);
});

test('what cannot be corrected here', () => {
  refused(() => planCorrection({ ...base, kind: 'recorded_in_error', original: { ...cash, status: 'Reversed' } }), /already been corrected/);
  refused(() => planCorrection({ ...base, kind: 'recorded_in_error', original: { ...cash, correctionId: 'c1' } }), /waiting for approval/);
  refused(() => planCorrection({ ...base, kind: 'recorded_in_error', original: { ...cash, method: 'Wallet' } }), /refund/);
  refused(() => planCorrection({ ...base, kind: 'recorded_in_error', original: { ...cash, collectorType: 'admin' } }), /driver or partner recorded/);
});

test('ledger cash, wallet totals and the withdraw hold count the compensating entry', () => {
  assert.equal(ledgerCash({ netAmount: 3000, status: 'completed' }, [{ netAmount: 3000, direction: 'credit', status: 'available' }]), 0);
  assert.equal(ledgerCash({ netAmount: 1000 }, [{ netAmount: 500, direction: 'debit' }, { netAmount: 200, direction: 'credit', status: 'cancelled' }]), 1500);
  const e = (o) => ({ schema: 2, bookingId: 'b1', ...o });
  const entries = [
    e({ type: 'trip_earning', direction: 'credit', netAmount: 2600, status: 'available', createdAt: { toMillis: () => NOW - 3600000 } }),
    e({ type: 'cash_collected', direction: 'debit', netAmount: 3000, status: 'completed' }),
    e({ type: 'cash_correction', direction: 'credit', netAmount: 3000, status: 'available' }),
  ];
  const t = walletTotals(entries);
  assert.deepEqual([t.available, t.cashCollected], [2600, 0], 'the driver is owed the trip pay and holds no cash');
  assert.equal(heldTripMoney(entries, NOW, 24).held, 2600, 'the trip pay waits out the hold like any trip');
});

test('DVF-01: duty checks trust the approved licence date while a newer one waits for review', () => {
  assert.equal(trustedLicenceExpiry({ docStatus: 'Approved', licenseExpiry: '2030-01-01', verifiedLicenseExpiry: '2027-01-01' }), '2030-01-01');
  assert.equal(trustedLicenceExpiry({ docStatus: 'Pending', licenseExpiry: '2031-12-31', verifiedLicenseExpiry: '2026-12-01' }), '2026-12-01');
  assert.equal(trustedLicenceExpiry({ docStatus: 'Pending', licenseExpiry: '2031-12-31' }), '2031-12-31', 'older records without the field keep working');
  assert.equal(licenceDateUnderReview({ docStatus: 'Pending', licenseExpiry: '2031-12-31', verifiedLicenseExpiry: '2026-12-01' }), true);
  assert.equal(licenceDateUnderReview({ docStatus: 'Approved', licenseExpiry: '2031-12-31', verifiedLicenseExpiry: '2026-12-01' }), false);
});
