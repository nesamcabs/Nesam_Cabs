// Admin booking operations, each validated against the booking state machine
// (domain/bookingFlow.ts) and written with an audit entry:
//   approveBooking · rejectBooking · cancelBooking · updateRefund
//   assignDriver (assign / reassign / remove, with a never-overwritten history)
//   acknowledgeUnassignedAlert · migrateMarketplaceVisibility · backfillFulfilmentRoute
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { DocumentData, DocumentSnapshot, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { audit, auditInTx } from './audit';
import { postWalletEntry, walletRef } from './customerWallet';
import { AWAITING_APPROVAL } from './bookingBuild';
import { sendCustomerMessage } from './customerComms';
import { pendingBidOf } from './bidAllot';
import { UNPUBLISHED, agreedPayoutOf, assignableVehicle, docId, money, resolvePayout } from './marketplace';
import { loadCommissionPolicy } from './commission';
import { assertDriverEligible, assertScheduleFree, bookingDutyClass, loadHeldDuties, loadScheduleConfig } from './eligibility';
import { vehicleServesDuty } from './domain/eligibility';
import { fuelRuleBlocker } from './domain/fuelRule';
import { REFUND_STATUSES, RefundStatus, maxRefund, refundBlocker, summarizePayments, transitionBlocker } from './domain/bookingFlow';
import { customerCancellationFee } from './domain/customerCancellation';
import { formatDateTime12, pickupInstant } from './domain/time';
import { notify, notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { txnsRef } from './bookingPayments';
import { loadPrivatePricing, withPrivatePricing } from './pricingPrivate';
import { CANCEL_FAULTS, CancelFault } from './domain/autoCancel';
import { autoApproveApplies, bookingRulesOf, cutoffBlocker } from './domain/bookingRules';
import { commitmentFields } from './bookingLifecycle';
import { closeVendorAssignment } from './vendorReliability';
import { autoPublishApplies, autoTripTypeOf } from './domain/publishing';
import { runAutoPublish } from './autoPublish';
import { endPriorityDispatch } from './priorityDispatch';
import { approved, requireAdmin, requirePermission, requireSuperAdmin, text, requireDuty, requireAction, requireStaffFlag } from './shared';
import { asOffered, driverReportText } from './domain/driverReporting';
import { recomputeWallet } from './ledger';
import { assertAgentCashCover } from './agentMoney';
import { Holder, holderOfDuty, planUnallocation, writeUnallocation } from './unallocation';

const code = (b: DocumentData, id: string) => text(b.bookingId) || id;

// ── Approve / reject ──────────────────────────────────────────────────────

/**
 * Approval is a review decision only. It does NOT publish the booking to the
 * marketplace and does not notify partners: the admin then deliberately
 * publishes it, assigns a Vendor, or assigns an Owner Driver (marketplace.ts /
 * assignDriver below). With Auto Publish switched on, a matching booking is
 * queued at approval and published afterwards (autoPublish.ts).
 */
type Approver = { uid: string; name: string; role: 'admin' | 'system' };

/**
 * Approval, shared by the office's Approve button and Auto Approve New Bookings: the same validation either way. With `auto`,
 * a booking that is not eligible is left alone (null) instead of refused, and the setting is re-read inside the transaction.
 */
async function approveCore(bookingId: string, actor: Approver, note: string, auto: boolean): Promise<DocumentData | null> {
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  const booking = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, m, ops] = await Promise.all([tx.get(ref), tx.get(market), tx.get(db.doc('settings/operations'))]);
    if (!snap.exists) { if (auto) return null; throw new HttpsError('not-found', 'Booking not found.'); }
    const b = snap.data()!;
    const rules = bookingRulesOf(ops.data());
    const refuse = (m: string): null => { if (auto) return null; throw new HttpsError('failed-precondition', m); };
    if (auto && (!autoApproveApplies(rules, b) || b.status !== 'Pending')) return null;
    const blocker = transitionBlocker(b.status, 'Approved');
    if (blocker) return refuse(blocker);
    const late = cutoffBlocker(b, rules, Date.now(), 'approve');
    if (late) return refuse(late);
    if (b.fareVerified !== true) return refuse('Verify the fare first (Booking Details → Set fare).');
    // Auto Approve takes only bookings the office would approve without a check: priced, paid as chosen, with a pickup time.
    if (auto && (b.awaitingOnlinePayment === true || b.officeConfirmationRequired === true || !pickupInstant(b))) return null;
    const stamp = FieldValue.serverTimestamp();
    const byName = actor.role === 'system' ? 'Auto approval' : actor.name;
    // Auto Publish applies only to a booking approved while it is on: this stamp is what queues it (autoPublish.ts).
    const autoPublish = autoPublishApplies(rules.autoPublish, b) && b.agentBooking !== true && !b.assignedVendorId && !b.assignedDriverId
      // The method and recipients are those of this booking's own trip type.
      ? (({ mode, audience, driverGroup }) => ({ state: 'queued', mode, audience, driverGroup, attempts: 0, queuedAt: stamp }))(rules.autoPublish.services[autoTripTypeOf(b)])
      : null;
    tx.update(ref, { status: 'Approved', approvedAt: stamp, approvedBy: actor.uid, approvedByName: byName, approvalNote: note, ...(auto ? { autoApproved: true } : {}), ...(autoPublish ? { autoPublish } : {}), updatedAt: stamp });
    // A draft record left by the older flow stays hidden; an admin publishes explicitly.
    if (m.exists && m.data()!.status === AWAITING_APPROVAL) tx.update(market, { status: UNPUBLISHED, updatedAt: stamp });
    tx.create(ref.collection('events').doc(), { type: 'approved', actorId: actor.uid, actorRole: actor.role, note, ...(auto ? { auto: true } : {}), at: stamp });
    auditInTx(tx, { action: 'booking_approved', entity: 'booking', entityId: bookingId, performedBy: actor.uid, performedByName: byName, role: actor.role, bookingId, previous: { status: b.status }, next: { status: 'Approved', auto }, reason: note });
    if (b.customerId) {
      const n: NotifyInput = {
        recipientType: 'customer', brand: b.brand, recipientId: b.customerId, category: 'approvals', severity: 'success', sound: 'approval', event: 'booking_approved', title: 'Booking approved',
        message: `Your booking ${code(b, bookingId)} is approved. We are arranging your vehicle and will share driver details before your pickup.`, bookingId, bookingCode: code(b, bookingId), push: true, sentBy: actor.uid,
      };
      pushes.push({ id: notifyInTx(tx, n), input: n });
    }
    return { ...b, status: 'Approved', ...(autoPublish ? { autoPublish } : {}) } as DocumentData;
  });
  if (booking) await pushAfterCommit(pushes);
  return booking;
}

