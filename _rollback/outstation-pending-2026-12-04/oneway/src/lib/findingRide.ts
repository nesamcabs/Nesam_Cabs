// "Ride now" while no driver has accepted it yet. Until one does, it is still being found: it is not listed as an
// upcoming booking, and the Local / Rental sheet shows its search instead of a new booking.
import type { TripRecord } from '@core/types';
import { isLocalBooking } from '@core/utils/localTrip';
import { wasScheduled } from '@/lib/schedule';

/** A pickup within this long of booking is "Ride now" (unless the rider chose that time themselves). */
const RIDE_NOW_WINDOW_MS = 45 * 60 * 1000;
/** A search left open this long past its pickup is listed with the bookings again, so it can never be lost from sight. */
const STALE_AFTER_MS = 2 * 60 * 60 * 1000;
const SEARCHING: TripRecord['phase'][] = ['awaiting_review', 'arranging', 'partner_confirmed'];

/** Ride now: a Local / Rental ride booked for the earliest pickup. */
export function isRideNow(t: TripRecord): boolean {
  return isLocalBooking(t) && !wasScheduled(t.id) && !!t.scheduledAt && !!t.createdAt && t.scheduledAt.getTime() - t.createdAt.getTime() <= RIDE_NOW_WINDOW_MS;
}

export function isFindingRide(t: TripRecord, now = Date.now()): boolean {
  if (t.status === 'Cancelled' || t.status === 'Rejected' || t.status === 'Completed') return false;
  return SEARCHING.includes(t.phase) && isRideNow(t) && now - t.scheduledAt!.getTime() < STALE_AFTER_MS;
}

/** An accepted scheduled ride becomes the ride in hand this long before its pickup. */
const DUE_WITHIN_MS = 60 * 60 * 1000;
/** An accepted ride still not started this long after its pickup is no longer treated as one in hand. */
const ABANDONED_AFTER_MS = 12 * 60 * 60 * 1000;
const UNDER_WAY: TripRecord['phase'][] = ['driver_en_route', 'driver_arrived', 'in_trip'];

/** The Local / Rental ride in hand: being searched, accepted and due, or on the road. It stays on its sheet until it ends. */
export function isCurrentLocalRide(t: TripRecord, now = Date.now()): boolean {
  if (!isLocalBooking(t) || t.status === 'Cancelled' || t.status === 'Rejected' || t.status === 'Completed') return false;
  if (t.status === 'Ongoing' || UNDER_WAY.includes(t.phase)) return true;
  if (t.phase !== 'driver_assigned') return isFindingRide(t, now);
  const at = t.scheduledAt?.getTime();
  return at == null || (at - now <= DUE_WITHIN_MS && now - at < ABANDONED_AFTER_MS);
}
