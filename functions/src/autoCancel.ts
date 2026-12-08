// The booking lifecycle job, run with the periodic jobs and whenever the open admin panel asks (runBookingAutoCancel), so it
// does not depend on the cron alone. The rules are the ones saved in Booking Rules & Penalties (domain/bookingRules.ts):
//   • a New / To Publish / Published booking nobody took is cancelled at its claim cutoff (pickup + grace, 30 minutes by default)
//     with the reason for the stage it stopped at (rules: domain/autoCancel.ts); with auto-cancel switched off it goes to
//     Needs Attention instead;
//   • an accepted or assigned booking follows its own deadlines (vendor assign-by, driver no-show wait, customer no-show wait):
//     see bookingLifecycle.ts.
// Safe to run any number of times: each booking is re-checked and changed inside one transaction.
import { onCall } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { txnsRef } from './bookingPayments';
import { clearResolvedAttention, paidOf, runOverdueAssignments } from './bookingLifecycle';
import { sendCustomerMessage } from './customerComms';
import { AUTO_CANCEL_CUSTOMER_REASON, AUTO_CANCEL_LOOKBACK_HOURS, AutoCancelKind, autoCancelKindOf, autoCancelReasonOf } from './domain/autoCancel';
import { bookingRulesOf, claimCutoffMs, graceMinutesFor, rulesFor } from './domain/bookingRules';
import { formatDateTime12, pickupInstant } from './domain/time';
import { notify, notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { reconcileBooking } from './reconcile';
import { requirePermission, text } from './shared';
import { endPriorityDispatch, runPriorityDispatchSweep } from './priorityDispatch';
import { runQueuedAutoPublishes } from './autoPublish';
import { runBidding } from './bidAllot';

const PAGE = 300;
const code = (b: DocumentData, id: string) => text(b.bookingId) || id;

type Done = { kind: AutoCancelKind; booking: DocumentData; paid: number; outcome: string; reason: string; quiet: boolean };

/** Cancels one unclaimed booking if its claim cutoff has passed. Returns what was done, or null when it was left alone. */
async function cancelIfDue(bookingId: string, nowMs: number): Promise<Done | 'attention' | null> {
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  const out = await db.runTransaction(async (tx): Promise<Done | 'attention' | null> => {
    pushes.length = 0;
    // Read inside the transaction: an approval or an accept that lands first wins.
    const [snap, m, bids, all, ops] = await Promise.all([tx.get(ref), tx.get(market), tx.get(market.collection('bids')), tx.get(txnsRef(bookingId)), tx.get(db.doc('settings/operations'))]);
    const b = snap.data();
    if (!snap.exists || !b) return null;
    const rules = bookingRulesOf(ops.data());
    const waiting = bids.docs.filter((d) => d.data().status === 'Pending Review');
    const kind = autoCancelKindOf(b, m.exists ? m.data() : null, waiting.length, nowMs, claimCutoffMs(b, rules));
    if (!kind) return null;
    const stamp = FieldValue.serverTimestamp();
    if (!rulesFor(rules, b).autoCancelUnclaimed) {
      // Auto-cancel is off: nobody can take it any more (the cutoff passed), so the office decides.
      if (b.needsAttention?.reason === 'unclaimed_past_cutoff') return null;
      tx.update(ref, { needsAttention: { reason: 'unclaimed_past_cutoff', since: Timestamp.fromMillis(nowMs) } });
      return 'attention';
    }
    const paid = paidOf(b.fare, all);
    const grace = graceMinutesFor(rules, b);
    const { outcome, reason } = autoCancelReasonOf(kind, grace, b.lastFailure);
    // An old booking found the first time the job runs is closed without messaging the customer about a trip long gone.
    const at = pickupInstant(b)?.getTime() ?? nowMs;
    const quiet = nowMs - at > grace * 60000 +AUTO_CANCEL_LOOKBACK_HOURS * 3600000;
    tx.update(ref, {
      status: 'Cancelled', cancelledAt: stamp, cancelReason: AUTO_CANCEL_CUSTOMER_REASON, cancelledBy: 'system', cancellationFee: 0, needsAttention: FieldValue.delete(),
      cancellation: { cancelledBy: { type: 'system', id: '', name: 'Auto-cancel' }, reason, outcome, charge: 0, at: stamp, amountPaid: paid, auto: kind },
      // The customer is never at fault here: anything paid is due back in full.
      refund: paid > 0 ? { status: 'Pending', eligible: true, amount: paid, method: '', reference: '', requestedAt: stamp, history: [] } : { status: 'Not Applicable', eligible: false, amount: 0, history: [] },
      updatedAt: stamp,
    });
    if (m.exists) tx.update(market, { status: 'Closed', closedReason: 'auto_cancel', closedAt: stamp, updatedAt: stamp });
    for (const bid of waiting) tx.update(bid.ref, { status: 'Rejected', reviewedAt: stamp });
    tx.create(ref.collection('events').doc(), { type: 'auto_cancelled', actorId: 'system', actorRole: 'system', kind, outcome, reason, at: stamp });
    auditInTx(tx, { action: 'booking_auto_cancelled', entity: 'booking', entityId: bookingId, performedBy: 'system', performedByName: 'Auto-cancel', role: 'system', bookingId, previous: { status: b.status }, next: { status: 'Cancelled', kind, outcome, refund: paid }, reason });
    if (b.customerId && !quiet) {
      const label = code(b, bookingId);
      const n: NotifyInput = {
        recipientType: 'customer', brand: b.brand, recipientId: b.customerId, category: 'bookings', severity: 'warning', sound: 'general', event: 'cancelled', title: 'Booking cancelled',
        message: `Booking ${label} was cancelled. ${AUTO_CANCEL_CUSTOMER_REASON}${paid > 0 ? ` Your payment of ${inr(paid)} is due to be refunded.` : ''}`, bookingId, bookingCode: label, push: true,
      };
      pushes.push({ id: notifyInTx(tx, n), input: n });
    }
    return { kind, booking: b, paid, outcome, reason, quiet };
  });
  if (!out) return null;
  if (out === 'attention') {
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'critical', sound: 'general', push: true, title: 'Claim cutoff passed · decide',
      message: `${bookingId}: nobody took this booking by its claim cutoff and auto-cancel is off. Cancel it or arrange the trip.`, bookingId, cta: { label: 'Open booking', page: 'booking-detail', bookingId }, dedupeKey: `cutoff_attention_${bookingId}`,
    }).catch(() => null);
    return 'attention';
  }
  await pushAfterCommit(pushes);
  await endPriorityDispatch(bookingId, {}).catch((err) => console.warn('priority close failed', err));
  const label = code(out.booking, bookingId);
  const when = pickupInstant(out.booking);
  await notify({
    recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: out.paid > 0 ? 'critical' : 'warning', sound: 'general', push: !out.quiet,
    title: out.paid > 0 ? `${out.outcome} · auto-cancelled · refund to review` : `${out.outcome} · auto-cancelled`,
    message: `${label} · ${text(out.booking.pickup)}${when ? ` · pickup ${formatDateTime12(when)}` : ''}. ${out.reason}`,
    bookingId, bookingCode: label, cta: { label: 'Open booking', page: 'booking-detail', bookingId }, dedupeKey: `auto_cancel_${bookingId}`,
  }).catch((err) => console.warn('auto-cancel admin notice failed', err));
  if (!out.quiet) await sendCustomerMessage(bookingId, out.booking, 'booking_cancelled', { reason: AUTO_CANCEL_CUSTOMER_REASON }).catch((err) => console.warn('customer message failed', err));
  await reconcileBooking(bookingId).catch((err) => console.warn('auto-cancel reconcile failed', err));
  return out;
}

