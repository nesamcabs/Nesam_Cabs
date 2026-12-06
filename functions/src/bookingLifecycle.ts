// The booking lifecycle the Booking Rules & Penalties settings control (rules: domain/bookingRules.ts):
//
//   • the partner commitment written when a driver accepts, a vendor accepts or is awarded, or the office assigns;
//   • what happens after a confirmed partner failure (vendor missed the assignment deadline, owner-driver no-show, an approved
//     partner cancellation): the failed assignment is released and the SAME booking is republished while its claim cutoff is open
//     (when republishing is on), closed with the actual failure reason once the cutoff has passed, or handed to the office for
//     reassignment when republishing is off;
//   • the automatic penalty for a failure, once per incident, recorded on the partner's penalties ledger;
//   • the customer no-show close after a recorded driver arrival and the configured wait.
//
// Every step re-reads the booking inside its transaction, so an accept, a cancellation or an office action that lands first wins.
import { DocumentData, DocumentSnapshot, FieldValue, Timestamp, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { txnsRef } from './bookingPayments';
import { sendCustomerMessage } from './customerComms';
import { AUTO_CANCEL_CUSTOMER_REASON } from './domain/autoCancel';
import { maxRefund, summarizePayments } from './domain/bookingFlow';
import {
  ATTENTION_LABEL, BookingRules, CommitmentSource, FAILURE_LABEL, FailureKind, LATE_ARRIVAL_LABEL, PartnerCommitment, bookingRulesOf, claimCutoffMs, commitmentFor, cutoffPassed,
  lifecycleActionOf, millisOf, localChargeOf, rulesFor } from './domain/bookingRules';
import { announceToPartners, money, prioritiseRepublished } from './marketplace';
import { closeVendorAssignment } from './vendorReliability';
import { notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { cancellationPolicyOf } from './partnerOps';
import { reconcileBooking } from './reconcile';
import { text } from './shared';
import { offerAudienceOf } from './domain/publishing';
import { creditNoShowShare } from './partnerMoneyRules';

const code = (b: DocumentData, id: string) => text(b.bookingId) || id;
type Pushes = { id: string; input: NotifyInput }[];

/** Booking fields recording the commitment a party just made (frozen penalty amounts and waits included). */
export function commitmentFields(ops: DocumentData | undefined, party: 'vendor' | 'driver', partyId: string, partyName: string, source: CommitmentSource, booking: DocumentData, nowMs = Date.now()): Record<string, unknown> {
  // Terms for this booking's service: a deadline or no-show rule that is not for it is not kept on the commitment.
  const rules = rulesFor(bookingRulesOf(ops), booking);
  const c = commitmentFor(party, partyId, partyName, source, rules, cancellationPolicyOf(ops), nowMs, booking);
  return { partnerCommitment: { ...c, at: Timestamp.fromMillis(nowMs) }, needsAttention: FieldValue.delete() };
}

/** The claim cutoff to freeze on a booking and its offer at publication (pickup + grace, or the one already frozen). */
export function cutoffFields(b: DocumentData, rules: BookingRules): Record<string, unknown> {
  const c = claimCutoffMs(b, rules);
  return c === null ? {} : { claimCutoffAt: Timestamp.fromMillis(c) };
}

export const paidOf = (fare: unknown, txns: FirebaseFirestore.QuerySnapshot) =>
  summarizePayments(money(fare), txns.docs.map((d) => ({ amount: d.data().amount, method: d.data().method, status: d.data().status, kind: d.data().kind, collectorType: d.data().collectorType }))).totalPaid;

export interface FailureContext {
  bookingId: string;
  b: DocumentData;
  market: DocumentSnapshot;
  verification: DocumentSnapshot | null;
  rules: BookingRules;
  paid: number;
  nowMs: number;
  failure: FailureKind;
  /** The party whose commitment failed. */
  party: 'vendor' | 'driver';
  partyId: string;
  partyName: string;
  commitmentId: string;
  /** The detail the office reads ("Driver did not reach the pickup 45 minutes after the pickup time"). */
  detail: string;
  actor: { uid: string; name: string; role: 'admin' | 'system' };
  /** More booking fields to write with the release (one write per document in a transaction), e.g. the penalty record. */
  extra?: Record<string, unknown>;
}

export type FailureOutcome = 'republished' | 'cancelled' | 'attention';

/**
 * Releases the failed assignment and decides the next step in the same transaction. All reads (booking, marketplace offer,
 * verification, payments) must be done by the caller first. Returns what happened.
 */
export function releaseAfterFailureInTx(tx: Transaction, c: FailureContext, pushes: Pushes): FailureOutcome {
  const ref = db.doc(`bookings/${c.bookingId}`);
  const stamp = FieldValue.serverTimestamp();
  const label = FAILURE_LABEL[c.failure];
  const b = c.b;
  const m = c.market.exists ? c.market.data()! : null;
  const offerCutoff = millisOf(m?.cutoffAt);
  const cutoffOpen = !cutoffPassed(b, c.rules, c.nowMs) && !(offerCutoff !== null && c.nowMs >= offerCutoff);
  const canReopen = !!m && money(m.offeredPayout) > 0;
  const outcome: FailureOutcome = !cutoffOpen ? 'cancelled' : rulesFor(c.rules, b).republishOnFailure && canReopen ? 'republished' : 'attention';
  const oldDriver = { id: text(b.assignedDriverId), name: text(b.assignedDriverName || b.driver), vehicleId: text(b.assignedVehicleId), vehicleNumber: text(b.assignedVehicleNumber), vendorId: text(b.assignedVendorId) };
  const failure = { kind: c.failure, label, detail: c.detail.slice(0, 300), party: c.party, partyId: c.partyId, partyName: c.partyName, commitmentId: c.commitmentId, outcome, at: Timestamp.fromMillis(c.nowMs), by: c.actor.uid, byName: c.actor.name, ...(oldDriver.id ? { driverId: oldDriver.id } : {}) };
  const release: Record<string, unknown> = {
    tripStage: FieldValue.delete(), tripSubStatus: 'Not Started',
    assignedDriverId: '', assignedDriverName: '', driver: '', driverPhone: '', assignedVehicleId: '', assignedVehicleNumber: '',
    assignedVendorId: '', assignedVendorName: '', driverPayout: FieldValue.delete(), vendorPayout: FieldValue.delete(), payoutSource: FieldValue.delete(),
    assignedAt: FieldValue.delete(), assignBy: FieldValue.delete(), driverResponse: FieldValue.delete(), partnerCommitment: FieldValue.delete(),
    lastAssignment: { action: 'remove', by: c.actor.uid, byName: c.actor.name, reason: `${label}: ${c.detail}`.slice(0, 300), at: Timestamp.now() },
    lastFailure: failure, failures: FieldValue.arrayUnion(failure), assignmentChanges: FieldValue.increment(1), updatedAt: stamp,
    ...closeVendorAssignment(b, text(b.assignedVendorId), c.failure, c.nowMs),
    ...(c.extra ?? {}),
  };
  const code_ = code(b, c.bookingId);
  if (outcome === 'cancelled') {
    // Past the cutoff: closed with the actual failure. The customer was not at fault, so anything paid is due back in full.
    Object.assign(release, {
      status: 'Cancelled', cancelledAt: stamp, cancelReason: AUTO_CANCEL_CUSTOMER_REASON, cancelledBy: 'system', cancellationFee: 0, fulfilmentRoute: FieldValue.delete(), needsAttention: FieldValue.delete(),
      cancellation: { cancelledBy: { type: c.actor.role, id: c.actor.uid, name: c.actor.name }, reason: `${label}: ${c.detail}`.slice(0, 300), outcome: label, fault: c.party, charge: 0, at: stamp, amountPaid: c.paid, auto: c.failure },
      refund: c.paid > 0 ? { status: 'Pending', eligible: true, amount: c.paid, method: '', reference: '', requestedAt: stamp, history: [] } : { status: 'Not Applicable', eligible: false, amount: 0, history: [] },
    });
    if (m) tx.update(c.market.ref, { status: 'Closed', closedReason: c.failure, closedAt: stamp, assignedDriverId: FieldValue.delete(), assignedDriverName: FieldValue.delete(), assignedVendorId: FieldValue.delete(), assignedVendorName: FieldValue.delete(), acceptedBidId: FieldValue.delete(), updatedAt: stamp });
    if (b.customerId) {
      const n: NotifyInput = { recipientType: 'customer', brand: b.brand, recipientId: b.customerId, category: 'bookings', severity: 'warning', sound: 'general', event: 'cancelled', title: 'Booking cancelled', message: `Booking ${code_} was cancelled. ${AUTO_CANCEL_CUSTOMER_REASON}${c.paid > 0 ? ` Your payment of ${inr(c.paid)} is due to be refunded.` : ''}`, bookingId: c.bookingId, bookingCode: code_, push: true };
      pushes.push({ id: notifyInTx(tx, n), input: n });
    }
  } else if (outcome === 'republished') {
    // The same Booking ID goes back on Open Duties at the offer it had; the partner that failed cannot take it again.
    Object.assign(release, { status: 'Approved', fulfilmentRoute: 'marketplace', needsAttention: FieldValue.delete(), republishedAt: stamp });
    tx.update(c.market.ref, {
      status: 'Open', assignedDriverId: FieldValue.delete(), assignedDriverName: FieldValue.delete(), assignedVendorId: FieldValue.delete(), assignedVendorName: FieldValue.delete(),
      acceptedBidId: FieldValue.delete(), acceptedAt: FieldValue.delete(), republishedAt: stamp, republishCount: FieldValue.increment(1), excludedPartners: FieldValue.arrayUnion(c.partyId), updatedAt: stamp,
      // The same audience as before.
      audience: offerAudienceOf(m),
    });
  } else {
    Object.assign(release, { status: 'Approved', fulfilmentRoute: FieldValue.delete(), needsAttention: { reason: 'reassign', label: `${label}: reassign`, since: Timestamp.fromMillis(c.nowMs) } });
    if (m) tx.update(c.market.ref, { status: 'Closed', closedReason: c.failure, closedAt: stamp, assignedDriverId: FieldValue.delete(), assignedDriverName: FieldValue.delete(), assignedVendorId: FieldValue.delete(), assignedVendorName: FieldValue.delete(), acceptedBidId: FieldValue.delete(), updatedAt: stamp });
  }
  tx.update(ref, release);
  if (c.verification?.exists) tx.update(c.verification.ref, { status: 'Superseded', supersededAt: stamp });
  tx.create(ref.collection('assignments').doc(), { action: 'remove', oldDriver, newDriver: null, changedBy: c.actor.uid, changedByName: c.actor.name, reason: `${label}: ${c.detail}`.slice(0, 300), failure: c.failure, at: stamp });
  tx.create(ref.collection('events').doc(), { type: 'partner_failure', actorId: c.actor.uid, actorRole: c.actor.role, failure: c.failure, party: c.party, partyId: c.partyId, commitmentId: c.commitmentId, outcome, at: stamp });
  auditInTx(tx, { action: 'partner_failure_released', entity: 'booking', entityId: c.bookingId, performedBy: c.actor.uid, performedByName: c.actor.name, role: c.actor.role, bookingId: c.bookingId, previous: { status: b.status, ...oldDriver }, next: { outcome, failure: c.failure }, reason: c.detail });
  for (const [rid, rtype] of [[oldDriver.id, 'driver'], [oldDriver.vendorId, 'vendor']] as const) {
    if (!rid) continue;
    const n: NotifyInput = { recipientType: rtype, recipientId: rid, category: 'trips', severity: 'warning', sound: 'general', event: 'reassigned', title: 'Duty removed from you', message: `Booking ${code_}: ${label}. ${c.detail}`.slice(0, 300), bookingId: c.bookingId, bookingCode: code_, push: true, sentBy: c.actor.uid };
    pushes.push({ id: notifyInTx(tx, n), input: n });
  }
  const what = outcome === 'republished' ? 'Republished to partners.' : outcome === 'cancelled' ? 'The claim cutoff has passed, so it was cancelled.' : 'Republishing is off: assign a partner.';
  const admin: NotifyInput = { recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: outcome === 'republished' ? 'warning' : 'critical', sound: 'general', push: true, title: `${label} · ${code_}`, message: `${c.partyName || c.party}: ${c.detail} ${what}`.slice(0, 400), bookingId: c.bookingId, bookingCode: code_, cta: { label: 'Open booking', page: 'booking-detail', bookingId: c.bookingId } };
  pushes.push({ id: notifyInTx(tx, admin), input: admin });
  return outcome;
}

/**
 * Writes the automatic penalty for one incident, unless it already exists (`existing` is that document, read by the caller).
 * Returns the booking fields that record it (the caller writes them with its own booking update), or null when nothing was charged.
 */
export function autoPenaltyInTx(tx: Transaction, existing: DocumentSnapshot, c: { bookingId: string; bookingCode: string; failure: FailureKind | 'late_arrival'; commitment: PartnerCommitment; amount: number; detail: string; nowMs: number; dutyDriverId?: string }, pushes: Pushes): Record<string, unknown> | null {
  if (existing.exists || !(c.amount > 0)) return null;
  const party = c.commitment.party;
  const stamp = FieldValue.serverTimestamp();
  const category = c.failure === 'vendor_assignment_missed' ? 'Assignment deadline missed' : c.failure === 'driver_no_show' ? 'No Show at Pickup' : c.failure === 'late_arrival' ? 'Late Arrival' : 'Trip Cancellation';
  const label = c.failure === 'late_arrival' ? LATE_ARRIVAL_LABEL : FAILURE_LABEL[c.failure];
  tx.create(existing.ref, {
    id: existing.ref.id, entityType: party === 'vendor' ? 'Vendor' : 'Driver', entityId: c.commitment.partyId, entityName: text(c.commitment.partyName, 120),
    driverId: party === 'driver' ? c.commitment.partyId : '', vendorId: party === 'vendor' ? c.commitment.partyId : '',
    // The fleet driver on the duty: the charge is the vendor's, but this driver may read it on their Penalties page.
    dutyDriverId: party === 'vendor' ? text(c.dutyDriverId, 128) : '',
    category, reason: `${label} — automatic, from the terms ${c.failure === 'late_arrival' ? 'in force' : 'shown'} when the duty was accepted. ${c.detail}`.slice(0, 500), description: c.detail, notes: c.detail,
    amount: c.amount, customerCompensation: 0, bookingDocumentId: c.bookingId, bookingCode: c.bookingCode, incidentDate: new Date(c.nowMs + 19800000).toISOString().slice(0, 10),
    // Liable party, incident and commitment, so the same incident can never be charged twice (the document id is the incident).
    auto: true, incidentId: existing.ref.id, failure: c.failure, commitmentId: c.commitment.id, liableParty: { type: party, id: c.commitment.partyId, name: c.commitment.partyName }, appliedAt: stamp,
    status: 'Pending', requiresAcknowledgement: true, acknowledged: false,
    issuedBy: 'system', issuedByName: 'Booking rules', issuedAt: stamp, createdBy: 'system', createdAt: stamp, updatedAt: stamp,
    history: [{ status: 'Pending', by: 'system', byName: 'Booking rules', at: Timestamp.fromMillis(c.nowMs), note: 'Applied automatically' }],
  });
  auditInTx(tx, { action: 'penalty_issued', entity: 'penalty', entityId: existing.ref.id, performedBy: 'system', performedByName: 'Booking rules', role: 'system', bookingId: c.bookingId, next: { party, partyId: c.commitment.partyId, amount: c.amount, failure: c.failure, auto: true }, reason: c.detail });
  const n: NotifyInput = {
    recipientType: party, recipientId: c.commitment.partyId, category: 'penalties', severity: 'critical', sound: 'general', event: 'penalty', title: `Penalty of ${inr(c.amount)} applied`,
    message: `${label} · ${c.bookingCode}. You can read and dispute it on Penalties.`, bookingId: c.bookingId, bookingCode: c.bookingCode, cta: { label: 'View penalty', page: 'penalties' }, push: true, sentBy: 'system',
  };
  pushes.push({ id: notifyInTx(tx, n), input: n });
  return { penaltyApplied: { penaltyId: existing.ref.id, amount: c.amount, party, partyId: c.commitment.partyId, partyName: c.commitment.partyName, failure: c.failure, at: Timestamp.fromMillis(c.nowMs) } };
}

const SYSTEM = { uid: 'system', name: 'Booking rules', role: 'system' as const };

function detailOf(failure: FailureKind, b: DocumentData, rules: BookingRules, c: PartnerCommitment): string {
  if (failure === 'vendor_assignment_missed') return 'The vendor did not assign a driver and vehicle by the assignment deadline.';
  const wait = c.terms.driverNoShowWaitMinutes ?? rules.driverNoShowWaitMinutes ?? 0;
  return `The driver had not marked Reached pickup ${wait} minutes after the pickup time.`;
}

/**
 * Handles one accepted / assigned booking whose deadline has passed: a confirmed partner failure (release, penalty, next step),
 * a customer no-show close, or a Needs Attention flag. Re-checks everything inside the transaction.
 */
export async function settleOverdueBooking(bookingId: string, nowMs = Date.now()): Promise<string | null> {
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: Pushes = [];
  let announce: { b: DocumentData; offer: DocumentData } | null = null;
  let closed: DocumentData | null = null;
  let closedReason = AUTO_CANCEL_CUSTOMER_REASON;
  const result = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    announce = null;
    closed = null;
    closedReason = AUTO_CANCEL_CUSTOMER_REASON;
    const [snap, m, verification, ops, txns] = await Promise.all([tx.get(ref), tx.get(market), tx.get(db.doc(`vehicle_verifications/${bookingId}`)), tx.get(db.doc('settings/operations')), tx.get(txnsRef(bookingId))]);
    const b = snap.data();
    if (!snap.exists || !b) return null;
    const rules = bookingRulesOf(ops.data());
    const action = lifecycleActionOf(b, rules, nowMs);
    if (!action) return null;
    const stamp = FieldValue.serverTimestamp();
    const label = code(b, bookingId);
    if (action.kind === 'attention') {
      if (b.needsAttention?.reason === action.reason) return null;
      tx.update(ref, { needsAttention: { reason: action.reason, since: Timestamp.fromMillis(nowMs) } });
      tx.create(ref.collection('events').doc(), { type: 'needs_attention', actorId: 'system', actorRole: 'system', reason: action.reason, at: stamp });
      const n: NotifyInput = { recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'critical', sound: 'general', push: true, title: `Needs attention · ${label}`, message: `${ATTENTION_LABEL[action.reason]}. Check with the customer and the partner, then decide from the booking.`, bookingId, bookingCode: label, cta: { label: 'Open booking', page: 'booking-detail', bookingId } };
      pushes.push({ id: notifyInTx(tx, n), input: n });
      return `attention:${action.reason}`;
    }
    const paid = paidOf(b.fare, txns);
    if (action.kind === 'customer_no_show') {
      // Local and Rental only: the office's no-show charge for the booked vehicle (0 unless it is switched on).
      const charge = localChargeOf(rules.localCancellation, 'noShow', b.vehicleCategoryId);
      const refundable = maxRefund(paid, charge);
      // The driver's arrival is recorded and the full wait has passed: closed as the customer's no-show. No partner penalty;
      // anything paid goes to finance for review through the usual refund record.
      tx.update(ref, {
        status: 'Cancelled', cancelledAt: stamp, cancelReason: 'Customer did not board within the waiting time.', cancelledBy: 'system', cancellationFee: charge, needsAttention: FieldValue.delete(),
        cancellation: { cancelledBy: { type: 'system', id: 'system', name: 'Booking rules' }, reason: `Customer No-Show: the driver reached the pickup and waited the configured time.`, outcome: 'Customer No-Show', fault: 'customer', charge, at: stamp, amountPaid: paid, auto: 'customer_no_show' },
        refund: refundable > 0 ? { status: 'Pending', eligible: true, amount: refundable, method: '', reference: '', requestedAt: stamp, note: 'Customer no-show: review before refunding.', history: [] } : { status: 'Not Applicable', eligible: false, amount: 0, history: [] },
        updatedAt: stamp,
      });
      if (m.exists) tx.update(market, { status: 'Closed', closedReason: 'customer_no_show', closedAt: stamp, updatedAt: stamp });
      tx.create(ref.collection('events').doc(), { type: 'customer_no_show', actorId: 'system', actorRole: 'system', at: stamp });
      auditInTx(tx, { action: 'booking_customer_no_show', entity: 'booking', entityId: bookingId, performedBy: 'system', performedByName: 'Booking rules', role: 'system', bookingId, previous: { status: b.status }, next: { status: 'Cancelled', fault: 'customer', charge, paid } });
      for (const [rid, rtype] of [[text(b.assignedDriverId), 'driver'], [text(b.assignedVendorId), 'vendor']] as const) {
        if (!rid) continue;
        const n: NotifyInput = { recipientType: rtype, recipientId: rid, category: 'trips', severity: 'info', sound: 'general', event: 'cancelled', title: 'Closed as customer no-show', message: `Booking ${label} was closed: the customer did not board within the waiting time. No penalty applies to you.`, bookingId, bookingCode: label, push: true };
        pushes.push({ id: notifyInTx(tx, n), input: n });
      }
      const admin: NotifyInput = { recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'warning', sound: 'general', push: true, title: `Customer no-show · ${label}`, message: `Closed after the driver's recorded arrival and the waiting time.${charge > 0 ? ` Charge ${inr(charge)}.` : ''}${refundable > 0 ? ` Refund to review: ${inr(refundable)}.` : ''}`, bookingId, bookingCode: label, cta: { label: 'Open booking', page: 'booking-detail', bookingId } };
      pushes.push({ id: notifyInTx(tx, admin), input: admin });
      closed = b;
      closedReason = 'Customer did not board within the waiting time.';
      return 'customer_no_show';
    }
    // A confirmed partner failure: penalty first (once per incident), then release and the next step.
    const c = action.commitment;
    const penaltyRef = db.doc(`penalties/auto_${c.id}_${action.failure}`.slice(0, 1400));
    const existing = await tx.get(penaltyRef);
    const detail = detailOf(action.failure, b, rules, c);
    const extra = autoPenaltyInTx(tx, existing, { bookingId, bookingCode: label, failure: action.failure, commitment: c, amount: action.penalty, detail, nowMs, dutyDriverId: text(b.assignedDriverId, 128) }, pushes) ?? undefined;
    const outcome = releaseAfterFailureInTx(tx, { bookingId, b, market: m, verification, rules, paid, nowMs, failure: action.failure, party: c.party, partyId: c.partyId, partyName: c.partyName, commitmentId: c.id, detail, actor: SYSTEM, extra }, pushes);
    if (outcome === 'republished') announce = { b, offer: m.data()! };
    if (outcome === 'cancelled') closed = b;
    return `${action.failure}:${outcome}`;
  });
  await pushAfterCommit(pushes);
  const a = announce as { b: DocumentData; offer: DocumentData } | null;
  // With Driver Priority on, the republished duty is dispatched again; otherwise everyone it is for is told.
  if (a && !(await prioritiseRepublished(bookingId).catch((err) => { console.warn('republish priority failed', err); return false; }))) {
    await announceToPartners(bookingId, a.b, a.offer, 'all', 4.5, `republish_${Date.now()}`).catch((err) => console.warn('republish announce failed', err));
  }
  const cb = closed as DocumentData | null;
  if (cb) {
    await sendCustomerMessage(bookingId, cb, 'booking_cancelled', { reason: closedReason }).catch((err) => console.warn('customer message failed', err));
    await reconcileBooking(bookingId).catch((err) => console.warn('lifecycle reconcile failed', err));
    // Only a booking closed as the customer's no-show gets anything.
    await creditNoShowShare(bookingId).catch((err) => console.warn('no-show share failed', err));
  }
  return result;
}