/** An agent booking goes straight to partners: approved like any other booking, then published by the agent step. */
export async function approveAgentBooking(bookingId: string, actor: { uid: string; name: string }): Promise<void> {
  if ((await db.doc(`bookings/${bookingId}`).get()).data()?.status !== 'Pending') return;
  const booking = (await approveCore(bookingId, { ...actor, role: 'system' }, 'Agent booking', false))!;
  await approvalMessage(bookingId, booking);
}

async function approvalMessage(bookingId: string, booking: DocumentData) {
  try {
    const secret = await db.doc(`booking_secrets/${bookingId}`).get();
    const results = await sendCustomerMessage(bookingId, booking, 'booking_approved', { otp: secret.data()?.otp });
    return results.map((r) => ({ channel: r.channel, status: r.status, ...(r.error ? { error: r.error } : {}) }));
  } catch (err) {
    console.warn('customer message failed', err);
    return [];
  }
}

export const approveBooking = onCall({ timeoutSeconds: 120 }, async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireDuty(admin, 'approve');
  requireAction(admin, 'Bookings', 'approve');
  const bookingId = docId(request.data?.bookingId, 'booking');
  const note = text(request.data?.note, 300);
  const booking = (await approveCore(bookingId, { uid: admin.uid, name: admin.name, role: 'admin' }, note, false))!;
  const customerChannels = await approvalMessage(bookingId, booking);
  // Approval itself publishes nothing; with Auto Publish on, a matching booking is then published by the shared publish step.
  const publish = booking.autoPublish ? await runAutoPublish(bookingId) : null;
  return {
    ok: true, published: publish?.state === 'published', partnersNotified: publish?.partnersNotified ?? 0, customerChannels,
    autoPublish: publish ? { state: publish.state, reason: publish.reason } : null,
  };
});

/**
 * Auto Approve New Bookings (Booking Rules & Penalties): moves an eligible new booking to To Publish through the same validation
 * as the office's Approve. Publishing is the office's action unless Auto Publish is also on. Does nothing while the setting is
 * off; never throws.
 */
export async function autoApproveIfEnabled(bookingId: string): Promise<boolean> {
  try {
    const booking = await approveCore(bookingId, { uid: 'system', name: 'Auto approval', role: 'system' }, 'Auto approved (Booking rules)', true);
    if (!booking) return false;
    await approvalMessage(bookingId, booking);
    if (booking.autoPublish) await runAutoPublish(bookingId);
    return true;
  } catch (err) {
    console.warn('auto approval failed', bookingId, err);
    return false;
  }
}

/** The periodic sweep for Auto Approve: new bookings created while it was on, or that became eligible later. */
export async function runAutoApprovals(): Promise<{ checked: number; approved: number }> {
  const rules = bookingRulesOf((await db.doc('settings/operations').get()).data());
  if (!rules.autoApprove) return { checked: 0, approved: 0 };
  const snap = await db.collection('bookings').where('status', '==', 'Pending').where('fareVerified', '==', true).limit(200).get();
  let approved = 0;
  for (const d of snap.docs) if (autoApproveApplies(rules, d.data()) && await autoApproveIfEnabled(d.id)) approved++;
  return { checked: snap.size, approved };
}

export const rejectBooking = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireAction(admin, 'Bookings', 'approve');
  const bookingId = docId(request.data?.bookingId, 'booking');
  const reason = text(request.data?.reason, 300);
  if (reason.length < 5) throw new HttpsError('invalid-argument', 'Give the reason for rejecting this booking.');
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  const b = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, m, all] = await Promise.all([tx.get(ref), tx.get(market), tx.get(txnsRef(bookingId))]);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const cur = snap.data()!;
    const blocker = transitionBlocker(cur.status, 'Rejected');
    if (blocker) throw new HttpsError('failed-precondition', blocker);
    const paid = summarizePayments(0, all.docs.map((d) => ({ amount: d.data().amount, method: d.data().method, status: d.data().status, kind: d.data().kind, collectorType: d.data().collectorType }))).totalPaid;
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, {
      status: 'Rejected', rejectionReason: reason, rejectedAt: stamp, rejectedBy: admin.uid, rejectedByName: admin.name,
      cancellation: { cancelledBy: { type: 'admin', id: admin.uid, name: admin.name }, reason, charge: 0, at: stamp, rejected: true },
      // Anything already paid (an advance) is returned in full.
      refund: paid > 0 ? { status: 'Pending', eligible: true, amount: paid, method: '', reference: '', requestedAt: stamp, history: [] } : { status: 'Not Applicable', eligible: false, amount: 0, history: [] },
      updatedAt: stamp,
    });
    if (m.exists) tx.update(market, { status: 'Closed', updatedAt: stamp });
    tx.create(ref.collection('events').doc(), { type: 'rejected', actorId: admin.uid, actorRole: 'admin', reason, at: stamp });
    auditInTx(tx, { action: 'booking_rejected', entity: 'booking', entityId: bookingId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId, previous: { status: cur.status }, next: { status: 'Rejected', refundDue: paid }, reason });
    if (cur.customerId) {
      const n: NotifyInput = { recipientType: 'customer', brand: cur.brand, recipientId: cur.customerId, category: 'bookings', severity: 'warning', sound: 'general', title: 'Booking could not be accepted', message: `Booking ${code(cur, bookingId)}: ${reason}`, bookingId, bookingCode: code(cur, bookingId), push: true, sentBy: admin.uid };
      pushes.push({ id: notifyInTx(tx, n), input: n });
    }
    return cur;
  });
  await pushAfterCommit(pushes);
  await endPriorityDispatch(bookingId, { actor: { uid: admin.uid, name: admin.name } }).catch((err) => console.warn('priority close failed', err));
  await sendCustomerMessage(bookingId, b, 'booking_cancelled', { reason }).catch((err) => console.warn('customer message failed', err));
  return { ok: true };
});

// ── Cancellation & refund ─────────────────────────────────────────────────

