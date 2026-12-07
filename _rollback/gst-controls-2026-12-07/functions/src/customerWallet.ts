// The rider's wallet: money added through Razorpay or refunded by the office, spent on the rider's own bookings. It is a
// closed wallet: nothing in it can be taken out as cash or sent to a bank.
//   customer_wallets/{uid}                 the balance, in paise (the source of truth)
//   customer_wallets/{uid}/entries/{id}    one line per movement; the id is derived from the event, so it posts once
//   customer_wallet_orders/{orderId}       a Razorpay top-up order
// All three are server-only (no rule allows a client) and are read through getCustomerWallet. customers/{uid}.walletBalance
// is a rupee copy for the profile screens, written in the same transaction. A ride paid from the wallet becomes the same
// kind of receipt in bookings/{id}/payment_transactions as a cash or online payment, so balances and settlement follow.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { createHmac } from 'crypto';
import Razorpay from 'razorpay';
import { DocumentData, DocumentSnapshot, FieldValue, Timestamp, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { derivedPaymentFields, txnsRef } from './bookingPayments';
import { syncGstSafely } from './gstDocuments';
import { RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, afterAwaitedPayment, awaitedConfirm, configured, fetchProviderPayment, safeEq } from './payments';
import { approved, requestIdOf } from './shared';

/** Rupees. One top-up is within [min, max]; a top-up may not take the balance over `maxBalance` (refunds always go in). */
export const WALLET_LIMITS = { min: 100, max: 10000, maxBalance: 20000 } as const;
const HISTORY = 50;

export const walletRef = (uid: string) => db.doc(`customer_wallets/${uid}`);
const entryRef = (uid: string, id: string) => walletRef(uid).collection('entries').doc(id);
const orderRef = (orderId: string) => db.doc(`customer_wallet_orders/${orderId}`);
const customerRef = (uid: string) => db.doc(`customers/${uid}`);
const rupees = (paise: number) => paise / 100;

const safeId = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v)) throw new HttpsError('invalid-argument', `Invalid ${what}.`);
  return v;
};

export const balancePaiseOf = (snap: DocumentSnapshot) => Math.max(0, Math.round(Number(snap.data()?.balancePaise) || 0));

export interface WalletEntry {
  id: string;
  type: 'topup' | 'ride_payment' | 'refund';
  amountPaise: number;
  bookingId?: string;
  bookingCode?: string;
  reference?: string;
}

/**
 * Posts one movement. Writes only: the caller has already read the wallet and the customer in the same transaction.
 * `tx.create` on the entry makes a repeat of the same event fail the whole transaction instead of moving money twice.
 */
