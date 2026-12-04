// Which fuel of vehicle may serve a duty (the office's rule of 4 Dec 2026), switched on the admin "Rules & Limits" page.
//
//   A Diesel / Petrol duty takes a Diesel or Petrol vehicle, never a CNG one.
//   A CNG duty takes a CNG, Diesel or Petrol vehicle.
//
// settings/operations.fuelRule, written by the office only:
//   on            false: no fuel check anywhere
//   off.{brand}   the services the rule is switched off for, for that brand
// Nothing saved means on for every brand and service. Auto and Bike duties are never checked (they are not sold on a
// Diesel rate), and a vehicle with no fuel on record, or an Electric one, is not held back. The check is made when a vehicle
// is given a duty, not again at the trip start. The office may pass it with "Customer agreed to a different vehicle".
//
// Copies: driver/src/utils/fuelRule.ts, vendor/src/utils/fuelRule.ts, admin/src/domain/fuelRule.ts. Change them together.
import { localOnlyClassOf } from './localPricing';
import { bookingDutyFacts, dutyLocalMode } from './localShift';
import { DUTY_TYPES, dutyTypeOf, type DutyType } from './vendorDriverDuties';

export const FUEL_RULE_BRANDS = ['nesam', 'people_taxi', 'onewaycarrentals'] as const;
export type FuelBrand = (typeof FUEL_RULE_BRANDS)[number];

export interface FuelRule {
  on: boolean;
  off: Record<FuelBrand, DutyType[]>;
}

export const FUEL_RULE_MESSAGE = 'This is a Diesel / Petrol duty, so a CNG vehicle cannot take it.';

type Doc = Record<string, any>;

export function fuelRuleOf(ops: unknown): FuelRule {
  const saved = ((ops as Doc | null | undefined)?.fuelRule ?? {}) as Doc;
  const listOf = (v: unknown): DutyType[] => (Array.isArray(v) ? DUTY_TYPES.filter((t) => v.includes(t)) : []);
  return {
    on: saved.on !== false,
    off: Object.fromEntries(FUEL_RULE_BRANDS.map((brand) => [brand, listOf(saved.off?.[brand])])) as FuelRule['off'],
  };
}

/** The brand of a booking or published duty. */
export function fuelBrandOf(d: Doc): FuelBrand {
  const raw = [d.brandId, d.bookingSource, d.source, d.brand].map((v) => String(v ?? '')).join(' ').toLowerCase();
  if (/one[-_]?way/.test(raw)) return 'onewaycarrentals';
  return /people/.test(raw) ? 'people_taxi' : 'nesam';
}

/** The service a booking or published duty counts as here; a One Way inside one city is Local. */
export function fuelServiceOf(d: Doc): DutyType | null {
  if ((DUTY_TYPES as readonly string[]).includes(d.fuelService)) return d.fuelService as DutyType;
  const named = dutyTypeOf(d);
  return named === 'one_way' && dutyLocalMode(bookingDutyFacts(d)) === 'pickup_drop' ? 'local' : named;
}

export const isCngVehicle = (v: Doc | null | undefined): boolean => /cng/i.test(String(v?.fuelType || v?.fuel || ''));

/** Why this vehicle's fuel may not serve this duty ('' when it may). No rule given means no check. */
export function fuelRuleBlocker(rule: FuelRule | undefined, duty: Doc, vehicle: Doc | null | undefined): string {
  if (!rule?.on || !isCngVehicle(vehicle)) return '';
  if ([duty.fuelType, duty.pricing?.fuelType].includes('cng')) return '';
  if (localOnlyClassOf(duty.vehicleCategory || duty.vehicle) || duty.dutyClass === 'auto' || duty.dutyClass === 'bike') return '';
  const off = rule.off[fuelBrandOf(duty)];
  const service = fuelServiceOf(duty);
  const applies = service ? !off.includes(service) : off.length < DUTY_TYPES.length;
  return applies ? FUEL_RULE_MESSAGE : '';
}
