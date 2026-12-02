/**
 * Fuel on the office screens. "Requested fuel" is only what the booking itself saved when it was created
 * (functions/src/domain/fuel.ts); it is never guessed from the vehicle class or the assigned car.
 */
export const FUEL_NOT_SPECIFIED = "Not specified";
export const REQUESTED_FUELS = ["Diesel", "CNG", FUEL_NOT_SPECIFIED] as const;
export type RequestedFuel = (typeof REQUESTED_FUELS)[number];

export function requestedFuelOf(b: object): RequestedFuel {
  const v = String((b as { fuelType?: unknown }).fuelType ?? "").trim().toLowerCase();
  if (v === "cng") return "CNG";
  if (v === "diesel") return "Diesel";
  return FUEL_NOT_SPECIFIED;
}

/** The fuel written on an assigned vehicle's own record; '' when the record has none. */
export function vehicleFuelOf(v: { fuelType?: string; fuel?: string } | null | undefined): string {
  const raw = String(v?.fuelType || v?.fuel || "").trim();
  if (!raw) return "";
  if (/cng/i.test(raw)) return "CNG";
  if (/diesel/i.test(raw)) return "Diesel";
  return raw;
}

/** The assigned car's fuel when it is not the one requested (including when none was recorded as requested); '' otherwise. */
export function differingVehicleFuel(b: object, v: { fuelType?: string; fuel?: string } | null | undefined): string {
  const has = vehicleFuelOf(v);
  return has && has !== requestedFuelOf(b) ? has : "";
}
