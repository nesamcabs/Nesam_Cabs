// Extra money complaints. A customer who says the driver asked for extra money does it in one of two places: the rating at
// the end of the trip (reason or tag "Asked for extra money"), or cancelling a ride with "Driver asked for extra money".
// Either way one complaint is filed per booking in `extra_money_complaints/{bookingId}` (read and written only by the
// server), and the driver, their vendor and the office are told. Nothing is charged or blocked: the office decides.
// The driver and vendor are told the trip, never who complained or what they wrote.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { notify, notifyAdmins } from './notify';
import { FOLLOW_UP_STATUSES } from './domain/ratingPolicy';
import { requireAction, requirePermission, text } from './shared';

export const EXTRA_MONEY_COMPLAINTS = 'extra_money_complaints';
const RATING_WORDS = 'Asked for extra money';
const CANCEL_WORDS = 'Driver asked for extra money';
const ID = /^[A-Za-z0-9_-]{1,128}$/;

export const ratingSaysExtraMoney = (b: DocumentData): boolean =>
  b.ratingReason === RATING_WORDS || (Array.isArray(b.ratingTags) && b.ratingTags.includes(RATING_WORDS));

export const cancelSaysExtraMoney = (b: DocumentData): boolean =>
  b.status === 'Cancelled' && b.cancelledBy === 'customer' && text(b.cancelReason, 200).startsWith(CANCEL_WORDS);

/**
 * Files the booking's complaint if the customer made one. Safe to run again and again: the record is created once, and each
 * notice is sent once. Returns true when the booking has a complaint.
 */
export async function fileExtraMoneyComplaint(bookingId: string): Promise<boolean> {
  const b = (await db.doc(`bookings/${bookingId}`).get()).data();
  if (!b) return false;
  const source = cancelSaysExtraMoney(b) ? 'cancellation' : b.status === 'Completed' && ratingSaysExtraMoney(b) ? 'rating' : null;
  const driverId = text(b.assignedDriverId, 128);
  let vendorId = text(b.assignedVendorId, 128);
  if (!source || (!driverId && !vendorId)) return false;
  const driver = driverId ? (await db.doc(`drivers/${driverId}`).get()).data() : undefined;
  vendorId ||= text(driver?.vendorId, 128);
  const code = text(b.bookingId) || bookingId;
  const driverName = text(b.assignedDriverName || b.driver || driver?.name, 80);

  const ref = db.doc(`${EXTRA_MONEY_COMPLAINTS}/${bookingId}`);
  await db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return;
    tx.create(ref, {
      bookingId, bookingCode: code, source, driverId, driverName, vendorId,
      vendorName: text(b.assignedVendorName || driver?.vendorName, 120),
      customerId: text(b.customerId, 128), customerName: text(b.customer, 80),
      detail: source === 'rating' ? text(b.ratingFeedback || b.reviewComment, 600) : text(b.cancelReason, 200),
      status: 'New', note: '', createdAt: Timestamp.now(),
    });
  });

  const about = { category: 'trips' as const, severity: 'critical' as const, sound: 'general' as const, bookingId, bookingCode: code, push: true };
  const sends: Promise<unknown>[] = [
    notifyAdmins({ ...about, title: `Extra money complaint · ${code}`, message: `A customer says ${driverName || 'the driver'} asked for extra money. Open Driver ratings → Extra money.`, dedupeKey: `extra-money:${bookingId}:admin` }),
  ];
  if (driverId) {
    sends.push(notify({ ...about, recipientType: 'driver', recipientId: driverId, title: 'Complaint: extra money', message: `A customer reported that extra money was asked on trip ${code}. The NESAM office will check it. Do not collect anything outside the booking.`, dedupeKey: `extra-money:${bookingId}:driver` }));
  }
  if (vendorId) {
    sends.push(notify({ ...about, recipientType: 'vendor', recipientId: vendorId, title: 'Complaint: extra money', message: `A customer reported that ${driverName || 'your driver'} asked for extra money on trip ${code}. The NESAM office will check it.`, dedupeKey: `extra-money:${bookingId}:vendor` }));
  }
  await Promise.all(sends.map((p) => p.catch((err) => console.warn('extra money notice failed', bookingId, err))));
  return true;
}

/** Complaints against a driver or partner since `sinceMs` that the office has not dismissed (shown with the NESAM Star). */
export async function extraMoneyCount(field: 'driverId' | 'vendorId', id: string, sinceMs: number): Promise<number> {
  const snap = await db.collection(EXTRA_MONEY_COMPLAINTS).where(field, '==', id).limit(500).get();
  return snap.docs.map((d) => d.data()).filter((c) => c.status !== 'Dismissed' && (c.createdAt?.toMillis?.() ?? 0) >= sinceMs).length;
}

// ── Office: Driver ratings → Extra money ──────────────────────────────────

export const listExtraMoneyComplaints = onCall(async (request) => {
  await requirePermission(request.auth, 'engagement');
  const snap = await db.collection(EXTRA_MONEY_COMPLAINTS).orderBy('createdAt', 'desc').limit(200).get();
  return {
    complaints: snap.docs.map((d) => {
      const c = d.data();
      return {
        id: d.id, bookingCode: text(c.bookingCode), source: text(c.source), driverName: text(c.driverName), vendorName: text(c.vendorName),
        customerName: text(c.customerName), detail: text(c.detail, 600), status: text(c.status), note: text(c.note, 500), createdAtMs: c.createdAt?.toMillis?.() ?? null,
      };
    }),
  };
});

export const reviewExtraMoneyComplaint = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'engagement');
  requireAction(admin, 'Support', 'edit');
  const id = text(request.data?.complaintId, 128);
  if (!ID.test(id)) throw new HttpsError('invalid-argument', 'Invalid complaint.');
  const status = text(request.data?.status, 20);
  if (!(FOLLOW_UP_STATUSES as readonly string[]).includes(status)) throw new HttpsError('invalid-argument', 'Choose a follow-up status.');
  const note = text(request.data?.note, 500);
  if ((status === 'Resolved' || status === 'Dismissed') && note.length < 3) throw new HttpsError('invalid-argument', 'Add a short note saying what was done.');
  const ref = db.doc(`${EXTRA_MONEY_COMPLAINTS}/${id}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const c = snap.data();
    if (!snap.exists || !c) throw new HttpsError('not-found', 'This complaint does not exist.');
    tx.update(ref, { status, note: note || c.note || '', handledBy: admin.uid, handledByName: admin.name, handledAt: FieldValue.serverTimestamp() });
    auditInTx(tx, {
      action: 'extra_money_complaint_follow_up', entity: 'extra_money_complaint', entityId: id, performedBy: admin.uid, performedByName: admin.name, role: 'admin',
      previous: { status: c.status }, next: { status }, reason: note, bookingId: text(c.bookingId) || undefined, meta: { driverId: text(c.driverId), vendorId: text(c.vendorId) },
    });
  });
  return { ok: true };
});
