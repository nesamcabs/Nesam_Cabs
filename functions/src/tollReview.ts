// DVF-02 (11 Dec 2026): the office approves a toll or parking receipt that is above the amount the driver may bill
// without a look (settings/operations.tollRules.reviewAbove, domain/tollEvidence.ts). Only before the trip is closed: a
// receipt held at Trip End is corrected after completion through the money-correction workflow (FIN-09), never here.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { TOLL_MAX_EACH, receiptIsForTrip } from './domain/tollEvidence';
import { requireAction, requirePermission, text } from './shared';

export const approveTripToll = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'finance');
  requireAction(admin, 'Accounts', 'approve');
  const bookingId = text(request.data?.bookingId, 128);
  const tollId = text(request.data?.tollId, 60);
  const note = text(request.data?.note, 300);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(bookingId) || !tollId) throw new HttpsError('invalid-argument', 'Choose the trip and the receipt.');
  if (note.length < 5) throw new HttpsError('invalid-argument', 'Write a short note on why the receipt is right (at least 5 characters).');
  const ref = db.doc(`bookings/${bookingId}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Trip not found.');
    const b = snap.data()!;
    if (!['Assigned', 'Ongoing'].includes(String(b.status))) {
      throw new HttpsError('failed-precondition', 'Receipts are approved here only before the trip is closed. Use a money correction for a closed trip.', { code: 'trip-closed' });
    }
    const toll = (Array.isArray(b.tolls) ? b.tolls : []).find((t: { id?: unknown }) => t?.id === tollId) as { amount?: unknown; receiptPhotoUrl?: unknown; name?: unknown } | undefined;
    if (!toll) throw new HttpsError('not-found', 'That receipt is not on this trip.');
    const amount = Number(toll.amount);
    if (!(amount > 0) || amount > TOLL_MAX_EACH) throw new HttpsError('failed-precondition', 'The amount on that receipt is not valid.');
    if (!receiptIsForTrip(toll.receiptPhotoUrl, String(b.assignedDriverId ?? ''), bookingId)) {
      throw new HttpsError('failed-precondition', 'That line has no receipt photo from this trip, so it cannot be approved.', { code: 'no-receipt' });
    }
    const approved: string[] = Array.isArray(b.tollApprovals) ? b.tollApprovals.map(String) : [];
    if (approved.includes(tollId)) return { ok: true, already: true };
    // Read in this transaction above, so the whole list is written back (no lost update).
    tx.update(ref, { tollApprovals: [...approved, tollId], updatedAt: FieldValue.serverTimestamp() });
    auditInTx(tx, {
      action: 'toll_receipt_approved', entity: 'booking', entityId: bookingId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId,
      next: { tollId, amount, name: text(toll.name, 80) }, reason: note,
    });
    return { ok: true, already: false };
  });
});
