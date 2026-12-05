import { useSyncExternalStore } from "react";
import type { Booking } from "../../types";
import { bookingRulesOf, pickupMsOf, reportingMsOf, type BookingRules } from "../../domain/bookingRules";
import { refDate, refTime } from "../../domain/officeStage";
import { subscribeToDocument } from "../../services/adminFirestoreService";

/**
 * A duty's reporting time (when the driver has to be at the pickup), for every place the admin shows a pickup time. The
 * minutes come from Service & Fare Settings → Booking rules & penalties; a duty already taken keeps the ones it was taken with.
 */

// Tables show one of these per row, so they all share a single listener on the settings document.
let saved: BookingRules = bookingRulesOf(null);
let stop: (() => void) | null = null;
const listeners = new Set<() => void>();
const publish = (next: BookingRules) => { saved = next; listeners.forEach((l) => l()); };

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stop) stop = subscribeToDocument<Record<string, unknown>>("settings/operations", (d) => publish(bookingRulesOf(d ?? null)), () => undefined);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { stop?.(); stop = null; }
  };
}

export const useReportingRules = (): BookingRules => useSyncExternalStore(subscribe, () => saved);

/** "9:45 AM"; with the date when it falls on another day than the pickup; "" when the duty has no pickup time. */
export function reportingText(b: Booking, rules: BookingRules): string {
  const doc = b as unknown as Record<string, unknown>;
  const at = reportingMsOf(doc, rules);
  if (at === null) return doc.pickupChoice === "now" ? "set when accepted" : "";
  const when = new Date(at);
  const pickup = pickupMsOf(doc);
  return pickup !== null && refDate(new Date(pickup)) !== refDate(when) ? `${refDate(when)}, ${refTime(when)}` : refTime(when);
}

/** The small "Report by 9:45 AM" line under a pickup time. */
export default function ReportingTime({ b }: { b: Booking }) {
  const text = reportingText(b, useReportingRules());
  // "9:45 AM" never breaks between the time and AM / PM in a narrow column.
  return text ? <small className="ds-report">Report by {text.replace(/ (AM|PM)$/, "\u00a0$1")}</small> : null;
}
