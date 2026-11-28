// Go-To: the driver is heading somewhere (usually home), so only the open duties that take them that way are offered.
// A duty qualifies when it ends closer to the place and picking it up does not turn the journey into a long detour.
// Distances are straight lines between the duty's published points (rounded to about 1 km), enough to tell the direction.
import type { MarketplaceOffer } from '../types/driver';
import { haversineKm, isValidLatLng, type LatLng } from './geo';

/** A drop this close to the place counts as getting there. */
const ARRIVE_KM = 8;
/** Otherwise the duty must bring the driver at least this much closer (less when the place itself is nearer than that). */
const MIN_CLOSER_KM = 5;
const MIN_CLOSER_SHARE = 0.3;
/** The whole way (to the pickup, the duty, then on to the place) may be this much longer than going straight there. */
const DETOUR_FACTOR = 1.3;
const DETOUR_SLACK_KM = 10;

type GoToOffer = Pick<MarketplaceOffer, 'pickup' | 'drop' | 'tripType'>;

/**
 * `here` is the driver's position; without it the duty is judged from its pickup.
 * A Round Trip comes back to where it began and an Hourly Rental has no destination, so neither takes the driver anywhere.
 */
export function isOnTheWay(offer: GoToOffer, place: LatLng, here?: LatLng | null): boolean {
  if (offer.tripType === 'Round Trip' || offer.tripType === 'Local Rental') return false;
  const { pickup, drop } = offer;
  // A duty whose points are not known cannot be shown to head the right way.
  if (!isValidLatLng(pickup) || !isValidLatLng(drop)) return false;
  const from = isValidLatLng(here) ? here : pickup;
  const direct = haversineKm(from, place);
  const left = haversineKm(drop, place);
  const way = haversineKm(from, pickup) + haversineKm(pickup, drop) + left;
  if (way > direct * DETOUR_FACTOR + DETOUR_SLACK_KM) return false;
  return left <= ARRIVE_KM || direct - left >= Math.min(MIN_CLOSER_KM, direct * MIN_CLOSER_SHARE);
}
