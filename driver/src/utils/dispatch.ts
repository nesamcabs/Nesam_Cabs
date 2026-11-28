// Which open duty rings on the driver's screen, and when. Only Local Pickup & Drop and Hourly Rental ring, and only once the
// pickup is near (an immediate booking, or a scheduled one inside its last 15 minutes); everything booked ahead waits on the
// Bookings page, where any driver may take it. A duty rings first for the drivers close to its pickup (or heading that way
// with Go-To) and, if it is still open a little later, for everyone else.
import type { MarketplaceOffer, TripDetails } from '../types/driver';
import { haversineKm, isValidLatLng, type LatLng } from './geo';
import { localModeOf } from './localDuty';

/** As the server's instant release (functions/src/marketplace.ts LOCAL_INSTANT_MINUTES). */
export const INSTANT_MS = 15 * 60_000;
/** How long the nearby drivers have a duty to themselves. */
export const PRIORITY_MS = 2 * 60_000;
/** A pickup this close (straight line) counts as nearby. */
export const PRIORITY_KM = 5;
/** The longest Pickup & Drop that is still a local ride (as the server's LOCAL_PICKUP_DROP_MAX_KM). */
const LOCAL_MAX_KM = 40;
/** An assigned trip holds the driver from this long before its pickup until this long after it, if still not started. */
const HOLD_BEFORE_MS = 60 * 60_000;
const HOLD_AFTER_MS = 3 * 60 * 60_000;

/** As the server's isLocalBooking: `service` is the admin's own service name, so the trip type and distance decide. */
export const isLocalOrRental = (o: Pick<MarketplaceOffer, 'tripType' | 'service'> & { distanceKm?: number }): boolean => {
  const mode = localModeOf(o);
  if (mode === 'rental') return o.tripType === 'Local Rental';
  return mode === 'pickup_drop' && o.tripType === 'One Way' && !((o.distanceKm ?? 0) > LOCAL_MAX_KM);
};

/** A trip in hand pauses new requests: one under way, or one whose pickup is close. A booking for later does not. */
export function isTripInHand(t: Pick<TripDetails, 'status' | 'subStatus' | 'pickupAt'>, now: number): boolean {
  if (t.status === 'Ongoing') return true;
  if (t.status !== 'Assigned') return false;
  if (t.subStatus !== 'Not Started' || !t.pickupAt) return true;
  const wait = t.pickupAt.getTime() - now;
  return wait <= HOLD_BEFORE_MS && wait >= -HOLD_AFTER_MS;
}

/** A local or rental duty wanted now: the pickup is at most 15 minutes away, or no time was booked. */
export const isWantedNow = (o: Pick<MarketplaceOffer, 'tripType' | 'service' | 'pickupMs'> & { distanceKm?: number }, now: number): boolean => isLocalOrRental(o) && (!o.pickupMs || o.pickupMs - now <= INSTANT_MS);

type RingOffer = Pick<MarketplaceOffer, 'tripType' | 'service' | 'pickupMs' | 'publishedMs' | 'pickup'> & { distanceKm?: number };

/** Whether this duty should ring for a driver now. `headingThere`: Go-To is on, so the duty is already known to be on their way. */
export function ringsNow(o: RingOffer, { now, here, headingThere }: { now: number; here?: LatLng | null; headingThere?: boolean }): boolean {
  if (!isWantedNow(o, now)) return false;
  if (headingThere) return true;
  if (isValidLatLng(here) && isValidLatLng(o.pickup) && haversineKm(here, o.pickup) <= PRIORITY_KM) return true;
  // Everyone else waits, counted from when the duty became wanted: published, or 15 minutes before its pickup.
  const since = Math.max(o.publishedMs || 0, o.pickupMs ? o.pickupMs - INSTANT_MS : 0);
  return !since || now - since >= PRIORITY_MS;
}
