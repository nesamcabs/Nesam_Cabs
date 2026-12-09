// Public booking number: NSM-<6 digits>, one running number for every booking (NSM-500001, NSM-500002 ...), shared by app, web
// and call-centre bookings (the source is stored separately). Bookings start at 500001 so a Booking ID never equals a Customer
// ID (customers start at 100001, see customerCodes.ts). Bookings made before this change keep their NTT-<year>-<6 digits> number.
// The counter is read and advanced inside the booking's own transaction, so concurrent creates can never receive the same number
// and a cancelled or rejected booking's number is never reused. The booking's document id stays the immutable internal identifier.
import { FieldValue, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';

export const BOOKING_COUNTER = 'counters/bookings_nsm';
/** The counter's starting value: the first booking is NSM-500001. */
export const BOOKING_FIRST = 500000;

export const formatBookingCode = (n: number): string => `NSM-${String(n).padStart(6, '0')}`;

/** Must be called before the transaction's first write (Firestore requires reads first). */
export async function nextBookingCode(tx: Transaction, _now?: Date): Promise<string> {
  const ref = db.doc(BOOKING_COUNTER);
  const snap = await tx.get(ref);
  const last = snap.exists && typeof snap.data()!.last === 'number' ? (snap.data()!.last as number) : BOOKING_FIRST;
  const next = last + 1;
  tx.set(ref, { last: next, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return formatBookingCode(next);
}
