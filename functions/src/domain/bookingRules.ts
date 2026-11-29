// Booking Rules & Penalties (Admin → Service & Fare Settings → Booking rules & penalties), as pure rules.
//
// The office edits these in settings/operations.bookingRules (saved by bookingRulesConfig.ts). The server reads them for every
// decision below; the admin panel keeps an identical copy (admin/src/domain/bookingRules.ts) so its tabs, counts and Needs
// Attention list agree with what the server will do. Keep the two files the same.
//
// Lifecycle, in the stored statuses:
//   New Bookings  Pending
//   To Publish    Approved, no partner, not published
//   Published     Approved, no partner, open on the marketplace
//   Assign Pending  Confirmed: a vendor holds it, driver + vehicle still to come
//   Assigned      Assigned: driver + vehicle set
//   On Trip       Ongoing
//   Completed / Cancelled / Rejected
//
// A booking nobody holds expires at its claim cutoff: pickup + the grace period (30 minutes by default). The cutoff is frozen on
// the booking when it is published, so a later settings change never moves a cutoff partners were already shown. A partner
// commitment (a confirmed accept, an award or an office assignment) freezes the penalty amounts and waits that applied then.
import { tripSubStatusOf } from './bookingFlow';
import { AutoPublishRule, autoPublishRuleOf } from './publishing';

export const DEFAULT_GRACE_MINUTES = 30;
export const MAX_GRACE_MINUTES = 720;
export const MAX_WAIT_MINUTES = 240;
export const MAX_RULE_PENALTY = 100000;
export const DEFAULT_ASSIGN_WINDOW_HOURS = 2;
export const DEFAULT_ASSIGN_BEFORE_PICKUP_HOURS = 1;

export const PENALTY_KEYS = ['vendorAssignmentMissed', 'vendorCancellation', 'driverCancellation', 'driverNoShow'] as const;
export type PenaltyKey = (typeof PENALTY_KEYS)[number];
/** A fixed-amount rule. `amount` is whole rupees, null until the office saves one (the rule then stays off). */
export interface PenaltyRule { enabled: boolean; amount: number | null }

export interface BookingRules {
  autoApprove: boolean;
  /** Auto Publish: separate from Auto Approve, off until the office switches it on. */
  autoPublish: AutoPublishRule;
  autoCancelUnclaimed: boolean;
  graceMinutes: number;
  republishOnFailure: boolean;
  /** The existing vendorAssignmentWindowHours / vendorAssignBeforePickupHours. `configured` is false while neither was ever saved. */
  vendorAssignment: { configured: boolean; windowHours: number; beforePickupHours: number };
  /** Minutes after pickup a driver who has not reached the pickup counts as a no-show; null = not configured. */
  driverNoShowWaitMinutes: number | null;
  /** Minutes after the driver reached the pickup (never before the pickup time) a customer who has not boarded counts as a no-show; null = not configured. */
  customerNoShowWaitMinutes: number | null;
  /**
   * Vendor Assignment Missed and Driver No-Show are fixed amounts. Vendor / Driver Cancellation switch the existing partner
   * cancellation charges (settings/operations.partnerCancellation) on or off for that party; their amount is not used.
   */
  penalties: Record<PenaltyKey, PenaltyRule>;
  version: number;
}

type Doc = Record<string, any>;

/** Milliseconds of a Firestore Timestamp, Date, ISO string, epoch number or {seconds}; null when absent or invalid. */
export function millisOf(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const t = v as { toMillis?: () => number; toDate?: () => Date; seconds?: number; _seconds?: number };
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.toDate === 'function') return t.toDate().getTime();
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.getTime() : null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') { const n = Date.parse(v); return Number.isFinite(n) ? n : null; }
  const sec = t.seconds ?? t._seconds;
  return typeof sec === 'number' ? sec * 1000 : null;
}

/** The booked pickup instant (pickupAt, else scheduledAt); null when the booking has none. */
export const pickupMsOf = (b: Doc): number | null => millisOf(b.pickupAt) ?? millisOf(b.scheduledAt);

const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const wholeMinutes = (v: unknown, min: number, max: number): number | null => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : null);
const hoursOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 72 ? v : null);
const rupees = (v: unknown): number | null => (Number.isSafeInteger(v) && (v as number) > 0 && (v as number) <= MAX_RULE_PENALTY ? (v as number) : null);

