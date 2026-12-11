// Local or Outstation, for a trip as the driver app reads it. The same grouping as the vendor app's utils/dutyArea.ts;
// the server's line is 40 km one way (functions/src/domain/pricing.ts isOutstation, serviceName).
import type { TripDetails } from '../types/driver';

export type DutyArea = 'Local' | 'Outstation';
export const DUTY_AREAS: readonly DutyArea[] = ['Local', 'Outstation'];

const LOCAL_MAX_KM = 40;

export function dutyAreaOf(t: Pick<TripDetails, 'serviceType' | 'localMode' | 'includedKm' | 'distanceKm'>): DutyArea {
  if (t.serviceType === 'Round Trip' || t.serviceType === 'Multicity') return 'Outstation';
  if (t.serviceType === 'Local' || t.serviceType === 'Rental' || t.localMode) return 'Local';
  // An airport transfer or a One Way goes by its distance; an airport one with none recorded is a city transfer.
  const km = t.includedKm || t.distanceKm || 0;
  if (km > 0) return km <= LOCAL_MAX_KM ? 'Local' : 'Outstation';
  return t.serviceType === 'Airport' ? 'Local' : 'Outstation';
}
