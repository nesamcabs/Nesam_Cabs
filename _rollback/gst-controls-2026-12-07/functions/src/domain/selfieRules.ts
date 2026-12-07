// Driver selfie (Admin → Service & Fare Settings → Driver verification), as pure rules. Every service has its own switch
// and "every duty" or "once a day". For Local and Rental a selfie is asked when the driver goes on duty. "Once a day": it
// lasts to midnight (India time). "Every duty": it covers one ride, so a new one is asked before the next ride.
// Saved in settings/operations under `driverSelfie`.
import type { LocalMode } from './localShift';

export const SELFIE_SERVICES: readonly LocalMode[] = ['pickup_drop', 'rental'];
const DAY_MS = 86400000;
const IST_OFFSET_MS = 5.5 * 3600000;

/** The other duties: checked per trip (vehicleVerification.ts), each with its own on/off and how often. */
export type TripService = 'one_way' | 'round_trip' | 'multicity' | 'airport';
export const TRIP_SERVICES: readonly TripService[] = ['one_way', 'round_trip', 'multicity', 'airport'];
/** `duty`: a selfie on every duty (every ride). `day`: on the first duty of the day (India time) only. */
export type SelfieMode = 'duty' | 'day';
export interface TripSelfieRule { on: boolean; mode: SelfieMode }

export interface SelfieRules {
  /** Off: Local and Rental duty need no selfie at all. */
  enabled: boolean;
  local: Record<LocalMode, TripSelfieRule>;
  trip: Record<TripService, TripSelfieRule>;
  version: number;
}

const TRIP_RULE: TripSelfieRule = { on: true, mode: 'duty' };
const LOCAL_RULE: TripSelfieRule = { on: true, mode: 'day' };

export const SELFIE_DEFAULTS: SelfieRules = {
  enabled: true, local: { pickup_drop: LOCAL_RULE, rental: LOCAL_RULE },
  trip: { one_way: TRIP_RULE, round_trip: TRIP_RULE, multicity: TRIP_RULE, airport: TRIP_RULE },
  version: 0,
};

const ruleOf = (v: any, usual: TripSelfieRule): TripSelfieRule => ({ on: v?.on !== false, mode: v?.mode === 'day' || v?.mode === 'duty' ? v.mode : usual.mode });
const tripRule = (v: any) => ruleOf(v, TRIP_RULE);
const localRule = (v: any) => ruleOf(v, LOCAL_RULE);

/** The saved rules, from settings/operations (defaults until saved: on; Local and Rental once a day, the others every duty). */
export function selfieRulesOf(ops: Record<string, any> | null | undefined): SelfieRules {
  const r = ops?.driverSelfie;
  if (!r || typeof r !== 'object') return SELFIE_DEFAULTS;
  return {
    enabled: r.enabled !== false,
    local: { pickup_drop: localRule(r.local?.pickup_drop), rental: localRule(r.local?.rental) },
    trip: { one_way: tripRule(r.trip?.one_way), round_trip: tripRule(r.trip?.round_trip), multicity: tripRule(r.trip?.multicity), airport: tripRule(r.trip?.airport) },
    version: Number.isInteger(r.version) ? r.version : 0,
  };
}

/** Which of the other duties a booking is; null for Local and Rental (the caller passes `local`) and anything unknown. */
export function tripServiceOf(b: { tripType?: unknown; service?: unknown; multicity?: unknown; pricing?: any }, local: boolean): TripService | null {
  if (local) return null;
  const tripType = typeof b.tripType === 'string' ? b.tripType.trim() : '';
  const service = typeof b.service === 'string' ? b.service.toLowerCase() : '';
  if (b.multicity || tripType === 'Multicity' || /multi\s*city/.test(service)) return 'multicity';
  if (tripType === 'Airport Taxi' || b.pricing?.model === 'airport_transfer' || /airport/.test(service)) return 'airport';
  if (tripType === 'Round Trip') return 'round_trip';
  if (tripType === 'One Way' || tripType === '') return 'one_way';
  return null;
}

/** A service's own rule. Local and Rental are also off when the daily selfie is switched off. */
export function selfieRuleFor(service: TripService | LocalMode, rules: SelfieRules): TripSelfieRule {
  if (service === 'pickup_drop' || service === 'rental') return rules.enabled ? rules.local[service] : { on: false, mode: rules.local[service].mode };
  return rules.trip[service];
}

/** Whether this duty's trip check asks for a selfie. An unknown service (null) always does, as before. */
export function tripSelfieNeeded(service: TripService | LocalMode | null, rules: SelfieRules, lastTakenMs: number | null, nowMs: number): boolean {
  if (!service) return true;
  const rule = selfieRuleFor(service, rules);
  if (!rule.on) return false;
  return rule.mode === 'duty' || lastTakenMs === null || nowMs >= selfieValidUntil(lastTakenMs);
}

/** The end of the day (India time) a selfie was taken on. */
export function selfieValidUntil(takenMs: number): number {
  return Math.floor((takenMs + IST_OFFSET_MS) / DAY_MS + 1) * DAY_MS - IST_OFFSET_MS;
}

/** When a ride last took the duty's selfie (local_shifts.selfieUsedAt); null when none has. */
export const selfieUsedMs = (shift: { selfieUsedAt?: any } | null | undefined): number | null => shift?.selfieUsedAt?.toMillis?.() ?? null;

/**
 * When the duty's selfie runs out for the first of these services; null when no selfie is needed. With "every duty", a
 * selfie that a ride has used (`usedMs`) is due again from the moment it was taken.
 */
export function selfieDueAt(takenMs: number | null, services: readonly LocalMode[], rules: SelfieRules, usedMs: number | null = null): number | null {
  if (!rules.enabled) return null;
  if (!services.length) return 0;
  const asked = services.map((s) => rules.local[s]).filter((r) => r.on);
  if (!asked.length) return null;
  if (takenMs === null) return 0;
  if (usedMs !== null && usedMs >= takenMs && asked.some((r) => r.mode === 'duty')) return takenMs;
  return selfieValidUntil(takenMs);
}

/** The selfie still counts for every one of these services. */
export function selfieFresh(takenMs: number | null, services: readonly LocalMode[], rules: SelfieRules, nowMs: number, usedMs: number | null = null): boolean {
  const due = selfieDueAt(takenMs, services, rules, usedMs);
  return due === null || nowMs < due;
}

/** When a duty's selfie was taken (null when it has none). */
export function selfieTakenMs(verification: { status?: unknown; submittedAt?: unknown } | null | undefined): number | null {
  if (!verification || verification.status !== 'Submitted') return null;
  const at = verification.submittedAt as { toMillis?: () => number } | number | null | undefined;
  const ms = typeof at === 'number' ? at : at?.toMillis?.();
  return typeof ms === 'number' && Number.isFinite(ms) ? ms : null;
}

/** What the driver is told when a new selfie is needed. */
export function selfieNeededText(takenMs: number | null): string {
  return takenMs === null ? 'Take your selfie for today’s duty first.' : 'Your selfie has run out. Take a new selfie to keep taking orders.';
}
