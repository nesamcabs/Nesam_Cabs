// "Pay to confirm" a cash duty (rules: domain/payToConfirm.ts; admin Updates → Pay to Confirm).
//   • planPayToConfirmInTx   at accept / bid award: what the partner must still pay, written on the booking.
//   • createDutyPayment      the partner's Razorpay order for that amount. It is a wallet recharge order with the duty on it,
//                            so verifyWalletRecharge and the payment webhook credit it as they do any recharge.
//   • confirmDutyPayment     the credited money keeps the duty.
//   • runDutyPaymentJobs     time over: the duty goes back to Open Duties and the penalty is taken from the wallet.
//   • settleDutyPayments     the duty ended without the partner's fault: the money goes back to the UPI / bank it came from.
// duty_payments/{orderId} keeps each payment and what became of it (server-written).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';
import Razorpay from 'razorpay';
import { DocumentData, FieldValue, Timestamp, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { paidOf, releaseAfterFailureInTx, type FailureOutcome } from './bookingLifecycle';
import { txnsRef } from './bookingPayments';
import { sendCustomerMessage } from './customerComms';
import { bookingRulesOf, commitmentOf } from './domain/bookingRules';
import { walletTotals } from './domain/finance';
import { PayHoldStatus, cashShareOf, payByOf, payLimitBlocker, payToConfirmApplies, payToConfirmOf, paymentFate, setsAside, shortfallOf, type PayToConfirmRule } from './domain/payToConfirm';
import { formatDateTime12, pickupInstant } from './domain/time';
import { recomputeWallet, walletId } from './ledger';
import { announceToPartners, prioritiseRepublished } from './marketplace';
import { notify, notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { approved, requireAction, requirePermission, text } from './shared';

const RAZORPAY_KEY_ID = defineSecret('RAZORPAY_KEY_ID');
const RAZORPAY_KEY_SECRET = defineSecret('RAZORPAY_KEY_SECRET');
const SECRETS = [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET];

type PartyType = 'driver' | 'vendor';

const payments = () => db.collection('duty_payments');
const keyOf = (party: PartyType, id: string) => `${party}_${id}`;
const code = (b: DocumentData, id: string) => text(b.bookingId) || id;
const millis = (v: unknown): number => (v instanceof Timestamp ? v.toMillis() : 0);
const holderOf = (b: DocumentData, party: PartyType) => String((party === 'vendor' ? b.assignedVendorId : b.assignedDriverId) ?? '');
const ended = (b: DocumentData) => ['Cancelled', 'Rejected', 'Completed'].includes(String(b.status));
/** Nothing of this duty's money is owed any more: it was called off, or it is over and the cash is in the ledger. */
const moneyDone = (b: DocumentData) => (b.status === 'Completed' ? b.payment === 'Paid' || b.paymentStatus === 'Paid' : ended(b));

function gateway(): Razorpay | null {
  const ok = (v: string) => !!v && v !== 'UNSET';
  try {
    const id = RAZORPAY_KEY_ID.value(), secret = RAZORPAY_KEY_SECRET.value();
    return ok(id) && ok(secret) ? new Razorpay({ key_id: id, key_secret: secret }) : null;
  } catch {
    return null;
  }
}

/** Wallet money already set aside for the partner's other cash duties. */
export async function setAsideFor(tx: Transaction, key: string, exceptBookingId: string, includePending: boolean): Promise<number> {
  const open = await tx.get(db.collection('bookings').where('payToConfirm.key', '==', key).where('payToConfirm.open', '==', true));
  return open.docs.reduce((sum, d) => {
    const b = d.data(), h = b.payToConfirm;
    if (d.id === exceptBookingId || moneyDone(b) || holderOf(b, h.party) !== h.partyId || !setsAside(h.status, includePending)) return sum;
    return sum + (Number(h.share) || 0);
  }, 0);
}

/** How many duties the partner holds that still wait for their payment, the time not yet over. */
export async function unpaidDutiesOf(tx: Transaction, key: string, exceptBookingId: string, nowMs = Date.now()): Promise<number> {
  const open = await tx.get(db.collection('bookings').where('payToConfirm.key', '==', key).where('payToConfirm.open', '==', true));
  return open.docs.filter((d) => {
    const b = d.data(), h = b.payToConfirm;
    return d.id !== exceptBookingId && !ended(b) && h.status === 'pending' && holderOf(b, h.party) === h.partyId && millis(h.payBy) > nowMs;
  }).length;
}

/** Refuses a duty taken on a short wallet when the partner already holds as many unpaid ones as the office allows. */
export async function assertPayLimitInTx(tx: Transaction, rule: PayToConfirmRule, party: PartyType, partyId: string, exceptBookingId: string): Promise<void> {
  if (!rule.maxOpen) return;
  const refusal = payLimitBlocker(rule, await unpaidDutiesOf(tx, keyOf(party, partyId), exceptBookingId));
  if (refusal) throw new HttpsError('failed-precondition', refusal, { code: 'pay-first' });
}

const availableIn = async (tx: Transaction, key: string): Promise<number> => Number((await tx.get(db.doc(`wallets/${key}`))).data()?.available) || 0;

export interface PayPlan {
  /** Booking fields to write with the acceptance. */
  fields: { payToConfirm: Record<string, unknown> };
  /** False when the wallet already covers the share: nothing to pay. */
  pending: boolean;
  amount: number;
  payByMs: number;
}

/**
 * What taking this duty asks of the partner, or null when the rule does not apply: switched off, not a cash duty with a
 * share for NESAM, an immediate ride, or an app that cannot show the payment (it keeps the older wallet minimum). Reads only.
 */
export async function planPayToConfirmInTx(tx: Transaction, c: {
  bookingId: string; booking: DocumentData; payout: number; party: PartyType; partyId: string; partyName: string; supported: boolean; immediate: boolean; nowMs?: number;
  /** False at a bid award: the limit on unpaid duties was checked when the bid was placed. */
  limit?: boolean;
}): Promise<PayPlan | null> {
  if (!c.supported || c.immediate) return null;
  const rule = payToConfirmOf((await tx.get(db.doc('settings/updates'))).data());
  // A service the office left out keeps the wallet minimum.
  const share = payToConfirmApplies(rule, c.booking) ? cashShareOf(c.booking, c.payout) : 0;
  if (!share) return null;
  const nowMs = c.nowMs ?? Date.now();
  const key = keyOf(c.party, c.partyId);
  const [available, setAside] = [await availableIn(tx, key), await setAsideFor(tx, key, c.bookingId, true)];
  const amount = shortfallOf(share, available, setAside);
  // Admin: how many duties may be held unpaid at once.
  if (amount > 0 && c.limit !== false) await assertPayLimitInTx(tx, rule, c.party, c.partyId, c.bookingId);
  const payByMs = payByOf(nowMs, rule.minutes, pickupInstant(c.booking)?.getTime() ?? null);
  const status: PayHoldStatus = amount > 0 ? 'pending' : 'covered';
  return {
    fields: {
      payToConfirm: {
        open: true, key, party: c.party, partyId: c.partyId, partyName: c.partyName, status, share, amount,
        payBy: Timestamp.fromMillis(payByMs), minutes: rule.minutes, penalty: rule.penalty, since: Timestamp.fromMillis(nowMs),
      },
    },
    pending: amount > 0,
    amount,
    payByMs,
  };
}

/** The message that goes with an acceptance that still has money to pay. */
export const payNotice = (plan: PayPlan, party: PartyType, partyId: string, bookingId: string, bookingCode: string): NotifyInput => ({
  recipientType: party, recipientId: partyId, category: 'bookings', severity: 'warning', sound: 'general', push: true,
  title: `Pay ${inr(plan.amount)} to keep this duty`, message: `${bookingCode}: pay by ${formatDateTime12(new Date(plan.payByMs))}, or the duty goes to others and a penalty applies.`,
  bookingId, bookingCode, cta: { label: 'Open trip', page: 'trip', bookingId },
});

/** True while the holder of this booking still has to pay before the trip may start. */
export const paymentOutstanding = (b: DocumentData): boolean => {
  const h = b.payToConfirm;
  return !!h && h.status === 'pending' && holderOf(b, h.party) === h.partyId;
};

// ── Paying ───────────────────────────────────────────────────────────────

export const createDutyPayment = onCall({ secrets: SECRETS }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const bookingId = text(request.data?.bookingId, 128);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(bookingId)) throw new HttpsError('invalid-argument', 'Invalid booking.');
  const ref = db.doc(`bookings/${bookingId}`);

  const due = await db.runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data();
    const h = b?.payToConfirm;
    if (!b || !h || h.partyId !== uid || holderOf(b, h.party) !== uid) throw new HttpsError('failed-precondition', 'This duty has no payment waiting for you.');
    if (h.status !== 'pending') return { amount: 0, hold: h, b };
    if (millis(h.payBy) <= Date.now()) throw new HttpsError('failed-precondition', 'The time to pay for this duty is over.', { code: 'pay-time-over' });
    const party = (await tx.get(db.doc(`${h.party}s/${uid}`))).data();
    if (!party || !approved(party.status)) throw new HttpsError('permission-denied', 'Your partner account is not active.');
    const amount = shortfallOf(Number(h.share), await availableIn(tx, h.key), await setAsideFor(tx, h.key, bookingId, false));
    // The wallet covers it by now (a recharge, or another duty ended): nothing to pay.
    if (!amount) tx.update(ref, { 'payToConfirm.status': 'covered', 'payToConfirm.amount': 0, updatedAt: FieldValue.serverTimestamp() });
    return { amount, hold: h, b, party };
  });
  if (!due.amount) return { covered: true };

  const rz = gateway();
  if (!rz) throw new HttpsError('failed-precondition', 'PAYMENT_NOT_CONFIGURED');
  const { party, partyName } = due.hold as { party: PartyType; partyName: string };
  const order = await rz.orders.create({ amount: due.amount * 100, currency: 'INR', receipt: `dp_${bookingId}`.slice(0, 40), notes: { purpose: 'duty_payment', partyType: party, partyId: uid, bookingId } });
  await db.doc(`wallet_recharges/${order.id}`).set({
    orderId: order.id, partyType: party, partyId: uid, partyName, [party === 'vendor' ? 'vendorId' : 'driverId']: uid,
    amount: due.amount, amountPaise: due.amount * 100, currency: 'INR', status: 'created', dutyBookingId: bookingId, createdAt: FieldValue.serverTimestamp(),
  });
  return { covered: false, orderId: order.id, amount: order.amount, rupees: due.amount, currency: order.currency, keyId: RAZORPAY_KEY_ID.value(), name: partyName, phone: text(due.party?.phone, 20) };
});

