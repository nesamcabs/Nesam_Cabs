// The office's fuel rule (settings/operations.fuelRule, set on the admin "Rules & penalties" page): a CNG vehicle takes no
// Diesel / Petrol duty. The server holds to it (functions/src/domain/fuelRule.ts); this copy only decides which cars the
// Assign screen lets the partner choose. Keep the brand, service and exceptions the same.

type Doc = Record<string, any>;

export interface FuelRule {
  on: boolean;
  off: Record<string, string[]>;
}

export interface FuelFacts {
  cng: boolean;
  brand: string;
  service: string;
  /** The car the office assigned after the customer agreed: it is not held to the rule. */
  agreedVehicleId: string;
}

export function fuelRuleOf(ops: unknown): FuelRule {
  const saved = ((ops as Doc | null | undefined)?.fuelRule ?? {}) as Doc;
  return { on: saved.on !== false, off: (saved.off && typeof saved.off === 'object' ? saved.off : {}) as FuelRule['off'] };
}

/** What the rule needs to know about a booking document. */
export function fuelFactsOf(d: Doc): FuelFacts {
  const source = [d.bookingSource, d.source, d.brand].map((v) => String(v ?? '')).join(' ').toLowerCase();
  const raw = [d.tripType, d.service, d.serviceType, d.tourType].map((v) => String(v ?? '')).join(' ').toLowerCase();
  const service = /multi/.test(raw) ? 'multicity' : /airport/.test(raw) ? 'airport' : /round/.test(raw) ? 'round_trip' : /rental|hour/.test(raw) ? 'rental'
    : /local|pickup\s*(&|and)\s*drop/.test(raw) || d.pricing?.model === 'local_pickup_drop' || d.autoReleaseEligible === true ? 'local' : 'one_way';
  const category = String(d.vehicleCategory || d.vehicle || '').trim().toLowerCase();
  // Auto and Bike duties are never checked.
  const autoOrBike = /(^|[^a-z])(bike|scooter|scooty|motor ?cycle|two[- ]?wheeler)s?([^a-z]|$)/.test(category) || /^(e[- ]?|electric |cng )?auto(?![a-z])|rickshaw/.test(category)
    || d.dutyClass === 'auto' || d.dutyClass === 'bike';
  return {
    cng: autoOrBike || d.fuelType === 'cng' || d.pricing?.fuelType === 'cng',
    brand: /one[-_]?way/.test(source) ? 'onewaycarrentals' : /people/.test(source) ? 'people_taxi' : 'nesam',
    service,
    agreedVehicleId: String(d.vehicleSubstitute?.vehicleId ?? ''),
  };
}

export function fuelRuleBlocks(rule: FuelRule, duty: FuelFacts | undefined, vehicle: { id: string; fuelType?: string }): boolean {
  if (!rule.on || !duty || duty.cng || duty.agreedVehicleId === vehicle.id || !/cng/i.test(vehicle.fuelType ?? '')) return false;
  const off = rule.off[duty.brand];
  return !(Array.isArray(off) && off.includes(duty.service));
}
