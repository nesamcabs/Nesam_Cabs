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
import { AUTO_PUBLISH_TRIP_TYPES, AutoPublishTripType, AutoPublishRule, DEFAULT_BID_START_BELOW_PERCENT, MAX_BID_START_BELOW_PERCENT, autoPublishRuleOf, autoTripTypeOf, BidRule, bidRuleOf } from './publishing';

export const DEFAULT_GRACE_MINUTES = 30;
export const MAX_GRACE_MINUTES = 720;
export const MAX_WAIT_MINUTES = 240;
/** Reporting time: how long before the pickup time the driver has to be at the pickup. */
export const DEFAULT_REPORTING_MINUTES = 15;
export const MAX_RULE_PENALTY = 100000;
export const DEFAULT_ASSIGN_WINDOW_HOURS = 2;
export const DEFAULT_ASSIGN_BEFORE_PICKUP_HOURS = 1;

export const PENALTY_KEYS = ['vendorAssignmentMissed', 'vendorCancellation', 'driverCancellation', 'driverNoShow'] as const;
export type PenaltyKey = (typeof PENALTY_KEYS)[number];
/** A fixed-amount rule. `amount` is whole rupees, null until the office saves one (the rule then stays off). */
export interface PenaltyRule { enabled: boolean; amount: number | null }
/**
 * Late Arrival at Pickup: a fixed amount when the partner's driver marks "Reached pickup" after the duty's reporting time. The
 * trip carries on. It applies only to the services picked in `tripTypes`.
 */
export interface LateArrivalRule extends PenaltyRule {
  /** ['all'], or the services it applies to. */
  tripTypes: AutoPublishRule['tripTypes'];
}

/**
 * Wrong driver or wrong vehicle: the office marks a trip photo "wrong" (Admin → Trip photo check), calls the driver and the
 * partner, and only then is the penalty charged. 'automatic' charges the saved amount on that confirmation; 'manual' lets the
 * office set the amount then. Applies only to the services picked in `tripTypes`.
 */
export interface PhotoMismatchRule extends PenaltyRule {
  mode: 'automatic' | 'manual';
  /** What the partner is told on the penalty. */
  reason: string;
  tripTypes: AutoPublishRule['tripTypes'];
  /** This many times the same mistake is only a warning; the next one opens a penalty case. 0 = no warnings. */
  warnings: number;
}

export const PHOTO_DEFAULT_WARNINGS = 3;
export const MAX_PHOTO_WARNINGS = 10;

/** One photo marked wrong, kept on the driver (drivers/{id}.photoMistakes.{booking_session_part}); `n` is which time it was. */
export interface PhotoMistake { part: 'selfie' | 'vehicle'; reason: string; n: number; bookingCode?: string; at?: unknown }
export type PhotoMistakeLog = Record<string, PhotoMistake>;

/** The same mistake: the same photo refused for the same reason. */
export const samePhotoMistake = (m: PhotoMistake, part: string, reason: string) => m.part === part && m.reason.trim().toLowerCase() === reason.trim().toLowerCase();

/** Which time this is, if the photo named by `key` is marked wrong for `reason` (marking it again does not count twice). */
export function photoMistakeNumber(log: PhotoMistakeLog | undefined, key: string, part: string, reason: string): number {
  const had = log?.[key];
  if (had && samePhotoMistake(had, part, reason)) return had.n;
  return Object.entries(log ?? {}).filter(([k, m]) => k !== key && samePhotoMistake(m, part, reason)).length + 1;
}

export const PHOTO_MISMATCH_DEFAULT_REASON = 'The driver or vehicle on the trip did not match the registered one.';

/**
 * "Reached pickup" distance: for each service switched on, the driver has to be within `km` of the pickup (a straight line)
 * to mark it. Off = the tap is accepted anywhere, as before. The office's own override is never limited.
 */
/** `km` is what is measured; `unit` is only how the office typed it and sees it again. */
export type DistanceUnit = 'km' | 'm';
export interface ReachedDistanceRow { enabled: boolean; km: number | null; unit: DistanceUnit }
export type ReachedDistanceRules = Record<AutoPublishTripType, ReachedDistanceRow>;
export const MIN_REACHED_KM = 0.05;
export const MAX_REACHED_KM = 25;

/**
 * Customer No-Show charge: what the customer pays when the driver waited at the pickup and closed the trip, by the booking's
 * vehicle category. Every service except Local and Rental, which keep their own rules.
 */
