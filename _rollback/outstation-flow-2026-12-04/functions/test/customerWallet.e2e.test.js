// The rider's wallet: a top-up is credited once, a ride is paid only from what is there, a refund goes back in, and wallet
// money never leaves as cash.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
process.env.RAZORPAY_KEY_ID = 'rzp_test_walletkey';
process.env.RAZORPAY_KEY_SECRET = 'wallet_secret';
const { db } = require('./helpers.e2e');
const { handleRazorpayEvent, setPaymentFetcher } = require('../lib/payments');
const fns = require('../lib/index');

const stamp = Date.now();
const rider = `wallet_rider_${stamp}`;
const other = `wallet_other_${stamp}`;
const office = `wallet_office_${stamp}`;
const asUser = (uid) => ({ uid, token: {} });
const call = (name, data, uid = rider) => fns[name].run({ data, auth: asUser(uid), rawRequest: {} });
const balance = async () => (await db.doc(`customer_wallets/${rider}`).get()).data()?.balancePaise ?? 0;
const mirrored = async () => (await db.doc(`customers/${rider}`).get()).data().walletBalance;
const entries = async () => (await db.collection(`customer_wallets/${rider}/entries`).get()).docs.map((d) => d.data());
const booking = async (id) => (await db.doc(`bookings/${id}`).get()).data();
const seedBooking = (id, patch = {}) => db.doc(`bookings/${id}`).set({ bookingId: `NSM-${id}`, customerId: rider, customer: 'Wallet Rider', status: 'Confirmed', fare: 1000, pickup: 'A', drop: 'B', ...patch });
const topupOrder = async (orderId, rupees) => db.doc(`customer_wallet_orders/${orderId}`).set({ orderId, customerId: rider, amountPaise: rupees * 100, currency: 'INR', status: 'created' });
const captured = (orderId, paymentId, rupees, patch = {}) => ({ event: 'payment.captured', payload: { payment: { entity: { id: paymentId, order_id: orderId, status: 'captured', currency: 'INR', amount: rupees * 100, ...patch } } } });

test.before(async () => {
  await db.doc(`customers/${rider}`).set({ status: 'Approved', name: 'Wallet Rider', walletBalance: 0 });
  await db.doc(`customers/${other}`).set({ status: 'Approved', name: 'Other Rider', walletBalance: 0 });
  await db.doc(`admins/${office}`).set({ role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' });
});

test('a top-up is credited once, by either the app or the webhook, and only for the right money', async () => {
  const orderId = `order_cw_${stamp}`;
  await topupOrder(orderId, 600);
  for (const patch of [{ amount: 1 }, { currency: 'USD' }, { status: 'authorized' }]) {
    assert.equal((await handleRazorpayEvent(captured(orderId, 'pay_bad', 600, patch))).handled, false);
  }
  assert.equal(await balance(), 0);

  const paymentId = `pay_cw_${stamp}`;
  setPaymentFetcher(async () => ({ id: paymentId, order_id: orderId, status: 'captured', amount: 60000, currency: 'INR' }));
  const signature = createHmac('sha256', 'wallet_secret').update(`${orderId}|${paymentId}`).digest('hex');
  const proof = { razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: signature };
  await assert.rejects(call('verifyCustomerWalletTopup', { ...proof, razorpaySignature: 'nope' }), /signature/i);
  await assert.rejects(call('verifyCustomerWalletTopup', proof, other), /does not belong/);
  assert.equal((await call('verifyCustomerWalletTopup', proof)).balance, 600);
  await call('verifyCustomerWalletTopup', proof);
  await handleRazorpayEvent(captured(orderId, paymentId, 600));
  await handleRazorpayEvent(captured(orderId, 'pay_second', 600));
  assert.equal(await balance(), 60000);
  assert.equal(await mirrored(), 600);
  assert.equal((await entries()).length, 1);
});

test('the amount to add is checked on the server', async () => {
  for (const amount of [0, 50, 99.5, 10001, '500', undefined]) {
    await assert.rejects(call('createCustomerWalletTopup', { amount }), /whole amount/);
  }
  await db.doc('settings/payments').set({ onlineEnabled: false }, { merge: true });
  await assert.rejects(call('createCustomerWalletTopup', { amount: 500 }), /ONLINE_PAYMENTS_OFF/);
  await db.doc('settings/payments').set({ onlineEnabled: true }, { merge: true });
});

test('a ride takes only what the wallet has, once per request, and only from its own rider', async () => {
  const id = `ride_${stamp}`;
  await seedBooking(id);
  await assert.rejects(call('payBookingFromWallet', { bookingId: id, requestId: `req_other_${stamp}` }, other), /does not belong/);
  const requestId = `req_one_${stamp}`;
  const [a, b] = await Promise.all([call('payBookingFromWallet', { bookingId: id, requestId }), call('payBookingFromWallet', { bookingId: id, requestId })]);
  assert.equal(a.paid, 600);
  assert.equal(b.paid, 600);
  assert.equal(await balance(), 0);
  const saved = await booking(id);
  assert.equal(saved.paymentSummary.totalPaid, 600);
  assert.equal(saved.paymentSummary.balanceDue, 400);
  assert.equal(saved.paymentSummary.companyCollected, 600, 'the company holds wallet money, no partner does');
  await assert.rejects(call('payBookingFromWallet', { bookingId: id, requestId: `req_two_${stamp}` }), /empty/);
  await assert.rejects(call('voidPayment', { bookingId: id, paymentId: `wallet_${requestId}`, reason: 'testing the void path' }, office), /cannot be voided/);
});

test('a booking waiting for payment is not confirmed by less than it asked for', async () => {
  const orderId = `order_cw2_${stamp}`;
  await topupOrder(orderId, 100);
  await handleRazorpayEvent(captured(orderId, `pay_cw2_${stamp}`, 100));
  const id = `waiting_${stamp}`;
  await seedBooking(id, { awaitingOnlinePayment: true, paymentPlan: { advanceAmount: 250 } });
  await assert.rejects(call('payBookingFromWallet', { bookingId: id, requestId: `req_wait_${stamp}`, advance: true }), /less than the amount/);
  assert.equal(await balance(), 10000);
  assert.equal((await booking(id)).awaitingOnlinePayment, true);
});

test('a refund of wallet money goes back to the wallet, once, and never as cash', async () => {
  const id = `ride_${stamp}`;
  await db.doc(`bookings/${id}`).update({ status: 'Cancelled', cancellationFee: 100, refund: { status: 'Pending', eligible: true, amount: 500, history: [] } });
  await assert.rejects(call('updateRefund', { bookingId: id, status: 'Completed', method: 'Cash' }, office), /customer wallet/);
  assert.equal(await balance(), 10000);
  await call('updateRefund', { bookingId: id, status: 'Completed', method: 'Wallet' }, office);
  await assert.rejects(call('updateRefund', { bookingId: id, status: 'Completed', method: 'Wallet' }, office));
  assert.equal(await balance(), 60000);
  assert.equal(await mirrored(), 600);
  assert.equal((await entries()).filter((e) => e.type === 'refund').length, 1);
  const view = await call('getCustomerWallet', {});
  assert.equal(view.balance, 600);
  assert.equal(view.entries[0].type, 'refund');
  assert.equal(view.entries.reduce((s, e) => s + (e.direction === 'credit' ? e.amount : -e.amount), 0), 600);
});

test.after(async () => { setPaymentFetcher(null); await db.terminate(); });