/** Called once the recharge is credited (safe to call again). Money that arrives too late is marked to be refunded. */
export async function confirmDutyPayment(orderId: string, paymentId: string): Promise<void> {
  const order = (await db.doc(`wallet_recharges/${orderId}`).get()).data();
  const bookingId = String(order?.dutyBookingId ?? '');
  if (!order || !bookingId) return;
  const ref = db.doc(`bookings/${bookingId}`);
  const payRef = payments().doc(orderId);
  const out = await db.runTransaction(async (tx) => {
    const [existing, snap] = await Promise.all([tx.get(payRef), tx.get(ref)]);
    if (existing.exists) return null;
    const b = snap.data() ?? {};
    const h = b.payToConfirm;
    const keeps = !!h && h.status === 'pending' && h.partyId === order.partyId && holderOf(b, order.partyType) === order.partyId && !ended(b);
    const stamp = FieldValue.serverTimestamp();
    tx.create(payRef, {
      orderId, paymentId, bookingId, bookingCode: code(b, bookingId), party: order.partyType, partyId: order.partyId, partyName: text(order.partyName, 120),
      [order.partyType === 'vendor' ? 'vendorId' : 'driverId']: order.partyId, amount: Number(order.amount), status: keeps ? 'paid' : 'refund_due', paidAt: stamp, updatedAt: stamp,
    });
    if (keeps) tx.update(ref, { 'payToConfirm.status': 'paid', 'payToConfirm.paymentId': paymentId, 'payToConfirm.paidAt': stamp, updatedAt: stamp });
    auditInTx(tx, { action: 'duty_payment_received', entity: 'booking', entityId: bookingId, performedBy: order.partyId, performedByName: text(order.partyName), role: order.partyType, bookingId, next: { amount: order.amount, paymentId, keeps } });
    return { keeps, b };
  });
  if (!out?.keeps) return;
  const party = order.partyType as PartyType;
  await notify({
    recipientType: party, recipientId: order.partyId, category: 'bookings', severity: 'success', sound: 'general', push: true,
    title: 'Payment received', message: `${code(out.b, bookingId)} is confirmed.`, bookingId, bookingCode: code(out.b, bookingId), cta: { label: 'Open trip', page: 'trip', bookingId },
  }).catch(() => null);
  // The customer hears about the partner only once the duty is really theirs.
  await sendCustomerMessage(bookingId, out.b, party === 'driver' ? 'driver_assigned' : 'vendor_assigned').catch((err) => console.warn('customer message failed', err));
}