export const cancelBooking = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireAction(admin, 'Bookings', 'edit');
  const input = request.data ?? {};
  const bookingId = docId(input.bookingId, 'booking');
  const reason = text(input.reason, 300);
  if (reason.length < 5) throw new HttpsError('invalid-argument', 'Give the cancellation reason.');
  const charge = input.cancellationCharge == null ? 0 : input.cancellationCharge;
  if (typeof charge !== 'number' || !Number.isFinite(charge) || charge < 0 || charge > 1000000) throw new HttpsError('invalid-argument', 'Enter the cancellation charge in rupees (0 or more).');
  if (charge > 0 && !admin.permissions.includes('finance')) throw new HttpsError('permission-denied', 'Setting a cancellation charge needs finance access.');
  const refundMethod = text(input.refundMethod, 30);
  // For an accepted trip that did not run: whose side it was, after the office checked.
  const fault = (input.faultParty || '') as CancelFault | '';
  if (fault && !CANCEL_FAULTS.includes(fault)) throw new HttpsError('invalid-argument', 'Choose whether it was the customer, the driver / partner, or another reason.');
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  const result = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, m, all] = await Promise.all([tx.get(ref), tx.get(market), tx.get(txnsRef(bookingId))]);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const b = snap.data()!;
    const blocker = transitionBlocker(b.status, 'Cancelled');
    if (blocker) throw new HttpsError('failed-precondition', blocker);
    if (b.status === 'Ongoing' && !admin.isSuper) throw new HttpsError('permission-denied', 'Only a super admin can cancel a trip that has started.');
    const paid = summarizePayments(money(b.fare), all.docs.map((d) => ({ amount: d.data().amount, method: d.data().method, status: d.data().status, kind: d.data().kind, collectorType: d.data().collectorType }))).totalPaid;
    const refundable = maxRefund(paid, charge);
    const eligible = input.refundEligible !== false && refundable > 0;
    const wanted = input.refundAmount == null ? refundable : input.refundAmount;
    if (eligible) {
      if (typeof wanted !== 'number' || !(wanted > 0)) throw new HttpsError('invalid-argument', 'Enter the refund amount.');
      if (wanted > refundable + 0.005) throw new HttpsError('failed-precondition', `The refund cannot exceed ₹${refundable.toLocaleString('en-IN')} (paid minus the cancellation charge).`);
      if (wanted !== refundable && !admin.permissions.includes('finance')) throw new HttpsError('permission-denied', 'Refunding a different amount needs finance access.');
    }
    const stamp = FieldValue.serverTimestamp();
    const refund = eligible
      ? { status: 'Pending', eligible: true, amount: wanted, method: refundMethod, reference: '', requestedAt: stamp, history: [] }
      : { status: 'Not Applicable', eligible: false, amount: 0, method: '', reference: '', history: [] };
    tx.update(ref, {
      status: 'Cancelled', cancelledAt: stamp, cancelReason: reason, cancelledBy: 'admin', cancellationFee: charge,
      cancellation: { cancelledBy: { type: 'admin', id: admin.uid, name: admin.name }, reason, charge, at: stamp, amountPaid: paid, ...(fault ? { fault } : {}) },
      refund, updatedAt: stamp,
    });
    if (m.exists) tx.update(market, { status: 'Closed', updatedAt: stamp });
    tx.create(ref.collection('events').doc(), { type: 'cancelled', actorId: admin.uid, actorRole: 'admin', reason, charge, refundAmount: eligible ? wanted : 0, at: stamp });
    auditInTx(tx, { action: 'booking_cancelled', entity: 'booking', entityId: bookingId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId, previous: { status: b.status }, next: { status: 'Cancelled', charge, refund: eligible ? wanted : 0, paid, ...(fault ? { fault } : {}) }, reason });
    const label = code(b, bookingId);
    for (const [recipientId, recipientType] of [[b.assignedDriverId, 'driver'], [b.assignedVendorId, 'vendor']] as const) {
      if (!recipientId) continue;
      const n: NotifyInput = { recipientType, recipientId, category: 'trips', severity: 'warning', sound: 'general', event: 'cancelled', title: 'Trip cancelled', message: `Booking ${label} was cancelled by NESAM. ${reason}`, bookingId, bookingCode: label, push: true, sentBy: admin.uid };
      pushes.push({ id: notifyInTx(tx, n), input: n });
    }
    if (b.customerId) {
      const n: NotifyInput = { recipientType: 'customer', brand: b.brand, recipientId: b.customerId, category: 'bookings', severity: 'warning', sound: 'general', event: 'cancelled', title: 'Booking cancelled', message: `Booking ${label} was cancelled. ${reason}`, bookingId, bookingCode: label, push: true, sentBy: admin.uid };
      pushes.push({ id: notifyInTx(tx, n), input: n });
    }
    return { booking: b, refundAmount: eligible ? wanted : 0, paid };
  });
  await pushAfterCommit(pushes);
  // Pending priority offers and the timer end with the booking.
  await endPriorityDispatch(bookingId, { actor: { uid: admin.uid, name: admin.name } }).catch((err) => console.warn('priority close failed', err));
  await sendCustomerMessage(bookingId, result.booking, 'booking_cancelled', { reason }).catch((err) => console.warn('customer message failed', err));
  return { ok: true, refundAmount: result.refundAmount, amountPaid: result.paid };
});

/** Customer-initiated cancellations arrive through rules; give them the same cancellation / refund record. */
export const onBookingCancelled = onDocumentUpdated('bookings/{bookingId}', async (event) => {
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  if (!before || !after || before.status === 'Cancelled' || after.status !== 'Cancelled' || after.refund) return;
  await reconcileCancelledBooking(event.params.bookingId, text(before.status));
});

/**
 * Gives a customer-cancelled booking its cancellation + refund record. Idempotent: it does
 * nothing unless the booking is Cancelled and has no refund record yet, so it can run from the
 * Firestore trigger, from the API right after a cancel, or from the reconcile sweep.
 * The cancellation fee is calculated here (domain/customerCancellation.ts); the amount the app wrote is replaced.
 */