/** settings/operations → the rules in force, with the defaults for anything never saved. */
export function bookingRulesOf(ops: Doc | null | undefined): BookingRules {
  const o = ops ?? {};
  const r = (o.bookingRules && typeof o.bookingRules === 'object' ? o.bookingRules : {}) as Doc;
  const p = (r.penalties && typeof r.penalties === 'object' ? r.penalties : {}) as Doc;
  const windowHours = hoursOf(o.vendorAssignmentWindowHours);
  const beforeHours = hoursOf(o.vendorAssignBeforePickupHours);
  const fixed = (v: Doc | undefined): PenaltyRule => {
    const amount = rupees(v?.amount);
    // An unpriced rule stays off: a rule is only on once the office has saved an amount for it.
    return { enabled: v?.enabled === true && amount !== null, amount };
  };
  // Cancellation charges already exist (partnerCancellation): on unless the office switches them off for that party.
  const charge = (v: Doc | undefined): PenaltyRule => ({ enabled: v?.enabled !== false, amount: null });
  return {
    autoApprove: bool(r.autoApprove, false),
    autoPublish: autoPublishRuleOf(r.autoPublish),
    autoCancelUnclaimed: bool(r.autoCancelUnclaimed, true),
    graceMinutes: wholeMinutes(r.graceMinutes, 0, MAX_GRACE_MINUTES) ?? DEFAULT_GRACE_MINUTES,
    republishOnFailure: bool(r.republishOnFailure, true),
    vendorAssignment: {
      configured: windowHours !== null || beforeHours !== null,
      windowHours: windowHours ?? DEFAULT_ASSIGN_WINDOW_HOURS,
      beforePickupHours: beforeHours ?? DEFAULT_ASSIGN_BEFORE_PICKUP_HOURS,
    },
    driverNoShowWaitMinutes: wholeMinutes(r.driverNoShowWaitMinutes, 1, MAX_WAIT_MINUTES),
    customerNoShowWaitMinutes: wholeMinutes(r.customerNoShowWaitMinutes, 1, MAX_WAIT_MINUTES),
    penalties: {
      vendorAssignmentMissed: fixed(p.vendorAssignmentMissed),
      vendorCancellation: charge(p.vendorCancellation),
      driverCancellation: charge(p.driverCancellation),
      driverNoShow: fixed(p.driverNoShow),
    },
    version: Number.isInteger(r.version) ? r.version : 0,
  };
}

// ── Claim cutoff ────────────────────────────────────────────────────────────

/** When nobody may take the booking any more: the cutoff frozen at publication, else pickup + grace. Null without a pickup time. */
export function claimCutoffMs(b: Doc, rules: BookingRules): number | null {
  const frozen = millisOf(b.claimCutoffAt);
  if (frozen !== null) return frozen;
  const at = pickupMsOf(b);
  return at === null ? null : at + rules.graceMinutes * 60000;
}

export const cutoffPassed = (b: Doc, rules: BookingRules, nowMs: number): boolean => {
  const c = claimCutoffMs(b, rules);
  return c !== null && nowMs >= c;
};

/** Why an approve / publish / accept / assignment of an unclaimed booking is refused now, or '' when it is allowed. */
export function cutoffBlocker(b: Doc, rules: BookingRules, nowMs: number, action: 'approve' | 'publish' | 'accept' | 'assign'): string {
  if (!cutoffPassed(b, rules, nowMs)) return '';
  const what = action === 'approve' ? 'approved' : action === 'publish' ? 'published' : action === 'accept' ? 'accepted' : 'assigned';
  return `The claim cutoff (${rules.graceMinutes} minutes after pickup) has passed, so this booking can no longer be ${what}.`;
}

// ── Partner commitment ──────────────────────────────────────────────────────

export type CommitmentSource = 'accepted' | 'bid' | 'office';
export interface CommitmentTerms {
  /** Frozen fixed penalties, whole rupees; 0 = none. */
  assignmentMissedPenalty: number;
  noShowPenalty: number;
  /** Whether the partner cancellation charges apply to this partner, and the policy they were shown. */
  cancellationCharges: boolean;
  cancellationPolicy: { lastMinuteHours: number; lastMinuteCharge: number; graceHours: number; afterGraceCharge: number } | null;
  vendorDeadlineConfigured: boolean;
  driverNoShowWaitMinutes: number | null;
  customerNoShowWaitMinutes: number | null;
}
export interface PartnerCommitment {
  id: string;
  party: 'vendor' | 'driver';
  partyId: string;
  partyName: string;
  source: CommitmentSource;
  atMs: number;
  terms: CommitmentTerms;
}

/**
 * The commitment a confirmed driver acceptance, vendor acceptance or award (or an office assignment) creates. A bid alone creates
 * none. An office assignment is not something the partner agreed to, so it carries no automatic penalty.
 */
