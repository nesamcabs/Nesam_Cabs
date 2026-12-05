import type { MarketplaceOffer, TripDetails } from '../../types/driver';
import { formatDate, formatTime12 } from '../../utils/time';
import { formatINR } from '../../utils/format';
import { shownAt } from '../../utils/reporting';

const TZ = 'Asia/Kolkata';

const dayKey = (v: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(v);

/** "Today" / "Tomorrow" / "07 Oct 2026" in India time; empty when the pickup instant is unknown. */
export function dayLabel(at: Date | null, now: number): string {
  if (!at) return '';
  const k = dayKey(at);
  if (k === dayKey(new Date(now))) return 'Today';
  if (k === dayKey(new Date(now + 86400000))) return 'Tomorrow';
  return formatDate(at);
}

/** "19 Oct" */
export function shortDate(at: Date | null): string {
  return at ? at.toLocaleDateString('en-IN', { timeZone: TZ, day: '2-digit', month: 'short' }) : '';
}

/** The date and time shown for an assigned duty: its reporting time. */
export function tripWhen(t: Pick<TripDetails, 'pickupAt' | 'reportAt' | 'scheduledDate' | 'scheduledTime'>): { date: string; time: string } {
  const at = shownAt(t);
  if (at) return { date: formatDate(at), time: formatTime12(at) };
  return { date: t.scheduledDate || 'Date to be confirmed', time: t.scheduledTime || '' };
}

/** The booked pickup time of an assigned duty ("08:45 PM"); '' when the booking does not say. The reporting time comes earlier. */
export const pickupTimeText = (t: Pick<TripDetails, 'pickupAt'>): string => (t.pickupAt ? formatTime12(t.pickupAt) : '');

/** The date and time shown for an open duty: the booked pickup time as it was. The reporting time shows once the duty is taken. */
export function offerWhen(o: Pick<MarketplaceOffer, 'travelDate' | 'pickupTime' | 'pickupMs'>): { date: string; time: string; key: string } {
  // The date filter keeps grouping by the travel date.
  if (o.pickupMs) return { date: formatDate(new Date(o.pickupMs)), time: formatTime12(new Date(o.pickupMs)), key: o.travelDate || '' };
  return { date: o.travelDate || 'Date to be confirmed', time: o.pickupTime || '', key: o.travelDate || '' };
}

export const kmText = (km: number) => (km > 0 ? `${Math.round(km)} km` : '');

export function tripStageLabel(t: TripDetails): string {
  if (t.status === 'Completed' || t.subStatus === 'Trip Ended') return 'Completed';
  if (t.subStatus === 'Trip Started') return 'On trip';
  if (t.subStatus === 'Reached Pickup') return t.boardingVerified ? 'Ready to start' : 'Boarding OTP';
  return t.verificationSubmitted ? 'Heading to pickup' : 'Confirmed';
}

export const tripIsActive = (t: TripDetails) => t.subStatus !== 'Not Started' || t.verificationSubmitted;

/** How long after its pickup time an unstarted trip still counts as active by itself (as long as it holds the driver). */
const DUE_FOR_MS = 3 * 3600000;
/** The pickup time has come and the driver has not started: the trip turns active on its own. */
export const pickupTimeCame = (t: TripDetails, now: number) =>
  t.status === 'Assigned' && !tripIsActive(t) && !!t.pickupAt && now >= t.pickupAt.getTime() && now - t.pickupAt.getTime() <= DUE_FOR_MS;

/**
 * A fleet driver is never shown the partner payout: only what is to be (or was) collected from the customer, and what the
 * customer had paid before that.
 */
function fleetCash(t: TripDetails): { amount: string; caption: string } {
  const paid = t.totalPaid ?? 0;
  const due = t.balanceDue ?? Math.max(0, t.fareAmount - paid);
  const taken = t.cashAtTripEnd;
  // After Trip End the paid total includes what the driver took, so that is left out of the advance.
  if (taken !== undefined) return { amount: `Collected ${formatINR(taken)}`, caption: `Advance paid ${formatINR(Math.max(0, paid - taken))}` };
  return {
    amount: due > 0 ? `Collect ${formatINR(due)}` : 'Nothing to collect',
    caption: `${t.status === 'Completed' ? 'Customer paid' : 'Advance paid'} ${formatINR(paid)}`,
  };
}

export function payoutLabel(t: TripDetails): string {
  if (t.fleetTrip) return fleetCash(t).amount;
  return t.payoutRecorded ? formatINR(t.driverEarnings) : 'Not recorded';
}

export function payoutCaption(t: TripDetails): string {
  if (t.fleetTrip) return fleetCash(t).caption;
  if (!t.payoutRecorded) return 'Payout not recorded yet';
  return t.payoutFinalized ? 'Finalized by NESAM finance' : 'Agreed payout';
}

/** "6 hours", "90 minutes", "1 hour 30 minutes" */
export function durationText(ms: number): string {
  const min = Math.round(ms / 60000);
  const h = Math.floor(min / 60);
  const m = min % 60;
  const parts = [h ? `${h} hour${h === 1 ? '' : 's'}` : '', m ? `${m} minute${m === 1 ? '' : 's'}` : ''].filter(Boolean);
  return parts.join(' ') || '0 minutes';
}

/**
 * When the first trip step ("Reached Pickup") opens. The server refuses it earlier than its configured window before the
 * pickup time; the screen only mirrors that. With no rules or no pickup time it never blocks — the server's own message
 * is shown if it refuses.
 */
export function arrivalWindow(trip: Pick<TripDetails, 'pickupAt' | 'localMode'>, rules: { startWindowMs: number } | null, now: number): { open: boolean; opensAt: Date | null } {
  // A Local or Rental ride has no start window: it can be run as soon as it is accepted.
  if (!rules || !trip.pickupAt || trip.localMode) return { open: true, opensAt: null };
  const opensAt = new Date(trip.pickupAt.getTime() - rules.startWindowMs);
  return { open: now >= opensAt.getTime(), opensAt };
}