export interface CustomerNoShowChargeRule {
  enabled: boolean;
  /** Vehicle category id → whole rupees. */
  amounts: Record<string, number>;
}

/**
 * Local and Rental cancellation, set by the office for each vehicle category: before the driver reaches the pickup, after
 * they reach it, and when the customer does not come. Never saved = the charges that applied before there was a setting
 * (free before, ₹50 once the driver is there, nothing for a no-show).
 */
export const LOCAL_CHARGE_KEYS = ['before', 'after', 'noShow'] as const;
export type LocalChargeKey = (typeof LOCAL_CHARGE_KEYS)[number];
export type LocalCancellationRules = Record<LocalChargeKey, CustomerNoShowChargeRule> & { saved: boolean };
export const LOCAL_DEFAULT_AFTER_REACHED = 50;

export interface BookingRules {
  autoApprove: boolean;
  /** Services Auto Approve leaves to the office. Empty (and never saved) = every service. */
  autoApproveOff: AutoPublishTripType[];
  /** Services with no early reporting time, no reminder before it, and no "Trip not started" alert. Empty = every service. */
  reportingOff: AutoPublishTripType[];
  preAlertOff: AutoPublishTripType[];
  startAlertOff: AutoPublishTripType[];
  /** Auto Publish: separate from Auto Approve, off until the office switches it on. */
  autoPublish: AutoPublishRule;
  /** Bidding: the offer starts this percent below the driver payout, which is the most it can reach. */
  bidStartBelowPercent: number;
  bidRule: BidRule;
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
  /** Every duty's reporting time is this many minutes before its pickup time. */
  reportingMinutesBefore: number;
  lateArrival: LateArrivalRule;
  photoMismatch: PhotoMismatchRule;
  reachedDistance: ReachedDistanceRules;
  /** The same, for closing the trip: within `km` of where it ends. */
  tripEndDistance: ReachedDistanceRules;
  /** "Trip not started": alert this many minutes after the reporting time. */
  startAlert: { enabled: boolean; afterMinutes: number };
  preAlert: { enabled: boolean; beforeMinutes: number };
  customerNoShowCharge: CustomerNoShowChargeRule;
  localCancellation: LocalCancellationRules;
  /** The timing rules the office has switched off, with the number each one had so it comes back when switched on. */
  paused: PausedRules;
  /** Services switched off under the assignment deadline and the two no-show waits. Read through rulesFor. */
  assignmentOff: AutoPublishTripType[];
  driverNoShowOff: AutoPublishTripType[];
  customerNoShowOff: AutoPublishTripType[];
  /** Services switched off under Unclaimed bookings (Auto Cancel, grace period, republish). Empty = every service. */
  autoCancelOff: AutoPublishTripType[];
  graceOff: AutoPublishTripType[];
  republishOff: AutoPublishTripType[];
  /** Services switched off under Partner penalties: Assignment missed, No-Show and the two Cancellation lines. */
  assignmentPenaltyOff: AutoPublishTripType[];
  noShowPenaltyOff: AutoPublishTripType[];
  vendorCancelOff: AutoPublishTripType[];
  driverCancelOff: AutoPublishTripType[];
  version: number;
}

/**
 * Off is also visible in the rule itself (reporting 0 minutes, a no-show wait of null, no assignment deadline), so the
 * apps and the lifecycle job need nothing extra. `reporting` is the kept minutes while that rule is off, else null.
 */
