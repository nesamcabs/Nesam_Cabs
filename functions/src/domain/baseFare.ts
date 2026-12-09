// Base fare (Service & Fare Settings → Extra charges → Base fare): a fixed starting amount that covers the first X km of a trip.
// One switch per service (One Way, Round Trip, Multicity, Airport Taxi) and, per vehicle, what the customer pays, what the partner
// gets and the km the amount covers. Kilometres beyond it are charged at the vehicle's usual per-km rate, driver allowance (bata)
// and every other charge work as before. A service that is switched off, or a vehicle with no amount, keeps the fare as it was.
// The record is common to every brand: business_config/base_fare (saved by baseFareConfig.ts, audited and versioned).
import type { TariffClass } from './tariff';

export const BASE_FARE_SERVICES = ['One Way', 'Round Trip', 'Multicity', 'Airport Taxi'] as const;
export type BaseFareService = (typeof BASE_FARE_SERVICES)[number];

/** The vehicle classes that can have a base fare: the cars. Auto and Bike run only inside the city. */
export const BASE_FARE_CLASSES: readonly TariffClass[] = ['hatchback', 'sedan', 'suv', 'suv7', 'innova', 'crysta'];

/** Rupees and km, as the admin entered them (the same GST treatment as the vehicle's per-km rate). */
export interface BaseFareRate { customer: number; partner: number; km: number }

export interface BaseFareConfig {
  /** A service with no entry here, or false, is off. */
  enabled: Partial<Record<BaseFareService, boolean>>;
  rates: Partial<Record<TariffClass, Partial<Record<BaseFareService, BaseFareRate>>>>;
  version: number;
}

export const MAX_BASE_FARE = 1_000_000;
export const MAX_BASE_KM = 5000;

const num = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v * 100) / 100 : null);

/** One vehicle's amounts, or null when they are not a usable set (customer amount and km above zero; the partner amount may be zero). */
export function parseBaseFareRate(v: unknown): BaseFareRate | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const customer = num(o.customer, MAX_BASE_FARE), partner = num(o.partner, MAX_BASE_FARE), km = num(o.km, MAX_BASE_KM);
  if (customer === null || partner === null || km === null || !(customer > 0) || !(km > 0)) return null;
  return { customer, partner, km };
}

export function parseBaseFare(d: Record<string, unknown> | undefined | null): BaseFareConfig {
  const enabled: BaseFareConfig['enabled'] = {};
  const en = (d?.enabled && typeof d.enabled === 'object' ? d.enabled : {}) as Record<string, unknown>;
  for (const s of BASE_FARE_SERVICES) if (en[s] === true) enabled[s] = true;
  const rates: BaseFareConfig['rates'] = {};
  const raw = (d?.rates && typeof d.rates === 'object' ? d.rates : {}) as Record<string, unknown>;
  for (const cls of BASE_FARE_CLASSES) {
    const byService = (raw[cls] && typeof raw[cls] === 'object' ? raw[cls] : {}) as Record<string, unknown>;
    const out: Partial<Record<BaseFareService, BaseFareRate>> = {};
    for (const s of BASE_FARE_SERVICES) { const r = parseBaseFareRate(byService[s]); if (r) out[s] = r; }
    if (Object.keys(out).length) rates[cls] = out;
  }
  return { enabled, rates, version: typeof d?.version === 'number' ? d.version : 0 };
}

/** The base fare of a vehicle in a service: null when the service is off, the vehicle has none, or nothing is configured (the fare is then unchanged). */
export function baseFareFor(config: BaseFareConfig | null | undefined, service: BaseFareService, tariffClass: TariffClass | null | undefined): BaseFareRate | null {
  if (!config || !tariffClass || config.enabled[service] !== true) return null;
  return config.rates[tariffClass]?.[service] ?? null;
}
