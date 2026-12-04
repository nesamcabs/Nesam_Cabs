// Which duty types the NESAM office has switched off for a driver (settings/vendor_driver_duties, written by the office
// only): `off` for every vendor driver, and `drivers.{id}.off`, one driver's own list (it replaces the general one for a
// vendor driver; for an owner driver it is the only one, and locks those switches). The server
// holds to the same document (functions/src/domain/vendorDriverDuties.ts); change them together. This copy only decides
// what the app lists and shows. An owner driver also has their own switches (services/drivePrefs.ts).
import { isLocalOrRental } from './dispatch';
import { TRIP_NAMES, tripName } from './tripName';

/** The saved codes, in the order of TRIP_NAMES. */
const CODES = ['local', 'rental', 'one_way', 'round_trip', 'multicity', 'airport'];

/** The trip names (as in TRIP_NAMES) the office has switched off for this driver. Nothing saved means every type is on. */
export function officeDutiesOff(settings: unknown, driverId: string, fleet = true): string[] {
  const s = (settings && typeof settings === 'object' ? settings : {}) as { off?: unknown; drivers?: Record<string, { off?: unknown } | undefined> };
  const own = s.drivers?.[driverId];
  const list: unknown = own && Array.isArray(own.off) ? own.off : fleet ? s.off : [];
  return Array.isArray(list) ? TRIP_NAMES.filter((_, i) => list.includes(CODES[i])) : [];
}

/** The name an office switch goes by for a duty: a short in-city One Way that rings as a local order counts as Local. */
export function officeTypeName(o: Parameters<typeof tripName>[0] & Parameters<typeof isLocalOrRental>[0]): string {
  const name = tripName(o);
  return name === 'One Way' && isLocalOrRental(o) ? 'Local' : name;
}