export interface PausedRules {
  reporting: number | null;
  assignment: boolean;
  driverNoShow: number | null;
  customerNoShow: number | null;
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

/** The saved Late Arrival rule. Off until an amount and at least one service are saved. */
export function lateArrivalRuleOf(raw: unknown): LateArrivalRule {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Doc;
  const amount = rupees(v.amount);
  // The list of services is read the way Auto Publish reads its own: never saved = all of them.
  const { tripTypes } = autoPublishRuleOf({ tripTypes: v.tripTypes });
  return { enabled: v.enabled === true && amount !== null && tripTypes.length > 0, amount, tripTypes };
}

/** The saved wrong driver / vehicle rule. Off until an amount and at least one service are saved. */
export function photoMismatchRuleOf(raw: unknown): PhotoMismatchRule {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Doc;
  const amount = rupees(v.amount);
  const { tripTypes } = autoPublishRuleOf({ tripTypes: v.tripTypes });
  const reason = typeof v.reason === 'string' && v.reason.trim() ? v.reason.trim().slice(0, 200) : PHOTO_MISMATCH_DEFAULT_REASON;
  const warnings = wholeMinutes(v.warnings, 0, MAX_PHOTO_WARNINGS) ?? PHOTO_DEFAULT_WARNINGS;
  return { enabled: v.enabled === true && amount !== null && tripTypes.length > 0, amount, mode: v.mode === 'automatic' ? 'automatic' : 'manual', reason, tripTypes, warnings };
}

/** The saved distances. A service is on only with a distance in range. */
export function reachedDistanceRulesOf(raw: unknown): ReachedDistanceRules {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Doc;
  return Object.fromEntries(AUTO_PUBLISH_TRIP_TYPES.map((t) => {
    const km = typeof v[t]?.km === 'number' && v[t].km >= MIN_REACHED_KM && v[t].km <= MAX_REACHED_KM ? (v[t].km as number) : null;
    // Saved before there was a choice: under 1 km reads as metres.
    const unit: DistanceUnit = v[t]?.unit === 'm' || v[t]?.unit === 'km' ? v[t].unit : km !== null && km < 1 ? 'm' : 'km';
    return [t, { enabled: v[t]?.enabled === true && km !== null, km, unit }];
  })) as ReachedDistanceRules;
}

const kmText = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${Math.round(km * 10) / 10} km`);

/**
 * Why this driver may not mark "Reached pickup" from where the phone is, or '' when they may. A booking without a map
 * point for its pickup cannot be measured, so it is never refused. The phone's own margin of error (up to `maxAccuracyM`)
 * counts in the driver's favour.
 */
export function reachedBlocker(b: Doc, at: { distanceKm: number | null; accuracy: number } | null, rules: BookingRules, maxAccuracyM: number): string {
  const rule = rules.reachedDistance[autoTripTypeOf(b)];
  if (!rule.enabled || !rule.km) return '';
  const lat = Number(b.pickupLat ?? b.pickupLatitude), lng = Number(b.pickupLng ?? b.pickupLongitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (!lat && !lng)) return '';
  if (!at || at.distanceKm === null) return `Turn on location (GPS) and try again. Reached pickup can be marked only within ${kmText(rule.km)} of the pickup.`;
  if (at.distanceKm - Math.min(at.accuracy, maxAccuracyM) / 1000 <= rule.km) return '';
  return `You are ${kmText(at.distanceKm)} from the pickup. Mark Reached pickup within ${kmText(rule.km)} of it.`;
}

/** Where the trip ends on the map: the drop, or the pickup again for a Round Trip. Null = the booking has no such point. */
export function endPointOf(b: Doc): { lat: number; lng: number } | null {
  const round = autoTripTypeOf(b) === 'round_trip';
  const lat = Number(round ? b.pickupLat ?? b.pickupLatitude : b.dropLat ?? b.dropLatitude);
  const lng = Number(round ? b.pickupLng ?? b.pickupLongitude : b.dropLng ?? b.dropLongitude);
  return Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { lat, lng } : null;
}

/**
 * Why the driver may not close the trip from where the phone is, or '' when they may. `at.distanceKm` is measured from
 * `endPointOf`. The office's own close is never limited.
 */
export function tripEndBlocker(b: Doc, at: { distanceKm: number | null; accuracy: number } | null, rules: BookingRules, maxAccuracyM: number): string {
  const rule = rules.tripEndDistance[autoTripTypeOf(b)];
  if (!rule.enabled || !rule.km || !endPointOf(b)) return '';
  const place = autoTripTypeOf(b) === 'round_trip' ? 'the pickup (return point)' : 'the drop';
  if (!at || at.distanceKm === null) return `Turn on location (GPS) and try again. This trip can be closed only within ${kmText(rule.km)} of ${place}.`;
  if (at.distanceKm - Math.min(at.accuracy, maxAccuracyM) / 1000 <= rule.km) return '';
  return `You are ${kmText(at.distanceKm)} from ${place}. The trip can be closed only within ${kmText(rule.km)} of it. If it really ended here, call the NESAM office.`;
}

export const DEFAULT_START_ALERT_MINUTES = 5;
export function startAlertRuleOf(raw: unknown): BookingRules['startAlert'] {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Doc;
  return { enabled: v.enabled === true, afterMinutes: wholeMinutes(v.afterMinutes, 0, MAX_WAIT_MINUTES) ?? DEFAULT_START_ALERT_MINUTES };
}

/**
 * Whether "Trip not started" is due now: the driver has not reached the pickup by the reporting time, or has the customer's
 * OTP and has still not started, for the set minutes. Once for each driver on the booking, and never for a duty more than
 * a day old. A driver waiting at the pickup for the customer is not chased.
 */
export function startAlertDue(b: Doc, rules: BookingRules, nowMs: number): boolean {
  const rule = rules.startAlert;
  if (!rule.enabled || !['Assigned', 'Confirmed', 'Ongoing'].includes(String(b.status)) || !b.assignedDriverId) return false;
  if (b.startAlert?.driverId === b.assignedDriverId || rules.startAlertOff.includes(autoTripTypeOf(b))) return false;
  const step = tripSubStatusOf(b);
  let due: number | null = null;
  if (step === 'Not Started') due = reportingMsOf(b, rules);
  else if (step === 'Reached Pickup') {
    const otp = millisOf(b.boardingVerifiedAt);
    due = otp === null ? null : Math.max(otp, pickupMsOf(b) ?? otp);
  }
  if (due === null) return false;
  const over = nowMs - due;
  return over >= rule.afterMinutes * 60000 && over < 24 * 3600000;
}

export const DEFAULT_PRE_ALERT_MINUTES = 60;
export function preAlertRuleOf(raw: unknown): BookingRules['preAlert'] {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Doc;
  return { enabled: v.enabled === true, beforeMinutes: wholeMinutes(v.beforeMinutes, 1, MAX_WAIT_MINUTES) ?? DEFAULT_PRE_ALERT_MINUTES };
}

/**
 * Whether the reminder before the reporting time is due now: once for each driver on the booking, only before the reporting
 * time and before the driver has moved. Not for "Ride now", nor for a duty taken after the reminder time had already come.
 */
export function preAlertDue(b: Doc, rules: BookingRules, nowMs: number): boolean {
  const rule = rules.preAlert;
  if (!rule.enabled || !['Assigned', 'Confirmed'].includes(String(b.status)) || !b.assignedDriverId || b.pickupChoice === 'now' || rules.preAlertOff.includes(autoTripTypeOf(b))) return false;
  if (b.preAlert?.driverId === b.assignedDriverId || tripSubStatusOf(b) !== 'Not Started') return false;
  const reporting = reportingMsOf(b, rules);
  if (reporting === null) return false;
  const from = reporting - rule.beforeMinutes * 60000;
  const taken = commitmentOf(b);
  return nowMs >= from && nowMs < reporting && !(taken && taken.atMs >= from);
}

export function customerNoShowChargeRuleOf(raw: unknown): CustomerNoShowChargeRule {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Doc;
  const amounts: Record<string, number> = {};
  for (const [id, a] of Object.entries((v.amounts && typeof v.amounts === 'object' ? v.amounts : {}) as Doc)) {
    const n = rupees(a);
    if (n !== null) amounts[id] = n;
  }
  return { enabled: v.enabled === true && Object.keys(amounts).length > 0, amounts };
}

export function localCancellationRulesOf(raw: unknown): LocalCancellationRules {
  const saved = !!raw && typeof raw === 'object';
  const v = (saved ? raw : {}) as Doc;
  return { saved, before: customerNoShowChargeRuleOf(v.before), after: customerNoShowChargeRuleOf(v.after), noShow: customerNoShowChargeRuleOf(v.noShow) };
}

/** One Local / Rental charge for a vehicle category, in rupees; 0 = none. */
export function localChargeOf(rules: LocalCancellationRules | undefined, key: LocalChargeKey, categoryId: unknown): number {
  if (!rules?.saved) return key === 'after' ? LOCAL_DEFAULT_AFTER_REACHED : 0;
  return rules[key].enabled ? rules[key].amounts[String(categoryId ?? '')] ?? 0 : 0;
}

/** The two pickup buttons ("Customer not here", "Driver is not here") are for every service except Local and Rental. */
export const pickupButtonsApply = (b: Doc): boolean => !['local', 'rental'].includes(autoTripTypeOf(b));

/** A Local (Pickup & Drop) ride: the driver waits this long after arriving, then may cancel. It is never closed by itself. */
export const LOCAL_RIDE_WAIT_MINUTES = 5;
export const isLocalRide = (b: Doc): boolean => autoTripTypeOf(b) === 'local';

/** The customer said the driver now on the booking is not at the pickup, and nobody has settled it. */
export const driverMissingReported = (b: Doc): boolean =>
  b.driverMissingReport?.status === 'Open' && b.driverMissingReport?.driverId === b.assignedDriverId;

/** The charge for this booking if its customer does not come; 0 = none. */
export const customerNoShowChargeOf = (b: Doc, rules: BookingRules): number =>
  pickupButtonsApply(b) && rules.customerNoShowCharge.enabled ? rules.customerNoShowCharge.amounts[String(b.vehicleCategoryId ?? '')] ?? 0 : 0;

/** When the wait for the customer is over; null before "Reached pickup" or while the wait is off. */
export function customerWaitEndsMs(b: Doc, rules: BookingRules): number | null {
  const reached = millisOf(b.reachedPickupAt);
  const pickup = pickupMsOf(b);
  const c = commitmentOf(b);
  const wait = isLocalRide(b) ? LOCAL_RIDE_WAIT_MINUTES : c ? c.terms.customerNoShowWaitMinutes : rulesFor(rules, b).customerNoShowWaitMinutes;
  return reached === null || pickup === null || wait === null || wait === undefined ? null : Math.max(reached, pickup) + wait * 60000;
}

/** A saved list of services switched off (Auto Approve, reporting time, the two alerts), in the fixed order, without unknown values. */
export const autoApproveOffOf = (v: unknown): AutoPublishTripType[] => AUTO_PUBLISH_TRIP_TYPES.filter((t) => Array.isArray(v) && v.includes(t));

/** Whether Auto Approve takes this booking: the main switch is on and the booking's own service is not switched off. */
export const autoApproveApplies = (rules: Pick<BookingRules, 'autoApprove' | 'autoApproveOff'>, b: Record<string, unknown>): boolean =>
  rules.autoApprove && !rules.autoApproveOff.includes(autoTripTypeOf(b));

/**
 * The rules as they stand for this booking's service: whatever is not for it reads as switched off. A deadline or no-show
 * wait that is off takes its penalty with it.
 */
export function rulesFor(rules: BookingRules, b: Doc): BookingRules {
  const type = autoTripTypeOf(b);
  const on = (off: AutoPublishTripType[]) => !off.includes(type);
  const assignment = on(rules.assignmentOff), driver = on(rules.driverNoShowOff), customer = on(rules.customerNoShowOff);
  const unpriced = { enabled: false, amount: null };
  const penalty = (k: PenaltyKey, applies: boolean) => (applies ? rules.penalties[k] : unpriced);
  return {
    ...rules,
    autoCancelUnclaimed: rules.autoCancelUnclaimed && on(rules.autoCancelOff),
    republishOnFailure: rules.republishOnFailure && on(rules.republishOff),
    paused: assignment ? rules.paused : { ...rules.paused, assignment: true },
    vendorAssignment: assignment ? rules.vendorAssignment : { ...rules.vendorAssignment, configured: false },
    driverNoShowWaitMinutes: driver ? rules.driverNoShowWaitMinutes : null,
    customerNoShowWaitMinutes: customer ? rules.customerNoShowWaitMinutes : null,
    penalties: {
      vendorAssignmentMissed: penalty('vendorAssignmentMissed', assignment && on(rules.assignmentPenaltyOff)),
      driverNoShow: penalty('driverNoShow', driver && on(rules.noShowPenaltyOff)),
      vendorCancellation: penalty('vendorCancellation', on(rules.vendorCancelOff)),
      driverCancellation: penalty('driverCancellation', on(rules.driverCancelOff)),
    },
  };
}

/** The grace period after pickup for this booking's service: none while the service is switched off. */
export const graceMinutesFor = (rules: BookingRules, b: Doc): number => (rules.graceOff.includes(autoTripTypeOf(b)) ? 0 : rules.graceMinutes);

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
  const off = (r.paused && typeof r.paused === 'object' ? r.paused : {}) as Doc;
  const paused: PausedRules = {
    reporting: wholeMinutes(off.reporting, 0, MAX_WAIT_MINUTES),
    assignment: off.assignment === true,
    driverNoShow: wholeMinutes(off.driverNoShow, 1, MAX_WAIT_MINUTES),
    customerNoShow: wholeMinutes(off.customerNoShow, 1, MAX_WAIT_MINUTES),
  };
  return {
    paused,
    assignmentOff: autoApproveOffOf(r.assignmentOff),
    driverNoShowOff: autoApproveOffOf(r.driverNoShowOff),
    customerNoShowOff: autoApproveOffOf(r.customerNoShowOff),
    autoCancelOff: autoApproveOffOf(r.autoCancelOff),
    graceOff: autoApproveOffOf(r.graceOff),
    republishOff: autoApproveOffOf(r.republishOff),
    assignmentPenaltyOff: autoApproveOffOf(r.assignmentPenaltyOff),
    noShowPenaltyOff: autoApproveOffOf(r.noShowPenaltyOff),
    vendorCancelOff: autoApproveOffOf(r.vendorCancelOff),
    driverCancelOff: autoApproveOffOf(r.driverCancelOff),
    autoApprove: bool(r.autoApprove, false),
    autoApproveOff: autoApproveOffOf(r.autoApproveOff),
    reportingOff: autoApproveOffOf(r.reportingOff),
    preAlertOff: autoApproveOffOf(r.preAlertOff),
    startAlertOff: autoApproveOffOf(r.startAlertOff),
    autoPublish: autoPublishRuleOf(r.autoPublish),
    bidStartBelowPercent: wholeMinutes(r.bidStartBelowPercent, 1, MAX_BID_START_BELOW_PERCENT) ?? DEFAULT_BID_START_BELOW_PERCENT,
    bidRule: bidRuleOf(r.bidRule),
    autoCancelUnclaimed: bool(r.autoCancelUnclaimed, true),
    graceMinutes: wholeMinutes(r.graceMinutes, 0, MAX_GRACE_MINUTES) ?? DEFAULT_GRACE_MINUTES,
    republishOnFailure: bool(r.republishOnFailure, true),
    vendorAssignment: {
      configured: !paused.assignment && (windowHours !== null || beforeHours !== null),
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
    reportingMinutesBefore: wholeMinutes(r.reportingMinutesBefore, 0, MAX_WAIT_MINUTES) ?? DEFAULT_REPORTING_MINUTES,
    lateArrival: lateArrivalRuleOf(r.lateArrival),
    photoMismatch: photoMismatchRuleOf(r.photoMismatch),
    reachedDistance: reachedDistanceRulesOf(r.reachedDistance),
    tripEndDistance: reachedDistanceRulesOf(r.tripEndDistance),
    startAlert: startAlertRuleOf(r.startAlert),
    preAlert: preAlertRuleOf(r.preAlert),
    customerNoShowCharge: customerNoShowChargeRuleOf(r.customerNoShowCharge),
    localCancellation: localCancellationRulesOf(r.localCancellation),
    version: Number.isInteger(r.version) ? r.version : 0,
  };
}

// ── Claim cutoff ────────────────────────────────────────────────────────────

/** When nobody may take the booking any more: the cutoff frozen at publication, else pickup + grace. Null without a pickup time. */
export function claimCutoffMs(b: Doc, rules: BookingRules): number | null {
  const frozen = millisOf(b.claimCutoffAt);
  if (frozen !== null) return frozen;
  const at = pickupMsOf(b);
  return at === null ? null : at + graceMinutesFor(rules, b) * 60000;
}

export const cutoffPassed = (b: Doc, rules: BookingRules, nowMs: number): boolean => {
  const c = claimCutoffMs(b, rules);
  return c !== null && nowMs >= c;
};

/** Why an approve / publish / accept / assignment of an unclaimed booking is refused now, or '' when it is allowed. */
export function cutoffBlocker(b: Doc, rules: BookingRules, nowMs: number, action: 'approve' | 'publish' | 'accept' | 'assign'): string {
  if (!cutoffPassed(b, rules, nowMs)) return '';
  const what = action === 'approve' ? 'approved' : action === 'publish' ? 'published' : action === 'accept' ? 'accepted' : 'assigned';
  return `The claim cutoff (${graceMinutesFor(rules, b)} minutes after pickup) has passed, so this booking can no longer be ${what}.`;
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
  /** The reporting time shown for this duty when it was taken (minutes before pickup); absent on older commitments. */
  reportingMinutesBefore?: number;
  /** The Late Arrival rule in force at the commitment; null or absent (committed before the rule existed) = no late penalty. */
  lateArrival?: LateArrivalRule | null;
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
  cancellationPolicy: CommitmentTerms['cancellationPolicy'], nowMs: number, booking?: Doc): PartnerCommitment {
  const auto = source !== 'office';
  // A service with its reporting time switched off reports at the pickup time and carries no Late Arrival.
  const noReporting = !!booking && rules.reportingOff.includes(autoTripTypeOf(booking));
  const amount = (k: PenaltyKey) => (auto && rules.penalties[k].enabled ? rules.penalties[k].amount ?? 0 : 0);
  return {
    id: `${party}_${partyId}_${nowMs}`.slice(0, 120), party, partyId, partyName, source, atMs: nowMs,
    terms: {
      assignmentMissedPenalty: party === 'vendor' ? amount('vendorAssignmentMissed') : 0,
      // A vendor answers for its own driver, so the vendor's commitment keeps the same No-Show amount.
      noShowPenalty: amount('driverNoShow'),
      cancellationCharges: rules.penalties[party === 'vendor' ? 'vendorCancellation' : 'driverCancellation'].enabled,
      cancellationPolicy,
      vendorDeadlineConfigured: rules.vendorAssignment.configured,
      driverNoShowWaitMinutes: rules.driverNoShowWaitMinutes,
      customerNoShowWaitMinutes: rules.customerNoShowWaitMinutes,
      reportingMinutesBefore: noReporting ? 0 : rules.reportingMinutesBefore,
      lateArrival: auto && !noReporting && rules.lateArrival.enabled ? { ...rules.lateArrival, tripTypes: [...rules.lateArrival.tripTypes] } : null,
    },
  };
}

export const commitmentOf = (b: Doc): PartnerCommitment | null => {
  const c = b.partnerCommitment;
  return c && typeof c === 'object' && typeof c.id === 'string' && (c.party === 'vendor' || c.party === 'driver') && c.terms ? (c as PartnerCommitment) : null;
};

// ── Reporting time and late arrival ─────────────────────────────────────────

/**
 * When the driver has to be at the pickup: `before` minutes ahead of the pickup time. A partner who took the duty with less
 * time than that (a late accept, or a "Ride now") gets the same number of minutes from the moment they took it.
 */
const reportingDueMs = (pickup: number, before: number, takenAt: number | null): number =>
  Math.max(pickup - before * 60000, takenAt === null ? -Infinity : takenAt + before * 60000);

/** The saved reporting minutes for this booking's service: 0 (the pickup time itself) while that service is switched off. */
export const reportingMinutesOf = (b: Doc, rules: BookingRules): number =>
  (rules.reportingOff.includes(autoTripTypeOf(b)) ? 0 : rules.reportingMinutesBefore);

/**
 * A duty's reporting time, for every duty: with the minutes frozen when it was taken, else the ones saved now. Null without a
 * pickup time, and for a "Ride now" nobody has taken yet (its time is set when it is taken).
 */
export function reportingMsOf(b: Doc, rules: BookingRules): number | null {
  const pickup = pickupMsOf(b);
  if (pickup === null) return null;
  const c = commitmentOf(b);
  if (!c && b.pickupChoice === 'now') return null;
  return reportingDueMs(pickup, c?.terms.reportingMinutesBefore ?? reportingMinutesOf(b, rules), c ? c.atMs : null);
}

/** "10:00 AM pickup → 9:45 AM reporting" for the settings preview. */
export function reportingPreview(before: number, pickupHour = 10): string {
  const m = (((pickupHour * 60 - before) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  return `${pickupHour % 12 === 0 ? 12 : pickupHour % 12}:00 ${pickupHour >= 12 ? 'PM' : 'AM'} pickup → ${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'} reporting`;
}

export const LATE_ARRIVAL_LABEL = 'Late Arrival at Pickup';

/**
 * The Late Arrival charge for a driver who reached the pickup at `reachedMs`, or null when none applies. The terms are the ones
 * frozen on the commitment, and only the partner who made that commitment can be charged. Times are read to the minute: with a
 * 9:45 reporting time, anything up to 9:45:59 is on time and 9:46 is late.
 */
export function lateArrivalChargeOf(b: Doc, reachedMs: number): { commitment: PartnerCommitment; amount: number; lateMinutes: number; reportingMs: number } | null {
  const c = commitmentOf(b);
  const rule = c?.terms.lateArrival;
  const before = c?.terms.reportingMinutesBefore;
  if (!c || !rule?.enabled || !rule.amount || before === undefined) return null;
  const liable = c.party === 'vendor' ? c.partyId === b.assignedVendorId : !b.assignedVendorId && c.partyId === b.assignedDriverId;
  if (!liable) return null;
  if (!rule.tripTypes.includes('all') && !rule.tripTypes.includes(autoTripTypeOf(b))) return null;
  const pickup = pickupMsOf(b);
  if (pickup === null) return null;
  const due = reportingDueMs(pickup, before, c.atMs);
  const lateMinutes = Math.floor((reachedMs - due) / 60000);
  return lateMinutes >= 1 ? { commitment: c, amount: rule.amount, lateMinutes, reportingMs: due } : null;
}

// ── What has to happen to an accepted / assigned booking ────────────────────

export type FailureKind = 'vendor_assignment_missed' | 'driver_no_show' | 'partner_cancelled' | 'payment_missed';
export const FAILURE_LABEL: Record<FailureKind, string> = {
  vendor_assignment_missed: 'Vendor Missed Assignment Deadline',
  driver_no_show: 'Driver No-Show',
  partner_cancelled: 'Partner Cancelled',
  payment_missed: 'Duty Payment Not Made',
};

export type AttentionReason =
  | 'past_cutoff' | 'no_pickup_time' | 'assignment_overdue' | 'not_started' | 'driver_no_show_review' | 'customer_wait_unconfigured'
  | 'driver_missing_report' | 'customer_not_boarded'
  | 'cancellation_request' | 'reassign' | 'no_commitment' | 'liability_unclear' | 'unclaimed_past_cutoff' | 'auto_processing';
export const ATTENTION_LABEL: Record<AttentionReason, string> = {
  past_cutoff: 'Claim cutoff passed with no partner',
  unclaimed_past_cutoff: 'Claim cutoff passed (auto-cancel is off)',
  no_pickup_time: 'No valid pickup time',
  assignment_overdue: 'Vendor assignment overdue (deadline not configured)',
  not_started: 'Pickup passed, trip not started',
  driver_no_show_review: 'Possible driver no-show: decide who is liable',
  customer_wait_unconfigured: 'Driver at pickup, customer not boarded',
  driver_missing_report: 'Customer says the driver is not at the pickup: call both',
  customer_not_boarded: 'Waiting time over, driver has not closed the trip',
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
export function lifecycleActionOf(b: Doc, saved: BookingRules, nowMs: number): LifecycleAction {
  const rules = rulesFor(saved, b);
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
      // An owner-driver who accepted is liable. For a vendor's driver the vendor is, when the No-Show amount was kept on
      // the vendor's commitment; one made without it (rule off, assigned by the office, or older) stays with the office.
      const ownerLiable = c.party === 'driver' && c.partyId === b.assignedDriverId && !b.assignedVendorId;
      const vendorLiable = c.party === 'vendor' && c.partyId === b.assignedVendorId && Number(terms!.noShowPenalty) > 0;
      if (!ownerLiable && !vendorLiable) return { kind: 'attention', reason: 'driver_no_show_review' };
      return { kind: 'failure', failure: 'driver_no_show', commitment: c, penalty: terms!.noShowPenalty };
    }
    if (driverMissingReported(b)) return { kind: 'attention', reason: 'driver_missing_report' };
    return nowMs >= due + grace ? { kind: 'attention', reason: 'not_started' } : null;
  }

