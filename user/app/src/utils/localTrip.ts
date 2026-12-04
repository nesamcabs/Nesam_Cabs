// Local Pickup & Drop and Hourly Rental: how to tell them apart from the other services, and their cancellation rule.
// Pure (no Firebase), so the rule is tested on its own and the ride screens and the cancel flow share it.
import { LOCAL_ARRIVED_CANCELLATION_FEE } from '../config/constants';
import type { TripRecord } from '../types';

/**
 * Local Pickup & Drop or Hourly Rental. Pickup & Drop is a One Way inside one city: the server's "Local" service, or
 * (if it names it differently) a short city trip of 40 km or less that is not Outstation or Airport.
 */
export function isLocalBooking(t: Pick<TripRecord, 'tripType' | 'service' | 'distanceKm'>): boolean {
  if (t.tripType === 'Local Rental') return true;
  return t.tripType === 'One Way' && t.service !== 'Outstation' && t.service !== 'Airport' && (t.service === 'Local' || (t.distanceKm > 0 && t.distanceKm <= 40));
}

export interface LocalCancellation {
  allowed: true;
  fee: number;
  explanation: string;
}

/**
 * Cancelling a Local / Rental ride that can still be cancelled (not started): free while a cab is found and while the driver
 * is on the way; once the driver has reached the pickup (booking still Assigned, the rider not yet on board) a ₹50 fee applies.
 */
export interface LocalCharges {
  before: number;
  after: number;
}

/** The office's charges for a vehicle (settings/operations.bookingRules.localCancellation), read as the server reads them. */
export function localChargesFor(saved: unknown, categoryId: string): LocalCharges {
  if (!saved || typeof saved !== 'object') return { before: 0, after: LOCAL_ARRIVED_CANCELLATION_FEE };
  const of = (key: 'before' | 'after') => {
    const row = (saved as Record<string, { enabled?: unknown; amounts?: Record<string, unknown> } | undefined>)[key];
    const amount = row?.enabled === true ? row.amounts?.[categoryId] : 0;
    return typeof amount === 'number' && Number.isInteger(amount) && amount > 0 ? amount : 0;
  };
  return { before: of('before'), after: of('after') };
}

export function localCancellation(t: Pick<TripRecord, 'status' | 'phase'>, charges: LocalCharges = { before: 0, after: LOCAL_ARRIVED_CANCELLATION_FEE }): LocalCancellation {
  const { before, after } = charges;
  const free = 'Free cancellation — no charge applies.';
  if (t.status === 'Assigned' && t.phase === 'driver_arrived') {
    return { allowed: true, fee: after, explanation: after ? `Your driver has reached the pickup, so a ₹${after} cancellation fee applies.` : free };
  }
  const onTheWay = t.phase === 'driver_assigned' || t.phase === 'driver_en_route';
  if (onTheWay && before) return { allowed: true, fee: before, explanation: `Your driver is on the way, so a ₹${before} cancellation fee applies.` };
  if (before) return { allowed: true, fee: 0, explanation: 'Free until a driver is assigned.' };
  if (!after) return { allowed: true, fee: 0, explanation: free };
  return { allowed: true, fee: 0, explanation: onTheWay ? `Free until your driver reaches the pickup (₹${after} after that).` : 'Free until your driver reaches the pickup.' };
}
