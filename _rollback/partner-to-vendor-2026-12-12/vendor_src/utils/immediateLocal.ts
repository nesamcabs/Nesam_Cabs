// Immediate Local / Rental work belongs to drivers on duty and never appears on the vendor's Open Duties. The same rule as
// the server's immediateLocalModeOf (functions/src/domain/localShift.ts), which refuses a vendor's claim of one, and the
// driver app's utils/dispatch.ts isWantedNow: an Hourly Rental or a city Pickup & Drop that is a "Ride now" or has no
// pickup time, and a scheduled Pickup & Drop from 15 minutes before its pickup. A scheduled Rental stays listed.
import type { MarketTrip } from '../types/operations';

const INSTANT_MS = 15 * 60_000;
const RIDE_NOW_NOTICE_MS = 40 * 60_000;
/** The longest Pickup & Drop that is still a local ride, and what turns a straight line into a road estimate. */
const LOCAL_MAX_KM = 40;
const ROAD_FACTOR = 1.3;

type Place = { lat?: number; lng?: number };
const isPoint = (p: Place): p is { lat: number; lng: number } => typeof p.lat === 'number' && typeof p.lng === 'number' && !(p.lat === 0 && p.lng === 0);

function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

type Offer = Pick<MarketTrip, 'tripType' | 'service' | 'pickup' | 'drop' | 'distanceKm' | 'pickupMs' | 'publishedMs' | 'localDuty' | 'rideNow'>;

function localKind(t: Offer): 'rental' | 'pickup_drop' | null {
  if (t.tripType === 'Local Rental') return 'rental';
  if (t.tripType !== 'One Way') return null;
  if (t.localDuty) return 'pickup_drop';
  if (/airport|outstation|multicity/i.test(t.service)) return null;
  if (isPoint(t.pickup) && isPoint(t.drop)) return kmBetween(t.pickup, t.drop) * ROAD_FACTOR <= LOCAL_MAX_KM ? 'pickup_drop' : null;
  return /pickup\s*(&|and)\s*drop|local/i.test(t.service) && !(t.distanceKm > LOCAL_MAX_KM) ? 'pickup_drop' : null;
}

/** An Hourly Rental or a city Pickup & Drop, immediate or booked ahead. */
export const isLocalTrip = (t: Offer): boolean => localKind(t) !== null;

export function isImmediateLocal(t: Offer, now: number): boolean {
  const kind = localKind(t);
  if (!kind) return false;
  if (!t.pickupMs) return true;
  const rideNow = typeof t.rideNow === 'boolean' ? t.rideNow : !!t.publishedMs && t.pickupMs - t.publishedMs <= RIDE_NOW_NOTICE_MS;
  return rideNow || (kind === 'pickup_drop' && t.pickupMs - now <= INSTANT_MS);
}
