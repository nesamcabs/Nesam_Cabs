// "Pay to confirm" rules (domain/payToConfirm.ts): pure, no emulator.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../lib/domain/payToConfirm');

test('off until saved on; wrong values fall back', () => {
  const none = { maxOpen: 0, skip: [] };
  assert.deepEqual(P.payToConfirmOf(undefined), { on: false, minutes: 30, penalty: 0, ...none });
  assert.deepEqual(P.payToConfirmOf({ payToConfirm: { on: true, minutes: 45, penalty: 500 } }), { on: true, minutes: 45, penalty: 500, ...none });
  assert.deepEqual(P.payToConfirmOf({ payToConfirm: { on: 'yes', minutes: 1, penalty: -5, maxOpen: -1, skip: 'local' } }), { on: false, minutes: 30, penalty: 0, ...none });
  assert.deepEqual(P.payToConfirmOf({ payToConfirm: { on: true, maxOpen: 3, skip: ['local', 'nope', 'airport'] } }), { on: true, minutes: 30, penalty: 0, maxOpen: 3, skip: ['local', 'airport'] });
});

test('services the office left out, and the limit on unpaid duties', () => {
  const rule = P.payToConfirmOf({ payToConfirm: { on: true, maxOpen: 3, skip: ['airport'] } });
  assert.equal(P.payToConfirmApplies(rule, { tripType: 'One Way' }), true);
  assert.equal(P.payToConfirmApplies(rule, { tripType: 'Airport' }), false);
  assert.equal(P.payToConfirmApplies({ ...rule, on: false }, { tripType: 'One Way' }), false);
  assert.equal(P.payLimitBlocker(rule, 2), '');
  assert.match(P.payLimitBlocker(rule, 3), /already have 3 cash duties waiting for payment/);
  assert.equal(P.payLimitBlocker({ ...rule, maxOpen: 0 }, 40), '', '0 = no limit');
});

test('the share of a cash duty, and only what the wallet does not cover', () => {
  const b = { paymentMethod: 'Cash', fare: 2000 };
  assert.equal(P.cashShareOf(b, 1500), 500);
  assert.equal(P.cashShareOf({ ...b, paymentMethod: 'UPI' }, 1500), 0);
  // ₹300 already paid to NESAM online is not collected by the partner.
  assert.equal(P.cashShareOf({ ...b, paymentSummary: { totalPaid: 300, partnerCashHeld: 0 } }, 1500), 200);
  assert.equal(P.cashShareOf(b, 2000), 0);
  assert.equal(P.shortfallOf(500, 200, 0), 300);
  assert.equal(P.shortfallOf(500, 800, 500), 200, 'money set aside for another duty is not counted twice');
  assert.equal(P.shortfallOf(500, -100, 0), 500);
  assert.equal(P.shortfallOf(500, 900, 0), 0);
});

test('the time limit ends by the pickup, never under five minutes', () => {
  const now = 1_000_000_000;
  assert.equal(P.payByOf(now, 30, null), now + 30 * 60000);
  assert.equal(P.payByOf(now, 30, now + 10 * 60000), now + 10 * 60000);
  assert.equal(P.payByOf(now, 30, now + 60000), now + 5 * 60000);
});

test('what happens to the money paid', () => {
  const at = (ms) => ({ toMillis: () => ms });
  const mine = { status: 'Assigned', assignedDriverId: 'd1' };
  assert.equal(P.paymentFate(mine, 'driver', 'd1', 100), 'open');
  assert.equal(P.paymentFate({ ...mine, status: 'Completed' }, 'driver', 'd1', 100), 'used');
  assert.equal(P.paymentFate({ ...mine, status: 'Cancelled' }, 'driver', 'd1', 100), 'refund', 'customer or office cancel');
  assert.equal(P.paymentFate({ status: 'Approved', assignedDriverId: '' }, 'driver', 'd1', 100), 'refund', 'office took it back without a charge');
  assert.equal(P.paymentFate({ status: 'Approved', assignedDriverId: '', lastFailure: { partyId: 'd1', at: at(200) } }, 'driver', 'd1', 100), 'kept');
  assert.equal(P.paymentFate({ status: 'Approved', assignedDriverId: '', lastUnallocation: { partyId: 'd1', finalPenalty: 100, at: at(200) } }, 'driver', 'd1', 100), 'kept');
  // An old failure of theirs, from before this payment, does not count.
  assert.equal(P.paymentFate({ status: 'Cancelled', lastFailure: { partyId: 'd1', at: at(50) } }, 'driver', 'd1', 100), 'refund');
});
