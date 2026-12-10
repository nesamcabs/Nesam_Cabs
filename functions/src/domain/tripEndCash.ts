// A cash trip is paid to the driver when it ends, so Trip End records that cash by itself and every app shows the same
// thing: Paid. The office can switch this off (Admin → Payments). A fare flagged for the office to check is recorded too:
// the driver has already taken that money, and the flag stays on the booking. It records nothing when extra charges still
// wait for approval or the money is not the driver's to collect. Pure rules.
import { DocumentData } from 'firebase-admin/firestore';
import { amountDueFor, summarizePayments, PaymentTxn } from './bookingFlow';

export type TripEndCashSkip =
  | 'not-completed' | 'not-cash' | 'company-pays' | 'fare-unverified' | 'extras-waiting' | 'refund' | 'already-paid' | 'nothing-due' | 'switched-off';

/** `b` is the booking as it will be once the trip has ended; `txns` are the payments already recorded on it. */
export function tripEndCash(b: DocumentData, txns: PaymentTxn[],
  // The driver confirmed at Trip End how the balance was received (Cash or UPI), whatever method the booking named.
  collected = false,
  // The office's switch (settings/trip_payments); on unless turned off.
  auto = true): { amount: number; skip: '' } | { amount: 0; skip: TripEndCashSkip } {
  const no = (skip: TripEndCashSkip) => ({ amount: 0 as const, skip });
  if (b.status !== 'Completed') return no('not-completed');
  if (!collected && b.paymentMethod !== 'Cash') return no('not-cash');
  // A business account that pays the bill settles with the office, not with the driver.
  if (b.businessAccountId && b.businessBilledTo !== 'Passenger pays') return no('company-pays');
  if (b.fareVerified !== true) return no('fare-unverified');
  // Extra usage someone recorded and the office has not decided yet would change the bill. The pickup wait the server
  // measures by itself (domain/pickupWaiting.ts) is on every trip, so it never holds the cash: if the office approves a
  // charge for it later, that becomes a new balance.
  if (b.extraUsage?.status === 'submitted' && b.extraUsage.submittedRole !== 'system') return no('extras-waiting');
  if (b.refund?.status && b.refund.status !== 'Not Applicable') return no('refund');
  // Marked paid before payments were recorded one by one: there is nothing to add.
  if (!txns.length && (b.payment === 'Paid' || b.paymentStatus === 'Paid')) return no('already-paid');
  const { balanceDue } = summarizePayments(amountDueFor(b), txns, null);
  if (!(balanceDue > 0)) return no('nothing-due');
  // Asked last, so the other answers (a company bill, for one) read the same with the switch off.
  return auto ? { amount: balanceDue, skip: '' } : no('switched-off');
}
