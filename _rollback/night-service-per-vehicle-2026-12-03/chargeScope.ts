// Where an extra setting applies (Service & Fare Settings → Extra charges): the office switches services and vehicle classes OFF.
// Only the switched-off ones are stored, so a record saved before this (no lists) applies everywhere, as it always did.

export const CHARGE_SERVICES = ['One Way', 'Round Trip', 'Multicity', 'Airport Taxi', 'Local Rental'] as const;
export const CHARGE_CLASSES = ['hatchback', 'sedan', 'suv', 'suv7', 'innova', 'crysta'] as const;

export interface OffScope {
  offServices?: string[];
  offClasses?: string[];
}

const known = (v: unknown, list: readonly string[]): string[] => (Array.isArray(v) ? list.filter((x) => v.includes(x)) : []);

export function parseOffScope(d: Record<string, unknown> | undefined | null): OffScope {
  const offServices = known(d?.offServices, CHARGE_SERVICES);
  const offClasses = known(d?.offClasses, CHARGE_CLASSES);
  return { ...(offServices.length ? { offServices } : {}), ...(offClasses.length ? { offClasses } : {}) };
}

/** True when this service or this vehicle class is switched off. A trip with no car class (Auto, Bike) is never switched off by class. */
export function isSwitchedOff(scope: OffScope, service?: string | null, vehicleClass?: string | null): boolean {
  return (!!service && !!scope.offServices?.includes(service)) || (!!vehicleClass && !!scope.offClasses?.includes(vehicleClass));
}