export function commitmentFor(party: 'vendor' | 'driver', partyId: string, partyName: string, source: CommitmentSource, rules: BookingRules,
  cancellationPolicy: CommitmentTerms['cancellationPolicy'], nowMs: number): PartnerCommitment {
  const auto = source !== 'office';
  const amount = (k: PenaltyKey) => (auto && rules.penalties[k].enabled ? rules.penalties[k].amount ?? 0 : 0);
  return {
    id: `${party}_${partyId}_${nowMs}`.slice(0, 120), party, partyId, partyName, source, atMs: nowMs,
    terms: {
      assignmentMissedPenalty: party === 'vendor' ? amount('vendorAssignmentMissed') : 0,
      noShowPenalty: party === 'driver' ? amount('driverNoShow') : 0,
      cancellationCharges: rules.penalties[party === 'vendor' ? 'vendorCancellation' : 'driverCancellation'].enabled,
      cancellationPolicy,
      vendorDeadlineConfigured: rules.vendorAssignment.configured,
      driverNoShowWaitMinutes: rules.driverNoShowWaitMinutes,
      customerNoShowWaitMinutes: rules.customerNoShowWaitMinutes,
    },
  };
}

export const commitmentOf = (b: Doc): PartnerCommitment | null => {
  const c = b.partnerCommitment;
  return c && typeof c === 'object' && typeof c.id === 'string' && (c.party === 'vendor' || c.party === 'driver') && c.terms ? (c as PartnerCommitment) : null;
};

// ── What has to happen to an accepted / assigned booking ────────────────────

export type FailureKind = 'vendor_assignment_missed' | 'driver_no_show' | 'partner_cancelled';
export const FAILURE_LABEL: Record<FailureKind, string> = {
  vendor_assignment_missed: 'Vendor Missed Assignment Deadline',
  driver_no_show: 'Driver No-Show',
  partner_cancelled: 'Partner Cancelled',
};

export type AttentionReason =
  | 'past_cutoff' | 'no_pickup_time' | 'assignment_overdue' | 'not_started' | 'driver_no_show_review' | 'customer_wait_unconfigured'
  | 'cancellation_request' | 'reassign' | 'no_commitment' | 'liability_unclear' | 'unclaimed_past_cutoff' | 'auto_processing';
export const ATTENTION_LABEL: Record<AttentionReason, string> = {
  past_cutoff: 'Claim cutoff passed with no partner',
  unclaimed_past_cutoff: 'Claim cutoff passed (auto-cancel is off)',
  no_pickup_time: 'No valid pickup time',
  assignment_overdue: 'Vendor assignment overdue (deadline not configured)',
  not_started: 'Pickup passed, trip not started',
  driver_no_show_review: 'Possible driver no-show: decide who is liable',
  customer_wait_unconfigured: 'Driver at pickup, customer not boarded',
  cancellation_request: 'Partner cancellation request pending',
  reassign: 'Partner failed: reassign',
  no_commitment: 'Overdue with no recorded commitment',
  liability_unclear: 'Responsibility unclear: review',
  auto_processing: 'Deadline passed: the server is closing it out',
};

export type LifecycleAction =
  | { kind: 'failure'; failure: FailureKind; commitment: PartnerCommitment; penalty: number }
  | { kind: 'customer_no_show' }
  | { kind: 'attention'; reason: AttentionReason }
  | null;

const ACCEPTED = ['Confirmed', 'Assigned'];

/**
 * What the lifecycle job must do with an accepted or assigned booking now, from its own deadlines and trip state. A failure is
 * returned only with a recorded commitment that names the liable party; everything uncertain is Needs Attention.
 */
