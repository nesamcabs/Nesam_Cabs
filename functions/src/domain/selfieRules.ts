// Driver selfie for Local / Rental duty (Admin → Service & Fare Settings → Driver verification), as pure rules.
// A selfie is asked when the driver goes on duty, and again once it has run out for a service the duty serves:
// with N selfies a day for a service, one lasts 24/N hours, and never past midnight (India time), so the first duty of a
// day always asks and a driver is never asked more than N times a day. Saved in settings/operations under `driverSelfie`.
import type { LocalMode } from './localShift';

export const SELFIE_SERVICES: readonly LocalMode[] = ['pickup_drop', 'rental'];
export const MAX_SELFIES_PER_DAY = 6;
const DAY_MS = 86400000;
const IST_OFFSET_MS = 5.5 * 3600000;

export interface SelfieRules {
  /** Off: Local and Rental duty need no selfie at all. */
  enabled: boolean;
  /** How many selfies a day each service asks for (1 = once a day). */
  perDay: Record<LocalMode, number>;
  version: number;
}

export const SELFIE_DEFAULTS: SelfieRules = { enabled: true, perDay: { pickup_drop: 1, rental: 1 }, version: 0 };

const count = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_SELFIES_PER_DAY ? (v as number) : 1);

/** The saved rules, from settings/operations (defaults until saved: on, once a day for both services). */
export function selfieRulesOf(ops: Record<string, any> | null | undefined): SelfieRules {
  const r = ops?.driverSelfie;
  if (!r || typeof r !== 'object') return SELFIE_DEFAULTS;
  return {
    enabled: r.enabled !== false,
    perDay: { pickup_drop: count(r.perDay?.pickup_drop), rental: count(r.perDay?.rental) },
    version: Number.isInteger(r.version) ? r.version : 0,
  };
}

/** When a selfie taken at `takenMs` stops counting for a service asking `perDay` a day. */
export function selfieValidUntil(takenMs: number, perDay: number): number {
  const midnight = Math.floor((takenMs + IST_OFFSET_MS) / DAY_MS + 1) * DAY_MS - IST_OFFSET_MS;
  return Math.min(takenMs + DAY_MS / count(perDay), midnight);
}

/** When the duty's selfie runs out for the first of these services; null when no selfie is needed. */
export function selfieDueAt(takenMs: number | null, services: readonly LocalMode[], rules: SelfieRules): number | null {
  if (!rules.enabled) return null;
  if (takenMs === null || !services.length) return 0;
  return Math.min(...services.map((s) => selfieValidUntil(takenMs, rules.perDay[s])));
}

/** The selfie still counts for every one of these services. */
export function selfieFresh(takenMs: number | null, services: readonly LocalMode[], rules: SelfieRules, nowMs: number): boolean {
  const due = selfieDueAt(takenMs, services, rules);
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
