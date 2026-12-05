// The six service names every Nesam app shows: Local, Rental, One Way, Round Trip, Multicity, Airport. Local is a Pickup & Drop
// inside one city. Display only: stored values ("Local Rental", "Airport Taxi", ...) and the rules that read them stay as they
// are. Shared with the customer website (@core). Driver: utils/tripName.ts. Admin: domain/serviceNames.ts.
import { isLocalBooking } from './localTrip';
import type { TripRecord, TripType } from '../types';

export type TripLabel = 'Local' | 'Rental' | 'One Way' | 'Round Trip' | 'Multicity' | 'Airport';

/** What a stored booking says about its service. `tripType` is read as text: older and office bookings store more than the app's four. */
export interface StoredTrip {
  tripType?: unknown;
  service?: unknown;
  tourType?: unknown;
  distanceKm?: unknown;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function storedTripLabel(b: StoredTrip): TripLabel {
  const tripType = str(b.tripType);
  const service = str(b.service);
  const raw = `${tripType} ${service} ${str(b.tourType)}`.toLowerCase();
  // A Multicity tour is stored as a Round Trip through its cities, so it is recognised first.
  if (/multi/.test(raw)) return 'Multicity';
  if (/airport/.test(raw)) return 'Airport';
  if (/round/.test(raw)) return 'Round Trip';
  if (/rental|hour/.test(raw)) return 'Rental';
  if (/^local|pickup\s*(&|and)\s*drop/i.test(tripType)) return 'Local';
  const km = typeof b.distanceKm === 'number' ? b.distanceKm : 0;
  return isLocalBooking({ tripType: 'One Way', service, distanceKm: km }) ? 'Local' : 'One Way';
}

/** The name of a customer's booking. `serviceLabel` is set when the record was read, from everything it stores. */
export const tripLabel = (t: Pick<TripRecord, 'tripType' | 'service' | 'distanceKm' | 'serviceLabel'>): TripLabel =>
  t.serviceLabel ?? storedTripLabel(t);

/** The name of the trip being booked. `local`: a Pickup & Drop inside one city. */
export function draftTripLabel(d: { tripType: TripType; multicity?: boolean; local?: boolean }): TripLabel {
  if (d.multicity) return 'Multicity';
  if (d.tripType === 'Airport Taxi') return 'Airport';
  if (d.tripType === 'Round Trip') return 'Round Trip';
  if (d.tripType === 'Local Rental') return 'Rental';
  return d.local ? 'Local' : 'One Way';
}