// ── Time over ────────────────────────────────────────────────────────────

/** One unpaid duty whose time has run out: covered after all, no longer theirs, or taken back with the penalty. */
export async function expireDutyPayment(bookingId: string, nowMs = Date.now(), penaltyAllowed = true): Promise<string> {
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  let announce: { b: DocumentData; offer: DocumentData } | null = null;
  let wallet: { party: PartyType; id: string } | null = null;

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    announce = null;
    wallet = null;
    const [snap, m, verification, ops, txns] = await Promise.all([
      tx.get(ref), tx.get(market), tx.get(db.doc(`vehicle_verifications/${bookingId}`)), tx.get(db.doc('settings/operations')), tx.get(txnsRef(bookingId)),
    ]);
    const b = snap.data();
    const h = b?.payToConfirm;
    if (!b || !h || h.status !== 'pending' || millis(h.payBy) > nowMs) return 'not-due';
    const stamp = FieldValue.serverTimestamp();
    const party = h.party as PartyType;
    if (holderOf(b, party) !== h.partyId || ended(b)) {
      tx.update(ref, { 'payToConfirm.status': 'closed', 'payToConfirm.open': false });
      return 'closed';
    }
    // A recharge or a finished duty may have covered it without the Pay button.
    if (!shortfallOf(Number(h.share), await availableIn(tx, h.key), await setAsideFor(tx, h.key, bookingId, false))) {
      tx.update(ref, { 'payToConfirm.status': 'covered', 'payToConfirm.amount': 0, updatedAt: stamp });
      return 'covered';
    }
    const penaltyRef = db.doc(`penalties/paymiss_${bookingId}_${Number(b.assignmentChanges) || 0}`);
    const already = await tx.get(penaltyRef);
    const penalty = penaltyAllowed && !already.exists ? Number(h.penalty) || 0 : 0;
    const bookingCode = code(b, bookingId);
    const detail = `${inr(Number(h.amount))} was not paid by ${formatDateTime12(new Date(millis(h.payBy)))}.`;
    const outcome: FailureOutcome = releaseAfterFailureInTx(tx, {
      bookingId, b, market: m, verification, rules: bookingRulesOf(ops.data()), paid: paidOf(b.fare, txns), nowMs, failure: 'payment_missed',
      party, partyId: h.partyId, partyName: text(h.partyName, 120), commitmentId: commitmentOf(b)?.id ?? `pay_${bookingId}`, detail,
      actor: { uid: 'system', name: 'Pay to confirm', role: 'system' },
      extra: {
        payToConfirm: { ...h, status: 'missed', open: false, missedAt: Timestamp.fromMillis(nowMs) },
        ...(penalty ? { penaltyApplied: { penaltyId: penaltyRef.id, amount: penalty, party, partyId: h.partyId, partyName: text(h.partyName, 120), failure: 'payment_missed', at: Timestamp.fromMillis(nowMs) } } : {}),
      },
    }, pushes);
    if (penalty) {
      const reason = `Duty not paid in time. ${detail}`;
      tx.create(penaltyRef, {
        id: penaltyRef.id, entityType: party === 'vendor' ? 'Vendor' : 'Driver', entityId: h.partyId, entityName: text(h.partyName, 120),
        driverId: party === 'driver' ? h.partyId : '', vendorId: party === 'vendor' ? h.partyId : '',
        dutyDriverId: party === 'vendor' ? text(b.assignedDriverId, 128) : '',
        category: 'Accepted duty not fulfilled', reason, description: detail, notes: detail, amount: penalty, customerCompensation: 0,
        bookingDocumentId: bookingId, bookingCode, incidentDate: new Date(nowMs + 19800000).toISOString().slice(0, 10),
        // Taken from the wallet at once, as the office set it (Updates → Pay to Confirm).
        auto: true, status: 'Deducted', requiresAcknowledgement: false, acknowledged: false, incidentId: penaltyRef.id, failure: 'payment_missed',
        liableParty: { type: party, id: h.partyId, name: text(h.partyName, 120) }, appliedAt: stamp,
        issuedBy: 'system', issuedByName: 'Pay to confirm', issuedAt: stamp, createdBy: 'system', createdAt: stamp, updatedAt: stamp,
        deductedAt: stamp, deductedBy: 'system', ledgerEntryId: `penalty_${penaltyRef.id}`,
        history: [{ status: 'Deducted', by: 'system', byName: 'Pay to confirm', at: Timestamp.fromMillis(nowMs), note: 'Applied automatically' }],
      });
      tx.set(db.doc(`wallet_ledger/penalty_${penaltyRef.id}`), {
        schema: 2, actorType: party, actorId: h.partyId, walletId: walletId(party, h.partyId), [party === 'vendor' ? 'vendorId' : 'driverId']: h.partyId,
        type: 'penalty_deduction', direction: 'debit', netAmount: penalty, grossAmount: penalty, commissionAmount: 0, status: 'completed',
        bookingId, bookingCode, payoutRequestId: '', penaltyId: penaltyRef.id, source: 'penalty', createdAt: stamp, finalizedAt: stamp,
      });
      wallet = { party, id: h.partyId };
      const n: NotifyInput = {
        recipientType: party, recipientId: h.partyId, category: 'penalties', severity: 'critical', sound: 'general', event: 'penalty', push: true, sentBy: 'system',
        title: `Penalty of ${inr(penalty)} deducted`, message: `${bookingCode}: ${detail}`, bookingId, bookingCode, cta: { label: 'View penalty', page: 'penalties' },
      };
      pushes.push({ id: notifyInTx(tx, n), input: n });
    }
    if (outcome === 'republished' && m.exists) announce = { b, offer: m.data()! };
    return outcome;
  });

  await pushAfterCommit(pushes);
  const w = wallet as { party: PartyType; id: string } | null;
  if (w) await recomputeWallet(w.party, w.id);
  const a = announce as { b: DocumentData; offer: DocumentData } | null;
  if (a && !(await prioritiseRepublished(bookingId).catch((err) => { console.warn('republish priority failed', err); return false; }))) {
    await announceToPartners(bookingId, a.b, a.offer, 'all', 4.5, `republish_${nowMs}`).catch((err) => console.warn('republish announce failed', err));
  }
  if (out === 'cancelled') {
    const { reconcileBooking } = await import('./reconcile');
    await reconcileBooking(bookingId).catch((err) => console.warn('reconcile after unpaid duty failed', bookingId, err));
  }
  return out;
}

