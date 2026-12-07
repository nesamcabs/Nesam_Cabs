// Taking an assigned duty back from whoever holds it (admin "Remove assignment" / "Reassign"): the office picks a reason; when
// that reason is charged (its own amount, else the cancellation fee schedule), the office confirms the charge or waives it.
//   previewUnallocation        what this reason would charge right now
//   saveUnallocationReasons    the reason list (admin Rules & penalties)
// assignDriver (bookingOps.ts) calls planUnallocation / writeUnallocation inside its own transaction.
// A fleet driver's duty is charged to the Nesam partner, never to the driver.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Timestamp, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { bookingRulesOf, commitmentOf, rulesFor } from './domain/bookingRules';
import { pickupInstant } from './domain/time';
import { BUILT_IN_REASONS, MAX_AMOUNT, MAX_LABEL, MAX_REASONS, MIN_LABEL, UnallocationReason, amountOf, penaltyOffFor, penaltyOffOf, reasonsOf } from './domain/unallocationReasons';
import { walletId } from './ledger';
import { acceptedAtOf, cancellationPolicyOf, cancellationQuote } from './partnerOps';
import { requireAction, requirePermission, text } from './shared';

export interface Holder { type: 'driver' | 'vendor'; id: string; name: string }

/** Who answers for this duty now: the Nesam partner when there is one (including for its drivers), else the driver. */
export async function holderOfDuty(tx: Transaction, b: DocumentData): Promise<Holder | null> {
  const vendorId = text(b.assignedVendorId);
  if (vendorId) return { type: 'vendor', id: vendorId, name: text(b.assignedVendorName, 120) };
  const driverId = text(b.assignedDriverId);
  if (!driverId) return null;
  const d = (await tx.get(db.doc(`drivers/${driverId}`))).data();
  const fleet = text(d?.vendorId);
  if (!fleet) return { type: 'driver', id: driverId, name: text(b.assignedDriverName || b.driver, 120) };
  const v = (await tx.get(db.doc(`vendors/${fleet}`))).data();
  return { type: 'vendor', id: fleet, name: text(v?.companyName || v?.name, 120) };
}

/** The charge for taking the duty back now: the same terms and windows as the partner's own cancellation request. */
function quoteFor(b: DocumentData, ops: DocumentData | undefined, holder: Holder, reason: UnallocationReason, now: number): { amount: number; ruleLabel: string } {
  if (!reason.penalty) return { amount: 0, ruleLabel: 'No charge for this reason' };
  if (penaltyOffFor(ops, b)) return { amount: 0, ruleLabel: 'No charge for this service' };
  const rules = rulesFor(bookingRulesOf(ops), b);
  const commitment = commitmentOf(b);
  const mine = commitment && commitment.party === holder.type && commitment.partyId === holder.id ? commitment : null;
  const on = mine ? mine.terms.cancellationCharges : rules.penalties[holder.type === 'vendor' ? 'vendorCancellation' : 'driverCancellation'].enabled;
  if (!on) return { amount: 0, ruleLabel: 'Cancellation charges are off' };
  // The reason's own amount, whenever the duty is taken back: the time windows of the schedule do not apply to it.
  if (reason.amount) return { amount: reason.amount, ruleLabel: 'Set for this reason' };
  const pickupAt = pickupInstant(b)?.getTime();
  if (!pickupAt) return { amount: 0, ruleLabel: 'No pickup time on this duty' };
  const q = cancellationQuote(pickupAt, Math.min(acceptedAtOf(b, holder.type) ?? now, now), now, mine?.terms.cancellationPolicy ?? cancellationPolicyOf(ops));
  return { amount: q.amount, ruleLabel: q.ruleLabel };
}

function officeReason(ops: DocumentData | undefined, id: string): UnallocationReason {
  const reason = reasonsOf(ops).find((r) => r.id === id && r.office);
  if (!reason) throw new HttpsError('invalid-argument', 'Select the reason for taking this duty back.');
  return reason;
}

export interface UnallocationPlan {
  holder: Holder;
  reason: UnallocationReason;
  quoted: number;
  charged: number;
  ruleLabel: string;
  waiverNote: string;
}

/**
 * Checks the office's reason and its apply / waive choice. Reads only. Null when the caller sent no reason (an admin build
 * from before reasons): nothing is charged, as before.
 */