export async function reconcileCancelledBooking(bookingId: string, previousStatus = 'unknown'): Promise<void> {
  const ref = db.doc(`bookings/${bookingId}`);
  const after = (await ref.get()).data();
  if (!after || after.status !== 'Cancelled' || after.refund) return;
  const before = { status: previousStatus };
  await db.runTransaction(async (tx) => {
    const marketRef = db.doc(`marketplace_trips/${bookingId}`);
    const [snap, m, all, ops] = await Promise.all([tx.get(ref), tx.get(marketRef), tx.get(txnsRef(bookingId)), tx.get(db.doc('settings/operations'))]);
    const b = snap.data();
    if (!snap.exists || !b || b.refund || b.status !== 'Cancelled') return;
    const paid = summarizePayments(money(b.fare), all.docs.map((d) => ({ amount: d.data().amount, method: d.data().method, status: d.data().status, kind: d.data().kind, collectorType: d.data().collectorType }))).totalPaid;
    // The office and the system write their own cancellation record, which no app can. Without one, a customer's app
    // cancelled the booking: the server works out the fee from the booking as saved, at the time of the cancellation.
    const recorded = b.cancellation as { charge?: unknown } | undefined;
    const written = (b.cancelledAt as Timestamp | undefined)?.toMillis?.() ?? null;
    const saved = snap.updateTime?.toMillis?.() ?? Date.now();
    const quote = recorded ? null : customerCancellationFee(b, written !== null && written <= saved + 60000 ? written : saved, before.status, bookingRulesOf(ops.data()).localCancellation);
    const charge = quote ? quote.fee : Math.max(0, money(recorded?.charge ?? b.cancellationFee));
    const refundable = maxRefund(paid, charge);
    const stamp = FieldValue.serverTimestamp();
    const by = quote ? 'customer' : text(b.cancelledBy) || 'customer';
    tx.update(ref, {
      cancellationFee: charge, cancelledBy: by,
      cancellation: {
        cancelledBy: { type: by, id: by === 'customer' ? text(b.customerId) : '', name: by === 'customer' ? text(b.customer) : '' }, reason: text(b.cancelReason), charge, at: b.cancelledAt ?? stamp, amountPaid: paid,
        // How the fee was decided, and what the app had written when it differs.
        ...(quote ? { calculatedBy: 'server', rule: quote.rule, ...(money(b.cancellationFee) !== charge ? { appAmount: money(b.cancellationFee) } : {}) } : {}),
      },
      refund: refundable > 0
        ? { status: 'Pending', eligible: true, amount: refundable, method: '', reference: '', requestedAt: stamp, history: [] }
        : { status: 'Not Applicable', eligible: false, amount: 0, method: '', reference: '', history: [] },
    });
    if (m.exists && m.data()?.status !== 'Closed') {
      tx.update(marketRef, { status: 'Closed', updatedAt: stamp });
    }
    auditInTx(tx, { action: 'booking_cancelled', entity: 'booking', entityId: bookingId, performedBy: by === 'customer' ? text(b.customerId) : 'system', performedByName: text(b.customer), role: by === 'customer' ? 'customer' : 'system', bookingId, previous: { status: before.status }, next: { status: 'Cancelled', charge, refund: refundable, paid }, reason: text(b.cancelReason) });
  });
  await endPriorityDispatch(bookingId, {}).catch((err) => console.warn('priority close failed', err));
  const b = after;
  if (money(b.paymentSummary?.totalPaid) > 0) {
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'payments', severity: 'warning', sound: 'general', title: 'Refund to review',
      message: `${code(b, bookingId)} was cancelled by the customer after payment. Review the refund.`, bookingId, bookingCode: code(b, bookingId),
      cta: { label: 'Open booking', page: 'booking-detail', bookingId }, dedupeKey: `refund_review_${bookingId}`, push: true,
    }).catch(() => null);
  }
}