// ── The duty ended: keep, use or refund ──────────────────────────────────

/** Looks again at one booking's payments. Safe to run any number of times. */
export async function settleDutyPayments(bookingId: string, refund = true): Promise<void> {
  const ref = db.doc(`bookings/${bookingId}`);
  const rows = await payments().where('bookingId', '==', bookingId).get();
  const toRefund: string[] = [];
  await db.runTransaction(async (tx) => {
    toRefund.length = 0;
    const snap = await tx.get(ref);
    const b = snap.data();
    if (!b) return;
    const current = await Promise.all(rows.docs.map((d) => tx.get(d.ref)));
    for (const p of current) {
      const d = p.data();
      if (!d) continue;
      if (d.status === 'refund_due') toRefund.push(p.id);
      if (d.status !== 'paid') continue;
      const fate = paymentFate(b, d.party, d.partyId, millis(d.paidAt));
      if (fate === 'open') continue;
      tx.update(p.ref, { status: fate === 'refund' ? 'refund_due' : fate, updatedAt: FieldValue.serverTimestamp() });
      if (fate === 'refund') toRefund.push(p.id);
    }
    const h = b.payToConfirm;
    if (h?.open && (moneyDone(b) || holderOf(b, h.party) !== h.partyId)) {
      tx.update(ref, { 'payToConfirm.open': false, ...(h.status === 'pending' ? { 'payToConfirm.status': 'closed' } : {}) });
    }
  });
  if (refund) for (const id of toRefund) await refundDutyPayment(id).catch((err) => console.error('duty refund failed', id, err));
}