export async function runAutoCancel(nowMs = Date.now()): Promise<{ checked: number; cancelled: number; attention: number; overdue: unknown; cleared: number; priority: unknown }> {
  // Every unclaimed booking whose pickup has passed, oldest first (each one found is closed, so a backlog clears over runs).
  // Those still inside their grace period are left alone; a booking without a valid pickup time is never matched here and stays
  // for the office (Needs Attention).
  const open = await db.collection('bookings').where('status', 'in', ['Pending', 'Approved']).where('pickupAt', '<=', Timestamp.fromMillis(nowMs)).orderBy('pickupAt').limit(PAGE).get();
  let cancelled = 0, attention = 0;
  for (const d of open.docs) {
    try {
      const r = await cancelIfDue(d.id, nowMs);
      if (r === 'attention') attention++;
      else if (r) cancelled++;
    } catch (err) {
      console.error('auto-cancel failed', d.id, err);
    }
  }
  const overdue = await runOverdueAssignments(nowMs).catch((err) => ({ error: String((err as Error)?.message ?? err).slice(0, 200) }));
  const cleared = await clearResolvedAttention(nowMs).catch(() => 0);
  // Driver Priority Dispatch: open first stages that are over, close cycles whose booking moved on (also run by the admin panel's minute check).
  const priority = await runPriorityDispatchSweep(nowMs).catch((err) => ({ error: String((err as Error)?.message ?? err).slice(0, 200) }));
  return { checked: open.size, cancelled, attention, overdue, cleared, priority };
}

/** Each warm server instance runs the check at most this often, however many admin tabs ask. */
const ASK_EVERY_MS = 30000;
let lastAsked = 0;

/** The open admin panel's request to run the check now. */
export const runBookingAutoCancel = onCall({ timeoutSeconds: 60 }, async (request) => {
  await requirePermission(request.auth, 'operations');
  if (Date.now() - lastAsked < ASK_EVERY_MS) return { ok: true, ran: false };
  lastAsked = Date.now();
  const autoPublish = await runQueuedAutoPublishes().catch((err) => ({ error: String((err as Error)?.message ?? err).slice(0, 200) }));
  const bidding = await runBidding().catch((err) => ({ error: String((err as Error)?.message ?? err).slice(0, 200) }));
  return { ok: true, ran: true, ...(await runAutoCancel()), autoPublish, bidding };
});