export function planUnallocation(b: DocumentData, ops: DocumentData | undefined, holder: Holder, input: DocumentData, now = Date.now()): UnallocationPlan | null {
  const reasonId = text(input.reasonId, 40);
  if (!reasonId) return null;
  const reason = officeReason(ops, reasonId);
  const q = quoteFor(b, ops, holder, reason, now);
  const waiverNote = text(input.waiverNote, 200);
  let charged = 0;
  if (q.amount > 0) {
    // The amount the office saw must be the one recorded.
    if (input.quotedPenalty !== q.amount) {
      throw new HttpsError('failed-precondition', 'The charge changed. Check the new amount, then save again.', { code: 'quote-changed', amount: q.amount, ruleLabel: q.ruleLabel });
    }
    if (input.penalty !== 'apply' && input.penalty !== 'waive') throw new HttpsError('invalid-argument', 'Choose whether to apply or waive the charge.');
    if (input.penalty === 'waive' && waiverNote.length < 5) throw new HttpsError('invalid-argument', 'Say why the charge is waived (at least 5 characters).');
    if (input.penalty === 'apply') charged = q.amount;
  }
  return { holder, reason, quoted: q.amount, charged, ruleLabel: q.ruleLabel, waiverNote: charged ? '' : waiverNote };
}

/** Writes the charge (penalty and wallet debit) when there is one. Returns the booking fields to write with the release. */
export function writeUnallocation(tx: Transaction, plan: UnallocationPlan, c: {
  bookingId: string; bookingCode: string; b: DocumentData; actor: { uid: string; name: string }; detail: string;
}): Record<string, unknown> {
  const { holder, reason, quoted, charged, ruleLabel, waiverNote } = plan;
  const stamp = FieldValue.serverTimestamp();
  const record = { reasonId: reason.id, label: reason.label, party: holder.type, partyId: holder.id, partyName: holder.name, quotedPenalty: quoted, finalPenalty: charged, ruleLabel, waiverNote, by: c.actor.uid, byName: c.actor.name, at: Timestamp.now() };
  const fields: Record<string, unknown> = { lastUnallocation: record, unallocations: FieldValue.arrayUnion(record) };
  auditInTx(tx, { action: 'duty_unallocated', entity: 'booking', entityId: c.bookingId, performedBy: c.actor.uid, performedByName: c.actor.name, role: 'admin', bookingId: c.bookingId, previous: { party: holder.type, partyId: holder.id, partyName: holder.name }, next: { reason: reason.id, quotedPenalty: quoted, finalPenalty: charged, waiverNote }, reason: c.detail });
  if (!charged) return fields;
  const ref = db.doc(`penalties/unalloc_${c.bookingId}_${(Number(c.b.assignmentChanges) || 0) + 1}`);
  const why = `${reason.label} — ${ruleLabel}. ${c.detail}`.slice(0, 500);
  tx.create(ref, {
    id: ref.id, entityType: holder.type === 'vendor' ? 'Vendor' : 'Driver', entityId: holder.id, entityName: holder.name,
    driverId: holder.type === 'driver' ? holder.id : '', vendorId: holder.type === 'vendor' ? holder.id : '',
    dutyDriverId: holder.type === 'vendor' ? String(c.b.assignedDriverId ?? '') : '',
    category: 'Accepted duty not fulfilled', reason: why, description: c.detail, notes: c.detail,
    amount: charged, customerCompensation: 0, bookingDocumentId: c.bookingId, bookingCode: c.bookingCode, incidentDate: new Date().toISOString().slice(0, 10),
    // Confirmed by the office when it took the duty back: recorded as an approved debit, like an approved cancellation charge.
    status: 'Deducted', requiresAcknowledgement: false, acknowledged: false,
    liableParty: { type: holder.type, id: holder.id, name: holder.name }, incidentId: ref.id, failure: 'office_unallocated', appliedAt: stamp,
    issuedBy: c.actor.uid, issuedByName: c.actor.name, issuedAt: stamp, createdBy: c.actor.uid, createdAt: stamp, updatedAt: stamp,
    deductedAt: stamp, deductedBy: c.actor.uid, ledgerEntryId: `penalty_${ref.id}`,
    history: [{ status: 'Deducted', by: c.actor.uid, byName: c.actor.name, at: Timestamp.now(), note: 'Duty taken back by the office' }],
  });
  tx.set(db.doc(`wallet_ledger/penalty_${ref.id}`), {
    schema: 2, actorType: holder.type, actorId: holder.id, walletId: walletId(holder.type, holder.id), [holder.type === 'vendor' ? 'vendorId' : 'driverId']: holder.id,
    type: 'penalty_deduction', direction: 'debit', netAmount: charged, grossAmount: charged, commissionAmount: 0, status: 'completed',
    bookingId: c.bookingId, bookingCode: c.bookingCode, payoutRequestId: '', penaltyId: ref.id, source: 'cancellation', createdAt: stamp, finalizedAt: stamp,
  });
  return { ...fields, penaltyApplied: { penaltyId: ref.id, amount: charged, party: holder.type, partyId: holder.id, partyName: holder.name, failure: 'office_unallocated', at: Timestamp.now() } };
}

