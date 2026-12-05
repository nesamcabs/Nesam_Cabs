// Which duty types the NESAM office lets a driver be offered and take (rule of 1 Dec 2026 for vendor drivers; owner drivers
// added on 4 Dec 2026).
//
// settings/vendor_driver_duties, written by the office only:
//   off              the types switched off for every vendor driver (it does not apply to owner drivers)
//   drivers.{id}.off one driver's own list; for a vendor driver it replaces the general one, for an owner driver it is the
//                    types they cannot switch on from their phone
// Nothing saved means every type is on. A trip the office or the vendor assigns directly is never touched: this only
// decides what is offered to a driver and what they may take themselves.
//
// The driver app (driver/src/utils/officeDuties.ts) and the admin (admin/src/domain/vendorDriverDuties.ts) read the same
// document; change the three together.
import { bookingDutyFacts, dutyLocalMode, type LocalMode } from './localShift';

export const DUTY_TYPES = ['local', 'rental', 'one_way', 'round_trip', 'multicity', 'airport'] as const;
export type DutyType = (typeof DUTY_TYPES)[number];

export const DUTY_TYPE_LABEL: Record<DutyType, string> = {
  local: 'Local', rental: 'Rental', one_way: 'One Way', round_trip: 'Round Trip', multicity: 'Multicity', airport: 'Airport',
};

export const VENDOR_DRIVER_DUTIES_PATH = 'settings/vendor_driver_duties';

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** The duty type of a booking or published duty, read as the driver app names it (utils/tripName.ts); null when it is none of the six. */
export function dutyTypeOf(d: { tripType?: unknown; service?: unknown; serviceType?: unknown; tourType?: unknown; pricing?: { model?: unknown } | null }): DutyType | null {
  const raw = [d.tripType, d.service, d.serviceType, d.tourType].map(str).join(' ').toLowerCase();
  // A Multicity tour is stored as a Round Trip through its cities, so it is recognised first.
  if (/multi/.test(raw)) return 'multicity';
  if (/airport/.test(raw)) return 'airport';
  if (/round/.test(raw)) return 'round_trip';
  if (/rental|hour/.test(raw)) return 'rental';
  // A pickup and drop inside one city is stored as a One Way trip named "Local".
  if (/local|pickup\s*(&|and)\s*drop/.test(raw) || str(d.pricing?.model) === 'local_pickup_drop') return 'local';
  if (/one|drop|outstation/.test(raw)) return 'one_way';
  return null;
}

const cleanList = (v: unknown): DutyType[] => (Array.isArray(v) ? DUTY_TYPES.filter((t) => v.includes(t)) : []);

/** The types switched off for this driver: their own list when the office gave one, else (vendor drivers only) the general list. */
export function dutyTypesOff(settings: unknown, driverId: string, fleet = true): DutyType[] {
  const s = (settings && typeof settings === 'object' ? settings : {}) as { off?: unknown; drivers?: Record<string, { off?: unknown } | undefined> };
  const own = s.drivers?.[driverId];
  return cleanList(own && Array.isArray(own.off) ? own.off : fleet ? s.off : []);
}

/**
 * Why the office does not let this driver take the duty ('' when they may). `localMode` is how the duty rings: a short One Way
 * inside a city is a Local order even when its name does not say so. It is read from the booking unless the caller has it.
 */
export function dutyTypeBlocker(
  settings: unknown, driverId: string, driver: { vendorId?: unknown }, duty: Parameters<typeof dutyTypeOf>[0] & Record<string, unknown>,
  localMode: LocalMode | null = dutyLocalMode(bookingDutyFacts(duty)),
): string {
  const named = dutyTypeOf(duty);
  const type = named === 'one_way' && localMode === 'pickup_drop' ? 'local' : named;
  return type && dutyTypesOff(settings, driverId, !!str(driver.vendorId)).includes(type)
    ? `NESAM office has switched off ${DUTY_TYPE_LABEL[type]} duties for you. Call the office to change this.`
    : '';
}
