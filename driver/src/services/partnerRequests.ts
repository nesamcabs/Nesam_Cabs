// Driver-side duty cancellation requests and assignment acknowledgement (functions/src/partnerOps.ts).
// The server quotes and records the charge; the duty stays assigned until the NESAM office decides.
import { collection, doc, onSnapshot, query, where, type Timestamp } from 'firebase/firestore';
import { db } from '../config/firebase';
import { callFunction } from './callables';
import { settleBooking } from './backend';

/** A reason the office offers partners; `penalty` off means that reason is never charged, `amount` is its own fixed charge. */
export interface CancelReason { id: string; label: string; penalty: boolean; amount?: number }
export interface CancellationPolicy { lastMinuteHours: number; lastMinuteCharge: number; graceHours: number; afterGraceCharge: number; reasons?: CancelReason[]; /** Services with no cancellation penalty. */ penaltyOff?: string[] }
export const DEFAULT_POLICY: CancellationPolicy = { lastMinuteHours: 4, lastMinuteCharge: 1000, graceHours: 4, afterGraceCharge: 500 };

export interface DriverCancellation {
  id: string;
  bookingId: string;
  bookingCode: string;
  route: string;
  status: 'Pending' | 'Approved' | 'Declined';
  reason: string;
  reasonLabel: string;
  details: string;
  quotedPenalty: number;
  finalPenalty: number | null;
  ruleLabel: string;
  adminReason: string;
  requestedAt: Date | null;
  decidedAt: Date | null;
  pickupAt: Date | null;
}

export const DEFAULT_CANCEL_REASONS: CancelReason[] = [
  { id: 'vehicle', label: 'Vehicle breakdown', penalty: true }, { id: 'health', label: 'Health issue', penalty: true },
  { id: 'emergency', label: 'Personal emergency', penalty: true }, { id: 'other', label: 'Other reason', penalty: true },
];

/**
 * settings/operations.unallocationReasons, the entries open to partners. The four built-in ones are always offered.
 * Same reading as functions/src/domain/unallocationReasons.ts.
 */
export function partnerReasonsOf(saved: unknown): CancelReason[] {
  if (!Array.isArray(saved)) return DEFAULT_CANCEL_REASONS;
  const out: CancelReason[] = [];
  for (const v of saved as Record<string, unknown>[]) {
    const id = typeof v?.id === 'string' ? v.id : '';
    const label = typeof v?.label === 'string' ? v.label.trim() : '';
    const builtIn = DEFAULT_CANCEL_REASONS.some((r) => r.id === id);
    if (id && label && (v.partner === true || builtIn) && !out.some((r) => r.id === id)) out.push({ id, label, penalty: v.penalty === true, ...(typeof v.amount === 'number' && v.amount > 0 ? { amount: v.amount } : {}) });
  }
  return [...out, ...DEFAULT_CANCEL_REASONS.filter((d) => !out.some((r) => r.id === d.id))];
}

const date = (v: unknown): Date | null => (v && typeof (v as Timestamp).toDate === 'function' ? (v as Timestamp).toDate() : null);
const s = (v: unknown) => (typeof v === 'string' ? v : '');
const hours = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 72 ? v : d);
const rupees = (v: unknown, d: number) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : d);

export function subscribeToCancellationPolicy(cb: (p: CancellationPolicy) => void) {
  return onSnapshot(doc(db, 'settings', 'operations'), (snap) => {
    const c = (snap.data()?.partnerCancellation ?? {}) as Record<string, unknown>;
    cb({ lastMinuteHours: hours(c.lastMinuteHours, 4), lastMinuteCharge: rupees(c.lastMinuteCharge, 1000), graceHours: hours(c.graceHours, 4), afterGraceCharge: rupees(c.afterGraceCharge, 500), reasons: partnerReasonsOf(snap.data()?.unallocationReasons), penaltyOff: Array.isArray(snap.data()?.unallocationPenaltyOff) ? snap.data()!.unallocationPenaltyOff : [] });
  }, () => cb(DEFAULT_POLICY));
}

export function subscribeToDriverCancellations(driverId: string, cb: (r: DriverCancellation[]) => void) {
  return onSnapshot(query(collection(db, 'partner_requests'), where('driverId', '==', driverId)), (snap) => cb(snap.docs
    .map((d) => d.data())
    .filter((x) => x.type === 'cancellation')
    .map((x) => ({
      id: s(x.id), bookingId: s(x.bookingId), bookingCode: s(x.bookingCode), route: s(x.route),
      status: (x.status === 'Approved' || x.status === 'Declined' ? x.status : 'Pending') as DriverCancellation['status'],
      reason: s(x.reason), reasonLabel: s(x.reasonLabel), details: s(x.details), quotedPenalty: typeof x.quotedPenalty === 'number' ? x.quotedPenalty : 0,
      finalPenalty: typeof x.finalPenalty === 'number' ? x.finalPenalty : null, ruleLabel: s(x.ruleLabel), adminReason: s(x.adminReason),
      requestedAt: date(x.requestedAt), decidedAt: date(x.decidedAt), pickupAt: date(x.pickupAt),
    }))
    .sort((a, b) => (b.requestedAt?.getTime() ?? 0) - (a.requestedAt?.getTime() ?? 0))), () => cb([]));
}

/** Same rule as the server: the last-minute charge takes priority over the acceptance grace period. */
export function quote(pickupAt: Date | null, acceptedAt: Date | null, p: CancellationPolicy, now = Date.now()): { amount: number; rule: string } | null {
  if (!pickupAt) return null;
  const h = 3600000;
  const accepted = Math.min(acceptedAt?.getTime() ?? now, now);
  if (now >= pickupAt.getTime() - p.lastMinuteHours * h) return { amount: p.lastMinuteCharge, rule: `Within ${p.lastMinuteHours} hours of pickup` };
  if (now <= accepted + p.graceHours * h) return { amount: 0, rule: `Within ${p.graceHours} hours of accepting` };
  return { amount: p.afterGraceCharge, rule: `More than ${p.graceHours} hours after accepting` };
}

export async function requestDutyCancellation(bookingId: string, reason: string, details: string, quotedPenalty: number) {
  await callFunction('requestDutyCancellation', { bookingId, reason, details: details.trim(), quotedPenalty }, 30000);
  settleBooking(bookingId);
}

/** Fire-and-forget: the vendor sees "Viewed" / "Acknowledged" on the duty. */
export function acknowledgeAssignment(bookingId: string, step: 'viewed' | 'acknowledged') {
  void callFunction('acknowledgeAssignment', { bookingId, step }, 15000).catch(() => undefined);
}

export interface AccountDeletionReceipt { alreadyOpen: boolean; liveBookings: number; reference: string }
/** Asks the office to erase this partner's account and personal data. Nothing is deleted automatically; the office verifies and settles first. */
export const requestAccountDeletion = (role: 'driver' | 'vendor') => callFunction<{ role: string }, AccountDeletionReceipt>('requestAccountDeletion', { role });