/** What taking this duty back for this reason would charge, shown to the office before it saves. */
export const previewUnallocation = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireAction(admin, 'Bookings', 'edit');
  const bookingId = text(request.data?.bookingId, 128);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(bookingId)) throw new HttpsError('invalid-argument', 'Invalid booking.');
  return db.runTransaction(async (tx) => {
    const [snap, ops] = await Promise.all([tx.get(db.doc(`bookings/${bookingId}`)), tx.get(db.doc('settings/operations'))]);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const b = snap.data()!;
    const reason = officeReason(ops.data(), text(request.data?.reasonId, 40));
    const holder = await holderOfDuty(tx, b);
    if (!holder) throw new HttpsError('failed-precondition', 'This duty is not assigned to anyone.');
    const q = quoteFor(b, ops.data(), holder, reason, Date.now());
    return { party: holder.type, partyName: holder.name, amount: q.amount, ruleLabel: q.ruleLabel };
  });
});

export const saveUnallocationReasons = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'pricing');
  requireAction(actor, 'Settings', 'edit');
  const bad = (m: string): never => { throw new HttpsError('invalid-argument', m); };
  const input = request.data?.reasons;
  if (!Array.isArray(input) || !input.length || input.length > MAX_REASONS) bad(`Keep between 1 and ${MAX_REASONS} reasons.`);
  const seen = new Set<string>();
  const names = new Set<string>();
  const reasons: UnallocationReason[] = (input as DocumentData[]).map((r) => {
    const id = typeof r?.id === 'string' && /^[a-z0-9_]{2,40}$/.test(r.id) ? r.id : bad('A reason is not valid. Reload and try again.');
    const label = text(r.label, MAX_LABEL);
    if (label.length < MIN_LABEL) bad(`Each reason needs at least ${MIN_LABEL} characters.`);
    if (seen.has(id) || names.has(label.toLowerCase())) bad(`“${label}” is listed twice.`);
    seen.add(id);
    names.add(label.toLowerCase());
    const builtIn = BUILT_IN_REASONS.includes(id);
    const amount = amountOf(r.amount);
    if (r.amount !== undefined && r.amount !== null && r.amount !== 0 && !amount) bad(`“${label}”: the penalty must be whole rupees up to ${MAX_AMOUNT}.`);
    const out: UnallocationReason = { id, label, penalty: r.penalty === true, office: r.office === true, partner: builtIn || r.partner === true, ...(amount ? { amount } : {}) };
    if (!out.office && !out.partner) bad(`Show “${label}” to the office or to partners.`);
    return out;
  });
  if (BUILT_IN_REASONS.some((id) => !seen.has(id))) bad('The built-in partner reasons cannot be removed.');
  if (!reasons.some((r) => r.office)) bad('Keep at least one reason for the office.');
  // The services with no penalty. Not sent (an older admin build): the saved choice stays.
  const sent = request.data?.penaltyOff;
  if (sent !== undefined && (!Array.isArray(sent) || penaltyOffOf({ unallocationPenaltyOff: sent }).length !== sent.length)) bad('A service is not valid. Reload and try again.');
  const penaltyOff = sent === undefined ? undefined : penaltyOffOf({ unallocationPenaltyOff: sent });
  const ref = db.doc('settings/operations');
  await db.runTransaction(async (tx) => {
    const saved = (await tx.get(ref)).data();
    const before = reasonsOf(saved);
    // mergeFields: the lists are replaced whole, nothing else in the document is touched.
    const off = penaltyOff ? { unallocationPenaltyOff: penaltyOff } : {};
    tx.set(ref, { unallocationReasons: reasons, ...off, updatedAt: FieldValue.serverTimestamp() }, { mergeFields: ['unallocationReasons', ...Object.keys(off), 'updatedAt'] });
    auditInTx(tx, { action: 'unallocation_reasons_saved', entity: 'settings', entityId: 'operations.unallocationReasons', performedBy: actor.uid, performedByName: actor.name, role: 'admin', previous: { reasons: before, penaltyOff: penaltyOffOf(saved) }, next: { reasons, penaltyOff: penaltyOff ?? penaltyOffOf(saved) }, reason: 'Duty removal reasons changed' });
  });
  return { ok: true };
});
