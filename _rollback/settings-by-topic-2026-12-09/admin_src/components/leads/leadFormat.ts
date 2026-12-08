import { formatDateTime12 } from "../../utils/time";
import { money } from "../../utils/displayFormat";

export const dateTime = (ms: number | null | undefined) => (ms ? formatDateTime12(new Date(ms)) : "—");
export const rupees = (v: number | null | undefined) => (v === null || v === undefined ? "—" : money(v));

export function ago(ms: number, now: number): string {
  const mins = Math.max(0, Math.round((now - ms) / 60000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)} hr ago`;
  return `${Math.floor(mins / 1440)} days ago`;
}

export const routeText = (r: { pickup: string; drop: string }) => (r.pickup && r.drop ? `${r.pickup} → ${r.drop}` : r.pickup || r.drop || "—");

/** Start and end of India calendar days "YYYY-MM-DD"; empty text means no limit. */
export const dayStart = (iso: string) => (iso ? Date.parse(`${iso}T00:00:00+05:30`) : undefined);
export const dayEnd = (iso: string) => (iso ? Date.parse(`${iso}T23:59:59.999+05:30`) : undefined);

export const EVENT_TEXT: Record<string, string> = {
  visit: "Opened the site", trip_selected: "Chose a trip type", location_search: "Searched a place", pickup_set: "Chose pickup", drop_set: "Chose drop",
  schedule_set: "Chose date and time", fare_search: "Searched fares", login_started: "Started sign in", vehicle_selected: "Chose a vehicle",
  review_opened: "Opened booking review", validation_error: "Saw a form error", assistance_shown: "Help card shown", assistance_dismissed: "Help card closed",
  continue_booking: "Chose Continue Booking", payment_started: "Started payment", payment_failed: "Payment did not finish", ping: "Still on the page",
};
