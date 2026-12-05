const test = require('node:test');
const assert = require('node:assert/strict');
const { finalBillOf } = require('../lib/domain/finalBill');

const sum = (b) => Math.round((b.lines.reduce((s, l) => s + l.amount, 0) + b.tax.reduce((s, t) => s + t.amount, 0)) * 100) / 100;
const fare = (over = {}) => ({
  baseFare: 0, distanceFare: 2800, timeFare: 0, nightCharge: 0, driverAllowance: 300, minimumFareAdjustment: 0, subtotal: 3100, discount: 0,
  taxableAmount: 3100, gstRate: 0.05, gst: 155, total: 3255, perKmRate: 14, ...over,
});

test('the kilometres beyond the booking are on their own line and the bill adds up to the final fare', () => {
  const b = finalBillOf(fare(), 3255, { km: 21, amount: 294 });
  assert.deepEqual(b.lines.map((l) => [l.key, l.amount]), [['distance', 2506], ['extraKm', 294], ['driverAllowance', 300]]);
  assert.equal(b.lines[1].detail, '21 km × ₹14');
  assert.deepEqual(b.tax, [{ label: 'GST (5%)', amount: 155 }]);
  assert.equal(sum(b), 3255);
});

test('no extra kilometres, no extra line; a discount and a platform fee are shown', () => {
  const b = finalBillOf(fare({ platformFee: 20, discount: 100, taxableAmount: 3020, gst: 151, total: 3171 }), 3171, { km: 0, amount: 0 });
  assert.deepEqual(b.lines.map((l) => l.key), ['distance', 'driverAllowance', 'platformFee', 'discount']);
  assert.equal(sum(b), 3171);
});

test('GST is split as the booking split it, and paise of rounding never leave the bill short', () => {
  const g = { split: 'CGST + SGST', cgst: 77.5, sgst: 77.5, utgst: 0, igst: 0 };
  const b = finalBillOf(fare({ gstDetails: g, taxableAmount: 3100.01, total: 3255.01 }), 3255.01, { km: 0, amount: 0 });
  assert.deepEqual(b.tax.map((t) => t.label), ['CGST (2.5%)', 'SGST (2.5%)']);
  assert.equal(sum(b), 3255.01);
});

test('a breakdown that is not this fare gives no bill', () => {
  assert.equal(finalBillOf(fare(), 3000, { km: 0, amount: 0 }), null);
  assert.equal(finalBillOf(undefined, 3255, { km: 0, amount: 0 }), null);
});