/** Accepted / assigned bookings whose deadlines may have passed, checked by the periodic job. */
export async function runOverdueAssignments(nowMs = Date.now()): Promise<{ checked: number; settled: Record<string, number> }> {
  const upTo = Timestamp.fromMillis(nowMs);
  const [vendorHeld, assigned] = await Promise.all([
    // Vendor-held duties are few; their assign-by is checked in memory (no extra index).
    db.collection('bookings').where('status', '==', 'Confirmed').limit(500).get(),
    // Pickups of the last 7 days only (the existing status + pickupAt index), so old flagged trips never crowd out newer ones.
    // Older overdue trips still show in Needs Attention from the admin panel's own copy of the rule.
    db.collection('bookings').where('status', 'in', ['Assigned', 'Confirmed']).where('pickupAt', '>=', Timestamp.fromMillis(nowMs - 7 * 86400000)).where('pickupAt', '<=', upTo).orderBy('pickupAt').limit(300).get(),
  ]);
  const ids = new Set<string>();
  for (const d of vendorHeld.docs) { const by = millisOf(d.data().assignBy); if (by !== null && by <= nowMs) ids.add(d.id); }
  for (const d of assigned.docs) ids.add(d.id);
  const settled: Record<string, number> = {};
  for (const id of ids) {
    try {
      const r = await settleOverdueBooking(id, nowMs);
      if (r) settled[r] = (settled[r] ?? 0) + 1;
    } catch (err) {
      console.error('lifecycle settle failed', id, err);
    }
  }
  return { checked: ids.size, settled };
}

/** Clears a Needs Attention flag the server set once the booking has moved on (assigned again, started, closed). */
export async function clearResolvedAttention(nowMs = Date.now()): Promise<number> {
  const [flagged, ops] = await Promise.all([db.collection('bookings').where('needsAttention.reason', '>=', '').limit(300).get(), db.doc('settings/operations').get()]);
  const rules = bookingRulesOf(ops.data());
  let cleared = 0;
  for (const d of flagged.docs) {
    const b = d.data();
    const s = String(b.status);
    const unassigned = !b.assignedVendorId && !b.assignedDriverId;
    const reason = b.needsAttention?.reason;
    const still = !['Pending', 'Approved', 'Confirmed', 'Assigned'].includes(s) ? false
      : reason === 'reassign' ? s === 'Approved' && unassigned && b.fulfilmentRoute !== 'marketplace'
      : reason === 'unclaimed_past_cutoff' ? (s === 'Pending' || s === 'Approved') && unassigned
      : lifecycleActionOf({ ...b, needsAttention: null }, rules, nowMs)?.kind === 'attention';
    if (still) continue;
    await d.ref.update({ needsAttention: FieldValue.delete() }).catch(() => null);
    cleared++;
  }
  return cleared;
}