/**
 * Sends one payment back to where it came from. The wallet is debited first, so the same money cannot also be withdrawn;
 * if the gateway refuses, the debit is released and the office can try again. Money the partner already owes stays.
 */
export async function refundDutyPayment(orderId: string): Promise<string> {
  const rz = gateway();
  if (!rz) return 'not-configured';
  const payRef = payments().doc(orderId);
  const entryRef = db.doc(`wallet_ledger/duty_refund_${orderId}`);
  const claim = await db.runTransaction(async (tx) => {
    const p = (await tx.get(payRef)).data();
    if (!p || !['refund_due', 'refund_failed'].includes(p.status)) return null;
    const key = keyOf(p.party, p.partyId);
    const entries = await tx.get(db.collection('wallet_ledger').where('walletId', '==', key));
    const free = walletTotals(entries.docs.filter((d) => d.id !== entryRef.id).map((d) => d.data())).available - (await setAsideFor(tx, key, p.bookingId, false));
    const amount = Math.max(0, Math.min(Number(p.amount), Math.floor(free)));
    const stamp = FieldValue.serverTimestamp();
    if (!amount) {
      tx.update(payRef, { status: 'kept', note: 'Nothing free to refund: the money was used for other dues.', updatedAt: stamp });
      return null;
    }
    tx.set(entryRef, {
      schema: 2, actorType: p.party, actorId: p.partyId, walletId: key, [p.party === 'vendor' ? 'vendorId' : 'driverId']: p.partyId,
      type: 'duty_refund', direction: 'debit', netAmount: amount, grossAmount: amount, commissionAmount: 0, status: 'completed',
      bookingId: p.bookingId, bookingCode: p.bookingCode, payoutRequestId: '', reference: p.paymentId, source: 'duty_refund', createdAt: stamp, finalizedAt: stamp,
    });
    tx.update(payRef, { status: 'refunding', refundAmount: amount, updatedAt: stamp });
    return { amount, p };
  });
  if (!claim) return 'nothing';
  const { amount, p } = claim;
  await recomputeWallet(p.party, p.partyId);
  try {
    const api = rz as unknown as { payments: { fetch(id: string): Promise<{ amount_refunded?: number }>; refund(id: string, body: unknown): Promise<{ id: string }> } };
    // A retry after a lost answer must not send the money twice.
    const done = Number((await api.payments.fetch(p.paymentId)).amount_refunded) > 0;
    const refundId = done ? 'already-refunded' : (await api.payments.refund(p.paymentId, { amount: amount * 100, notes: { purpose: 'duty_refund', bookingId: p.bookingId } })).id;
    await payRef.update({ status: 'refunded', refundId, refundedAt: FieldValue.serverTimestamp(), error: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() });
    await notify({
      recipientType: p.party, recipientId: p.partyId, category: 'payments', severity: 'success', sound: 'general', push: true,
      title: `${inr(amount)} refund sent`, message: `${p.bookingCode}: sent back to the UPI / bank you paid from. It can take 5–7 working days.`, bookingId: p.bookingId, bookingCode: p.bookingCode,
    }).catch(() => null);
    return 'refunded';
  } catch (err) {
    const reason = String((err as { error?: { description?: string } }).error?.description ?? (err as Error).message ?? err).slice(0, 200);
    await entryRef.update({ status: 'cancelled', finalizedAt: FieldValue.serverTimestamp() });
    await payRef.update({ status: 'refund_failed', error: reason, updatedAt: FieldValue.serverTimestamp() });
    await recomputeWallet(p.party, p.partyId);
    console.error('duty refund refused', orderId, reason);
    return 'failed';
  }
}

