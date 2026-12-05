// Local or Outstation, for a booking as the vendor app reads it. The server's line is 40 km one way
// (functions/src/domain/pricing.ts isOutstation, serviceName).
import type { VendorBooking } from '../types/operations';

export type DutyArea = 'Local' | 'Outstation';

const LOCAL_MAX_KM = 40;

export function dutyAreaOf(b: Pick<VendorBooking, 'tripType' | 'includedKm'>): DutyArea {
  if (b.tripType === 'Local' || b.tripType === 'Rental') return 'Local';
  if (b.tripType === 'Round Trip' || b.tripType === 'Multicity') return 'Outstation';
  // An airport transfer or a One Way goes by its distance; an airport one with none recorded is a city transfer.
  if (b.includedKm > 0) return b.includedKm <= LOCAL_MAX_KM ? 'Local' : 'Outstation';
  return b.tripType === 'Airport' ? 'Local' : 'Outstation';
}