export const updateRefund = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'finance');
  requireAction(admin, 'Accounts', 'approve');
  const input = request.data ?? {};
  const bookingId = docId(input.bookingId, 'booking');
  const to = input.status as RefundStatus;
  if (!(REFUND_STATUSES as readonly string[]).includes(to) || to === 'Not Applicable' || to === 'Pending') throw new HttpsError('invalid-argument', 'Choose Processing, Completed, Failed or Rejected.');
  const method = text(input.method, 30);
  const reference = text(input.reference, 120);
  const note = text(input.note, 300);
  const ref = db.doc(`bookings/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  const b = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, all] = await Promise.all([tx.get(ref), tx.get(txnsRef(bookingId))]);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const cur = snap.data()!;
    const r = cur.refund;
    if (!r || r.status === 'Not Applicable') throw new HttpsError('failed-precondition', 'This booking has no refund to process.');
    const blocker = refundBlocker(r.status, to);
    if (blocker) throw new HttpsError('failed-precondition', blocker);
    // A refund to the rider's wallet is made by this save itself, so it has no outside reference to type in.
    const toWallet = to === 'Completed' && method === 'Wallet';
    if (to === 'Completed' && !toWallet && (!method || (method !== 'Cash' && reference.length < 4))) throw new HttpsError('invalid-argument', 'Enter the refund method and its transaction reference.');
    if (to === 'Rejected' && note.length < 5) throw new HttpsError('invalid-argument', 'Give the reason for rejecting the refund.');
    let amount = money(r.amount);
    if (input.amount != null) {
      if (r.status !== 'Pending') throw new HttpsError('failed-precondition', 'The refund amount can only be changed while it is pending.');
      const paid = summarizePayments(money(cur.fare), all.docs.map((d) => ({ amount: d.data().amount, method: d.data().method, status: d.data().status, kind: d.data().kind, collectorType: d.data().collectorType }))).totalPaid;
      const ceiling = maxRefund(paid, money(cur.cancellationFee));
      if (typeof input.amount !== 'number' || !(input.amount > 0) || input.amount > ceiling + 0.005) throw new HttpsError('invalid-argument', `The refund must be between ₹1 and ₹${ceiling.toLocaleString('en-IN')}.`);
      amount = input.amount;
    }
    if (to === 'Completed' && !toWallet) {
      // Wallet money cannot leave as cash or a bank transfer: that part of the booking goes back to the wallet.
      const rows = all.docs.map((d) => d.data()).filter((t) => t.status === undefined || t.status === 'Success');
      const walletPaid = rows.filter((t) => t.method === 'Wallet').reduce((s, t) => s + money(t.amount), 0);
      const otherPaid = rows.reduce((s, t) => s + money(t.amount), 0) - walletPaid;
      if (walletPaid > 0 && amount > otherPaid + 0.005) throw new HttpsError('failed-precondition', `₹${walletPaid.toLocaleString('en-IN')} of this booking was paid from the customer wallet. Choose Wallet as the refund method.`);
    }
    let wallet: DocumentSnapshot | null = null;
    if (toWallet) {
      if (!cur.customerId) throw new HttpsError('failed-precondition', 'This booking has no customer account, so there is no wallet to refund to.');
      const [w, customer] = await Promise.all([tx.get(walletRef(cur.customerId)), tx.get(db.doc(`customers/${cur.customerId}`))]);
      if (!customer.exists) throw new HttpsError('failed-precondition', 'This booking has no customer account, so there is no wallet to refund to.');
      wallet = w;
    }
    const usedReference = toWallet ? reference || `wallet_refund_${bookingId}` : reference;
    const entry = { status: to, amount, method: method || r.method || '', reference: usedReference, note, by: admin.uid, byName: admin.name, at: Timestamp.now() };
    const history = [...(Array.isArray(r.history) ? r.history : []).slice(-19), entry];
    const stamp = FieldValue.serverTimestamp();
    if (wallet) postWalletEntry(tx, cur.customerId, wallet, { id: `refund_${bookingId}`, type: 'refund', amountPaise: Math.round(amount * 100), bookingId, bookingCode: code(cur, bookingId), reference: usedReference });
    tx.update(ref, {
      refund: {
        ...r, status: to, amount, method: entry.method, reference: usedReference || r.reference || '', history,
        ...(to === 'Completed' ? { processedBy: admin.uid, processedByName: admin.name, processedAt: stamp } : {}),
      },
      updatedAt: stamp,
    });
    tx.create(ref.collection('events').doc(), { type: `refund_${to.toLowerCase()}`, actorId: admin.uid, actorRole: 'admin', amount, method: entry.method, reference: usedReference, at: stamp });
    auditInTx(tx, { action: `refund_${to.toLowerCase()}`, entity: 'refund', entityId: bookingId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId, previous: { status: r.status, amount: money(r.amount) }, next: { status: to, amount, method: entry.method, reference: usedReference }, reason: note });
    if (cur.customerId) {
      const n: NotifyInput = {
        recipientType: 'customer', brand: cur.brand, recipientId: cur.customerId, category: 'payments', severity: to === 'Completed' ? 'success' : to === 'Processing' ? 'info' : 'warning', sound: 'general', event: 'payment',
        title: `Refund ${to.toLowerCase()}`, message: `Your refund of ${inr(amount)} for ${code(cur, bookingId)} is ${to.toLowerCase()}.${toWallet ? ' It has been added to your wallet.' : ''}`, bookingId, bookingCode: code(cur, bookingId), push: true, sentBy: admin.uid,
      };
      pushes.push({ id: notifyInTx(tx, n), input: n });
    }
    return { ...cur, refund: { status: to, amount } };
  });
  await pushAfterCommit(pushes);
  if (to === 'Completed' || to === 'Rejected') {
    await sendCustomerMessage(bookingId, b, 'refund_update', { reason: `${to === 'Completed' ? 'completed' : 'rejected'} (₹${money(b.refund.amount).toLocaleString('en-IN')})` }).catch(() => null);
  }
  return { ok: true };
});

// ── Driver assignment ─────────────────────────────────────────────────────

/** A new assignment that clashes with another trip of the same driver or vehicle is refused unless forced. */
const CONFLICT_WINDOW_MS = 3 * 3600000;

/**
 * Admin: assign, reassign or remove the driver (and vehicle) of an approved
 * booking. This is the direct Owner Driver route: it works without the booking
 * ever being published, and if it had been published its offer is closed in the
 * same transaction so no stale claim can win. A booking reserved to a Vendor can
 * only be given to one of that Vendor's drivers (the settlement owner is fixed).
 */
export const assignDriver = onCall({ timeoutSeconds: 60 }, async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireAction(admin, 'Bookings', 'edit');
  const input = request.data ?? {};
  const bookingId = docId(input.bookingId, 'booking');
  const newDriverId = input.driverId ? docId(input.driverId, 'driver') : '';
  const wantedVehicleId = input.vehicleId ? docId(input.vehicleId, 'vehicle') : '';
  const reason = text(input.reason, 300);
  const force = input.force === true;
  // The asked car is not available and the customer has agreed to another: the office may assign it.
  const customerApprovedVehicle = input.customerApprovedVehicle === true;
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  // A charge written with this change: that wallet is recomputed after the commit.
  let charged: Holder | null = null;

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    charged = null;
    const [snap, m, verification, policy, privatePricing, ops] = await Promise.all([
      tx.get(ref), tx.get(market), tx.get(db.doc(`vehicle_verifications/${bookingId}`)), loadCommissionPolicy(tx), loadPrivatePricing(tx, bookingId), tx.get(db.doc('settings/operations')),
    ]);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const b = snap.data()!;
    const oldDriverId: string = b.assignedDriverId || '';
    const action = !newDriverId ? 'remove' : oldDriverId ? 'reassign' : 'assign';
    if (action === 'remove' && !oldDriverId && !b.assignedVendorId) throw new HttpsError('failed-precondition', 'There is no assignment to remove.');
    // Staff ID rights: removing an allocation, swapping the driver and changing the cab are separate grants.
    requireDuty(admin, action === 'remove' ? 'remove' : 'assign');
    if (action === 'reassign' && newDriverId !== oldDriverId) requireStaffFlag(admin, 'fleetSwap', 'driver', 'Driver swap');
    if (action !== 'remove' && wantedVehicleId && text(b.assignedVehicleId) && wantedVehicleId !== text(b.assignedVehicleId)) requireStaffFlag(admin, 'fleetSwap', 'vehicle', 'Vehicle swap');
    if (!['Approved', 'Confirmed', 'Assigned'].includes(b.status)) {
      throw new HttpsError('failed-precondition', b.status === 'Pending'
        ? 'Approve the booking before assigning a driver.'
        : `A ${String(b.status).toLowerCase()} booking cannot be assigned or reassigned.`);
    }
    if (action !== 'assign' && reason.length < 5) throw new HttpsError('invalid-argument', 'Give the reason for changing the assignment.');
    // Nobody holds it: past the claim cutoff it can no longer be assigned (Booking Rules & Penalties).
    if (action !== 'remove' && !b.assignedVendorId && !oldDriverId) {
      const late = cutoffBlocker(b, bookingRulesOf(ops.data()), Date.now(), 'assign');
      if (late) throw new HttpsError('failed-precondition', late);
    }
    if (action === 'reassign' && newDriverId === oldDriverId && !wantedVehicleId) throw new HttpsError('invalid-argument', 'That driver is already assigned. Choose a different driver or vehicle.');

    const stamp = FieldValue.serverTimestamp();
    const oldDriver = { id: oldDriverId, name: text(b.assignedDriverName || b.driver), vehicleId: text(b.assignedVehicleId), vehicleNumber: text(b.assignedVehicleNumber), vendorId: text(b.assignedVendorId) };

    // ── Remove ──
    if (action === 'remove') {
      // The office's reason, and its charge when it has one (unallocation.ts).
      const holder = await holderOfDuty(tx, b);
      const plan = holder ? planUnallocation(b, ops.data(), holder, input) : null;
      const taken = plan ? writeUnallocation(tx, plan, { bookingId, bookingCode: code(b, bookingId), b, actor: admin, detail: reason }) : {};
      if (plan?.charged) charged = plan.holder;
      tx.update(ref, {
        ...taken,
        status: 'Approved', tripStage: FieldValue.delete(), tripSubStatus: 'Not Started',
        assignedDriverId: '', assignedDriverName: '', driver: '', driverPhone: '', assignedVehicleId: '', assignedVehicleNumber: '',
        assignedVendorId: '', assignedVendorName: '', driverPayout: FieldValue.delete(), vendorPayout: FieldValue.delete(), payoutSource: FieldValue.delete(),
        assignedAt: FieldValue.delete(), fulfilmentRoute: FieldValue.delete(), lastAssignment: { action, by: admin.uid, byName: admin.name, reason, at: Timestamp.now() },
        assignBy: FieldValue.delete(), partnerCommitment: FieldValue.delete(), needsAttention: FieldValue.delete(), vehicleSubstitute: FieldValue.delete(),
        assignmentChanges: FieldValue.increment(1), updatedAt: stamp,
        // Taken back by the office: if the vendor's "Assign by" had not passed, nothing was missed.
        ...closeVendorAssignment(b, text(b.assignedVendorId), 'office'),
      });
      // The booking goes back to "approved, awaiting fulfilment". It is NOT re-published:
      // an admin chooses the next route (publish / vendor / driver) explicitly.
      if (m.exists) tx.update(market, { status: 'Closed', assignedDriverId: FieldValue.delete(), assignedDriverName: FieldValue.delete(), assignedVendorId: FieldValue.delete(), assignedVendorName: FieldValue.delete(), acceptedBidId: FieldValue.delete(), updatedAt: stamp });
      if (verification.exists) tx.update(verification.ref, { status: 'Superseded', supersededAt: stamp });
      tx.create(ref.collection('assignments').doc(), { action, oldDriver, newDriver: null, changedBy: admin.uid, changedByName: admin.name, reason, at: stamp });
      tx.create(ref.collection('events').doc(), { type: 'assignment_removed', actorId: admin.uid, actorRole: 'admin', driverId: oldDriverId, reason, at: stamp });
      auditInTx(tx, { action: 'driver_removed', entity: 'booking', entityId: bookingId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId, previous: oldDriver, next: { status: 'Approved' }, reason });
      for (const [rid, rtype] of [[oldDriverId, 'driver'], [oldDriver.vendorId, 'vendor']] as const) {
        if (!rid) continue;
        const n: NotifyInput = { recipientType: rtype, recipientId: rid, category: 'trips', severity: 'warning', sound: 'general', event: 'reassigned', title: 'Trip removed from you', message: `Booking ${code(b, bookingId)} was reassigned by NESAM. ${reason}${plan?.charged && plan.holder.id === rid ? ` ${inr(plan.charged)} is deducted from your wallet.` : ''}`, bookingId, bookingCode: code(b, bookingId), push: true, sentBy: admin.uid };
        pushes.push({ id: notifyInTx(tx, n), input: n });
      }
      return { action, booking: b, newDriver: null as null | { id: string; name: string } };
    }

    // ── Assign / reassign ──
    const d = await tx.get(db.doc(`drivers/${newDriverId}`));
    const driver = d.data();
    if (!d.exists || !driver || !approved(driver.status) || driver.fleetStatus === 'Suspended') throw new HttpsError('failed-precondition', 'Choose an approved driver who is not suspended.');
    const vendorId: string = text(driver.vendorId);
    if (b.assignedVendorId && b.assignedVendorId !== vendorId) {
      throw new HttpsError('failed-precondition', `This booking is reserved to ${text(b.assignedVendorName) || 'a vendor'}. Choose one of its drivers, or remove the assignment first.`);
    }
    const vehicleId = wantedVehicleId || text(driver.assignedVehicleId);
    const [driverHeld, vehicleHeld, vendorSnap, scheduleCfg] = await Promise.all([
      loadHeldDuties(tx, 'assignedDriverId', newDriverId),
      loadHeldDuties(tx, 'assignedVehicleId', vehicleId),
      vendorId ? tx.get(db.doc(`vendors/${vendorId}`)) : Promise.resolve(null),
      loadScheduleConfig(tx),
    ]);
    const when = pickupInstant(b);
    // An overlap may be overridden only by staff, with a written reason that is kept on the assignment.
    if (force && reason.length < 10) throw new HttpsError('invalid-argument', 'Give a reason of at least 10 characters to assign over a schedule conflict.');
    assertDriverEligible(driver, b, scheduleCfg);
    assertScheduleFree(driverHeld, text(driver.name) || 'This driver', b, bookingId, scheduleCfg, force);
    let vendorName = '';
    if (vendorSnap) {
      if (!vendorSnap.exists || !approved(vendorSnap.data()!.status)) throw new HttpsError('failed-precondition', "This driver's fleet operator is not approved.");
      vendorName = text(vendorSnap.data()!.companyName || vendorSnap.data()!.name);
    }
    if (customerApprovedVehicle && reason.length < 10) throw new HttpsError('invalid-argument', 'Record who agreed to the different vehicle, and when (at least 10 characters).');
    if (customerApprovedVehicle && !vehicleId) throw new HttpsError('invalid-argument', 'Choose the vehicle the customer agreed to.');
    const asked = customerApprovedVehicle ? { ...b, vehicleSubstitute: { vehicleId } } : b;
    const vehicle = vehicleId ? await assignableVehicle(tx, vehicleId, vendorId, newDriverId, asked) : null;
    // Recorded only when the vehicle really is outside the booked category or seats; later checks (trip start) read it.
    const substitute = customerApprovedVehicle && vehicle && (!vehicleServesDuty(vehicle.data, { dutyClass: bookingDutyClass(b), passengerSeatsRequired: b.passengerSeatsRequired }).ok || fuelRuleBlocker(scheduleCfg.fuelRule, b, vehicle.data))
      ? { vehicleId: vehicle.id, vehicleNumber: vehicle.number, vehicleCategory: text(vehicle.data.category || vehicle.data.vehicleClass, 40), bookedCategory: text(b.vehicleCategory || b.vehicle, 80), customerApproved: true, note: reason, by: admin.uid, byName: admin.name, at: Timestamp.now() }
      : null;
    assertScheduleFree(vehicleHeld, vehicle?.number ? `Vehicle ${vehicle.number}` : 'This vehicle', b, bookingId, scheduleCfg, force);

    // Payout: an existing agreement (vendor bid, earlier assignment) → the published offer → the tariff's partner payout.
    // A first assignment of someone who bid for this duty (the driver, or their Nesam Partner) pays what they bid.
    const bidAmount = !agreedPayoutOf(b) && m.exists ? await pendingBidOf(tx, market, m.data(), [`driver_${newDriverId}`, ...(vendorId ? [`vendor_${vendorId}`] : [])], money(b.fare)) : 0;
    let agreed = agreedPayoutOf(b) || bidAmount || (m.exists ? money(m.data()!.offeredPayout) : 0);
    let payoutSource: string = bidAmount ? 'bid' : text(b.payoutSource) || 'offered';
    let commission: DocumentData | null = null;
    if (!(agreed > 0)) {
      const p = resolvePayout(withPrivatePricing(b, privatePricing), policy, null, admin);
      agreed = p.amount;
      payoutSource = p.source;
      commission = p.commission;
    }
    const vehicleNumber = vehicle?.number ?? text(driver.assignedVehicleNumber || driver.vehicleNumber, 20);
    // A vendor already holding the duty accepted it; anyone new must be able to cover a cash agent duty.
    if ((vendorId || newDriverId) !== (b.assignedVendorId || b.assignedDriverId)) await assertAgentCashCover(tx, b, agreed, vendorId ? 'vendor' : 'driver', vendorId || newDriverId, 'office');
    // Taken from whoever answers for it now. Another driver of the same Nesam partner is not a removal: nothing is charged.
    const holder = action === 'reassign' || b.assignedVendorId ? await holderOfDuty(tx, b) : null;
    const moved = !!holder && holder.id !== (vendorId || newDriverId);
    const plan = holder && moved ? planUnallocation(b, ops.data(), holder, input) : null;
    const taken = plan ? writeUnallocation(tx, plan, { bookingId, bookingCode: code(b, bookingId), b, actor: admin, detail: reason }) : {};
    if (plan?.charged) charged = plan.holder;
    tx.update(ref, {
      ...taken,
      status: 'Assigned', tripStage: 'Assigned', tripSubStatus: 'Not Started',
      assignedDriverId: newDriverId, assignedDriverName: text(driver.name), driver: text(driver.name), driverPhone: text(driver.phone),
      assignedVehicleId: vehicle?.id ?? '', assignedVehicleNumber: vehicleNumber,
      assignedVendorId: vendorId, assignedVendorName: vendorName,
      ...(vendorId ? { vendorPayout: agreed, driverPayout: FieldValue.delete() } : { driverPayout: agreed, vendorPayout: FieldValue.delete() }),
      ...(commission ? { commission } : {}),
      payoutSource, fulfilmentRoute: b.fulfilmentRoute || (vendorId ? 'vendor' : 'driver'), assignedAt: stamp,
      vehicleSubstitute: substitute ?? FieldValue.delete(),
      // The office named the driver for a vendor's duty: not the vendor's own assignment.
      ...closeVendorAssignment(b, text(b.assignedVendorId), 'office'),
      lastAssignment: { action, by: admin.uid, byName: admin.name, reason, at: Timestamp.now() }, assignmentChanges: FieldValue.increment(1), updatedAt: stamp,
      // The office put this partner on the duty: a commitment without automatic penalties. A vendor's own commitment is kept.
      ...(vendorId && b.assignedVendorId === vendorId && b.partnerCommitment
        ? { needsAttention: FieldValue.delete() }
        : commitmentFields(ops.data(), vendorId ? 'vendor' : 'driver', vendorId || newDriverId, vendorId ? vendorName : text(driver.name), 'office', b)),
    });
    // Close any published offer so a competing claim or bid cannot win after this commit.
    if (m.exists) {
      tx.update(market, {
        status: 'Assigned', assignedDriverId: vendorId ? FieldValue.delete() : newDriverId, assignedDriverName: vendorId ? FieldValue.delete() : text(driver.name),
        assignedVendorId: vendorId || FieldValue.delete(), assignedVendorName: vendorId ? vendorName : FieldValue.delete(), updatedAt: stamp,
      });
    }
    // Evidence submitted by the previous driver does not carry over to the new one.
    if (verification.exists && verification.data()!.driverId !== newDriverId) tx.update(verification.ref, { status: 'Superseded', supersededAt: stamp });
    const newDriver = { id: newDriverId, name: text(driver.name), vehicleId: vehicle?.id ?? '', vehicleNumber, vendorId };
    tx.create(ref.collection('assignments').doc(), { action, oldDriver: oldDriverId || oldDriver.vendorId ? oldDriver : null, newDriver, changedBy: admin.uid, changedByName: admin.name, reason, forced: force, ...(substitute ? { vehicleSubstitute: substitute } : {}), at: stamp });
    tx.create(ref.collection('events').doc(), { type: action === 'assign' ? 'driver_assigned' : 'driver_reassigned', actorId: admin.uid, actorRole: 'admin', driverId: newDriverId, oldDriverId, reason, at: stamp });
    auditInTx(tx, { action: action === 'assign' ? 'driver_assigned' : 'driver_reassigned', entity: 'booking', entityId: bookingId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId, previous: oldDriverId ? oldDriver : null, next: substitute ? { ...newDriver, vehicleCategory: substitute.vehicleCategory, bookedCategory: substitute.bookedCategory, customerApproved: true } : newDriver, reason });
    const label = code(b, bookingId);
    // The vendor's own duty keeps its commitment; anyone newly given the duty gets the minutes saved now.
    const keptByVendor = !!vendorId && b.assignedVendorId === vendorId && !!b.partnerCommitment;
    const driverMessage = `${text(b.pickup)} → ${text(b.drop)}${driverReportText(keptByVendor ? b : asOffered(b), bookingRulesOf(ops.data()))} (${label})`;
    const toNew: NotifyInput = { recipientType: vendorId ? 'vendor' : 'driver', recipientId: vendorId || newDriverId, category: 'bookings', severity: 'info', sound: 'new_booking', event: 'new_duty', title: vendorId ? `Trip assigned to ${text(driver.name)}` : 'Trip assigned to you', message: vendorId ? `${text(b.pickup)} → ${text(b.drop)}${when ? ` · ${formatDateTime12(when)}` : ''} (${label})` : driverMessage, bookingId, bookingCode: label, cta: { label: 'Open trip', page: 'trip', bookingId }, push: true, sentBy: admin.uid };
    pushes.push({ id: notifyInTx(tx, toNew), input: toNew });
    if (vendorId) {
      const toDriver: NotifyInput = { ...toNew, recipientType: 'driver', recipientId: newDriverId, title: 'Trip assigned to you', message: driverMessage };
      pushes.push({ id: notifyInTx(tx, toDriver), input: toDriver });
    }
    // App customers also see it in their inbox (WhatsApp/SMS/email go out after commit).
    if (text(b.customerId)) {
      const toCustomer: NotifyInput = {
        recipientType: 'customer', brand: b.brand, recipientId: text(b.customerId), category: 'trips', severity: 'success', sound: 'approval', event: 'driver_assigned',
        title: action === 'assign' ? 'Driver assigned' : 'Your driver has changed',
        message: `${text(driver.name)}${vehicleNumber ? ` (${vehicleNumber})` : ''} will pick you up${when ? ` at ${formatDateTime12(when)}` : ''}. Share your boarding OTP only at the pickup.`,
        bookingId, bookingCode: label, cta: { label: 'Open trip', page: 'trips', bookingId }, push: true, sentBy: admin.uid,
      };
      pushes.push({ id: notifyInTx(tx, toCustomer), input: toCustomer });
    }
    for (const [rid, rtype] of [[oldDriverId, 'driver'], [oldDriver.vendorId && oldDriver.vendorId !== vendorId ? oldDriver.vendorId : '', 'vendor']] as const) {
      if (!rid || rid === newDriverId) continue;
      const n: NotifyInput = { recipientType: rtype, recipientId: rid, category: 'trips', severity: 'warning', sound: 'general', event: 'reassigned', title: 'Trip reassigned', message: `Booking ${label} was reassigned to another driver. ${reason}${plan?.charged && plan.holder.id === rid ? ` ${inr(plan.charged)} is deducted from your wallet.` : ''}`, bookingId, bookingCode: label, push: true, sentBy: admin.uid };
      pushes.push({ id: notifyInTx(tx, n), input: n });
    }
    return { action, booking: { ...b, assignedDriverName: text(driver.name), assignedVehicleNumber: vehicleNumber }, newDriver };
  });
  await pushAfterCommit(pushes);
  const wallet = charged as Holder | null;
  if (wallet) await recomputeWallet(wallet.type, wallet.id).catch((err) => console.warn('wallet recompute failed', err));
  // An office assignment while the duty was offered to priority drivers: their offers end and the history records it.
  await endPriorityDispatch(bookingId, { actor: { uid: admin.uid, name: admin.name } }).catch((err) => console.warn('priority close failed', err));
  if (out.newDriver) await sendCustomerMessage(bookingId, out.booking, 'driver_assigned').catch((err) => console.warn('customer message failed', err));
  return { ok: true, action: out.action };
});

// ── Unassigned alert acknowledgement ──────────────────────────────────────

export const acknowledgeUnassignedAlert = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireAction(admin, 'Bookings', 'edit');
  const bookingId = docId(request.data?.bookingId, 'booking');
  const ref = db.doc(`bookings/${bookingId}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const alert = snap.data()!.unassignedAlert;
    if (!alert) throw new HttpsError('failed-precondition', 'This booking has no active alert.');
    tx.update(ref, { 'unassignedAlert.acknowledgedBy': admin.uid, 'unassignedAlert.acknowledgedByName': admin.name, 'unassignedAlert.acknowledgedAt': FieldValue.serverTimestamp(), 'unassignedAlert.acknowledgedSeverity': alert.severity });
  });
  return { ok: true };
});