export function lifecycleActionOf(b: Doc, rules: BookingRules, nowMs: number): LifecycleAction {
  if (!ACCEPTED.includes(String(b.status))) return null;
  const pickup = pickupMsOf(b);
  if (pickup === null) return { kind: 'attention', reason: 'no_pickup_time' };
  const c = commitmentOf(b);
  const terms = c?.terms;
  const grace = rules.graceMinutes * 60000;
  if (b.cancellationRequest?.status === 'Pending' && nowMs >= pickup) return { kind: 'attention', reason: 'cancellation_request' };
  const step = tripSubStatusOf(b);
  if (step === 'Trip Started' || step === 'Trip Ended') return null;

  // A vendor holds it and has not named the driver and vehicle.
  if (b.assignedVendorId && !b.assignedDriverId) {
    const by = millisOf(b.assignBy);
    if (by !== null && nowMs >= by) {
      const configured = terms ? terms.vendorDeadlineConfigured : rules.vendorAssignment.configured;
      if (!configured) return { kind: 'attention', reason: 'assignment_overdue' };
      if (!c || c.party !== 'vendor' || c.partyId !== b.assignedVendorId) return { kind: 'attention', reason: 'no_commitment' };
      return { kind: 'failure', failure: 'vendor_assignment_missed', commitment: c, penalty: terms!.assignmentMissedPenalty };
    }
    return nowMs >= pickup + grace ? { kind: 'attention', reason: 'not_started' } : null;
  }
  if (!b.assignedDriverId) return nowMs >= pickup + grace ? { kind: 'attention', reason: 'not_started' } : null;

  if (step === 'Not Started') {
    // A "Ride now" is booked for the moment it was made: whoever takes it later gets the full wait and grace from then.
    const due = b.pickupChoice === 'now' && c ? Math.max(pickup, c.atMs) : pickup;
    const wait = terms ? terms.driverNoShowWaitMinutes : rules.driverNoShowWaitMinutes;
    if (wait !== null && wait !== undefined && nowMs >= due + wait * 60000) {
      if (!c) return { kind: 'attention', reason: 'no_commitment' };
      // An owner-driver who accepted is liable; a vendor's driver is the vendor's commitment, so the office decides.
      if (c.party !== 'driver' || c.partyId !== b.assignedDriverId || b.assignedVendorId) return { kind: 'attention', reason: 'driver_no_show_review' };
      return { kind: 'failure', failure: 'driver_no_show', commitment: c, penalty: terms!.noShowPenalty };
    }
    return nowMs >= due + grace ? { kind: 'attention', reason: 'not_started' } : null;
  }

  // Reached Pickup: a customer no-show needs the recorded arrival and the full configured wait after it.
  const reached = millisOf(b.reachedPickupAt);
  const cwait = terms ? terms.customerNoShowWaitMinutes : rules.customerNoShowWaitMinutes;
  if (cwait !== null && cwait !== undefined && reached !== null) {
    return nowMs >= Math.max(reached, pickup) + cwait * 60000 ? { kind: 'customer_no_show' } : null;
  }
  return nowMs >= pickup + grace ? { kind: 'attention', reason: 'customer_wait_unconfigured' } : null;
}

/** Why an open booking belongs in Needs Attention now, or null. The admin tabs and the server use this one rule. */
export function attentionOf(b: Doc, rules: BookingRules, nowMs: number): AttentionReason | null {
  const s = String(b.status);
  if (!['Pending', 'Approved', 'Confirmed', 'Assigned'].includes(s)) return null;
  // A trip under way stays On Trip until it reaches a valid end, whatever was flagged before it started.
  const step = tripSubStatusOf(b);
  if (step === 'Trip Started' || step === 'Trip Ended') return null;
  const stored = b.needsAttention?.reason as AttentionReason | undefined;
  if (stored && ATTENTION_LABEL[stored]) return stored;
  if (pickupMsOf(b) === null) return 'no_pickup_time';
  if (s === 'Pending' || s === 'Approved') return cutoffPassed(b, rules, nowMs) ? (rules.autoCancelUnclaimed ? 'past_cutoff' : 'unclaimed_past_cutoff') : null;
  const a = lifecycleActionOf(b, rules, nowMs);
  if (!a) return null;
  return a.kind === 'attention' ? a.reason : 'auto_processing';
}

/** The next deadline that matters for an open booking (cutoff, assign-by, or pickup), for sorting the operational queues. */
export function nextDeadlineMs(b: Doc, rules: BookingRules): number {
  const s = String(b.status);
  const pickup = pickupMsOf(b);
  if (s === 'Pending' || s === 'Approved') return claimCutoffMs(b, rules) ?? Number.MAX_SAFE_INTEGER;
  if (s === 'Confirmed' && !b.assignedDriverId) return millisOf(b.assignBy) ?? pickup ?? Number.MAX_SAFE_INTEGER;
  return pickup ?? Number.MAX_SAFE_INTEGER;
}

/** The vendor's assign-by time for a duty accepted at `acceptedAt` (same rule as partnerOps.assignByFor). */
export function assignByMs(acceptedAt: number, pickupAt: number | null, rules: BookingRules): number {
  const byWindow = acceptedAt + rules.vendorAssignment.windowHours * 3600000;
  if (pickupAt === null) return byWindow;
  const preferred = Math.min(byWindow, pickupAt - rules.vendorAssignment.beforePickupHours * 3600000);
  return preferred > acceptedAt ? preferred : Math.min(byWindow, pickupAt);
}

/** "6:00 PM pickup → 6:30 PM auto-cancel" for the settings preview (India time). */
export function gracePreview(graceMinutes: number, pickupHour = 18, pickupMinute = 0): string {
  const fmt = (mins: number) => {
    const m = ((mins % 1440) + 1440) % 1440;
    const h = Math.floor(m / 60), mm = m % 60;
    return `${h % 12 === 0 ? 12 : h % 12}:${String(mm).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
  };
  const start = pickupHour * 60 + pickupMinute;
  const end = start + graceMinutes;
  return `${fmt(start)} pickup → ${fmt(end)}${end >= 1440 ? ' (next day)' : ''} auto-cancel`;
}
