// Which open duty rings on the driver's screen, and when. Only Local Pickup & Drop and Hourly Rental ring: a "Ride now" at
// once, and a scheduled Pickup & Drop inside its last 15 minutes. Everything booked ahead waits on the Bookings page, where
// any driver may take it (a scheduled Rental stays there). A duty rings first for the drivers close to its pickup (or heading that way
// with Go-To) and, if it is still open a little later, for everyone else.
import type { LocalShift, MarketplaceOffer, TripDetails } from '../types/driver';
import { haversineKm, isValidLatLng, ROAD_FACTOR, type LatLng } from './geo';
import { localModeOf } from './localDuty';

/** As the server's instant release (functions/src/marketplace.ts LOCAL_INSTANT_MINUTES). */
export const INSTANT_MS = 15 * 60_000;
/** A "Ride now" pickup is at most this far ahead of its booking. */
const RIDE_NOW_NOTICE_MS = 40 * 60_000;
/** How long the nearby drivers have a duty to themselves. */
export const PRIORITY_MS = 2 * 60_000;
/** A pickup this close (straight line) counts as nearby. */
export const PRIORITY_KM = 5;
/** The longest Pickup & Drop that is still a local ride (as the server's LOCAL_PICKUP_DROP_MAX_KM). */
const LOCAL_MAX_KM = 40;
/** An assigned trip holds the driver from this long before its pickup until this long after it, if still not started. */
const HOLD_BEFORE_MS = 60 * 60_000;
const HOLD_AFTER_MS = 3 * 60 * 60_000;

type LocalOffer = Pick<MarketplaceOffer, 'tripType' | 'service'> & Partial<Pick<MarketplaceOffer, 'localDuty' | 'pickup' | 'drop' | 'distanceKm'>>;

/**
 * An Hourly Rental, or a Pickup & Drop inside one city. The server marks the duties of local bookings; without the mark (an
 * older or office-made booking) the two ends decide. `service` is the admin's own name for it, and `distanceKm` is the billed
 * distance, which can be far more than the road.
 */
export function isLocalOrRental(o: LocalOffer): boolean {
  if (o.tripType === 'Local Rental') return true;
  if (o.tripType !== 'One Way') return false;
  if (o.localDuty) return true;
  if (/airport|outstation|multicity/i.test(o.service)) return false;
  if (isValidLatLng(o.pickup) && isValidLatLng(o.drop)) return haversineKm(o.pickup, o.drop) * ROAD_FACTOR <= LOCAL_MAX_KM;
  return localModeOf(o) === 'pickup_drop' && !((o.distanceKm ?? 0) > LOCAL_MAX_KM);
}

/** As the server's DUTY_AREA_TOLERANCE_KM: a published pickup is rounded to about a kilometre. */
const DUTY_AREA_TOLERANCE_KM = 2;

/**
 * Whether the driver's running Local Duty serves an immediate duty, so it may ring and show (the server's localDutyProblem,
 * functions/src/domain/localShift.ts, from what the phone knows; the server checks again on every push and accept): a
 * running duty, not paused or ending, with this order type, a suitable duty vehicle, and the pickup in the duty area.
 * Being online is checked by the caller.
 */
export function onDutyFor(
  o: Pick<MarketplaceOffer, 'tripType' | 'pickup' | 'pickupMs' | 'eligibleClasses'>,
  shift: LocalShift | null | undefined,
  now: number,
): boolean {
  if (!shift || shift.status !== 'Active' || shift.paused || shift.endRequested) return false;
  const endMs = shift.endsAt?.getTime() ?? 0;
  if (endMs <= now) return false;
  if (!shift.services.includes(o.tripType === 'Local Rental' ? 'rental' : 'pickup_drop')) return false;
  if (o.eligibleClasses?.length && shift.vehicleClass && !o.eligibleClasses.includes(shift.vehicleClass)) return false;
  if (!shift.centre || !isValidLatLng(o.pickup) || haversineKm(o.pickup, shift.centre) > shift.radiusKm + DUTY_AREA_TOLERANCE_KM) return false;
  return !o.pickupMs || o.pickupMs <= endMs;
}

/** A trip in hand pauses new requests: one under way, or one whose pickup is close. A booking for later does not. */
export function isTripInHand(t: Pick<TripDetails, 'status' | 'subStatus' | 'pickupAt'>, now: number): boolean {
  if (t.status === 'Ongoing') return true;
  if (t.status !== 'Assigned') return false;
  if (t.subStatus !== 'Not Started' || !t.pickupAt) return true;
  const wait = t.pickupAt.getTime() - now;
  return wait <= HOLD_BEFORE_MS && wait >= -HOLD_AFTER_MS;
}

type WantedOffer = LocalOffer & Pick<MarketplaceOffer, 'pickupMs'> & Partial<Pick<MarketplaceOffer, 'publishedMs' | 'rideNow'>>;

/**
 * Booked with this little notice: a "Ride now" (the customer app sets those about 35 minutes ahead by default). The server
 * says so on the offer (from the booking's own notice); an older offer is judged from when it was published.
 */
const isRideNow = (o: WantedOffer): boolean =>
  typeof o.rideNow === 'boolean' ? o.rideNow : !!o.publishedMs && !!o.pickupMs && o.pickupMs - o.publishedMs <= RIDE_NOW_NOTICE_MS;

/**
 * An immediate local duty, shown on Local Duty (as functions/src/domain/localShift.ts immediateDuty): a "Ride now" or no
 * time booked, and a scheduled Pickup & Drop from 15 minutes before its pickup. A scheduled Rental stays on Bookings.
 */
export const isWantedNow = (o: WantedOffer, now: number): boolean =>
  isLocalOrRental(o) && (!o.pickupMs || isRideNow(o) || (o.tripType !== 'Local Rental' && o.pickupMs - now <= INSTANT_MS));

type RingOffer = WantedOffer & Pick<MarketplaceOffer, 'pickup'>;

/** Whether this duty should ring for a driver now. `headingThere`: Go-To is on, so the duty is already known to be on their way. */
export function ringsNow(o: RingOffer, { now, here, headingThere }: { now: number; here?: LatLng | null; headingThere?: boolean }): boolean {
  if (!isWantedNow(o, now)) return false;
  if (headingThere) return true;
  if (isValidLatLng(here) && isValidLatLng(o.pickup) && haversineKm(here, o.pickup) <= PRIORITY_KM) return true;
  // Everyone else waits, counted from when the duty became wanted: published, or 15 minutes before its pickup.
  const since = isRideNow(o) ? o.publishedMs || 0 : Math.max(o.publishedMs || 0, o.pickupMs ? o.pickupMs - INSTANT_MS : 0);
  return !since || now - since >= PRIORITY_MS;
}
