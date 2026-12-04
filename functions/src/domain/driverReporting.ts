// The time a driver is told for a duty, in messages sent to them: the reporting time, the same one the Driver app shows and
// Late Arrival is judged by (domain/bookingRules.ts). Vendors and customers keep being told the booked pickup time.
import { BookingRules, commitmentOf, pickupMsOf, reportingMinutesOf, reportingMsOf } from './bookingRules';
import { formatDateTime12 } from './time';

type Doc = Record<string, any>;

/**
 * The reporting instant to tell a driver. A duty someone holds uses the minutes it was taken with. For a duty being offered
 * or given now, pass it without its old commitment: it reports the saved minutes before pickup, or that long from now when
 * less notice is left.
 */
export function driverReportingMs(b: Doc, rules: BookingRules, nowMs: number): number | null {
  if (commitmentOf(b)) return reportingMsOf(b, rules);
  const pickup = pickupMsOf(b);
  if (pickup === null) return null;
  const before = reportingMinutesOf(b, rules) * 60000;
  return Math.max(pickup - before, nowMs + before);
}

/** " · Report by 01 Dec 2026, 07:45 AM", or "" when the duty has no pickup time. */
export function driverReportText(b: Doc, rules: BookingRules, nowMs = Date.now()): string {
  const at = driverReportingMs(b, rules, nowMs);
  return at === null ? '' : ` · Report by ${formatDateTime12(new Date(at))}`;
}

/** The booking as it is for someone who does not hold it yet: an earlier holder's commitment says nothing about them. */
export const asOffered = (b: Doc): Doc => ({ ...b, partnerCommitment: undefined });