/** The office's "try again" on a refund the gateway refused. */
export const retryDutyRefund = onCall({ secrets: SECRETS }, async (request) => {
  const admin = await requirePermission(request.auth, 'finance');
  requireAction(admin, 'Accounts', 'approve');
  const orderId = text(request.data?.orderId, 128);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(orderId)) throw new HttpsError('invalid-argument', 'Invalid payment.');
  const result = await refundDutyPayment(orderId);
  if (result === 'not-configured') throw new HttpsError('failed-precondition', 'PAYMENT_NOT_CONFIGURED');
  if (result === 'failed') throw new HttpsError('failed-precondition', 'The payment gateway refused the refund again. See the reason on the row.');
  return { result };
});

// ── Triggers and the periodic job ────────────────────────────────────────

/** An unpaid duty released later than this after its time ran out goes back without the penalty. */
export const LATE_PENALTY_MS = 60 * 60_000;

export async function runDutyPaymentJobs(nowMs = Date.now()): Promise<{ expired: number; settled: number }> {
  const pending = await db.collection('bookings').where('payToConfirm.status', '==', 'pending').limit(300).get();
  let expired = 0;
  for (const d of pending.docs) {
    const payBy = millis(d.data().payToConfirm?.payBy);
    if (payBy > nowMs) continue;
    // With online payment not set up nobody could have paid: the duty goes back, without a penalty. Nor is there one when the
    // server finds the duty more than an hour after its time ran out (its clock was not running): the duty stayed with the
    // partner all that time, so a penalty that late would be unfair.
    const penaltyAllowed = !!gateway() && nowMs - payBy <= LATE_PENALTY_MS;
    await expireDutyPayment(d.id, nowMs, penaltyAllowed).then(() => { expired++; }).catch((err) => console.error('unpaid duty release failed', d.id, err));
  }
  const open = await payments().where('status', 'in', ['paid', 'refund_due']).limit(300).get();
  const ids = [...new Set(open.docs.map((d) => String(d.data().bookingId)))];
  for (const id of ids) await settleDutyPayments(id).catch((err) => console.error('duty payment settle failed', id, err));
  return { expired, settled: ids.length };
}

export const onBookingDutyPayment = onDocumentUpdated({ document: 'bookings/{bookingId}', secrets: SECRETS }, async (event) => {
  const before = event.data?.before.data(), after = event.data?.after.data();
  if (!before || !after?.payToConfirm) return;
  if (before.status === after.status && before.assignedDriverId === after.assignedDriverId && before.assignedVendorId === after.assignedVendorId) return;
  await settleDutyPayments(event.params.bookingId);
});