  // The customer says the driver is not there: nothing is closed on the driver's word until the office has checked.
  if (driverMissingReported(b)) return { kind: 'attention', reason: 'driver_missing_report' };

  // Reached Pickup: a customer no-show needs the recorded arrival and the full configured wait after it.
  const reached = millisOf(b.reachedPickupAt);
  const cwait = isLocalRide(b) ? LOCAL_RIDE_WAIT_MINUTES : terms ? terms.customerNoShowWaitMinutes : rules.customerNoShowWaitMinutes;
  if (cwait !== null && cwait !== undefined && reached !== null) {
    const ends = Math.max(reached, pickup) + cwait * 60000;
    // Rental closes by itself. Everything else is closed by the driver (a Local ride's "Cancel ride", the others'
    // "Customer not here"); if nobody does, the office looks.
    if (autoTripTypeOf(b) === 'rental') return nowMs >= ends ? { kind: 'customer_no_show' } : null;
    return nowMs >= ends + grace ? { kind: 'attention', reason: 'customer_not_boarded' } : null;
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
  if (s === 'Pending' || s === 'Approved') return cutoffPassed(b, rules, nowMs) ? (rulesFor(rules, b).autoCancelUnclaimed ? 'past_cutoff' : 'unclaimed_past_cutoff') : null;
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
  // Deadline switched off: only the pickup itself limits it.
  if (rules.paused.assignment) return pickupAt;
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
