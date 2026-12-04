// Reporting time: the time a driver is shown for a duty. It is some minutes before the booked pickup (15 unless the office
// saved another value in Booking rules & penalties). An 8:00 AM pickup is shown as 7:45 AM.
// The same rule as the server's (functions/src/domain/bookingRules.ts reportingMsOf), which also decides Late Arrival.
// Only what is shown changes: everything the app works out (when a trip may start, location sharing, cancellation charges)
// still uses the booked pickup time.

export const DEFAULT_REPORTING_MINUTES = 15;
const MAX_REPORTING_MINUTES = 240;

const minutesOf = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_REPORTING_MINUTES ? v : null);

/** settings/operations → the minutes saved by the office. */
export function parseReportingMinutes(operations: Record<string, unknown> | undefined): number {
  const rules = operations?.bookingRules as { reportingMinutesBefore?: unknown } | undefined;
  return minutesOf(rules?.reportingMinutesBefore) ?? DEFAULT_REPORTING_MINUTES;
}

/** The service a duty counts as (functions/src/domain/publishing.ts autoTripTypeOf). */
export function serviceKind(names: unknown[]): string {
  const has = (re: RegExp) => names.some((x) => typeof x === 'string' && re.test(x));
  if (has(/airport/i)) return 'airport';
  if (has(/multi/i)) return 'multicity';
  if (has(/round/i)) return 'round_trip';
  if (has(/rental|hour/i)) return 'rental';
  if (has(/pickup\s*&|local/i)) return 'local';
  return 'one_way';
}

/** settings/operations → the services the office switched the reporting time off for. */
export function parseReportingOff(operations: Record<string, unknown> | undefined): string[] {
  const off = (operations?.bookingRules as { reportingOff?: unknown } | undefined)?.reportingOff;
  return Array.isArray(off) ? off.filter((t): t is string => typeof t === 'string') : [];
}

/** settings/operations → the services with no customer no-show wait. */
export function parseNoShowOff(operations: Record<string, unknown> | undefined): string[] {
  const off = (operations?.bookingRules as { customerNoShowOff?: unknown } | undefined)?.customerNoShowOff;
  return Array.isArray(off) ? off.filter((t): t is string => typeof t === 'string') : [];
}

/** The saved minutes for this duty's service: 0 (the pickup time itself) while that service is switched off. */
export function minutesForService(saved: number, off: string[] | undefined, duty: { tripType?: unknown; serviceType?: unknown; service?: unknown }): number {
  return off?.includes(serviceKind([duty.tripType, duty.serviceType, duty.service])) ? 0 : saved;
}

/** What a booking recorded when the duty was taken: when, and the minutes in force then. */
export interface DutyCommitment { atMs: number; minutes: number | null }

export function parseDutyCommitment(raw: unknown): DutyCommitment | null {
  const c = raw as { atMs?: unknown; terms?: { reportingMinutesBefore?: unknown } } | null | undefined;
  return c && typeof c.atMs === 'number' ? { atMs: c.atMs, minutes: minutesOf(c.terms?.reportingMinutesBefore) } : null;
}

/**
 * The reporting instant. A duty taken with less than `minutes` of notice (a late accept, or a "Ride now") reports that many
 * minutes after it was taken. `takenAtMs` is when it was taken; for a duty still open, now.
 */
export function reportingMs(pickupMs: number, minutes: number, takenAtMs: number | null = null): number {
  return Math.max(pickupMs - minutes * 60000, takenAtMs === null ? -Infinity : takenAtMs + minutes * 60000);
}

/** The reporting time of a duty this driver holds; null without a pickup time. */
export function tripReportAt(t: { pickupAt: Date | null; commitment?: DutyCommitment | null }, savedMinutes: number): Date | null {
  if (!t.pickupAt) return null;
  return new Date(reportingMs(t.pickupAt.getTime(), t.commitment?.minutes ?? savedMinutes, t.commitment?.atMs ?? null));
}

/** The instant to show for a duty: its reporting time (the booked pickup only where none was worked out). */
export const shownAt = (t: { pickupAt: Date | null; reportAt?: Date | null }): Date | null => t.reportAt ?? t.pickupAt;
