// Why an assigned duty is taken back, and whether that reason is charged (settings/operations.unallocationReasons, set on the
// admin "Rules & penalties" page). The office picks one when it removes or moves a duty; a partner picks one when asking to
// cancel. The reason decides WHETHER there is a charge; its own amount when the office set one, else the cancellation fee
// schedule (partnerCancellation).
// Mirrored in admin domain/unallocationReasons.ts, driver services/partnerRequests.ts and vendor services/partnerOps.ts.

import { AUTO_PUBLISH_TRIP_TYPES, AutoPublishTripType, autoTripTypeOf } from './publishing';

export interface UnallocationReason {
  id: string;
  label: string;
  /** Charged: `amount`, or the cancellation fee schedule when none is set. Off: never charged. */
  penalty: boolean;
  /** Fixed charge in whole rupees for this reason; absent: the fee schedule decides. Kept while penalty is off. */
  amount?: number;
  /** Listed for the office when it removes or reassigns a duty. */
  office: boolean;
  /** Listed for a driver / Nesam partner asking to cancel. */
  partner: boolean;
}

/**
 * Services where taking a duty back is never charged, whatever the reason (settings/operations.unallocationPenaltyOff):
 * one choice for the whole list. Only the switched-off ones are stored, so nothing saved means every service is charged.
 */
export const penaltyOffOf = (settings: Record<string, unknown> | null | undefined): AutoPublishTripType[] => {
  const off = settings?.unallocationPenaltyOff;
  return AUTO_PUBLISH_TRIP_TYPES.filter((t) => Array.isArray(off) && off.includes(t));
};

/** Whether this booking's own service is one of them. */
export const penaltyOffFor = (settings: Record<string, unknown> | null | undefined, booking: Record<string, any>): boolean =>
  penaltyOffOf(settings).includes(autoTripTypeOf(booking));

/** The keys installed partner apps send. They stay in the list and stay open to partners. */
export const BUILT_IN_REASONS = ['vehicle', 'health', 'emergency', 'other'];
export const MAX_REASONS = 20;
export const MIN_LABEL = 5;
export const MAX_LABEL = 60;
export const MAX_AMOUNT = 100000;

/** A usable fixed charge, else undefined. */
export const amountOf = (v: unknown): number | undefined => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= MAX_AMOUNT ? v : undefined);

const reason = (id: string, label: string, penalty: boolean, office: boolean, partner: boolean): UnallocationReason => ({ id, label, penalty, office, partner });

export const DEFAULT_REASONS: UnallocationReason[] = [
  reason('vehicle', 'Vehicle breakdown', true, true, true),
  reason('health', 'Health issue', true, true, true),
  reason('emergency', 'Personal emergency', true, true, true),
  reason('not_reachable', 'Partner not reachable', true, true, false),
  reason('customer_change', 'Customer changed the plan', false, true, false),
  reason('office_correction', 'Office correction', false, true, false),
  reason('other', 'Other reason', true, true, true),
];

/** The saved list, cleaned; the defaults until the office saves one. */
export function reasonsOf(settings: Record<string, unknown> | null | undefined): UnallocationReason[] {
  const saved = settings?.unallocationReasons;
  if (!Array.isArray(saved)) return DEFAULT_REASONS.map((r) => ({ ...r }));
  const out: UnallocationReason[] = [];
  for (const x of saved.slice(0, MAX_REASONS)) {
    const v = (x ?? {}) as Record<string, unknown>;
    const id = typeof v.id === 'string' && /^[a-z0-9_]{2,40}$/.test(v.id) ? v.id : '';
    const label = typeof v.label === 'string' ? v.label.trim().slice(0, MAX_LABEL) : '';
    if (!id || !label || out.some((r) => r.id === id)) continue;
    const amount = amountOf(v.amount);
    out.push({ ...reason(id, label, v.penalty === true, v.office === true, v.partner === true || BUILT_IN_REASONS.includes(id)), ...(amount ? { amount } : {}) });
  }
  for (const d of DEFAULT_REASONS) if (BUILT_IN_REASONS.includes(d.id) && !out.some((r) => r.id === d.id)) out.push({ ...d });
  return out;
}
