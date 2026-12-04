// The office's fuel rule (settings/operations.fuelRule, set on the admin "Rules & penalties" page): a CNG vehicle takes no
// Diesel / Petrol duty. The server holds to it (functions/src/domain/fuelRule.ts); this copy only decides what the app lists.
// The server stamps each published duty with brandId and fuelService; one published without them is listed as before.
import { dutyTierOf } from './cabTier';

export interface FuelDuty {
  fuelType?: string;
  brandId?: string;
  fuelService?: string;
  vehicleCategory?: string;
  dutyClass?: string;
}

export function fuelRuleHides(ops: unknown, duty: FuelDuty, vehicle: object | null | undefined): boolean {
  const rule = ((ops as { fuelRule?: { on?: unknown; off?: Record<string, unknown> } } | null | undefined)?.fuelRule ?? {});
  const car = (vehicle ?? {}) as { fuelType?: unknown; fuel?: unknown };
  if (rule.on === false || !/cng/i.test(String(car.fuelType || car.fuel || ''))) return false;
  if (duty.fuelType === 'cng' || !duty.brandId || !duty.fuelService) return false;
  const tier = dutyTierOf({ name: duty.vehicleCategory, dutyClass: duty.dutyClass });
  if (tier === 'auto' || tier === 'bike') return false;
  const off = rule.off?.[duty.brandId];
  return !(Array.isArray(off) && off.includes(duty.fuelService));
}
