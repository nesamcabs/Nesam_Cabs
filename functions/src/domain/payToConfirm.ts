// "Pay to confirm" a cash duty (admin Updates → Pay to Confirm, settings/updates.payToConfirm). A partner whose wallet does
// not cover NESAM's share of a cash duty may still take it, and pays the missing amount within the office's time limit;
// otherwise the duty goes back and the office's penalty is taken from the wallet. Off until the office turns it on. Pure.

import { AUTO_PUBLISH_TRIP_TYPES, autoTripTypeOf, type AutoPublishTripType } from './publishing';

export interface PayToConfirmRule {
  on: boolean;
  /** Minutes the partner has to pay after taking the duty. */
  minutes: number;
  /** Rupees taken from the wallet when the time runs out. 0: no penalty. */
  penalty: number;
  /** How many duties a partner may hold unpaid at once (taken on a short wallet). 0: no limit. */
  maxOpen: number;
  /** Services the office left out: a cash duty of these needs the wallet minimum as before. */
  skip: AutoPublishTripType[];
}

export const PAY_MINUTES = { def: 30, min: 5, max: 720 } as const;
export const PAY_PENALTY_MAX = 100000;
export const PAY_MAX_OPEN = 50;
/** Never less than this to pay, however close the pickup is. */
const LEAST_MINUTES = 5;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const within = (v: unknown, def: number, min: number, max: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : def);

export function payToConfirmOf(settings: unknown): PayToConfirmRule {
  const r = obj(obj(settings).payToConfirm);
  return {
    on: r.on === true,
    minutes: within(r.minutes, PAY_MINUTES.def, PAY_MINUTES.min, PAY_MINUTES.max),
    penalty: within(r.penalty, 0, 0, PAY_PENALTY_MAX),
    maxOpen: within(r.maxOpen, 0, 0, PAY_MAX_OPEN),
    skip: AUTO_PUBLISH_TRIP_TYPES.filter((t) => Array.isArray(r.skip) && r.skip.includes(t)),
  };
}

/** The rule is on and covers this booking's service. */
export const payToConfirmApplies = (rule: PayToConfirmRule, booking: unknown): boolean =>
  rule.on && !rule.skip.includes(autoTripTypeOf(obj(booking)));

/** The refusal when the partner already holds as many unpaid duties as the office allows; '' when another may be taken. */
export function payLimitBlocker(rule: PayToConfirmRule, unpaid: number): string {
  if (!rule.maxOpen || unpaid < rule.maxOpen) return '';
  return `You already have ${unpaid} cash ${unpaid === 1 ? 'duty' : 'duties'} waiting for payment. Pay for ${unpaid === 1 ? 'it' : 'them'} first, or recharge your wallet, to take another.`;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * NESAM's share of a cash duty: what the partner will collect from the customer, less the partner's payout. Money the
 * customer already paid to NESAM is not collected again. 0 for a duty that is not a cash duty.
 */
export function cashShareOf(booking: unknown, payout: number): number {
  const b = obj(booking);
  if (b.paymentMethod !== 'Cash' || !(payout > 0)) return 0;
  const paid = obj(b.paymentSummary);
  const withNesam = Math.max(0, num(paid.totalPaid) - num(paid.partnerCashHeld));
  return Math.max(0, Math.ceil(num(b.fare) - withNesam - payout));
}

/** What is still to be paid: the share less the wallet money not already set aside for other cash duties. */
export function shortfallOf(share: number, available: number, setAside: number): number {
  return Math.max(0, Math.ceil(share - Math.max(0, available - setAside)));
}

/** The time limit: the office's minutes, no later than the pickup, but never under five minutes. */
export function payByOf(nowMs: number, minutes: number, pickupMs: number | null): number {
  const byRule = nowMs + minutes * 60000;
  return pickupMs ? Math.min(byRule, Math.max(pickupMs, nowMs + LEAST_MINUTES * 60000)) : byRule;
}

export type PayHoldStatus = 'pending' | 'covered' | 'paid' | 'missed' | 'closed';

/** Whether a duty's share is still set aside in the partner's wallet. */
export const setsAside = (status: unknown, includePending: boolean): boolean =>
  status === 'covered' || status === 'paid' || (includePending && status === 'pending');

/**
 * What happens to money paid for a duty once the partner no longer holds it, or the trip is over:
 * `used` the trip was done; `kept` the partner failed or cancelled, so it stays in the wallet; `refund` anyone else ended it.
 */
export function paymentFate(booking: unknown, party: 'driver' | 'vendor', partyId: string, paidAtMs: number): 'open' | 'used' | 'kept' | 'refund' {
  const b = obj(booking);
  const holder = party === 'vendor' ? b.assignedVendorId : b.assignedDriverId;
  const ended = b.status === 'Cancelled' || b.status === 'Rejected';
  if (!ended && holder === partyId) return b.status === 'Completed' ? 'used' : 'open';
  const since = (v: unknown): boolean => {
    const at = (obj(v).at as { toMillis?: () => number } | undefined)?.toMillis?.();
    return at === undefined || at >= paidAtMs;
  };
  const failure = obj(b.lastFailure);
  if (failure.partyId === partyId && since(failure)) return 'kept';
  const taken = obj(b.lastUnallocation);
  if (taken.partyId === partyId && num(taken.finalPenalty) > 0 && since(taken)) return 'kept';
  return 'refund';
}
