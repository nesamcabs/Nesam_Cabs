/**
 * Which duty types the office lets a driver be offered and take (settings/vendor_driver_duties):
 * `off` for every vendor driver, and `drivers.{id}.off`, one driver's own list (it replaces the general one for a vendor
 * driver; for an owner driver it is the only one, and locks those switches on their phone).
 * The server holds to it (functions/src/domain/vendorDriverDuties.ts) and the driver app shows it
 * (driver/src/utils/officeDuties.ts); change the three together. Pure.
 */
export const DUTY_TYPES = [
  { id: "local", label: "Local", hint: "Pickup and drop inside a city; rings while On Duty" },
  { id: "rental", label: "Rental", hint: "Hourly packages; rings while On Duty" },
  { id: "one_way", label: "One Way", hint: "Outstation drop" },
  { id: "round_trip", label: "Round Trip", hint: "Outstation, there and back" },
  { id: "multicity", label: "Multicity", hint: "A tour through several cities" },
  { id: "airport", label: "Airport", hint: "Airport pickup and drop" },
] as const;
export type DutyTypeId = (typeof DUTY_TYPES)[number]["id"];

export interface VendorDriverDutySettings {
  off?: unknown;
  drivers?: Record<string, { off?: unknown } | undefined>;
}

const cleanList = (v: unknown): DutyTypeId[] => (Array.isArray(v) ? DUTY_TYPES.map((t) => t.id).filter((id) => v.includes(id)) : []);

/** The types switched off for every vendor driver. */
export const generalOff = (s: VendorDriverDutySettings | null | undefined): DutyTypeId[] => cleanList(s?.off);

/** A driver's own list, or null while they follow the general setting. */
export function ownOff(s: VendorDriverDutySettings | null | undefined, driverId: string): DutyTypeId[] | null {
  const own = s?.drivers?.[driverId];
  return own && Array.isArray(own.off) ? cleanList(own.off) : null;
}

/** "All duty types on", or the ones that are off, in words. */
export function offSummary(off: readonly DutyTypeId[]): string {
  if (!off.length) return "all duty types on";
  if (off.length === DUTY_TYPES.length) return "every duty type off";
  return `${DUTY_TYPES.filter((t) => off.includes(t.id)).map((t) => t.label).join(", ")} off`;
}