// ── Migration ─────────────────────────────────────────────────────────────

/**
 * One-off, idempotent. Before the approval step existed, a pending booking's
 * marketplace trip was already open to partners. This hides those trips again
 * until an admin approves the booking. dryRun (default) only reports.
 */
export const migrateMarketplaceVisibility = onCall({ timeoutSeconds: 300 }, async (request) => {
  const admin = await requireSuperAdmin(request.auth);
  const dryRun = request.data?.dryRun !== false;
  const pending = await db.collection('bookings').where('status', '==', 'Pending').get();
  const report = { dryRun, pendingBookings: pending.size, tripsToHide: 0, alreadyHidden: 0 };
  const stamp = FieldValue.serverTimestamp();
  for (const b of pending.docs) {
    const m = await db.doc(`marketplace_trips/${b.id}`).get();
    if (!m.exists) continue;
    if (['Open', 'Bidding'].includes(m.data()!.status) && !b.data().assignedVendorId && !b.data().assignedDriverId) {
      report.tripsToHide++;
      if (!dryRun) await m.ref.update({ status: AWAITING_APPROVAL, updatedAt: stamp });
    } else if (m.data()!.status === AWAITING_APPROVAL) report.alreadyHidden++;
  }
  if (!dryRun) await audit({ action: 'marketplace_visibility_migrated', entity: 'system', entityId: 'marketplace_trips', performedBy: admin.uid, performedByName: admin.name, role: 'admin', meta: { ...report } });
  return report;
});

