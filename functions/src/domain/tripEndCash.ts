// A cash trip is paid to the driver when it ends, so Trip End records that cash by itself and every app shows the same
// thing: Paid. It records nothing when the bill is not final or the money is not the driver's to collect. Pure rules.
import { DocumentData } from 'firebase-admin/firestore';
import { amountDueFor, summarizePayments, PaymentTxn } from './bookingFlow';

export type TripEndCashSkip =
  | 'not-completed' | 'not-cash' | 'company-pays' | 'fare-unverified' | 'fare-review' | 'extras-waiting' | 'refund' | 'already-paid' | 'nothing-due';

/** `b` is the booking as it will be once the trip has ended; `txns` are the payments already recorded on it. */
export function tripEndCash(b: DocumentData, txns: PaymentTxn[],
  // The driver confirmed at Trip End how the balance was received (Cash or UPI), whatever method the booking named.
  collected = false): { amount: number; skip: '' } | { amount: 0; skip: TripEndCashSkip } {
  const no = (skip: TripEndCashSkip) => ({ amount: 0 as const, skip });
  if (b.status !== 'Completed') return no('not-completed');
  if (!collected && b.paymentMethod !== 'Cash') return no('not-cash');
  // A business account that pays the bill settles with the office, not with the driver.
  if (b.businessAccountId && b.businessBilledTo !== 'Passenger pays') return no('company-pays');
  if (b.fareVerified !== true) return no('fare-unverified');
  if (b.fareReview?.required === true) return no('fare-review');
  // Extra usage still waiting for the office would change the bill.
  if (b.extraUsage?.status === 'submitted') return no('extras-waiting');
  if (b.refund?.status && b.refund.status !== 'Not Applicable') return no('refund');
  // Marked paid before payments were recorded one by one: there is nothing to add.
  if (!txns.length && (b.payment === 'Paid' || b.paymentStatus === 'Paid')) return no('already-paid');
  const { balanceDue } = summarizePayments(amountDueFor(b), txns, null);
  return balanceDue > 0 ? { amount: balanceDue, skip: '' } : no('nothing-due');
}
