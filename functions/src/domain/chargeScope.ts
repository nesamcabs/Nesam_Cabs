// Where an extra setting applies (Service & Fare Settings → Extra charges): the office switches services and vehicle classes OFF.
// Only the switched-off ones are stored, so a record saved before this (no lists) applies everywhere, as it always did.

import { fareServiceKey } from '../fareScope';
import { isOutstation } from './pricing';

export const CHARGE_SERVICES = ['Local', 'Local Rental', 'One Way', 'Round Trip', 'Multicity', 'Airport Taxi'] as const;
/** The service a trip counts as here: a One Way trip that stays inside one city (Pickup & Drop) is "Local", not "One Way". */
export function chargeServiceOf(trip: { tripType: string; multicity?: unknown; distanceKm: number; sameDistrict?: boolean }): string {
  if (trip.multicity) return 'Multicity';
  const local = trip.tripType === 'One Way' && !isOutstation(trip.distanceKm) && trip.sameDistrict !== false;
  return local ? 'Local' : fareServiceKey(trip.tripType);
}

/** The car rate classes, then Auto and Bike (local vehicles: they only ever run Local and Local Rental). */
export const CHARGE_CLASSES = ['hatchback', 'sedan', 'suv', 'suv7', 'innova', 'crysta', 'auto', 'bike'] as const;

export interface OffScope {
  offServices?: string[];
  offClasses?: string[];
  /** Services switched off for one vehicle class only, e.g. { sedan: ['Airport Taxi'] }. */
  offByClass?: Record<string, string[]>;
}

const known = (v: unknown, list: readonly string[]): string[] => (Array.isArray(v) ? list.filter((x) => v.includes(x)) : []);

export function parseOffScope(d: Record<string, unknown> | undefined | null): OffScope {
  const offServices = known(d?.offServices, CHARGE_SERVICES);
  const offClasses = known(d?.offClasses, CHARGE_CLASSES);
  const byClass = (d?.offByClass ?? {}) as Record<string, unknown>;
  const offByClass = Object.fromEntries(CHARGE_CLASSES.map((c) => [c, known(byClass[c], CHARGE_SERVICES)] as const).filter(([, list]) => list.length));
  return { ...(offServices.length ? { offServices } : {}), ...(offClasses.length ? { offClasses } : {}), ...(Object.keys(offByClass).length ? { offByClass } : {}) };
}

/** True when this service, this vehicle class, or this service for this vehicle class is switched off. A trip with no class is never switched off by class. */
export function isSwitchedOff(scope: OffScope, service?: string | null, vehicleClass?: string | null): boolean {
  return (!!service && !!scope.offServices?.includes(service)) || (!!vehicleClass && !!scope.offClasses?.includes(vehicleClass))
    || (!!service && !!vehicleClass && !!scope.offByClass?.[vehicleClass]?.includes(service));
}