/**
 * One-off, idempotent, optional. Bookings approved under the previous flow were opened on
 * the marketplace by approval itself, so they carry no `fulfilmentRoute`. This records
 * `fulfilmentRoute: "marketplace"` on approved, unassigned bookings whose offer is open so
 * the admin lists label them "Published". It changes no visibility and no money. dryRun
 * (the default) only reports; nothing is run automatically.
 */
export const backfillFulfilmentRoute = onCall({ timeoutSeconds: 300 }, async (request) => {
  const admin = await requireSuperAdmin(request.auth);
  const dryRun = request.data?.dryRun !== false;
  const approvedBookings = await db.collection('bookings').where('status', '==', 'Approved').get();
  const report = { dryRun, approvedBookings: approvedBookings.size, toLabel: 0, alreadyLabelled: 0 };
  for (const b of approvedBookings.docs) {
    const d = b.data();
    if (d.fulfilmentRoute) { report.alreadyLabelled++; continue; }
    if (d.assignedVendorId || d.assignedDriverId) continue;
    const m = await db.doc(`marketplace_trips/${b.id}`).get();
    if (!m.exists || !['Open', 'Bidding'].includes(String(m.data()!.status))) continue;
    report.toLabel++;
    if (!dryRun) await b.ref.update({ fulfilmentRoute: 'marketplace' });
  }
  if (!dryRun) await audit({ action: 'fulfilment_route_backfilled', entity: 'system', entityId: 'bookings', performedBy: admin.uid, performedByName: admin.name, role: 'admin', meta: { ...report } });
  return report;
});
