// Which open duty rings on the driver's screen, and when. Only Local Pickup & Drop and Hourly Rental ring, and only once the
// pickup is near (an immediate booking, or a scheduled one inside its last 15 minutes); everything booked ahead waits on the
// Bookings page, where any driver may take it. A duty rings first for the drivers close to its pickup (or heading that way
// with Go-To) and, if it is still open a little later, for everyone else.
import type { MarketplaceOffer } from '../types/driver';
import { haversineKm, isValidLatLng, type LatLng } from './geo';

/** As the server's instant release (functions/src/marketplace.ts LOCAL_INSTANT_MINUTES). */
export const INSTANT_MS = 15 * 60_000;
/** How long the nearby drivers have a duty to themselves. */
export const PRIORITY_MS = 2 * 60_000;
/** A pickup this close (straight line) counts as nearby. */
export const PRIORITY_KM = 5;

/** As the server's isLocalBooking. */
export const isLocalOrRental = (o: Pick<MarketplaceOffer, 'tripType' | 'service'>): boolean => o.tripType === 'Local Rental' || (o.tripType === 'One Way' && o.service === 'Local');

/** A local or rental duty wanted now: the pickup is at most 15 minutes away, or no time was booked. */
export const isWantedNow = (o: Pick<MarketplaceOffer, 'tripType' | 'service' | 'pickupMs'>, now: number): boolean => isLocalOrRental(o) && (!o.pickupMs || o.pickupMs - now <= INSTANT_MS);

type RingOffer = Pick<MarketplaceOffer, 'tripType' | 'service' | 'pickupMs' | 'publishedMs' | 'pickup'>;

/** Whether this duty should ring for a driver now. `headingThere`: Go-To is on, so the duty is already known to be on their way. */
export function ringsNow(o: RingOffer, { now, here, headingThere }: { now: number; here?: LatLng | null; headingThere?: boolean }): boolean {
  if (!isWantedNow(o, now)) return false;
  if (headingThere) return true;
  if (isValidLatLng(here) && isValidLatLng(o.pickup) && haversineKm(here, o.pickup) <= PRIORITY_KM) return true;
  // Everyone else waits, counted from when the duty became wanted: published, or 15 minutes before its pickup.
  const since = Math.max(o.publishedMs || 0, o.pickupMs ? o.pickupMs - INSTANT_MS : 0);
  return !since || now - since >= PRIORITY_MS;
}
