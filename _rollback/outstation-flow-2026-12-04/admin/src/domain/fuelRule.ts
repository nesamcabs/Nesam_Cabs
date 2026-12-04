/**
 * Which fuel of vehicle may serve a duty (settings/operations.fuelRule), set on Service & Fare Settings → Rules & penalties:
 * a Diesel / Petrol duty never takes a CNG vehicle; a CNG duty takes CNG, Diesel or Petrol. The server holds to it
 * (functions/src/domain/fuelRule.ts); the driver and Nesam Partner apps mirror it (their utils/fuelRule.ts). Change the
 * four together. Pure.
 */
import { getBookingSource } from "./bookingSource";
import { localOnlyClassOf } from "./localPricing";
import { DUTY_TYPES, type DutyTypeId } from "./vendorDriverDuties";

export const FUEL_BRANDS = [
  { id: "nesam", label: "Nesam" },
  { id: "people_taxi", label: "People Taxi" },
  { id: "onewaycarrentals", label: "One Way Car Rentals" },
] as const;
export type FuelBrandId = (typeof FUEL_BRANDS)[number]["id"];

export interface FuelRuleForm {
  on: boolean;
  off: Record<FuelBrandId, DutyTypeId[]>;
}

type Doc = Record<string, any>;

export function fuelRuleOf(ops: unknown): FuelRuleForm {
  const saved = ((ops as Doc | null | undefined)?.fuelRule ?? {}) as Doc;
  const listOf = (v: unknown): DutyTypeId[] => (Array.isArray(v) ? DUTY_TYPES.map((t) => t.id).filter((id) => v.includes(id)) : []);
  return { on: saved.on !== false, off: Object.fromEntries(FUEL_BRANDS.map((b) => [b.id, listOf(saved.off?.[b.id])])) as FuelRuleForm["off"] };
}

function serviceOf(b: Doc): DutyTypeId | null {
  const raw = [b.tripType, b.service, b.serviceType, b.tourType].map((v) => String(v ?? "")).join(" ").toLowerCase();
  if (/multi/.test(raw)) return "multicity";
  if (/airport/.test(raw)) return "airport";
  if (/round/.test(raw)) return "round_trip";
  if (/rental|hour/.test(raw)) return "rental";
  if (/local|pickup\s*(&|and)\s*drop/.test(raw) || b.pricing?.model === "local_pickup_drop" || b.autoReleaseEligible === true) return "local";
  return /one|drop|outstation/.test(raw) ? "one_way" : null;
}

export const isCngVehicle = (v: object | null | undefined): boolean => /cng/i.test(String((v as Doc | null | undefined)?.fuelType || (v as Doc | null | undefined)?.fuel || ""));

/** True when the rule keeps this vehicle off this booking. The server decides; this only warns the office beforehand. */
export function fuelRuleBlocks(ops: unknown, booking: object, vehicle: object | null | undefined): boolean {
  const rule = fuelRuleOf(ops);
  const b = booking as Doc;
  if (!rule.on || !isCngVehicle(vehicle) || [b.fuelType, b.pricing?.fuelType].includes("cng")) return false;
  if (localOnlyClassOf(b.vehicleCategory || b.vehicle) || b.dutyClass === "auto" || b.dutyClass === "bike") return false;
  const off = rule.off[getBookingSource(b)];
  const service = serviceOf(b);
  return service ? !off.includes(service) : off.length < DUTY_TYPES.length;
}