export function postWalletEntry(tx: Transaction, uid: string, wallet: DocumentSnapshot, e: WalletEntry): number {
  const debit = e.type === 'ride_payment';
  if (!Number.isSafeInteger(e.amountPaise) || e.amountPaise <= 0) throw new HttpsError('invalid-argument', 'Invalid wallet amount.');
  const after = balancePaiseOf(wallet) + (debit ? -e.amountPaise : e.amountPaise);
  if (after < 0) throw new HttpsError('failed-precondition', 'Your wallet does not have enough balance.');
  tx.create(entryRef(uid, e.id), {
    id: e.id, customerId: uid, type: e.type, direction: debit ? 'debit' : 'credit', amountPaise: e.amountPaise, balanceAfterPaise: after,
    bookingId: e.bookingId ?? '', bookingCode: e.bookingCode ?? '', reference: e.reference ?? '', at: Timestamp.now(),
  });
  tx.set(walletRef(uid), { customerId: uid, balancePaise: after, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  tx.update(customerRef(uid), { walletBalance: rupees(after) });
  return after;
}

async function requireRider(uid: string | undefined): Promise<{ uid: string; profile: DocumentData }> {
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const snap = await customerRef(uid).get();
  if (!snap.exists || !approved(snap.data()!.status)) throw new HttpsError('permission-denied', 'Your account is not active.');
  return { uid, profile: snap.data()! };
}

function keys(): { keyId: string; keySecret: string; ready: boolean } {
  const read = (s: { value(): string }, env: string) => {
    try {
      const v = s.value();
      if (v) return v;
    } catch {
      /* not bound in this runtime */
    }
    return (process.env[env] ?? '').trim();
  };
  const keyId = read(RAZORPAY_KEY_ID, 'RAZORPAY_KEY_ID');
  const keySecret = read(RAZORPAY_KEY_SECRET, 'RAZORPAY_KEY_SECRET');
  return { keyId, keySecret, ready: configured(keyId, keySecret) };
}

/** The office's "online payments" switch also stops new money coming into wallets. Spending a balance is not affected. */
const onlineOn = async () => (await db.doc('settings/payments').get()).data()?.onlineEnabled !== false;

export const getCustomerWallet = onCall({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
  const { uid } = await requireRider(request.auth?.uid);
  const [wallet, rows, on] = await Promise.all([walletRef(uid).get(), walletRef(uid).collection('entries').orderBy('at', 'desc').limit(HISTORY).get(), onlineOn()]);
  const balance = rupees(balancePaiseOf(wallet));
  return {
    balance,
    canAdd: keys().ready && on && balance + WALLET_LIMITS.min <= WALLET_LIMITS.maxBalance,
    limits: { ...WALLET_LIMITS },
    entries: rows.docs.map((d) => {
      const e = d.data();
      return {
        id: d.id, type: String(e.type), direction: e.direction === 'debit' ? 'debit' : 'credit', amount: rupees(Number(e.amountPaise) || 0), balanceAfter: rupees(Number(e.balanceAfterPaise) || 0),
        bookingId: String(e.bookingId ?? ''), bookingCode: String(e.bookingCode ?? ''), at: (e.at as Timestamp | undefined)?.toDate?.().toISOString() ?? '',
      };
    }),
  };
});

export const createCustomerWalletTopup = onCall({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
  const { uid } = await requireRider(request.auth?.uid);
  const { keyId, keySecret, ready } = keys();
  if (!ready) throw new HttpsError('failed-precondition', 'PAYMENT_NOT_CONFIGURED');
  if (!(await onlineOn())) throw new HttpsError('failed-precondition', 'ONLINE_PAYMENTS_OFF');
  const amount = (request.data as { amount?: unknown } | undefined)?.amount;
  const { min, max, maxBalance } = WALLET_LIMITS;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < min || amount > max) throw new HttpsError('invalid-argument', `Enter a whole amount between ₹${min} and ₹${max.toLocaleString('en-IN')}.`);
  const balance = rupees(balancePaiseOf(await walletRef(uid).get()));
  if (balance + amount > maxBalance) throw new HttpsError('failed-precondition', `A wallet can hold up to ₹${maxBalance.toLocaleString('en-IN')}. You can add up to ₹${Math.max(0, Math.floor(maxBalance - balance)).toLocaleString('en-IN')} now.`);
  const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
  const order = await razorpay.orders.create({ amount: amount * 100, currency: 'INR', receipt: `cw_${uid}`.slice(0, 40), notes: { purpose: 'customer_wallet', customerId: uid } });
  await orderRef(order.id).set({ orderId: order.id, customerId: uid, amountPaise: amount * 100, currency: 'INR', status: 'created', createdAt: FieldValue.serverTimestamp() });
  return { orderId: order.id, amount: order.amount, currency: order.currency, keyId };
});

/**
 * Credits a CAPTURED top-up once. Used by the checkout callback and the signed webhook; whichever arrives second finds the
 * order already credited. The caller has checked that the captured payment is for this order and its exact amount.
 */
export async function creditWalletTopup(orderId: string, paymentId: string): Promise<{ credited: boolean; balance: number }> {
  return db.runTransaction(async (tx) => {
    const order = await tx.get(orderRef(orderId));
    if (!order.exists) throw new HttpsError('not-found', 'Top-up not found.');
    const o = order.data()!;
    const uid = safeId(o.customerId, 'customer');
    const [wallet, customer] = await Promise.all([tx.get(walletRef(uid)), tx.get(customerRef(uid))]);
    if (o.status === 'credited') return { credited: false, balance: rupees(balancePaiseOf(wallet)) };
    if (!customer.exists) throw new HttpsError('not-found', 'Customer not found.');
    const after = postWalletEntry(tx, uid, wallet, { id: `topup_${orderId}`, type: 'topup', amountPaise: Number(o.amountPaise), reference: paymentId });
    tx.update(order.ref, { status: 'credited', paymentId, creditedAt: FieldValue.serverTimestamp() });
    auditInTx(tx, { action: 'customer_wallet_topup', entity: 'wallet', entityId: `customer_${uid}`, performedBy: uid, performedByName: String(customer.data()!.name ?? ''), role: 'customer', next: { amount: rupees(Number(o.amountPaise)), paymentId, orderId, balance: rupees(after) } });
    return { credited: true, balance: rupees(after) };
  });
}

export const verifyCustomerWalletTopup = onCall({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
  const { uid } = await requireRider(request.auth?.uid);
  const { keyId, keySecret, ready } = keys();
  if (!ready) throw new HttpsError('failed-precondition', 'PAYMENT_NOT_CONFIGURED');
  const d = (request.data ?? {}) as Record<string, string | undefined>;
  const orderId = safeId(d.razorpayOrderId, 'order');
  const paymentId = safeId(d.razorpayPaymentId, 'payment');
  const order = await orderRef(orderId).get();
  if (!order.exists || order.data()!.customerId !== uid) throw new HttpsError('failed-precondition', 'This payment does not belong to your wallet.');
  const expected = createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  if (!safeEq(expected, String(d.razorpaySignature ?? ''))) throw new HttpsError('invalid-argument', 'Payment signature verification failed.');
  const p = await fetchProviderPayment(paymentId, keyId, keySecret);
  if (p.order_id !== orderId) throw new HttpsError('failed-precondition', 'The payment does not belong to this order.');
  if (p.status === 'failed') throw new HttpsError('failed-precondition', 'The payment failed. You have not been charged; please try again.');
  if (p.status !== 'captured') return { verified: true, status: 'pending', message: 'Your payment is being confirmed. Your wallet updates shortly.' };
  if (p.amount !== order.data()!.amountPaise || p.currency !== 'INR') throw new HttpsError('failed-precondition', 'The paid amount does not match the order.');
  const r = await creditWalletTopup(orderId, p.id);
  return { verified: true, status: 'paid', balance: r.balance };
});

export const walletTxnId = (requestId: string) => `wallet_${requestId}`;

/**
 * Pays the rider's own booking from the wallet: as much of what is due as the balance covers (the rest can still be paid
 * online or to the driver). The amount is worked out here from the booking's receipts; the app never sends one. A booking
 * still waiting for its online payment is only confirmed when the wallet covers the whole of what was asked for.
 */
export const payBookingFromWallet = onCall(async (request) => {
  const { uid, profile } = await requireRider(request.auth?.uid);
  const input = (request.data ?? {}) as { bookingId?: unknown; requestId?: unknown; advance?: unknown };
  const bookingId = safeId(input.bookingId, 'booking');
  const txId = walletTxnId(requestIdOf(input.requestId));
  const ref = db.doc(`bookings/${bookingId}`);
  const out = await db.runTransaction(async (tx) => {
    const [snap, existing, all, wallet] = await Promise.all([tx.get(ref), tx.get(txnsRef(bookingId).doc(txId)), tx.get(txnsRef(bookingId)), tx.get(walletRef(uid))]);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const b = snap.data()!;
    if (b.customerId !== uid) throw new HttpsError('permission-denied', 'This booking does not belong to you.');
    if (existing.exists) {
      return { paid: Number(existing.data()!.amount), balanceDue: Number(b.paymentSummary?.balanceDue ?? 0), walletBalance: rupees(balancePaiseOf(wallet)), duplicate: true, confirm: null };
    }
    if (['Cancelled', 'Rejected'].includes(b.status)) throw new HttpsError('failed-precondition', `A ${String(b.status).toLowerCase()} booking cannot be paid.`);
    const prior = all.docs.map((d) => d.data());
    const before = derivedPaymentFields(b, prior).summary;
    let needPaise = Math.round(before.balanceDue * 100);
    // "Pay part now": only the advance chosen at booking, never more than what is still owed.
    if (input.advance === true) {
      const plan = b.paymentPlan as { advanceAmount?: number } | undefined;
      if (!plan || typeof plan.advanceAmount !== 'number' || plan.advanceAmount <= 0) throw new HttpsError('failed-precondition', 'This booking has no advance to pay.');
      const left = Math.round(plan.advanceAmount * 100) - Math.round(before.totalPaid * 100);
      if (left < 100) throw new HttpsError('failed-precondition', 'The advance for this booking is already paid.');
      needPaise = Math.min(needPaise, left);
    }
    if (needPaise < 100) throw new HttpsError('failed-precondition', before.status === 'Paid' ? 'This booking is already fully paid.' : 'There is no balance to pay.');
    const have = balancePaiseOf(wallet);
    if (have < 100) throw new HttpsError('failed-precondition', 'Your wallet is empty. Add money and try again.');
    if (b.awaitingOnlinePayment === true && have < needPaise) throw new HttpsError('failed-precondition', 'Your wallet balance is less than the amount needed to confirm this booking. Add money or pay online.');
    const paise = Math.min(have, needPaise);
    const amount = rupees(paise);
    const code = String(b.bookingId || bookingId);
    const txn = {
      id: txId, bookingId, bookingCode: code, amount, method: 'Wallet', kind: prior.length === 0 ? 'advance' : 'partial', status: 'Success',
      collectorType: 'system', collectorId: 'wallet', collectorName: 'Customer wallet',
      paymentDate: Timestamp.now(), reference: txId, notes: 'Paid from the customer wallet.',
      enteredBy: uid, enteredByRole: 'customer', enteredByName: String(profile.name ?? ''), createdAt: FieldValue.serverTimestamp(),
    };
    const { summary, fields } = derivedPaymentFields(b, [...prior, txn]);
    if (summary.status === 'Paid') txn.kind = 'final';
    const walletAfter = postWalletEntry(tx, uid, wallet, { id: `ride_${bookingId}_${txId}`, type: 'ride_payment', amountPaise: paise, bookingId, bookingCode: code });
    const confirm = awaitedConfirm(b, code);
    tx.create(txnsRef(bookingId).doc(txId), txn);
    tx.update(ref, { ...fields, ...(confirm ? { awaitingOnlinePayment: FieldValue.delete() } : {}), updatedAt: FieldValue.serverTimestamp() });
    tx.set(db.doc(`payments/${bookingId}_${txId}`), {
      id: `${bookingId}_${txId}`, bookingId: code, bookingDocumentId: bookingId, customerId: uid, customer: b.customer ?? '', amount,
      method: 'Wallet', status: 'Success', gateway: 'Customer wallet', reference: txId, date: new Date().toISOString(), verifiedBy: 'system', collectorType: 'system',
      collectorId: 'wallet', collectorName: 'Customer wallet', kind: txn.kind, createdAt: FieldValue.serverTimestamp(),
    });
    tx.create(ref.collection('events').doc(), { type: 'payment_recorded', actorId: uid, actorRole: 'customer', amount, method: 'Wallet', kind: txn.kind, collectorType: 'system', at: FieldValue.serverTimestamp() });
    auditInTx(tx, {
      action: 'payment_recorded', entity: 'payment', entityId: txId, performedBy: uid, performedByName: String(profile.name ?? ''), role: 'customer', bookingId,
      next: { amount, method: 'Wallet', totalPaid: summary.totalPaid, balanceDue: summary.balanceDue, status: summary.status, walletBalance: rupees(walletAfter) },
    });
    return { paid: amount, balanceDue: summary.balanceDue, walletBalance: rupees(walletAfter), duplicate: false, confirm };
  });
  if (!out.duplicate) await syncGstSafely(bookingId);
  if (out.confirm) await afterAwaitedPayment(bookingId, out.confirm);
  // HTTP hosting has no Firestore triggers: release earnings and refresh settlement here too.
  await (await import('./reconcile')).reconcileBooking(bookingId);
  return { paid: out.paid, balanceDue: out.balanceDue, walletBalance: out.walletBalance, duplicate: out.duplicate };
});
