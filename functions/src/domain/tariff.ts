import { withBookedAddOnFare } from './bookingAddOns';
import { withNightAllowanceFare, type NightAllowanceCharge } from './nightAllowance';
import type { BaseFareConfig, BaseFareRate } from './baseFare';
import { isSwitchedOff, parseOffScope } from './chargeScope';
import { withPlatformFeeFare, type PlatformFeeCharge } from './platformFee';
import { withLocalPassThroughFare, type LocalSnapshot } from './localCharges';
import { rideFare, rideParts, type LocalRule, type RentalRow, type RideQuote } from './localPricing';
import { withHillChargeFare } from './hillCharge';
import { withDemandChargeFare } from './demandCharge';
import { HillStationConfig, parseHillStationConfig } from './hillStations';
import { gstComponents, withFareGst, validGstRule, type FareGstPolicies, type GstSnapshot, balanceGst, DEFAULT_GST_RATE } from './gst';
// Confirmed customer tariffs and normal partner rates (Tariff & Operations v2.0, 09 Oct 2026).
//
// Everything is computed in integer PAISE, so 13.50/km or 12.60/km never accumulate
// floating-point error. Customer totals are rounded half-up to the whole rupee (the
// existing fare engine's explicit rounding); partner entitlements keep paise.
//
// Only what is CONFIRMED is calculated. Unresolved items are gated, never guessed:
//   D01/D02 rental distance + partner overtime · D04 tax · D05 add-on units ·
//   D06 missing state rates · D07 multi-city · D08 fixed-route zones · D15 city boundaries.
// A missing rate is `null`, never zero.
import { FareBreakdown } from './types';
import { ExtraChargesConfig, ExtraChargesSnapshot, parseExtraCharges } from './extraCharges';
import {
  DEFAULT_TIME_BASED, SLAB_LABEL, TimeBasedClassRates, TimeBasedSettings, TimeBasedSnapshot, SlabAmounts, SlabId, istInstant, istMinutes, morningEligible,
  nextDayFirstSlab, resolveTimeBasedFinal, sameDaySlabs, slabsOf, fullDaySlab, morningCutoffOf, slabLabel, morningLabel, nextDayLabel, parsePackageNames, cleanPackageName, isExtraSlabId, MAX_EXTRA_SLABS, type ExtraSlab,
} from './timeBased';
export type { TimeBasedClassRates, TimeBasedSettings, TimeBasedSnapshot } from './timeBased';
export { DEFAULT_TIME_BASED } from './timeBased';

// 'suv' is SUV 6+1 and 'suv7' is SUV 7+1. Like Innova, a class with no rates of its own keeps using the SUV rates (see classRates).
export type TariffClass = 'hatchback' | 'sedan' | 'suv' | 'suv7' | 'innova' | 'crysta';
export const TARIFF_CLASSES: readonly TariffClass[] = ['hatchback', 'sedan', 'suv', 'suv7', 'innova', 'crysta'];
/** Classes that price at the SUV rates until they have rates of their own. */
export const FALLS_BACK_TO_SUV = (c: TariffClass): boolean => c === 'innova' || c === 'suv7';
/**
 * Every vehicle class is priced from its own rates. Until an admin has entered a class's own rates it keeps using a sibling's
 * (Hatchback → Sedan; Innova and SUV 7+1 → SUV 6+1) so a quote never fails; entering its own rates ends that.
 */
export const FALLBACK_CLASS = (c: TariffClass): TariffClass | undefined => (c === 'innova' || c === 'suv7' ? 'suv' : c === 'hatchback' ? 'sedan' : undefined);

/**
 * One-way / round-trip / city-drop rates of a class. Tariffs saved before 'innova' existed priced Innova
 * as 'suv', so an Innova duty with no rate of its own keeps using the SUV rate (nothing changes until
 * an Innova rate is saved). The local-fare and rental-package sections never inherit.
 */
export function classRates<T>(m: Partial<Record<TariffClass, T>>, c: TariffClass): T | undefined {
  const fb = FALLBACK_CLASS(c);
  return m[c] ?? (fb ? m[fb] : undefined);
}

/** Rupees → paise, rejecting anything that is not a finite non-negative number. */
export const paise = (rupees: number): number => Math.round(rupees * 100);
export const rupeesOf = (p: number): number => p / 100;
/** Half-up rounding of paise to a whole rupee, returned in rupees. */
export const roundRupee = (p: number): number => Math.floor(p / 100 + 0.5);

/** Money in rupees at paise precision (two decimals, half-up). */
export const r2 = (n: number): number => Math.round((n + Math.sign(n) * Number.EPSILON) * 100) / 100;
/** GST on a taxable amount, half-up to the paise. Integer arithmetic: 5% of 5,050.00 is exactly 252.50. */
export function gstOn(taxable: number, rate: number): number {
  const taxablePaise = Math.round(taxable * 100);
  const basisPoints = Math.round(rate * 10000);
  return Math.floor((taxablePaise * basisPoints + 5000) / 10000) / 100;
}

/** KM carry one decimal place; amount = km × rate, in paise, half-up. */
export function kmAmountPaise(km: number, ratePaise: number): number {
  const tenths = Math.round(km * 10);
  return Math.floor((tenths * ratePaise) / 10 + 0.5);
}

/** A fare for `billedKm` where a base amount covers the first `coveredKm`: the base, plus each km beyond it at the per-km rate (paise). */
export function baseFarePaise(basePaise: number, coveredKm: number, billedKm: number, ratePaise: number): number {
  return basePaise + kmAmountPaise(Math.max(0, Math.round((billedKm - coveredKm) * 10) / 10), ratePaise);
}

/** Shows the base fare as its own line: it is taken out of the distance line, so the lines still add up to the package. */
function withBaseFareLine(fare: FareBreakdown, basePaise: number): FareBreakdown {
  return { ...fare, baseFare: r2(basePaise / 100), distanceFare: r2(fare.distanceFare - basePaise / 100) };
}

// ── Configuration ───────────────────────────────────────────────────────────

/** The CNG rate card of one vehicle class. All four rates together, or no CNG option; the extra-km rate falls back to the CNG customer rate. */
export interface CngRates { customerRate: number; customerBata: number; partnerRate: number; partnerBata: number; extraKmRate?: number; /** Round Trip: the daily minimum KM on the CNG card; absent = the class's normal daily minimum. */ minKmPerDay?: number; /** One Way: the minimum KM billed on the CNG card; absent = the normal One Way minimum. */ minKm?: number }
export interface OneWayRates { customerRate: number; customerBata: number; partnerRate: number; partnerBata: number; cng?: CngRates }
export interface RoundTripRates extends OneWayRates {
  minKmPerDay: number;
  /** Flat fare for a short same-day round trip (quoteRoundTripMini) and the first day of an evening-to-morning
   * overnight combo (quoteRoundTripOvernightCombo). Unset or 0 = neither slab is offered for this class. */
  miniFare?: number;
  miniPartnerFare?: number;
  /** Time-based round trip packages (5-hour, 8-hour, Morning Return). Absent = the class keeps calendar pricing. */
  timeBased?: TimeBasedClassRates;
}
export interface RentalRates { firstHour: number; laterHour: number; minHours: number; minTimeFare: number; partnerPerHour: number }
export interface CityDropRates { customerBase: number; customerExtraKm: number; partnerBase: number; partnerExtraKm: number }
export interface CityZone { id: string; name: string; lat: number; lng: number; radiusKm: number }

/** Outstation / round-trip usage beyond the package. Independent of the local-fare rates. */
export interface OutstationExtra { extraKmRate: number; waitingPerHour: number }
/** Airport base fare and partner base payout shared by every class (the older single setting). */
export interface AirportRates { customerBase: number; partnerBase: number }
/**
 * Airport transfer rates of one class, resolved Common → brand. The base fare covers the first `includedKm`; every KM beyond
 * is charged at `extraKmRate` (customer) and paid at `partnerExtraKmRate` (partner). Any rate missing = not configured.
 */
export interface AirportClassRates { customerBase?: number; partnerBase?: number; includedKm?: number; extraKmRate?: number; partnerExtraKmRate?: number; waitingPerHour?: number; cng?: AirportCngRates }
/** The airport CNG rate card of one class. Included KM unset = the standard included KM; waiting is the same on both fuels. */
export type AirportCngRates = Pick<AirportClassRates, 'customerBase' | 'partnerBase' | 'includedKm' | 'extraKmRate' | 'partnerExtraKmRate'>;
/** Local Pickup & Drop fare of one vehicle class in one city: max(road km, minKm) × rate. */
export interface LocalFareEntry { minKm: number; customerRate: number; partnerRate: number; extraKmRate: number; waitingPerHour: number; enabled: boolean }
/** Keyed by the canonical City record id in `locations`; `cityName` is a display copy only. */
/** One City's (or one zone's) Local Pickup & Drop fares. A zone carries the id of its City (`parentCityId`). */
export interface LocalCityFares { cityName: string; parentCityId?: string; classes: Partial<Record<TariffClass, LocalFareEntry>> }
export const RENTAL_HOURS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;
export type RentalHours = (typeof RENTAL_HOURS)[number];
export type GstMode = 'included' | 'excluded';
export interface RentalPackage { customerFare: number; partnerPayout: number; includedKm: number; extraKmRate: number; extraHourRate: number; gstMode: GstMode; enabled: boolean }
/** `packages` is keyed by the hour count ("4", "6", …). */
export interface RentalClassConfig { minHours?: number; packages: Partial<Record<string, RentalPackage>> }
/** Minimum rental hours of a category that has none saved yet. */
export const DEFAULT_RENTAL_MIN_HOURS: Readonly<Record<TariffClass, number>> = { hatchback: 1, sedan: 1, suv: 1, suv7: 1, innova: 1, crysta: 1 };

/** Brand-scoped fare override for a specific service and vehicle class. */
export interface RentalPackageRule { firstHourFare: number; additionalHourFare: number; partnerPerHour: number; includedKm: number; kmMode: 'per_hour' | 'per_trip'; extraKmRate: number; extraHourRate: number }
export function parseRentalPackageRule(value: unknown): RentalPackageRule | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as RentalPackageRule;
  if (!['per_hour', 'per_trip'].includes(r.kmMode)) return null;
  if (!['firstHourFare', 'additionalHourFare', 'partnerPerHour', 'includedKm', 'extraKmRate', 'extraHourRate'].every(key => typeof (r as any)[key] === 'number' && Number.isFinite((r as any)[key]) && (r as any)[key] > 0 && (r as any)[key] <= 100000)) return null;
  return { firstHourFare: r.firstHourFare, additionalHourFare: r.additionalHourFare, partnerPerHour: r.partnerPerHour, includedKm: r.includedKm, kmMode: r.kmMode, extraKmRate: r.extraKmRate, extraHourRate: r.extraHourRate };
}
export interface BrandFareOverride {
  rentalPackageRule?: RentalPackageRule;
  partnerWaitingPerHour?: number;
  partnerHillCharge?: number;
  partnerCarrierCharge?: number;
  /** Pet travel per trip for this vehicle: what the customer pays, and what the partner gets. Absent = the common pet charge (customer) / nothing (partner). */
  petCharge?: number;
  partnerPetCharge?: number;
  freeWaitingMinutes?: number;
  waitingRoundingMinutes?: number;
  waitingRoundingScope?: 'per_stop' | 'combined';
  taxTreatment?: 'no_gst' | 'tariff_gst';
  customerRate?: number;
  partnerRate?: number;
  customerBase?: number;
  partnerBase?: number;
  minKm?: number;
  minKmPerDay?: number;
  customerBata?: number;
  partnerBata?: number;
  extraKmRate?: number;
  /** CNG rate card (One Way, Round Trip, Airport Taxi and Multicity): a brand can set its own, anything not set inherits Common. */
  /** Airport Taxi CNG: base fare, partner base payout and the KM the base fare includes (cngPartnerRate / cngExtraKmRate are per extra KM). */
  cngCustomerBase?: number;
  cngPartnerBase?: number;
  cngMinKm?: number;
  cngCustomerRate?: number;
  cngCustomerBata?: number;
  cngPartnerRate?: number;
  cngPartnerBata?: number;
  cngExtraKmRate?: number;
  cngMinKmPerDay?: number;
  waitingPerHour?: number;
  hillCharge?: number;
  carrierCharge?: number;
  rentalPackages?: Record<string, { customerFare?: number; partnerPayout?: number; includedKm?: number; extraKmRate?: number; extraHourRate?: number }>;
  minRentalHours?: number;
  enabled?: boolean;
}

function parseFareGst(value: unknown): FareGstPolicies | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const result: FareGstPolicies = {};
  for (const brand of ['common','nesam','people_taxi','onewaycarrentals']) {
    const services = (value as FareGstPolicies)[brand];
    if (!services) continue;
    for (const service of ['One Way','Round Trip','Airport Taxi','Local Rental','Multicity']) {
      const policy = services[service];
      if (!policy) continue;
      const states = Object.fromEntries(Object.entries(policy.states ?? {}).filter(([code, rule]) => /^[0-9]{2}$/.test(code) && validGstRule(rule)));
      const scheduled = (Array.isArray(policy.scheduled) ? policy.scheduled : []).filter((s) => !!s && /^([0-9]{2})?$/.test(s.state) && validGstRule(s.rule) && !!s.rule.effectiveFrom);
      const entry = { ...(validGstRule(policy.default) ? { default: policy.default } : {}), ...(Object.keys(states).length ? { states } : {}), ...(scheduled.length ? { scheduled } : {}) };
      if (Object.keys(entry).length) (result[brand] ??= {})[service] = entry;
    }
  }
  return Object.keys(result).length ? result : undefined;
}

export interface TariffConfig {
  /** Common pet travel price per trip, shared by all brands and categories. */
  petCharge?: number;
  fareGst?: FareGstPolicies;
  /** Rupee amounts. Absent = not configured (never zero). */
  version: number;
  gstRate: number;
  oneWay: { minKm: number; classes: Partial<Record<TariffClass, OneWayRates>> };
  roundTrip: {
    maxDays: number;
    /** Hours from pickup (same-day slab) or to the next IST midnight (overnight combo) within which the mini fare applies. */
    miniMaxHours?: number;
    /** Round-trip km ceiling of the mini slab. */
    miniMaxKm?: number;
    /** Shared settings of the time-based round trip (cutoffs, boundaries). Absent or disabled = calendar pricing. */
    timeBased?: TimeBasedSettings;
    /** Time-based amounts of a class that has no rate card in `classes`: its Round Trip rates are the All brands ones (brandOverrides.common). */
    packages?: Partial<Record<TariffClass, TimeBasedClassRates>>;
    classes: Partial<Record<TariffClass, RoundTripRates>>;
  };
  rental: { classes: Partial<Record<TariffClass, RentalRates>> };
  cityDrop: { baseKm: number; zones: CityZone[]; classes: Partial<Record<TariffClass, CityDropRates>> };
  outstationExtras?: Partial<Record<TariffClass, OutstationExtra>>;
  oneWayExtras?: Partial<Record<TariffClass, OutstationExtra>>;
  roundTripExtras?: Partial<Record<TariffClass, OutstationExtra>>;
  airport?: AirportRates;
  /** Base fare switches and amounts (business_config/base_fare). Read with the tariff by loadTariffConfig; never part of the tariff document. */
  baseFare?: BaseFareConfig;
  /** Derived by scopedTariffForBrand from the Common / brand Airport Taxi settings; never stored. */
  airportClasses?: Partial<Record<TariffClass, AirportClassRates>>;
  localPickupDrop?: Record<string, LocalCityFares>;
  rentalPackages?: Partial<Record<TariffClass, RentalClassConfig>>;
  /** Waiting, hill and roof carrier rates by vehicle category (see domain/extraCharges.ts). */
  extraCharges?: ExtraChargesConfig;
  /** Hill Station Allowance / Charge slabs per vehicle class, billed automatically as a separate line (see domain/hillStations.ts). */
  hillStation?: HillStationConfig;
  /** Display only: % shown as a higher, struck-out price above a fare, by Brand -> Service. It never changes what is charged. */
  displayMarkup?: Record<string, Record<string, number>>;
  /** Display only: the struck-out price by vehicle, with switched-off services / vehicles, by Brand (or 'common'). */
  strikeRules?: Record<string, StrikeRule>;
  /** Brand-specific fare overrides organized by Brand -> Service -> Category. */
  brandOverrides?: Partial<Record<string, Partial<Record<string, Partial<Record<TariffClass, BrandFareOverride>>>>>>;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function rateMap<T extends object>(v: unknown, keys: readonly (keyof T)[]): Partial<Record<TariffClass, T>> {
  const out: Partial<Record<TariffClass, T>> = {};
  if (!v || typeof v !== 'object') return out;
  for (const c of TARIFF_CLASSES) {
    const r = (v as Record<string, unknown>)[c];
    if (!r || typeof r !== 'object') continue;
    // A class with any missing rate is left out entirely: a partial rate card is not a price.
    if (keys.every((k) => isNum((r as Record<string, unknown>)[k as string]))) out[c] = r as T;
  }
  return out;
}

const isPos = (v: unknown): v is number => isNum(v) && v > 0;

/** Attaches a class's mini round-trip fare (quoteRoundTripMini / quoteRoundTripOvernightCombo) only when both the
 * customer and partner amounts are configured — a partial mini fare leaves that class without the slab, not at ₹0. */
function withMiniRoundTrip(classes: Partial<Record<TariffClass, RoundTripRates>>, raw: unknown): Partial<Record<TariffClass, RoundTripRates>> {
  if (!raw || typeof raw !== 'object') return classes;
  for (const c of TARIFF_CLASSES) {
    const base = classes[c];
    const r = (raw as Record<string, unknown>)[c] as Record<string, unknown> | undefined;
    if (!base || !r || !isPos(r.miniFare) || !isPos(r.miniPartnerFare)) continue;
    classes[c] = { ...base, miniFare: r.miniFare as number, miniPartnerFare: r.miniPartnerFare as number };
  }
  return classes;
}

/** Time-based round trip class amounts: the 5-hour and 8-hour packages must be complete; Morning Return is all-or-nothing. */
export function parseTimeBasedClassRates(r: unknown): TimeBasedClassRates | undefined {
  if (!r || typeof r !== 'object') return undefined;
  const o = r as Record<string, unknown>;
  if (!isPos(o.fiveFare) || !isPos(o.fiveKm) || !isPos(o.fivePartner) || !isPos(o.eightFare) || !isPos(o.eightKm) || !isPos(o.eightPartner)) return undefined;
  const morning = isPos(o.morningFare) && isPos(o.morningKm) && isPos(o.morningPartner)
    ? { morningFare: o.morningFare as number, morningKm: o.morningKm as number, morningPartner: o.morningPartner as number } : {};
  // Extra hour slabs: only complete entries under a valid id ('h6') count; the slab must also exist in the settings to be offered.
  const extra: NonNullable<TimeBasedClassRates['extra']> = {};
  if (o.extra && typeof o.extra === 'object') {
    for (const [id, v] of Object.entries(o.extra as Record<string, unknown>)) {
      const e = v as Record<string, unknown> | null;
      if (isExtraSlabId(id) && e && isPos(e.fare) && isPos(e.km) && isPos(e.partner)) extra[id] = { fare: e.fare as number, km: e.km as number, partner: e.partner as number };
    }
  }
  const full = Object.fromEntries((['fullFare', 'fullKm', 'fullPartner'] as const).filter((k) => isPos(o[k])).map((k) => [k, o[k] as number]));
  const cngRates = o.cng ? parseTimeBasedClassRates({ ...(o.cng as object), cng: undefined }) : undefined;
  return { fiveFare: o.fiveFare, fiveKm: o.fiveKm, fivePartner: o.fivePartner, eightFare: o.eightFare, eightKm: o.eightKm, eightPartner: o.eightPartner, ...morning, ...(Object.keys(extra).length ? { extra } : {}), ...full, ...(cngRates ? { cng: cngRates } : {}) };
}

export function parseTimeBasedSettings(v: unknown): TimeBasedSettings | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const minute = (x: unknown, d: number) => (typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 1439 ? x : d);
  const hours = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) && x >= 1 && x <= 24 ? x : d);
  const D = DEFAULT_TIME_BASED;
  const s: TimeBasedSettings = {
    enabled: o.enabled === true,
    cutoffMinutes: minute(o.cutoffMinutes, D.cutoffMinutes), morningCutoffMinutes: minute(o.morningCutoffMinutes, D.morningCutoffMinutes),
    nextDayEightFromMinutes: minute(o.nextDayEightFromMinutes, D.nextDayEightFromMinutes), nextDayFiveFromMinutes: minute(o.nextDayFiveFromMinutes, D.nextDayFiveFromMinutes),
    shortKmLimit: isPos(o.shortKmLimit) ? o.shortKmLimit : D.shortKmLimit, fiveKmLimit: isPos(o.fiveKmLimit) ? o.fiveKmLimit : D.fiveKmLimit,
    lateNightEndMinutes: minute(o.lateNightEndMinutes, D.lateNightEndMinutes), fiveHours: hours(o.fiveHours, D.fiveHours), eightHours: hours(o.eightHours, D.eightHours),
  };
  const extra = parseExtraSlabs(o.extraSlabs, s);
  if (extra.length) s.extraSlabs = extra;
  const names = parsePackageNames(o.names);
  if (names) s.names = names;
  // Inconsistent boundaries would make the offered packages overlap: fall back to the confirmed ones.
  if (s.fiveHours >= s.eightHours || s.nextDayEightFromMinutes >= s.nextDayFiveFromMinutes || s.cutoffMinutes <= s.eightHours * 60 || s.fiveKmLimit > s.shortKmLimit || s.lateNightEndMinutes >= s.nextDayEightFromMinutes) return { ...D, enabled: s.enabled, ...(names ? { names } : {}) };
  return s;
}

/** Extra hour slabs from the saved settings: whole hours 1–23, not the 5-hour / 8-hour hours, ending by the cutoff, unique, at most 8. */
export function parseExtraSlabs(v: unknown, s: Pick<TimeBasedSettings, 'fiveHours' | 'eightHours' | 'cutoffMinutes'>): ExtraSlab[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<number>();
  const out: ExtraSlab[] = [];
  for (const raw of v) {
    const e = raw as Record<string, unknown> | null;
    const h = e?.hours;
    if (typeof h !== 'number' || !Number.isInteger(h) || h < 1 || h > 23 || h === s.fiveHours || h === s.eightHours || seen.has(h) || h * 60 >= s.cutoffMinutes) continue;
    if (!isPos(e?.kmLimit)) continue;
    seen.add(h);
    const name = cleanPackageName(e?.name);
    out.push({ hours: h, kmLimit: e!.kmLimit as number, ...(name ? { name } : {}) });
  }
  return out.sort((a, b) => a.hours - b.hours).slice(0, MAX_EXTRA_SLABS);
}

/** Attaches each class's time-based amounts (only when complete) to the parsed round-trip classes. */
function withTimeBasedRates(classes: Partial<Record<TariffClass, RoundTripRates>>, raw: unknown): Partial<Record<TariffClass, RoundTripRates>> {
  if (!raw || typeof raw !== 'object') return classes;
  for (const c of TARIFF_CLASSES) {
    const base = classes[c];
    const t = parseTimeBasedClassRates((raw as Record<string, any>)[c]?.timeBased);
    if (base && t) classes[c] = { ...base, timeBased: t };
  }
  return classes;
}

function parseClassPackages(raw: unknown): Partial<Record<TariffClass, TimeBasedClassRates>> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Partial<Record<TariffClass, TimeBasedClassRates>> = {};
  for (const c of TARIFF_CLASSES) {
    const t = parseTimeBasedClassRates((raw as Record<string, unknown>)[c]);
    if (t) out[c] = t;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Keeps a class's CNG rate card only when it is complete; a partial card is dropped, never priced at ₹0. */
function sanitizeCng<T extends OneWayRates>(m: Partial<Record<TariffClass, T>>): Partial<Record<TariffClass, T>> {
  for (const c of TARIFF_CLASSES) {
    const r = m[c];
    if (!r || !('cng' in r)) continue;
    const g = (r as { cng?: Partial<CngRates> }).cng;
    const { cng: _drop, ...rest } = r as T & { cng?: unknown };
    m[c] = (g && isPos(g.customerRate) && isNum(g.customerBata) && isNum(g.partnerRate) && isNum(g.partnerBata)
      ? { ...rest, cng: { customerRate: g.customerRate, customerBata: g.customerBata, partnerRate: g.partnerRate, partnerBata: g.partnerBata, ...(isPos(g.extraKmRate) ? { extraKmRate: g.extraKmRate } : {}), ...(isPos(g.minKmPerDay) ? { minKmPerDay: g.minKmPerDay } : {}), ...(isPos(g.minKm) ? { minKm: g.minKm } : {}) } }
      : rest) as unknown as T;
  }
  return m;
}

function parseLocalFare(r: any): LocalFareEntry | null {
  if (!r || typeof r !== 'object') return null;
  // A rate that is missing, zero or malformed is "not configured" — it is never priced as ₹0.
  if (!isPos(r.minKm) || !isPos(r.customerRate) || !isPos(r.partnerRate) || !isPos(r.extraKmRate) || !isNum(r.waitingPerHour)) return null;
  return { minKm: r.minKm, customerRate: r.customerRate, partnerRate: r.partnerRate, extraKmRate: r.extraKmRate, waitingPerHour: r.waitingPerHour, enabled: r.enabled === true };
}

function parseLocalPickupDrop(v: unknown): Record<string, LocalCityFares> | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const out: Record<string, LocalCityFares> = {};
  for (const [cityId, raw] of Object.entries(v as Record<string, any>)) {
    if (!cityId || !raw || typeof raw !== 'object') continue;
    const classes: Partial<Record<TariffClass, LocalFareEntry>> = {};
    for (const c of TARIFF_CLASSES) {
      const e = parseLocalFare(raw.classes?.[c]);
      if (e) classes[c] = e;
    }
    out[cityId] = { cityName: typeof raw.cityName === 'string' ? raw.cityName : cityId, ...(typeof raw.parentCityId === 'string' && raw.parentCityId ? { parentCityId: raw.parentCityId } : {}), classes };
  }
  return Object.keys(out).length ? out : undefined;
}

export function parseRentalPackage(r: any): RentalPackage | null {
  if (!r || typeof r !== 'object') return null;
  if (!isPos(r.customerFare) || !isPos(r.partnerPayout) || !isPos(r.includedKm) || !isPos(r.extraKmRate) || !isPos(r.extraHourRate)) return null;
  if (r.gstMode !== 'included' && r.gstMode !== 'excluded') return null;
  return { customerFare: r.customerFare, partnerPayout: r.partnerPayout, includedKm: r.includedKm, extraKmRate: r.extraKmRate, extraHourRate: r.extraHourRate, gstMode: r.gstMode, enabled: r.enabled === true };
}

function parseRentalPackages(v: unknown): Partial<Record<TariffClass, RentalClassConfig>> | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const out: Partial<Record<TariffClass, RentalClassConfig>> = {};
  for (const c of TARIFF_CLASSES) {
    const raw = (v as Record<string, any>)[c];
    if (!raw || typeof raw !== 'object') continue;
    const packages: Partial<Record<string, RentalPackage>> = {};
    for (const h of RENTAL_HOURS) {
      const p = parseRentalPackage(raw.packages?.[String(h)]);
      if (p) packages[String(h)] = p;
    }
    const min = raw.minHours;
    out[c] = { ...(Number.isInteger(min) && min >= 1 && min <= 15 ? { minHours: min } : {}), packages };
  }
  return Object.keys(out).length ? out : undefined;
}

function parseBrandOverrides(raw: unknown): TariffConfig['brandOverrides'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: NonNullable<TariffConfig['brandOverrides']> = {};
  for (const [brand, services] of Object.entries(raw as Record<string, any>)) {
    if (!services || typeof services !== 'object') continue;
    out[brand] = {};
    for (const [service, classes] of Object.entries(services as Record<string, any>)) {
      if (!classes || typeof classes !== 'object') continue;
      out[brand][service] = {};
      for (const [cls, rates] of Object.entries(classes as Record<string, any>)) {
        if (!rates || typeof rates !== 'object') continue;
        const r: BrandFareOverride = {};
        for (const key of ['partnerWaitingPerHour','partnerHillCharge','partnerCarrierCharge','partnerPetCharge','freeWaitingMinutes','waitingRoundingMinutes'] as const) if (isNum(rates[key])) r[key] = rates[key];
        if (rates.waitingRoundingScope === 'per_stop' || rates.waitingRoundingScope === 'combined') r.waitingRoundingScope = rates.waitingRoundingScope;
        if (rates.taxTreatment === 'no_gst' || rates.taxTreatment === 'tariff_gst') r.taxTreatment = rates.taxTreatment;
        if (isNum(rates.customerRate)) r.customerRate = rates.customerRate;
        if (isNum(rates.partnerRate)) r.partnerRate = rates.partnerRate;
        if (isNum(rates.customerBase)) r.customerBase = rates.customerBase;
        if (isNum(rates.partnerBase)) r.partnerBase = rates.partnerBase;
        if (isNum(rates.minKm)) r.minKm = rates.minKm;
        if (isNum(rates.minKmPerDay)) r.minKmPerDay = rates.minKmPerDay;
        if (isNum(rates.customerBata)) r.customerBata = rates.customerBata;
        if (isNum(rates.partnerBata)) r.partnerBata = rates.partnerBata;
        if (isNum(rates.extraKmRate)) r.extraKmRate = rates.extraKmRate;
        for (const key of ['cngCustomerBase', 'cngPartnerBase', 'cngMinKm', 'cngCustomerRate', 'cngCustomerBata', 'cngPartnerRate', 'cngPartnerBata', 'cngExtraKmRate', 'cngMinKmPerDay'] as const) if (isNum(rates[key])) r[key] = rates[key];
        if (isNum(rates.waitingPerHour)) r.waitingPerHour = rates.waitingPerHour;
        if (isNum(rates.hillCharge)) r.hillCharge = rates.hillCharge;
        if (isNum(rates.carrierCharge)) r.carrierCharge = rates.carrierCharge;
        if (isNum(rates.petCharge)) r.petCharge = rates.petCharge;
        if (isNum(rates.minRentalHours)) r.minRentalHours = rates.minRentalHours;
        if (typeof rates.enabled === 'boolean') r.enabled = rates.enabled;
        const rentalRule = parseRentalPackageRule(rates.rentalPackageRule);
        if (rentalRule) r.rentalPackageRule = rentalRule;
        if (rates.rentalPackages && typeof rates.rentalPackages === 'object') {
          const pkgs: NonNullable<BrandFareOverride['rentalPackages']> = {};
          for (const h of RENTAL_HOURS) {
            const p = rates.rentalPackages[String(h)];
            if (!p || typeof p !== 'object') continue;
            const row: NonNullable<BrandFareOverride['rentalPackages']>[string] = {};
            for (const f of ['customerFare', 'partnerPayout', 'includedKm', 'extraKmRate', 'extraHourRate'] as const) if (isPos(p[f])) row[f] = p[f];
            if (Object.keys(row).length) pkgs[String(h)] = row;
          }
          if (Object.keys(pkgs).length) r.rentalPackages = pkgs;
        }
        out[brand][service][cls as TariffClass] = r;
      }
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Resolves a brand-scoped tariff configuration.
 * Brand-specific overrides take precedence over the shared baseline rates.
 * Missing overrides cleanly inherit the common rate (never ₹0).
 * Explicit zero values in overrides are preserved where business rules permit.
 */
export function scopedTariffForBrand(
  base: TariffConfig,
  brand: string | undefined,
  service: string,
  selectedClass?: TariffClass | null
): TariffConfig {
  // A service-specific common override never rewrites the older all-service baseline.
  if (brand !== 'common' && base.brandOverrides?.common) base = scopedTariffForBrand(base, 'common', service, selectedClass);
  if (!brand || !base.brandOverrides || !base.brandOverrides[brand]) {
    return base;
  }

  const brandServices = base.brandOverrides[brand];
  const serviceKey =
    service === 'One Way' || service === 'Outstation'
      ? 'One Way'
      : service === 'Airport Taxi' || service === 'Airport'
      ? 'Airport Taxi'
      : service === 'Local Rental' || service === 'Rental'
      ? 'Local Rental'
      : service === 'Multicity'
      ? 'Multicity'
      : service === 'Round Trip'
      ? 'Round Trip'
      : service;

  const overrides = brandServices[serviceKey];
  if (!overrides || !Object.keys(overrides).length) {
    return base;
  }

  // Clone base config and apply scoped overrides. A field the scope does not set inherits the baseline; a rate card
  // that is still incomplete after inheriting is left unconfigured (the quote is refused), never priced at ₹0.
  const next: TariffConfig = {
    ...base,
    oneWay: { ...base.oneWay, classes: { ...base.oneWay.classes } },
    roundTrip: { ...base.roundTrip, classes: { ...base.roundTrip.classes } },
    outstationExtras: { ...(base.outstationExtras ?? {}) },
    oneWayExtras: { ...(base.oneWayExtras ?? {}) },
    roundTripExtras: { ...(base.roundTripExtras ?? {}) },
    airportClasses: { ...(base.airportClasses ?? {}) },
    rentalPackages: { ...(base.rentalPackages ?? {}) },
  };
  const pick = <K extends keyof BrandFareOverride>(ov: BrandFareOverride, key: K, inherited: BrandFareOverride[K] | undefined) => (ov[key] !== undefined ? ov[key] : inherited);

  for (const cls of (selectedClass ? [selectedClass] : TARIFF_CLASSES)) {
    const ov = overrides[cls];
    if (!ov) continue;
    if (serviceKey === 'One Way' || serviceKey === 'Round Trip') {
      const trip = serviceKey;
      const common = trip === 'One Way' ? classRates(base.oneWay.classes, cls) : classRates(base.roundTrip.classes, cls);
      if (ov.customerRate !== undefined || ov.partnerRate !== undefined || ov.customerBata !== undefined || ov.partnerBata !== undefined || ov.cngCustomerRate !== undefined || ov.cngCustomerBata !== undefined || ov.cngPartnerRate !== undefined || ov.cngPartnerBata !== undefined || ov.cngExtraKmRate !== undefined || ov.cngMinKmPerDay !== undefined || (trip === 'One Way' && ov.cngMinKm !== undefined) || (trip === 'Round Trip' && ov.minKmPerDay !== undefined)) {
        const merged = {
          customerRate: pick(ov, 'customerRate', common?.customerRate),
          partnerRate: pick(ov, 'partnerRate', common?.partnerRate),
          customerBata: pick(ov, 'customerBata', common?.customerBata),
          partnerBata: pick(ov, 'partnerBata', common?.partnerBata),
        };
        // The CNG card inherits field by field from Common; it is kept only when complete.
        const cngMerged = {
          customerRate: pick(ov, 'cngCustomerRate', common?.cng?.customerRate),
          customerBata: pick(ov, 'cngCustomerBata', common?.cng?.customerBata),
          partnerRate: pick(ov, 'cngPartnerRate', common?.cng?.partnerRate),
          partnerBata: pick(ov, 'cngPartnerBata', common?.cng?.partnerBata),
          extraKmRate: pick(ov, 'cngExtraKmRate', common?.cng?.extraKmRate),
          minKmPerDay: trip === 'Round Trip' ? pick(ov, 'cngMinKmPerDay', common?.cng?.minKmPerDay) : undefined,
          minKm: trip === 'One Way' ? pick(ov, 'cngMinKm', common?.cng?.minKm) : undefined,
        };
        const cng: CngRates | undefined = isPos(cngMerged.customerRate) && isNum(cngMerged.customerBata) && isNum(cngMerged.partnerRate) && isNum(cngMerged.partnerBata)
          ? { customerRate: cngMerged.customerRate, customerBata: cngMerged.customerBata, partnerRate: cngMerged.partnerRate, partnerBata: cngMerged.partnerBata, ...(isPos(cngMerged.extraKmRate) ? { extraKmRate: cngMerged.extraKmRate } : {}), ...(isPos(cngMerged.minKmPerDay) ? { minKmPerDay: cngMerged.minKmPerDay } : {}), ...(isPos(cngMerged.minKm) ? { minKm: cngMerged.minKm } : {}) }
          : undefined;
        if (trip === 'One Way') {
          if (isNum(merged.customerRate) && isNum(merged.partnerRate) && isNum(merged.customerBata) && isNum(merged.partnerBata)) next.oneWay.classes[cls] = { ...(merged as OneWayRates), ...(cng ? { cng } : {}) };
        } else {
          const minKmPerDay = pick(ov, 'minKmPerDay', (common as RoundTripRates | undefined)?.minKmPerDay);
          // The class's own packages first (its card, else the ones saved without a card), then those it inherits.
          const timeBased = base.roundTrip.classes[cls]?.timeBased ?? base.roundTrip.packages?.[cls] ?? (common as RoundTripRates | undefined)?.timeBased;
          if (isNum(merged.customerRate) && isNum(merged.partnerRate) && isNum(merged.customerBata) && isNum(merged.partnerBata) && isPos(minKmPerDay)) next.roundTrip.classes[cls] = { ...(merged as OneWayRates), ...(cng ? { cng } : {}), minKmPerDay, ...(timeBased ? { timeBased } : {}) };
        }
      }
      if (trip === 'One Way' && ov.minKm !== undefined && ov.minKm > 0) next.oneWay.minKm = ov.minKm;
      if (ov.extraKmRate !== undefined || ov.waitingPerHour !== undefined) {
        const commonExtra = outstationExtraFor(base, cls, trip);
        const ownRate = trip === 'One Way' ? next.oneWay.classes[cls]?.customerRate : next.roundTrip.classes[cls]?.customerRate;
        const extraKmRate = pick(ov, 'extraKmRate', commonExtra?.extraKmRate ?? ownRate);
        const waitingPerHour = pick(ov, 'waitingPerHour', commonExtra?.waitingPerHour);
        // With no waiting rate saved anywhere the quote shows no waiting rate (the extra-charges section may still add one).
        if (isNum(extraKmRate)) (trip === 'One Way' ? next.oneWayExtras! : next.roundTripExtras!)[cls] = { extraKmRate, waitingPerHour: isNum(waitingPerHour) ? waitingPerHour : NaN };
      }
    } else if (serviceKey === 'Airport Taxi') {
      const inherited = airportRatesFor(base, cls);
      const cng: AirportCngRates = {
        customerBase: pick(ov, 'cngCustomerBase', inherited.cng?.customerBase),
        partnerBase: pick(ov, 'cngPartnerBase', inherited.cng?.partnerBase),
        includedKm: pick(ov, 'cngMinKm', inherited.cng?.includedKm),
        extraKmRate: pick(ov, 'cngExtraKmRate', inherited.cng?.extraKmRate),
        partnerExtraKmRate: pick(ov, 'cngPartnerRate', inherited.cng?.partnerExtraKmRate),
      };
      next.airportClasses![cls] = {
        ...(Object.values(cng).some((v) => v !== undefined) ? { cng } : {}),
        customerBase: pick(ov, 'customerBase', inherited.customerBase),
        partnerBase: pick(ov, 'partnerBase', inherited.partnerBase),
        includedKm: pick(ov, 'minKm', inherited.includedKm),
        extraKmRate: pick(ov, 'extraKmRate', inherited.extraKmRate),
        partnerExtraKmRate: pick(ov, 'partnerRate', inherited.partnerExtraKmRate),
        waitingPerHour: pick(ov, 'waitingPerHour', inherited.waitingPerHour),
      };
    } else if (serviceKey === 'Local Rental') {
      const commonClass = base.rentalPackages?.[cls];
      if (ov.rentalPackages || ov.minRentalHours !== undefined) {
        const mergedPkgs = { ...(commonClass?.packages ?? {}) };
        for (const [hrs, pkg] of Object.entries(ov.rentalPackages ?? {})) {
          const basePkg = commonClass?.packages?.[hrs];
          // A package the baseline never configured is offered once the scope supplies every rate; GST mode follows the baseline (else excluded).
          const merged = parseRentalPackage({
            customerFare: pkg.customerFare ?? basePkg?.customerFare,
            partnerPayout: pkg.partnerPayout ?? basePkg?.partnerPayout,
            includedKm: pkg.includedKm ?? basePkg?.includedKm,
            extraKmRate: pkg.extraKmRate ?? basePkg?.extraKmRate,
            extraHourRate: pkg.extraHourRate ?? basePkg?.extraHourRate,
            gstMode: basePkg?.gstMode ?? 'excluded',
            enabled: basePkg ? basePkg.enabled : true,
          });
          if (merged) mergedPkgs[hrs] = merged;
        }
        next.rentalPackages![cls] = { minHours: ov.minRentalHours ?? commonClass?.minHours, packages: mergedPkgs };
      }
    }
  }

  return next;
}

/** Airport transfer rates of a class in an (already scoped) tariff: the per-class settings, else the older shared base fares. */
export function airportRatesFor(cfg: TariffConfig, cls: TariffClass): AirportClassRates {
  const fb = FALLBACK_CLASS(cls);
  return cfg.airportClasses?.[cls] ?? (fb ? cfg.airportClasses?.[fb] : undefined) ?? { customerBase: cfg.airport?.customerBase, partnerBase: cfg.airport?.partnerBase };
}

/** The airport rates of a class when every one needed to quote is configured; null otherwise. */
export function completeAirportRates(cfg: TariffConfig, cls: TariffClass): Required<Omit<AirportClassRates, 'waitingPerHour' | 'cng'>> & { waitingPerHour?: number } | null {
  const r = airportRatesFor(cfg, cls);
  if (!isPos(r.customerBase) || !isPos(r.partnerBase) || !isPos(r.includedKm) || !isPos(r.extraKmRate) || !isNum(r.partnerExtraKmRate)) return null;
  return { customerBase: r.customerBase, partnerBase: r.partnerBase, includedKm: r.includedKm, extraKmRate: r.extraKmRate, partnerExtraKmRate: r.partnerExtraKmRate, ...(isNum(r.waitingPerHour) ? { waitingPerHour: r.waitingPerHour } : {}) };
}

/** The airport CNG rates of a class when its whole CNG card is configured; null otherwise (never a Diesel price in its place). */
export function completeAirportCngRates(cfg: TariffConfig, cls: TariffClass): ReturnType<typeof completeAirportRates> {
  const r = airportRatesFor(cfg, cls);
  const c = r.cng;
  const includedKm = c?.includedKm ?? r.includedKm;
  if (!c || !isPos(c.customerBase) || !isPos(c.partnerBase) || !isPos(includedKm) || !isPos(c.extraKmRate) || !isNum(c.partnerExtraKmRate)) return null;
  return { customerBase: c.customerBase, partnerBase: c.partnerBase, includedKm, extraKmRate: c.extraKmRate, partnerExtraKmRate: c.partnerExtraKmRate, ...(isNum(r.waitingPerHour) ? { waitingPerHour: r.waitingPerHour } : {}) };
}

/** Parses business_config/tariff_v2. Anything malformed is dropped (treated as not configured). */
function parseDisplayMarkup(v: unknown): Record<string, Record<string, number>> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, Record<string, number>> = {};
  for (const [brand, services] of Object.entries(v as Record<string, unknown>)) {
    if (!services || typeof services !== 'object' || Array.isArray(services)) continue;
    const row: Record<string, number> = {};
    for (const [service, pct] of Object.entries(services as Record<string, unknown>)) {
      if (isNum(pct) && pct > 0 && pct <= 300) row[service] = Math.round(pct * 100) / 100;
    }
    if (Object.keys(row).length) out[brand] = row;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The highest "% off" a struck-out price may show. */
export const MAX_STRIKE_PERCENT = 90;

/**
 * The struck-out price shown above a fare, chosen so the fare is exactly `percent` below it (15% → ₹1,990 under ₹2,341, "15% OFF").
 * Null for no strike: no percentage, or one above MAX_STRIKE_PERCENT (older settings allowed up to 300).
 */
export function strikeTotalOf(total: number, percent: number): number | null {
  if (!(total > 0) || !(percent > 0) || percent > MAX_STRIKE_PERCENT) return null;
  return Math.round(total / (1 - percent / 100));
}

/** One brand's (or the shared) struck-out price setting from Service & Fare Settings → Extra charges. */
export interface StrikeRule {
  enabled: boolean;
  /** % off shown for every vehicle without its own. Absent = the older per-service percentage applies. */
  percent?: number;
  /** % off shown for one vehicle class. 0 = none for it. */
  classes?: Record<string, number>;
  offServices?: string[];
  offClasses?: string[];
  offByClass?: Record<string, string[]>;
}

function parseStrikeRules(v: unknown): Record<string, StrikeRule> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const ok = (n: unknown): n is number => isNum(n) && n >= 0 && n <= MAX_STRIKE_PERCENT;
  const out: Record<string, StrikeRule> = {};
  for (const [brand, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const classes = Object.fromEntries(Object.entries((r.classes ?? {}) as Record<string, unknown>).filter(([, n]) => ok(n))) as Record<string, number>;
    out[brand] = { enabled: r.enabled === true, ...(ok(r.percent) ? { percent: r.percent } : {}), ...(Object.keys(classes).length ? { classes } : {}), ...parseOffScope(r) };
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * The % shown as a struck-out higher price above a fare. 0 = none. The brand's own Extra charges setting (else the shared one)
 * decides on/off and any vehicle's own %; where it sets no %, the brand's older per-service % applies, else the shared one.
 */
export function displayMarkupPercent(cfg: TariffConfig | null, brand: string | undefined, service: string, vehicleClass?: string | null, switchService: string = service): number {
  const rule = cfg?.strikeRules?.[brand ?? ''] ?? cfg?.strikeRules?.common;
  if (rule && (!rule.enabled || isSwitchedOff(rule, switchService, vehicleClass))) return 0;
  const own = (vehicleClass ? rule?.classes?.[vehicleClass] : undefined) ?? rule?.percent;
  return own ?? cfg?.displayMarkup?.[brand ?? '']?.[service] ?? cfg?.displayMarkup?.common?.[service] ?? 0;
}

export function parseTariffConfig(d: Record<string, any> | undefined | null): TariffConfig | null {
  if (!d || typeof d !== 'object') return null;
  const airportOk = isNum(d.airport?.customerBase) && isNum(d.airport?.partnerBase);
  const extras = rateMap<OutstationExtra>(d.outstationExtras, ['extraKmRate', 'waitingPerHour']);
  const oneWayExtras = rateMap<OutstationExtra>(d.oneWayExtras, ['extraKmRate', 'waitingPerHour']);
  const roundTripExtras = rateMap<OutstationExtra>(d.roundTripExtras, ['extraKmRate', 'waitingPerHour']);
  const localPickupDrop = parseLocalPickupDrop(d.localPickupDrop);
  const rentalPackages = parseRentalPackages(d.rentalPackages);
  const extraCharges = parseExtraCharges(d.extraCharges);
  const hillStation = parseHillStationConfig(d.hillStation, TARIFF_CLASSES);
  const brandOverrides = parseBrandOverrides(d.brandOverrides);
  const zones: CityZone[] = Array.isArray(d.cityDrop?.zones)
    ? d.cityDrop.zones.filter((z: any) => z && typeof z.id === 'string' && isNum(z.radiusKm) && z.radiusKm > 0 && Number.isFinite(z.lat) && Number.isFinite(z.lng))
        .map((z: any) => ({ id: z.id, name: String(z.name ?? z.id), lat: z.lat, lng: z.lng, radiusKm: z.radiusKm }))
    : [];
  return {
    version: typeof d.version === 'number' ? d.version : 0,
    ...(isNum(d.petCharge) && d.petCharge <= 100000 ? { petCharge: d.petCharge } : {}),
    gstRate: isNum(d.gstRate) && d.gstRate < 1 ? d.gstRate : DEFAULT_GST_RATE,
    oneWay: { minKm: isNum(d.oneWay?.minKm) && d.oneWay.minKm > 0 ? d.oneWay.minKm : 130, classes: sanitizeCng(rateMap<OneWayRates>(d.oneWay?.classes, ['customerRate', 'customerBata', 'partnerRate', 'partnerBata'])) },
    roundTrip: {
      maxDays: isNum(d.roundTrip?.maxDays) && d.roundTrip.maxDays >= 1 ? Math.floor(d.roundTrip.maxDays) : 30,
      ...(isPos(d.roundTrip?.miniMaxHours) ? { miniMaxHours: d.roundTrip.miniMaxHours } : {}),
      ...(isPos(d.roundTrip?.miniMaxKm) ? { miniMaxKm: d.roundTrip.miniMaxKm } : {}),
      ...(parseTimeBasedSettings(d.roundTrip?.timeBased) ? { timeBased: parseTimeBasedSettings(d.roundTrip?.timeBased) } : {}),
      ...(parseClassPackages(d.roundTrip?.packages) ? { packages: parseClassPackages(d.roundTrip?.packages) } : {}),
      classes: withTimeBasedRates(withMiniRoundTrip(sanitizeCng(rateMap<RoundTripRates>(d.roundTrip?.classes, ['customerRate', 'customerBata', 'partnerRate', 'partnerBata', 'minKmPerDay'])), d.roundTrip?.classes), d.roundTrip?.classes),
    },
    rental: { classes: rateMap<RentalRates>(d.rental?.classes, ['firstHour', 'laterHour', 'minHours', 'minTimeFare', 'partnerPerHour']) },
    cityDrop: { baseKm: isNum(d.cityDrop?.baseKm) && d.cityDrop.baseKm > 0 ? d.cityDrop.baseKm : 20, zones, classes: rateMap<CityDropRates>(d.cityDrop?.classes, ['customerBase', 'customerExtraKm', 'partnerBase', 'partnerExtraKm']) },
    ...(Object.keys(extras).length ? { outstationExtras: extras } : {}),
    ...(Object.keys(oneWayExtras).length ? { oneWayExtras } : {}),
    ...(Object.keys(roundTripExtras).length ? { roundTripExtras } : {}),
    ...(airportOk ? { airport: { customerBase: d.airport.customerBase, partnerBase: d.airport.partnerBase } } : {}),
    ...(localPickupDrop ? { localPickupDrop } : {}),
    ...(rentalPackages ? { rentalPackages } : {}),
    ...(extraCharges ? { extraCharges } : {}),
    ...(hillStation ? { hillStation } : {}),
    ...(brandOverrides ? { brandOverrides } : {}),
    ...(parseDisplayMarkup(d.displayMarkup) ? { displayMarkup: parseDisplayMarkup(d.displayMarkup) } : {}),
    ...(parseStrikeRules(d.strikeRules) ? { strikeRules: parseStrikeRules(d.strikeRules) } : {}),
    ...(parseFareGst(d.fareGst) ? { fareGst: parseFareGst(d.fareGst) } : {}),
  };
}

// ── IST calendar days ───────────────────────────────────────────────────────

/** Calendar date (YYYY-MM-DD) of an instant on the India calendar. */
export function istDate(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

/**
 * Chargeable days of a round trip = Indian end date − Indian pickup date + 1. A midnight
 * boundary adds a day even when fewer than 24 hours elapsed. Returns null for an end that
 * is before the pickup.
 */
export function calendarDays(pickupMs: number, endMs: number): number | null {
  if (!Number.isFinite(pickupMs) || !Number.isFinite(endMs) || endMs < pickupMs) return null;
  const a = Date.parse(`${istDate(pickupMs)}T00:00:00Z`);
  const b = Date.parse(`${istDate(endMs)}T00:00:00Z`);
  return Math.round((b - a) / 86400000) + 1;
}

// ── Calculations ────────────────────────────────────────────────────────────

/** What a duty's partner is entitled to under the normal fixed rate. Not used for marketplace duties. */
export interface PartnerNormalRate {
  mode: 'NORMAL_RATE';
  ratePaise: number;
  bataPaise: number;
  /** Partner billable-KM floor (same as the customer floor — a working assumption, D03). */
  minKm: number;
  days: number;
  basePaise: number;
  /** Hill station payout already inside basePaise (kept apart so the final fare does not add it twice). */
  hillPaise?: number;
  /** High demand payout already inside basePaise, kept apart the same way. */
  demandPaise?: number;
  /** Night allowance and pet travel payouts already inside basePaise (kept apart so a time-based final fare adds them back once). */
  nightPaise?: number;
  petPaise?: number;
  /** District Pickup & Drop: the partner's own rate, which the payout for extra KM and waiting is worked from. */
  localRule?: LocalRule;
  /** Route toll and airport entry the partner is paid back, already inside basePaise. */
  passThroughPaise?: number;
  /** District Hourly Rental: the partner's peak amount already inside basePaise (not part of the share of extras). */
  peakPaise?: number;
  /** District Hourly Rental: the partner's own km and extra rates (0 = not entered, the share of the package applies). */
  rentalRates?: { includedKm: number; extraKmPaise: number; extraHourPaise: number };
}

export interface PricingSnapshot {
  /** Set when the trip was priced from district local fares (Hourly Rental / Pickup & Drop); see domain/localPricing.ts. */
  localFare?: LocalSnapshot;
  bookingAddOns?: import('./bookingAddOns').BookingAddOnCharges;
  /** Night allowance billed for a pickup between 11 PM and 6 AM (see domain/nightAllowance.ts). */
  nightAllowance?: NightAllowanceCharge;
  /** Platform fee billed on this booking (see domain/platformFee.ts); kept as booked when the final fare is worked out. */
  platformFee?: PlatformFeeCharge;
  /** Hill Station Allowance / Charge billed on this booking as its own line (see domain/hillCharge.ts). */
  hillStation?: import('./hillCharge').HillChargeSnapshot;
  /** High demand charge billed on this booking (One Way, Round Trip, Multicity, Airport; see domain/demandCharge.ts). */
  demand?: import('./demandCharge').DemandChargeSnapshot;
  gst?: GstSnapshot;
  /** True when the configured fare already contained GST (GST was extracted from it, not added on top). */
  gstInFare?: boolean;
  gstInclusiveBase?: Pick<PricingSnapshot, "packagePaise" | "customerRatePaise" | "customerBataPaise" | "extraKmRatePaise" | "discount" | "adminAdjustment">;
  schema: 2;
  /** 'tariff_v2' (this module) or 'legacy_category' (admin category fares, kept for local / airport duties). */
  source: 'tariff_v2' | 'legacy_category';
  model: 'one_way_standard' | 'round_trip_calendar' | 'round_trip_time_based' | 'round_trip_mini' | 'round_trip_overnight_combo' | 'city_drop_package' | 'rental_time' | 'legacy_category' | 'local_pickup_drop' | 'rental_package' | 'fixed_route' | 'business_contract_per_km' | 'airport_transfer';
  tariffVersion: number;
  tariffClass: TariffClass | null;
  gstRate: number;
  quotedKm: number;
  includedKm: number;
  /** Customer rate for each km beyond the quoted / included package. */
  extraKmRatePaise: number;
  customerRatePaise: number;
  customerBataPaise: number;
  days: number;
  minKmPerDay: number;
  /** Set when a base fare priced the trip (as entered: rupees and the km it covers). The package already contains it. */
  baseFare?: BaseFareRate;
  /** Customer package before discount and GST, paise. */
  packagePaise: number;
  /** Fixed discount carried into the final fare (coupon, admin), rupees. */
  discount: number;
  /** Staff-authorised pre-GST adjustment carried into the final fare, rupees. */
  adminAdjustment: number;
  /** Global percentage adjustment in force when quoted; re-applied once to the final package. */
  adjustmentPercent: number;
  adjustmentDirection: 'increase' | 'decrease';
  /** Global ₹-per-km adjustment in force when quoted, in the same GST mode as the rates; the final bill applies it to the km billed. */
  adjustmentPerKm?: number;
  partner: PartnerNormalRate | null;
  /** Waiting charge per hour in force when quoted (recorded for billing at actuals; not added to the quoted fare). */
  waitingPerHourPaise?: number;
  /** The waiting / hill / roof-carrier rates (customer and partner) of this booking's category when quoted. Never changed by later edits. */
  extraCharges?: ExtraChargesSnapshot;
  /** Rental package only: the booked hours and the rate for each hour beyond them. */
  rentalHours?: number;
  extraHourRatePaise?: number;
  /** Local Pickup & Drop only: canonical City record the fare came from. */
  localCityId?: string;
  /** Fixed route fare only: the fare record (and its version) that priced the booking, and whether the booked direction was its reverse. */
  fixedRouteId?: string;
  fixedRouteVersion?: number;
  fixedRouteReversed?: boolean;
  businessCustomerRatePaise?: number;
  businessGstMode?: GstMode;
  /** 'cng' when the fare was worked out on the CNG rate card. */
  fuelType?: 'cng';
  /** Brand scope applied to price this booking. */
  brand?: string;
  /** True when brand-specific overrides were used instead of common baseline. */
  brandScoped?: boolean;
  /** Time-based round trip only: the booked package and everything its upgrade / final fare needs (see domain/timeBased.ts). */
  timeBased?: TimeBasedSnapshot;
  /** Dates charged, IST, for round trips. */
  pickupDate: string;
  endDate: string | null;
  /** Free-text decisions still open that affect this quote. */
  gates: string[];
}

export interface QuoteInput {
  config: TariffConfig;
  tariffClass: TariffClass;
  tripType: 'One Way' | 'Round Trip';
  routeKm: number;
  durationMin: number;
  pickupMs: number;
  endMs: number | null;
  discount?: number;
  adjustmentPercent?: number;
  adjustmentDirection?: 'increase' | 'decrease';
  /** 'cng' prices the trip on the class's CNG rate card (One Way and Round Trip). */
  fuel?: 'cng';
  /** Time-based round trip: the trip days the customer chose (the return time is never asked) and the package picked. */
  tripDays?: number;
  timePackage?: string;
  /** A hill station is on the trip (pickup, stop or drop): the 5-hour / 8-hour packages and the mini fare are not offered. */
  hill?: boolean;
  /** Base fare of this vehicle in this service (domain/baseFare.ts): the amount covers the first `km`, kilometres beyond it use the per-km rate. */
  baseFare?: BaseFareRate | null;
}

export interface QuoteResult {
  fare: FareBreakdown;
  pricing: PricingSnapshot;
}

export class TariffError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const GATES_ONE_WAY = [
  'D03: partner floor and quoted-KM treatment (130-km floor assumed to apply to partner payout)',
  'D04: tax rate, base and inclusions are configured separately',
];
const GATES_ROUND_TRIP = [
  'D03: SUV / Crysta round-trip partner rates and partner daily minimum (matching customer minimum assumed)',
  'D04: tax rate, base and inclusions are configured separately',
];

function toBreakdown(args: {
  packagePaise: number; distancePaise: number; bataPaise: number; floorPaise: number; discount: number; adminAdjustment: number;
  adjustmentPercent: number; adjustmentDirection: 'increase' | 'decrease'; gstRate: number; km: number; durationMin: number; ratePaise: number;
}): FareBreakdown {
  // The package keeps its paise; GST is worked out on the taxable amount and kept to the paise
  // (Functional Spec p.8: a 310 km Sedan trip is ₹5,050.00 + ₹252.50 GST = ₹5,302.50).
  const pre = r2(args.packagePaise / 100);
  const adjustmentAmount = args.adjustmentPercent > 0 ? (args.adjustmentDirection === 'decrease' ? -1 : 1) * r2((pre * args.adjustmentPercent) / 100) : 0;
  const subtotal = Math.max(0, r2(pre + adjustmentAmount + args.adminAdjustment));
  const discount = Math.min(Math.max(0, r2(args.discount)), subtotal);
  const taxable = r2(subtotal - discount);
  const gst = gstOn(taxable, args.gstRate);
  return {
    subtotalBeforeAdjustment: pre,
    globalAdjustment: args.adjustmentPercent > 0 ? { id: 'fare-adjustment', name: 'Fare adjustment', direction: args.adjustmentDirection, percent: args.adjustmentPercent, amount: adjustmentAmount } : null,
    discountDetail: discount > 0 ? { type: 'coupon', value: discount, amount: discount, source: 'coupon', reason: '' } : null,
    baseFare: 0,
    // The lines always add up to the package: distance is the remainder after bata and the floor top-up.
    distanceFare: r2(pre - args.bataPaise / 100 - args.floorPaise / 100),
    timeFare: 0,
    nightCharge: 0,
    driverAllowance: r2(args.bataPaise / 100),
    minimumFareAdjustment: r2(args.floorPaise / 100),
    ...(args.adminAdjustment ? { adminAdjustment: args.adminAdjustment } : {}),
    subtotal,
    discount,
    taxableAmount: taxable,
    gstRate: args.gstRate,
    gst,
    total: r2(taxable + gst),
    distanceKm: Math.round(args.km * 10) / 10,
    durationMin: Math.round(args.durationMin),
    perKmRate: rupeesOf(args.ratePaise),
    perMinuteRate: 0,
  };
}

/** Signed rupees of a ₹-per-km adjustment. A decrease never takes more than the package itself. */
function perKmAmount(perKm: number, direction: 'increase' | 'decrease', km: number, pre: number): number {
  const amount = r2(Math.max(0, km) * perKm);
  return direction === 'decrease' ? -Math.min(amount, pre) : amount;
}

/**
 * Adds a ₹-per-km global adjustment to a freshly quoted fare: the rate × the km the fare covers (its included km), before
 * the discount and GST. Customer side only, like the percentage: the partner payout is untouched.
 * `requested` is the discount asked for, so it is capped against the new subtotal.
 */
export function withPerKmAdjustment(q: QuoteResult, perKm: number, direction: 'increase' | 'decrease', requested: number): QuoteResult {
  if (!(perKm > 0)) return q;
  const pre = q.fare.subtotalBeforeAdjustment ?? q.fare.subtotal;
  const km = Math.round(q.pricing.includedKm * 10) / 10;
  const amount = perKmAmount(perKm, direction, km, pre);
  const subtotal = Math.max(0, r2(pre + amount + q.pricing.adminAdjustment));
  const discount = Math.min(Math.max(0, r2(requested)), subtotal);
  const taxable = r2(subtotal - discount);
  const gst = gstOn(taxable, q.fare.gstRate);
  return {
    fare: {
      ...q.fare,
      globalAdjustment: { id: 'fare-adjustment', name: 'Fare adjustment', direction, percent: 0, perKm, km, amount },
      discountDetail: discount > 0 ? { type: 'coupon', value: discount, amount: discount, source: 'coupon', reason: '' } : null,
      subtotal, discount, taxableAmount: taxable, gst, total: r2(taxable + gst),
    },
    pricing: { ...q.pricing, adjustmentPercent: 0, adjustmentDirection: direction, adjustmentPerKm: perKm, discount },
  };
}

/**
 * Customer rate for each KM beyond the package, and the waiting charge, for outstation and round-trip
 * duties. The saved "outstation extra usage" values win; with none saved the customer's own per-KM rate
 * applies, exactly as before they could be edited.
 */
export function outstationExtraFor(cfg: TariffConfig, cls: TariffClass, trip: 'One Way' | 'Round Trip'): OutstationExtra | undefined {
  const specific = trip === 'One Way' ? cfg.oneWayExtras : cfg.roundTripExtras;
  return specific?.[cls] ?? cfg.outstationExtras?.[cls]
    ?? (FALLBACK_CLASS(cls) ? specific?.[FALLBACK_CLASS(cls)!] ?? cfg.outstationExtras?.[FALLBACK_CLASS(cls)!] : undefined);
}

/** The rate card a trip is priced on: the class's normal one, or its CNG card when the customer chose CNG. */
function fuelRates<T extends OneWayRates>(r: T, fuel: 'cng' | undefined): T {
  if (fuel !== 'cng') return r;
  if (!r.cng) throw new TariffError('cng-unavailable', 'CNG is not available for this vehicle.');
  // A Round Trip on the CNG card uses its own daily minimum KM when one is set.
  const cngMin = 'minKmPerDay' in r && isPos(r.cng.minKmPerDay) ? { minKmPerDay: r.cng.minKmPerDay } : {};
  return { ...r, customerRate: r.cng.customerRate, customerBata: r.cng.customerBata, partnerRate: r.cng.partnerRate, partnerBata: r.cng.partnerBata, ...cngMin };
}

function extraUsage(cfg: TariffConfig, cls: TariffClass, ratePaise: number, trip: 'One Way' | 'Round Trip'): { extraKmRatePaise: number; waiting: { waitingPerHourPaise?: number } } {
  const x = outstationExtraFor(cfg, cls, trip);
  if (!x) return { extraKmRatePaise: ratePaise, waiting: {} };
  return { extraKmRatePaise: paise(x.extraKmRate), waiting: Number.isFinite(x.waitingPerHour) ? { waitingPerHourPaise: paise(x.waitingPerHour) } : {} };
}

/** Standard one-way: included KM = max(floor, quoted route KM); base = included × rate + bata. */
export function quoteOneWay(i: QuoteInput): QuoteResult {
  const standard = classRates(i.config.oneWay.classes, i.tariffClass);
  if (!standard) throw new TariffError('rate-missing', 'The one-way tariff for this vehicle class is not configured.');
  const r = fuelRates(standard, i.fuel);
  // A CNG trip may have its own minimum; without one it is the same as Diesel / Petrol.
  const cngMinKm = i.fuel === 'cng' ? r.cng?.minKm : undefined;
  const minKm = isPos(cngMinKm) ? cngMinKm : i.config.oneWay.minKm;
  const included = Math.max(minKm, Math.round(i.routeKm * 10) / 10);
  const ratePaise = paise(r.customerRate), bataPaise = paise(r.customerBata);
  const standardExtra = extraUsage(i.config, i.tariffClass, ratePaise, 'One Way');
  const extra = i.fuel === 'cng' ? { ...standardExtra, extraKmRatePaise: paise(r.cng?.extraKmRate ?? r.customerRate) } : standardExtra;
  // With a base fare the first km are covered by it; without one the fare is km × rate exactly as before.
  const bf = i.baseFare ?? null;
  const distancePaise = bf ? baseFarePaise(paise(bf.customer), bf.km, included, ratePaise) : kmAmountPaise(included, ratePaise);
  const floorPaise = bf ? distancePaise - baseFarePaise(paise(bf.customer), bf.km, Math.min(included, i.routeKm), ratePaise) : kmAmountPaise(Math.max(0, included - i.routeKm), ratePaise);
  const packagePaise = distancePaise + bataPaise;
  const partnerKm = included;
  const partnerRatePaise = paise(r.partnerRate);
  const partnerDistancePaise = bf ? baseFarePaise(paise(bf.partner), bf.km, partnerKm, partnerRatePaise) : kmAmountPaise(partnerKm, partnerRatePaise);
  const toFare = toBreakdown({
    packagePaise, distancePaise: distancePaise - floorPaise, bataPaise, floorPaise, discount: i.discount ?? 0, adminAdjustment: 0,
    adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase', gstRate: i.config.gstRate,
    km: included, durationMin: i.durationMin, ratePaise,
  });
  const fare = bf ? withBaseFareLine(toFare, paise(bf.customer)) : toFare;
  return {
    fare,
    pricing: {
      schema: 2, source: 'tariff_v2', model: 'one_way_standard', tariffVersion: i.config.version, tariffClass: i.tariffClass, gstRate: i.config.gstRate,
      quotedKm: included, includedKm: included, extraKmRatePaise: extra.extraKmRatePaise, customerRatePaise: ratePaise, customerBataPaise: bataPaise,
      ...(i.fuel === 'cng' ? { fuelType: 'cng' as const } : {}), ...extra.waiting, days: 1, minKmPerDay: minKm, packagePaise, discount: fare.discount, adminAdjustment: 0,
      adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase',
      ...(bf ? { baseFare: bf } : {}),
      partner: { mode: 'NORMAL_RATE', ratePaise: partnerRatePaise, bataPaise: paise(r.partnerBata), minKm, days: 1, basePaise: partnerDistancePaise + paise(r.partnerBata) },
      pickupDate: istDate(i.pickupMs), endDate: null, gates: [...GATES_ONE_WAY],
    },
  };
}

/** Round trip by Indian calendar days; billable KM = max(total KM, daily minimum × days). */
export function quoteRoundTrip(i: QuoteInput): QuoteResult {
  const standard = classRates(i.config.roundTrip.classes, i.tariffClass);
  if (!standard) throw new TariffError('rate-missing', 'The round-trip tariff for this vehicle class is not configured.');
  const r = fuelRates(standard, i.fuel);
  if (i.endMs === null) throw new TariffError('end-required', 'Choose the date and time the trip ends.');
  const days = calendarDays(i.pickupMs, i.endMs);
  if (days === null) throw new TariffError('end-before-pickup', 'The trip cannot end before it starts.');
  if (days > i.config.roundTrip.maxDays) throw new TariffError('too-long', `Round trips can be booked for up to ${i.config.roundTrip.maxDays} days.`);
  const actualKm = Math.round(i.routeKm * 2 * 10) / 10;
  const floorKm = r.minKmPerDay * days;
  const billable = Math.max(actualKm, floorKm);
  const ratePaise = paise(r.customerRate), bataPaise = paise(r.customerBata) * days;
  const standardExtra = extraUsage(i.config, i.tariffClass, ratePaise, 'Round Trip');
  const extra = i.fuel === 'cng' ? { ...standardExtra, extraKmRatePaise: paise(r.cng?.extraKmRate ?? r.customerRate) } : standardExtra;
  const bf = i.baseFare ?? null;
  const distancePaise = bf ? baseFarePaise(paise(bf.customer), bf.km, billable, ratePaise) : kmAmountPaise(billable, ratePaise);
  const floorPaise = bf ? distancePaise - baseFarePaise(paise(bf.customer), bf.km, Math.min(billable, actualKm), ratePaise) : kmAmountPaise(Math.max(0, billable - actualKm), ratePaise);
  const packagePaise = distancePaise + bataPaise;
  const partnerRate = paise(r.partnerRate);
  const partnerDistancePaise = bf ? baseFarePaise(paise(bf.partner), bf.km, billable, partnerRate) : kmAmountPaise(billable, partnerRate);
  const toFare = toBreakdown({
    packagePaise, distancePaise: distancePaise - floorPaise, bataPaise, floorPaise, discount: i.discount ?? 0, adminAdjustment: 0,
    adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase', gstRate: i.config.gstRate,
    km: billable, durationMin: i.durationMin * 2, ratePaise,
  });
  const fare = bf ? withBaseFareLine(toFare, paise(bf.customer)) : toFare;
  return {
    fare,
    pricing: {
      schema: 2, source: 'tariff_v2', model: 'round_trip_calendar', tariffVersion: i.config.version, tariffClass: i.tariffClass, gstRate: i.config.gstRate,
      quotedKm: actualKm, includedKm: billable, extraKmRatePaise: extra.extraKmRatePaise, customerRatePaise: ratePaise, customerBataPaise: paise(r.customerBata),
      ...(i.fuel === 'cng' ? { fuelType: 'cng' as const } : {}), ...extra.waiting, days, minKmPerDay: r.minKmPerDay, packagePaise, discount: fare.discount, adminAdjustment: 0,
      adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase',
      ...(bf ? { baseFare: bf } : {}),
      partner: { mode: 'NORMAL_RATE', ratePaise: partnerRate, bataPaise: paise(r.partnerBata), minKm: r.minKmPerDay, days, basePaise: partnerDistancePaise + paise(r.partnerBata) * days },
      pickupDate: istDate(i.pickupMs), endDate: istDate(i.endMs), gates: [...GATES_ROUND_TRIP],
    },
  };
}

// ── Time-based Round Trip (Customer UX v7) ──────────────────────────────────

/** One package a customer can pick for a time-based round trip. Amounts exclude any estimated extra KM and GST. */
export interface TimePackageOption {
  id: string;
  kind: TimeBasedSnapshot['kind'];
  label: string;
  /** Short slabs only. */
  hours: number | null;
  /** Day-1 slab of a Next-Day Return. */
  day1: 'five' | 'eight' | 'full' | null;
  includedKm: number;
  farePaise: number;
  partnerPaise: number;
  /** When the package's coverage ends. */
  endMs: number;
  /** Calendar days this package covers (choosing a 2-day option when 1 day was asked for makes the trip 2 days). */
  days: number;
  /** Included km of each calendar day, in order (e.g. [150, 250] for an 8-hour first day + a Full Day). */
  dayKm: number[];
}

export interface TimeBasedPlan {
  /** Calendar days of the first (cheapest-to-pick) option. */
  days: number;
  /** The customer asked for 1 day but no same-day package fits the pickup time, so only longer packages are quoted. */
  autoDays: boolean;
  options: TimePackageOption[];
}

/** The settings, class rates and time-based amounts of a class — null when the time-based round trip is off or incomplete for it. */
export function timeBasedContext(cfg: TariffConfig, cls: TariffClass, fuel?: 'cng'): { settings: TimeBasedSettings; rates: RoundTripRates; t: TimeBasedClassRates } | null {
  const settings = cfg.roundTrip.timeBased;
  if (!settings?.enabled) return null;
  const rates = classRates(cfg.roundTrip.classes, cls);
  if (!rates?.timeBased) return null;
  if (fuel !== 'cng') return { settings, rates, t: rates.timeBased };
  // CNG needs its own package amounts and the class's CNG per-km card; neither is ever replaced by Diesel / Petrol.
  if (!rates.timeBased.cng || !rates.cng) return null;
  return { settings, rates: fuelRates(rates, 'cng'), t: rates.timeBased.cng };
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * Packages offered for a time-based round trip. `tripDays` is what the customer chose (1, 2, 3 …):
 *   1 day  → the same-day packages that fit; from 3:00 PM the overnight options (Morning Return, Next-Day Return) are listed too,
 *            and a 1-day trip with no same-day package left becomes a 2-day trip (`autoDays`);
 *   2 days → Morning Return (where eligible) and the Next-Day Return;
 *   3+     → the multi-day slab (first-day slab + a Full Day for each further day), never fewer days than the customer chose.
 * `hill` removes the 5-hour / 8-hour packages (hill stations go straight to a Full Day or a multi-day slab).
 */
export function planTimeBasedRoundTrip(i: { config: TariffConfig; tariffClass: TariffClass; pickupMs: number; routeKm: number; durationMin: number; tripDays: number; hill?: boolean; fuel?: 'cng' }): TimeBasedPlan {
  const ctx = timeBasedContext(i.config, i.tariffClass, i.fuel);
  if (!ctx) throw new TariffError('rate-missing', 'The time-based round-trip tariff for this vehicle class is not configured.');
  if (!Number.isInteger(i.tripDays) || i.tripDays < 1) throw new TariffError('days-required', 'Choose the number of trip days.');
  if (i.tripDays > i.config.roundTrip.maxDays) throw new TariffError('custom-quote', `Round trips of more than ${i.config.roundTrip.maxDays} days are quoted individually. Please request a custom quote.`);
  const { settings: s, rates, t } = ctx;
  const slabs = slabsOf(s, rates, t);
  const roundTripKm = round1(i.routeKm * 2), estMinutes = i.durationMin * 2;
  const options: TimePackageOption[] = [];
  const pm = istMinutes(i.pickupMs);
  if (i.tripDays === 1) {
    for (const slab of sameDaySlabs({ settings: s, pickupMs: i.pickupMs, roundTripKm, estMinutes, hill: i.hill })) {
      const a = slabs[slab as keyof typeof slabs];
      if (!a) continue; // an extra hour slab this class has no amounts for
      options.push({
        id: `same:${slab}`, kind: 'same_day', label: slabLabel(slab, s), hours: a.hours, day1: null, includedKm: a.includedKm, farePaise: a.farePaise, partnerPaise: a.partnerPaise,
        endMs: slab === 'full' ? istInstant(i.pickupMs, 0, s.cutoffMinutes) : i.pickupMs + (a.hours ?? 0) * 3_600_000, days: 1, dayKm: [a.includedKm],
      });
    }
    // Before 3:00 PM the customer's own 1-day choice stands; if nothing fits, the trip becomes a 2-day trip below.
    if (options.length && pm < s.nextDayEightFromMinutes && pm >= s.lateNightEndMinutes) return { days: 1, autoDays: false, options };
  }
  if (i.tripDays <= 2 && morningEligible(s, t, i.pickupMs, estMinutes, roundTripKm)) {
    options.push({
      id: 'morning', kind: 'morning', label: morningLabel(s), hours: null, day1: null, includedKm: t.morningKm!, farePaise: paise(t.morningFare!), partnerPaise: paise(t.morningPartner!),
      endMs: morningCutoffOf(s, i.pickupMs), days: 2, dayKm: [t.morningKm!],
    });
  }
  const days = Math.max(2, i.tripDays);
  const day1 = nextDayFirstSlab(s, i.pickupMs);
  const more = days - 1;
  options.push({
    id: 'next', kind: 'next_day', label: nextDayLabel(days, s), hours: null, day1, includedKm: slabs[day1].includedKm + slabs.full.includedKm * more,
    farePaise: slabs[day1].farePaise + slabs.full.farePaise * more, partnerPaise: slabs[day1].partnerPaise + slabs.full.partnerPaise * more,
    endMs: istInstant(i.pickupMs, days - 1, s.cutoffMinutes), days, dayKm: [slabs[day1].includedKm, ...Array.from({ length: more }, () => slabs.full.includedKm)],
  });
  const noSameDay = !options.some((o) => o.days === 1);
  return { days: Math.min(...options.map((o) => o.days)), autoDays: i.tripDays === 1 && noSameDay, options };
}

/** Quote of one time-based round-trip package: the package fare + the estimated KM beyond it at the extra-KM rate. */
export function quoteRoundTripTimeBased(i: QuoteInput): QuoteResult {
  const ctx = timeBasedContext(i.config, i.tariffClass, i.fuel);
  if (!ctx) {
    if (i.fuel === 'cng') throw new TariffError('cng-unavailable', 'CNG is not available for this package.');
    throw new TariffError('rate-missing', 'The time-based round-trip tariff for this vehicle class is not configured.');
  }
  const plan = planTimeBasedRoundTrip({ config: i.config, tariffClass: i.tariffClass, pickupMs: i.pickupMs, routeKm: i.routeKm, durationMin: i.durationMin, tripDays: i.tripDays ?? 1, hill: i.hill === true, fuel: i.fuel });
  const opt = i.timePackage ? plan.options.find((o) => o.id === i.timePackage) : [...plan.options].sort((a, b) => a.farePaise - b.farePaise)[0];
  if (!opt) throw new TariffError('package-unavailable', 'That package is not available for this pickup time and trip. Please choose another package.');
  const { settings: s, rates, t } = ctx;
  const slabs = slabsOf(s, rates, t);
  const estKm = round1(i.routeKm * 2);
  const ratePaise = paise(rates.customerRate);
  const standardExtra = extraUsage(i.config, i.tariffClass, ratePaise, 'Round Trip');
  const extra = i.fuel === 'cng' ? { ...standardExtra, extraKmRatePaise: paise(rates.cng?.extraKmRate ?? rates.customerRate) } : standardExtra;
  const extraKm = Math.max(0, round1(estKm - opt.includedKm));
  const extraPaise = kmAmountPaise(extraKm, extra.extraKmRatePaise);
  const packagePaise = opt.farePaise + extraPaise;
  const partnerRatePaise = paise(rates.partnerRate);
  const base = toBreakdown({
    packagePaise, distancePaise: packagePaise, bataPaise: 0, floorPaise: 0, discount: i.discount ?? 0, adminAdjustment: 0,
    adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase', gstRate: i.config.gstRate,
    km: Math.max(estKm, opt.includedKm), durationMin: i.durationMin * 2, ratePaise: extra.extraKmRatePaise,
  });
  // The package is the base fare; only the KM beyond it is a distance line. Driver allowance is inside the package.
  const fare: FareBreakdown = { ...base, baseFare: r2(opt.farePaise / 100), distanceFare: r2(extraPaise / 100) };
  const pickupMin = istMinutes(i.pickupMs);
  let upgrade: TimeBasedSnapshot['upgrade'];
  if (opt.kind === 'morning') {
    const day1 = nextDayFirstSlab(s, i.pickupMs);
    upgrade = {
      packageId: 'next', label: nextDayLabel(2, s), day1, includedKm: slabs[day1].includedKm + slabs.full.includedKm, farePaise: slabs[day1].farePaise + slabs.full.farePaise,
      partnerPaise: slabs[day1].partnerPaise + slabs.full.partnerPaise, coverageEndMs: istInstant(i.pickupMs, 1, s.cutoffMinutes),
    };
  }
  const timeBased: TimeBasedSnapshot = {
    kind: opt.kind, packageId: opt.id, label: opt.label, pickupMs: i.pickupMs, pickupMin, cutoffMin: s.cutoffMinutes, days: opt.days, hours: opt.hours, coverageEndMs: opt.endMs,
    limits: { fiveHours: s.fiveHours, eightHours: s.eightHours, shortKmLimit: s.shortKmLimit, ...(s.extraSlabs?.length ? { extra: s.extraSlabs } : {}), ...(s.names ? { names: s.names } : {}) },
    base: { farePaise: opt.farePaise, partnerPaise: opt.partnerPaise, includedKm: opt.includedKm, hours: opt.hours },
    ...(opt.kind === 'same_day' ? { slabs, allowed: plan.options.filter((o) => o.kind === 'same_day').map((o) => o.id.slice(5) as SlabId), selected: opt.id.slice(5) as SlabId } : {}),
    ...(opt.day1 ? { day1: opt.day1 } : {}),
    ...(opt.kind === 'morning' ? { morningCutoffMs: opt.endMs, upgrade } : {}),
    ...(plan.autoDays ? { autoDays: true } : {}),
  };
  return {
    fare,
    pricing: {
      schema: 2, source: 'tariff_v2', model: 'round_trip_time_based', tariffVersion: i.config.version, tariffClass: i.tariffClass, gstRate: i.config.gstRate,
      quotedKm: estKm, includedKm: Math.max(opt.includedKm, estKm), extraKmRatePaise: extra.extraKmRatePaise, customerRatePaise: extra.extraKmRatePaise, customerBataPaise: 0,
      ...(i.fuel === 'cng' ? { fuelType: 'cng' as const } : {}), ...extra.waiting, days: opt.days, minKmPerDay: 0, packagePaise, discount: fare.discount, adminAdjustment: 0,
      adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase',
      partner: { mode: 'NORMAL_RATE', ratePaise: partnerRatePaise, bataPaise: 0, minKm: opt.includedKm, days: opt.days, basePaise: opt.partnerPaise + kmAmountPaise(extraKm, partnerRatePaise) },
      timeBased: { ...timeBased, dayKm: opt.dayKm }, pickupDate: istDate(i.pickupMs), endDate: istDate(opt.endMs), gates: [],
    },
  };
}

/** Hours from the pickup instant to the next IST midnight — how much of the pickup's calendar day is actually used. */
function hoursToNextIstMidnight(pickupMs: number): number {
  const nextMidnightMs = Date.parse(`${istDate(pickupMs)}T00:00:00+05:30`) + 86400000;
  return (nextMidnightMs - pickupMs) / 3600000;
}

/**
 * Short same-day round trip (within the class's mini hour/km limits): a flat fare instead of the full
 * 1-day package. Returns null when the class has no mini fare configured, the trip runs past the limits,
 * or it crosses into another IST date — the caller then falls back to quoteRoundTrip, which is itself the
 * "auto-upgrade" to the standard package.
 */
export function quoteRoundTripMini(i: QuoteInput): QuoteResult | null {
  const standard = classRates(i.config.roundTrip.classes, i.tariffClass);
  if (!standard?.miniFare || !standard.miniPartnerFare) return null;
  if (i.endMs === null) return null;
  if (calendarDays(i.pickupMs, i.endMs) !== 1) return null;
  const hours = (i.endMs - i.pickupMs) / 3600000;
  const maxHours = i.config.roundTrip.miniMaxHours ?? 8;
  const maxKm = i.config.roundTrip.miniMaxKm ?? 150;
  const actualKm = Math.round(i.routeKm * 2 * 10) / 10;
  if (!(hours > 0) || hours > maxHours || actualKm > maxKm) return null;
  const r = fuelRates(standard, i.fuel);
  const fixedPaise = paise(r.miniFare!);
  const standardRatePaise = paise(r.customerRate);
  const standardExtra = extraUsage(i.config, i.tariffClass, standardRatePaise, 'Round Trip');
  const extraKmRatePaise = i.fuel === 'cng' ? paise(r.cng?.extraKmRate ?? r.customerRate) : standardExtra.extraKmRatePaise;
  const fare = toBreakdown({
    packagePaise: fixedPaise, distancePaise: fixedPaise, bataPaise: 0, floorPaise: 0, discount: i.discount ?? 0, adminAdjustment: 0,
    adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase', gstRate: i.config.gstRate,
    km: Math.min(actualKm, maxKm), durationMin: i.durationMin * 2, ratePaise: extraKmRatePaise,
  });
  return {
    // The whole fare is the flat package, as a rental package prices — there is no separate distance line.
    fare: { ...fare, baseFare: fare.distanceFare, distanceFare: 0 },
    pricing: {
      schema: 2, source: 'tariff_v2', model: 'round_trip_mini', tariffVersion: i.config.version, tariffClass: i.tariffClass, gstRate: i.config.gstRate,
      quotedKm: actualKm, includedKm: maxKm, extraKmRatePaise, customerRatePaise: 0, customerBataPaise: 0,
      ...(i.fuel === 'cng' ? { fuelType: 'cng' as const } : {}), ...standardExtra.waiting, days: 1, minKmPerDay: 0, packagePaise: fixedPaise, discount: fare.discount, adminAdjustment: 0,
      adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase',
      partner: { mode: 'NORMAL_RATE', ratePaise: 0, bataPaise: 0, minKm: maxKm, days: 1, basePaise: paise(r.miniPartnerFare!) },
      pickupDate: istDate(i.pickupMs), endDate: istDate(i.endMs), gates: [...GATES_ROUND_TRIP],
    },
  };
}

/**
 * Evening start, early-morning return: a flat mini fare for the first (short) day plus one standard full
 * day for the second, instead of two full calendar days. Returns null (falls back to quoteRoundTrip, i.e.
 * the standard 2-day package) when the class has no mini fare, the trip is not exactly two IST dates, or
 * the first day's usage already runs past the mini hour limit — it was never really a short evening start.
 */
export function quoteRoundTripOvernightCombo(i: QuoteInput): QuoteResult | null {
  const standard = classRates(i.config.roundTrip.classes, i.tariffClass);
  if (!standard?.miniFare || !standard.miniPartnerFare) return null;
  if (i.endMs === null) return null;
  if (calendarDays(i.pickupMs, i.endMs) !== 2) return null;
  const maxHours = i.config.roundTrip.miniMaxHours ?? 8;
  if (hoursToNextIstMidnight(i.pickupMs) > maxHours) return null;
  const r = fuelRates(standard, i.fuel);
  const maxKm = i.config.roundTrip.miniMaxKm ?? 150;
  const actualKm = Math.round(i.routeKm * 2 * 10) / 10;
  const floorKm = maxKm + r.minKmPerDay;
  const billable = Math.max(actualKm, floorKm);
  const ratePaise = paise(r.customerRate);
  // Day 1's driver allowance is already inside the flat mini fare; only day 2 adds its own bata.
  const bataPaise = paise(r.customerBata);
  const standardExtra = extraUsage(i.config, i.tariffClass, ratePaise, 'Round Trip');
  const extra = i.fuel === 'cng' ? { ...standardExtra, extraKmRatePaise: paise(r.cng?.extraKmRate ?? r.customerRate) } : standardExtra;
  const miniPaise = paise(r.miniFare!);
  const distancePaise = kmAmountPaise(billable - maxKm, ratePaise);
  const floorPaise = kmAmountPaise(Math.max(0, floorKm - actualKm), ratePaise);
  const packagePaise = miniPaise + bataPaise + distancePaise;
  const fare = toBreakdown({
    packagePaise, distancePaise, bataPaise, floorPaise, discount: i.discount ?? 0, adminAdjustment: 0,
    adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase', gstRate: i.config.gstRate,
    km: billable, durationMin: i.durationMin * 2, ratePaise,
  });
  const partnerRatePaise = paise(r.partnerRate);
  const partnerDistancePaise = kmAmountPaise(billable - maxKm, partnerRatePaise);
  return {
    fare,
    pricing: {
      schema: 2, source: 'tariff_v2', model: 'round_trip_overnight_combo', tariffVersion: i.config.version, tariffClass: i.tariffClass, gstRate: i.config.gstRate,
      quotedKm: actualKm, includedKm: floorKm, extraKmRatePaise: extra.extraKmRatePaise, customerRatePaise: ratePaise, customerBataPaise: paise(r.customerBata),
      ...(i.fuel === 'cng' ? { fuelType: 'cng' as const } : {}), ...extra.waiting, days: 2, minKmPerDay: r.minKmPerDay, packagePaise, discount: fare.discount, adminAdjustment: 0,
      adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase',
      partner: { mode: 'NORMAL_RATE', ratePaise: partnerRatePaise, bataPaise: paise(r.partnerBata), minKm: floorKm, days: 2, basePaise: paise(r.miniPartnerFare!) + paise(r.partnerBata) + partnerDistancePaise },
      pickupDate: istDate(i.pickupMs), endDate: istDate(i.endMs), gates: [...GATES_ROUND_TRIP],
    },
  };
}

/**
 * Local rental TIME component only. Fare = minimum time fare + max(0, minutes − minimum
 * minutes) × later-hour rate / 60 (no rounding of an extra minute to an hour). The distance
 * component is an OPEN decision (D01/D02), so a rental is never quoted as bookable.
 */
export function rentalTimeFare(r: RentalRates, minutes: number): { timePaise: number; minutesOver: number } {
  const minMinutes = r.minHours * 60;
  const over = Math.max(0, minutes - minMinutes);
  const extra = (over * paise(r.laterHour)) / 60;
  return { timePaise: paise(r.minTimeFare) + Math.floor(extra + 0.5), minutesOver: over };
}

/** Local city drop package: base for the first N km + extra km at the class extra rate. */
export function cityDropFare(cfg: TariffConfig, cls: TariffClass, km: number): { customerPaise: number; partnerPaise: number; extraKm: number } {
  const r = classRates(cfg.cityDrop.classes, cls);
  if (!r) throw new TariffError('rate-missing', 'The city-drop package for this vehicle class is not configured.');
  const extraKm = Math.max(0, Math.round(km * 10) / 10 - cfg.cityDrop.baseKm);
  return {
    customerPaise: paise(r.customerBase) + kmAmountPaise(extraKm, paise(r.customerExtraKm)),
    partnerPaise: paise(r.partnerBase) + kmAmountPaise(extraKm, paise(r.partnerExtraKm)),
    extraKm,
  };
}

const GATES_LOCAL = ['D04: tax rate, base and inclusions are configured separately'];

/** The explicitly enabled, valid Local Pickup & Drop fare of a class in a city; null = not configured / not enabled. */
export function localFareFor(cfg: TariffConfig, cityId: string, cls: TariffClass): { cityName: string; fare: LocalFareEntry } | null {
  const city = cfg.localPickupDrop?.[cityId];
  const fare = city?.classes[cls];
  return city && fare && fare.enabled ? { cityName: city.cityName, fare } : null;
}

/**
 * Which saved Local Pickup & Drop fare a trip uses for a class: the pickup zone's own fare when it is enabled, else the City's;
 * null when neither is enabled (the trip is then priced as a normal One Way).
 */
export function localFareIdFor(cfg: TariffConfig, cityId: string | null | undefined, zoneId: string | null | undefined, cls: TariffClass): string | null {
  if (!cityId) return null;
  if (zoneId && localFareFor(cfg, zoneId, cls)) return zoneId;
  return localFareFor(cfg, cityId, cls) ? cityId : null;
}

/**
 * Local Pickup & Drop inside one city: billable KM = max(road KM, the city's local minimum), priced at the
 * customer rate per KM. The 130 KM outstation floor does not apply here. Kilometres beyond the billable
 * KM are charged at the extra-KM rate when the trip ends; waiting is recorded and billed at actuals.
 */
export function quoteLocalPickupDrop(i: QuoteInput & { cityId: string }): QuoteResult {
  const hit = localFareFor(i.config, i.cityId, i.tariffClass);
  if (!hit) throw new TariffError('rate-missing', 'Local Pickup & Drop is not configured for this city and vehicle class.');
  const r = hit.fare;
  const included = Math.max(r.minKm, Math.round(i.routeKm * 10) / 10);
  const ratePaise = paise(r.customerRate);
  const packagePaise = kmAmountPaise(included, ratePaise);
  const floorPaise = kmAmountPaise(Math.max(0, included - i.routeKm), ratePaise);
  const fare = toBreakdown({
    packagePaise, distancePaise: packagePaise - floorPaise, bataPaise: 0, floorPaise, discount: i.discount ?? 0, adminAdjustment: 0,
    adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase', gstRate: i.config.gstRate,
    km: included, durationMin: i.durationMin, ratePaise,
  });
  const partnerRate = paise(r.partnerRate);
  return {
    fare,
    pricing: {
      schema: 2, source: 'tariff_v2', model: 'local_pickup_drop', tariffVersion: i.config.version, tariffClass: i.tariffClass, gstRate: i.config.gstRate,
      quotedKm: included, includedKm: included, extraKmRatePaise: paise(r.extraKmRate), customerRatePaise: ratePaise, customerBataPaise: 0,
      waitingPerHourPaise: paise(r.waitingPerHour), localCityId: i.cityId, days: 1, minKmPerDay: r.minKm, packagePaise, discount: fare.discount, adminAdjustment: 0,
      adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase',
      partner: { mode: 'NORMAL_RATE', ratePaise: partnerRate, bataPaise: 0, minKm: r.minKm, days: 1, basePaise: kmAmountPaise(included, partnerRate) },
      pickupDate: istDate(i.pickupMs), endDate: null, gates: [...GATES_LOCAL],
    },
  };
}

/**
 * Airport transfer: the base fare covers the first included KM; each KM of the quoted route beyond it is charged at the
 * extra-KM rate. The partner is paid the base payout plus the partner rate for the same extra KM. Kilometres driven beyond
 * the quoted route are billed at trip end at the same rates; waiting is billed at actuals.
 */
export function quoteAirport(i: QuoteInput & { rates: NonNullable<ReturnType<typeof completeAirportRates>> }): QuoteResult {
  // A base fare replaces the airport base amounts and the km they cover; the extra-km rate stays the airport's own.
  const r = i.baseFare ? { ...i.rates, customerBase: i.baseFare.customer, partnerBase: i.baseFare.partner, includedKm: i.baseFare.km } : i.rates;
  const km = Math.round(i.routeKm * 10) / 10;
  const extraKm = Math.max(0, Math.round((km - r.includedKm) * 10) / 10);
  const basePaise = paise(r.customerBase), extraRatePaise = paise(r.extraKmRate), partnerExtraPaise = paise(r.partnerExtraKmRate);
  const extraPaise = kmAmountPaise(extraKm, extraRatePaise);
  const packagePaise = basePaise + extraPaise;
  const base = toBreakdown({
    packagePaise, distancePaise: extraPaise, bataPaise: 0, floorPaise: 0, discount: i.discount ?? 0, adminAdjustment: 0,
    adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase', gstRate: i.config.gstRate,
    km, durationMin: i.durationMin, ratePaise: extraRatePaise,
  });
  const fare: FareBreakdown = { ...base, baseFare: r2(basePaise / 100), distanceFare: r2(base.distanceFare - basePaise / 100) };
  return {
    fare,
    pricing: {
      schema: 2, source: 'tariff_v2', model: 'airport_transfer', tariffVersion: i.config.version, tariffClass: i.tariffClass, gstRate: i.config.gstRate,
      // Extra KM at trip end are counted beyond the larger of the quoted route and the included KM.
      quotedKm: km, includedKm: Math.max(km, r.includedKm), extraKmRatePaise: extraRatePaise, customerRatePaise: 0, customerBataPaise: 0,
      ...(i.fuel === 'cng' ? { fuelType: 'cng' as const } : {}),
      ...(r.waitingPerHour !== undefined ? { waitingPerHourPaise: paise(r.waitingPerHour) } : {}),
      days: 1, minKmPerDay: r.includedKm, packagePaise, discount: fare.discount, adminAdjustment: 0,
      adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase',
      ...(i.baseFare ? { baseFare: i.baseFare } : {}),
      partner: { mode: 'NORMAL_RATE', ratePaise: partnerExtraPaise, bataPaise: 0, minKm: r.includedKm, days: 1, basePaise: paise(r.partnerBase) + kmAmountPaise(extraKm, partnerExtraPaise) },
      pickupDate: istDate(i.pickupMs), endDate: null, gates: [...GATES_LOCAL],
    },
  };
}

/** All vehicle classes support the full 1-15-hour range; legacy minimum values no longer hide shorter packages. */
export function rentalMinHours(cfg: TariffConfig, cls: TariffClass): number {
  return DEFAULT_RENTAL_MIN_HOURS[cls];
}

/** Taxable paise of a GST-inclusive amount, using the same half-up GST rounding as every other fare. */
export function taxableFromInclusivePaise(totalPaise: number, gstRate: number): number {
  const withTax = (t: number) => t + Math.round(gstOn(t / 100, gstRate) * 100);
  let t = Math.round(totalPaise / (1 + gstRate));
  for (let n = 0; n < 5 && withTax(t) < totalPaise; n++) t++;
  for (let n = 0; n < 5 && t > 0 && withTax(t) > totalPaise; n++) t--;
  return t;
}

/**
 * A saved rental package that may be quoted now: one of the supported 1-15 hours, enabled and valid.
 */
export function rentalPackageFor(cfg: TariffConfig, cls: TariffClass, hours: number): { pkg: RentalPackage } | { error: string } {
  if (!(RENTAL_HOURS as readonly number[]).includes(hours)) return { error: `${hours}-hour rental packages are not offered.` };
  const min = rentalMinHours(cfg, cls);
  if (hours < min) return { error: `This vehicle's rental starts at ${min} hours.` };
  const pkg = cfg.rentalPackages?.[cls]?.packages[String(hours)];
  if (!pkg || !pkg.enabled) return { error: `The ${hours}-hour rental package is not configured for this vehicle.` };
  return { pkg };
}

/** The package quoted when the customer has not picked one: the shortest enabled package the class may book; null = none. */
export function defaultRentalHours(cfg: TariffConfig, cls: TariffClass): number | null {
  for (const h of RENTAL_HOURS) if (!('error' in rentalPackageFor(cfg, cls, h))) return h;
  return null;
}

/**
 * Local rental by fixed package. The customer fare is what the package says; GST follows the package's
 * own mode — "included" means the saved fare already contains GST (the total stays equal to it), "excluded"
 * adds GST on top. Both use the one GST rate and rounding of the tariff.
 */
export function quoteRentalPackage(i: QuoteInput & { hours: number }): QuoteResult {
  const found = rentalPackageFor(i.config, i.tariffClass, i.hours);
  if ('error' in found) throw new TariffError('rate-missing', found.error);
  const p = found.pkg;
  const fixedPaise = paise(p.customerFare);
  const packagePaise = p.gstMode === 'included' ? taxableFromInclusivePaise(fixedPaise, i.config.gstRate) : fixedPaise;
  const extraKmPaise = paise(p.extraKmRate);
  const base = toBreakdown({
    packagePaise, distancePaise: packagePaise, bataPaise: 0, floorPaise: 0, discount: i.discount ?? 0, adminAdjustment: 0,
    adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase', gstRate: i.config.gstRate,
    km: p.includedKm, durationMin: i.hours * 60, ratePaise: extraKmPaise,
  });
  // The whole package is the base fare; there is no separate distance line.
  const fare: FareBreakdown = { ...base, baseFare: base.distanceFare, distanceFare: 0 };
  return {
    fare,
    pricing: {
      schema: 2, source: 'tariff_v2', model: 'rental_package', tariffVersion: i.config.version, tariffClass: i.tariffClass, gstRate: i.config.gstRate,
      quotedKm: p.includedKm, includedKm: p.includedKm, extraKmRatePaise: extraKmPaise,
      // No per-KM rate prices the package itself, so a short trip never shows a "minimum fare" top-up.
      customerRatePaise: 0, customerBataPaise: 0, rentalHours: i.hours, extraHourRatePaise: paise(p.extraHourRate), days: 1, minKmPerDay: 0,
      packagePaise, discount: fare.discount, adminAdjustment: 0, adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase',
      partner: { mode: 'NORMAL_RATE', ratePaise: 0, bataPaise: 0, minKm: p.includedKm, days: 1, basePaise: paise(p.partnerPayout) },
      gstInFare: p.gstMode === 'included',
      pickupDate: istDate(i.pickupMs), endDate: null,
      gates: [...GATES_LOCAL, 'Extra hours are recorded on the quote and billed at actuals; they are not added to the final fare automatically'],
    },
  };
}

// ── District local fares ────────────────────────────────────────────────────

export interface DistrictQuoteInput {
  tariffVersion: number; gstRate: number; tariffClass: TariffClass; durationMin: number; pickupMs: number;
  discount?: number; adjustmentPercent?: number; adjustmentDirection?: 'increase' | 'decrease';
  /** What the district rates decided for this trip. */
  local: LocalSnapshot;
}

const districtPricing = (i: DistrictQuoteInput, discount: number) => ({
  schema: 2 as const, source: 'tariff_v2' as const, tariffVersion: i.tariffVersion, tariffClass: i.tariffClass, gstRate: i.gstRate,
  customerRatePaise: 0, customerBataPaise: 0, days: 1, minKmPerDay: 0, discount, adminAdjustment: 0,
  adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? ('increase' as const),
  pickupDate: istDate(i.pickupMs), endDate: null, localFare: i.local,
});

/**
 * District Pickup & Drop: base fare + extra km, never below the minimum fare, plus the peak and night charges (both worked on
 * that ride fare). Waiting is billed after the trip; the route toll and airport entry are added separately (localCharges.ts).
 */
export function quoteDistrictRide(i: DistrictQuoteInput & { rule: LocalRule; partnerRule: LocalRule; ride: RideQuote; /** Night and peak pay for the partner, rupees. */ partnerExtra?: number }): QuoteResult {
  const q = i.ride;
  const packagePaise = paise(q.rideFare) + paise(q.peak) + paise(q.night);
  const base = toBreakdown({
    packagePaise, distancePaise: paise(q.extraKmCharge), bataPaise: 0, floorPaise: paise(q.minimumTopUp), discount: i.discount ?? 0, adminAdjustment: 0,
    adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase', gstRate: i.gstRate,
    km: q.distanceKm, durationMin: i.durationMin, ratePaise: paise(i.rule.extraPerKm),
  });
  const fare: FareBreakdown = { ...base, baseFare: q.baseFare, distanceFare: q.extraKmCharge, minimumFareAdjustment: q.minimumTopUp, nightCharge: q.night, ...(q.peak > 0 ? { peakCharge: q.peak } : {}) };
  return {
    fare,
    pricing: {
      ...districtPricing(i, fare.discount), model: 'local_pickup_drop',
      quotedKm: q.distanceKm, includedKm: Math.max(q.distanceKm, i.rule.includedKm), extraKmRatePaise: paise(i.rule.extraPerKm),
      waitingPerHourPaise: paise(i.rule.waitPerMin * 60), packagePaise,
      partner: { mode: 'NORMAL_RATE', ratePaise: paise(i.partnerRule.extraPerKm), bataPaise: 0, minKm: i.partnerRule.includedKm, days: 1, basePaise: paise(rideFare(i.partnerRule, q.distanceKm)) + paise(i.partnerExtra ?? 0), localRule: i.partnerRule },
      gates: [],
    },
  };
}

/** District Hourly Rental: the package fare plus any peak charge; extra km at trip end, extra hours billed at actuals. */
export function quoteDistrictRental(i: DistrictQuoteInput & { row: RentalRow; hours: number; peak: number; partnerPeak?: number }): QuoteResult {
  const packagePaise = paise(i.row.customerFare) + paise(i.peak);
  const base = toBreakdown({
    packagePaise, distancePaise: packagePaise, bataPaise: 0, floorPaise: 0, discount: i.discount ?? 0, adminAdjustment: 0,
    adjustmentPercent: i.adjustmentPercent ?? 0, adjustmentDirection: i.adjustmentDirection ?? 'increase', gstRate: i.gstRate,
    km: i.row.includedKm, durationMin: i.hours * 60, ratePaise: paise(i.row.extraKmRate),
  });
  const fare: FareBreakdown = { ...base, baseFare: i.row.customerFare, distanceFare: 0, ...(i.peak > 0 ? { peakCharge: i.peak } : {}) };
  return {
    fare,
    pricing: {
      ...districtPricing(i, fare.discount), model: 'rental_package',
      quotedKm: i.row.includedKm, includedKm: i.row.includedKm, extraKmRatePaise: paise(i.row.extraKmRate), rentalHours: i.hours,
      extraHourRatePaise: paise(i.row.extraHourRate), packagePaise,
      partner: {
        mode: 'NORMAL_RATE', ratePaise: 0, bataPaise: 0, minKm: i.row.includedKm, days: 1, basePaise: paise(i.row.partnerPayout) + paise(i.partnerPeak ?? 0),
        ...(i.partnerPeak ? { peakPaise: paise(i.partnerPeak) } : {}),
        ...(i.row.partnerIncludedKm || i.row.partnerExtraKmRate || i.row.partnerExtraHourRate
          ? { rentalRates: { includedKm: i.row.partnerIncludedKm ?? 0, extraKmPaise: paise(i.row.partnerExtraKmRate ?? 0), extraHourPaise: paise(i.row.partnerExtraHourRate ?? 0) } }
          : {}),
      },
      gates: ['Extra hours are recorded on the quote and billed at actuals; they are not added to the final fare automatically'],
    },
  };
}

// ── Fixed route fares ───────────────────────────────────────────────────────

/** An agreed fare for one route (and, when allowed, its reverse) saved with the Fixed route fares tool. */
export interface FixedRouteFare {
  brand?: string;
  fareService?: string;
  id: string;
  name: string;
  originId: string;
  destinationId: string;
  categoryId: string;
  /** '' = any service. */
  serviceId: string;
  customerFare: number;
  partnerPayout: number;
  gstMode: GstMode;
  /** Whether the global fare adjustment applies to this fare: always an explicit choice. */
  peakAdjustment: 'apply' | 'exclude';
  reverseDirection: boolean;
  priority: number;
  effectiveFrom: string;
  effectiveUntil: string;
  version: number;
}

/**
 * An enabled fare saved through the tool and valid in every field. Older route rules (no partner payout, GST
 * or peak choice) and anything incomplete return null and are never priced.
 */
export function parseFixedRouteFare(id: string, d: Record<string, any> | undefined | null): FixedRouteFare | null {
  if (!d || d.managed !== true || d.pricingType !== 'FIXED_ROUTE' || d.status !== 'Active') return null;
  const s = (v: unknown): string => (typeof v === 'string' ? v : '');
  const originId = s(d.originLocationId), destinationId = s(d.destinationLocationId), categoryId = s(d.vehicleCategoryId);
  if (!originId || !destinationId || originId === destinationId || !categoryId) return null;
  if (!isPos(d.baseFare) || !isPos(d.partnerPayout)) return null;
  if (d.gstMode !== 'included' && d.gstMode !== 'excluded') return null;
  if (d.peakAdjustment !== 'apply' && d.peakAdjustment !== 'exclude') return null;
  if (typeof d.reverseDirection !== 'boolean') return null;
  if (typeof d.priority !== 'number' || !Number.isInteger(d.priority) || d.priority < 1 || d.priority > 99) return null;
  return {
    id, brand: s(d.brand), fareService: s(d.fareService), name: s(d.name), originId, destinationId, categoryId, serviceId: s(d.serviceId), customerFare: d.baseFare, partnerPayout: d.partnerPayout,
    gstMode: d.gstMode, peakAdjustment: d.peakAdjustment, reverseDirection: d.reverseDirection, priority: d.priority,
    effectiveFrom: s(d.effectiveFrom), effectiveUntil: s(d.effectiveUntil), version: typeof d.version === 'number' ? d.version : 0,
  };
}

/**
 * The fare that applies to a trip: same canonical origin / destination (the reverse only when the fare allows
 * it), vehicle category and service (a fare for one service never prices another), inside its dates. Several
 * matches resolve the same way every time: lowest priority number, then the booked direction over its reverse,
 * then a service-specific fare over an any-service one, then the record id.
 */
export function matchFixedRoute(
  rules: FixedRouteFare[],
  c: { originId: string; destinationId: string; categoryId: string; serviceId: string; date: string; brand?: string; fareService?: string },
): { rule: FixedRouteFare; reversed: boolean } | null {
  const hits: { rule: FixedRouteFare; reversed: boolean }[] = [];
  for (const r of rules) {
    if (r.brand && r.brand !== c.brand) continue;
    if (r.fareService && r.fareService !== c.fareService) continue;
    if (r.categoryId !== c.categoryId) continue;
    if (r.serviceId && r.serviceId !== c.serviceId) continue;
    if (r.effectiveFrom && c.date < r.effectiveFrom) continue;
    if (r.effectiveUntil && c.date > r.effectiveUntil) continue;
    const direct = r.originId === c.originId && r.destinationId === c.destinationId;
    const reversed = r.reverseDirection && r.originId === c.destinationId && r.destinationId === c.originId;
    if (direct || reversed) hits.push({ rule: r, reversed: !direct });
  }
  hits.sort((a, b) => Number(!!b.rule.brand) - Number(!!a.rule.brand) || a.rule.priority - b.rule.priority || Number(a.reversed) - Number(b.reversed) || Number(!a.rule.serviceId) - Number(!b.rule.serviceId) || (a.rule.id < b.rule.id ? -1 : 1));
  return hits[0] ?? null;
}

/**
 * A fixed route fare replaces the distance-based base fare: the customer pays the agreed fare (GST follows the
 * fare's own mode, using the one GST rate and rounding of every other fare) and the partner is paid the agreed
 * payout. The road distance is still recorded. The global fare adjustment applies only when the fare opts in.
 */
export function quoteFixedRoute(i: {
  rule: FixedRouteFare; reversed: boolean; gstRate: number; tariffVersion: number; tariffClass: TariffClass | null;
  routeKm: number; durationMin: number; pickupMs: number; discount?: number; adjustmentPercent?: number; adjustmentDirection?: 'increase' | 'decrease';
}): QuoteResult {
  const r = i.rule;
  const fixedPaise = paise(r.customerFare);
  const packagePaise = r.gstMode === 'included' ? taxableFromInclusivePaise(fixedPaise, i.gstRate) : fixedPaise;
  const adjustmentPercent = r.peakAdjustment === 'apply' ? i.adjustmentPercent ?? 0 : 0;
  const direction = i.adjustmentDirection ?? 'increase';
  const km = Math.round(i.routeKm * 10) / 10;
  const base = toBreakdown({
    packagePaise, distancePaise: packagePaise, bataPaise: 0, floorPaise: 0, discount: i.discount ?? 0, adminAdjustment: 0,
    adjustmentPercent, adjustmentDirection: direction, gstRate: i.gstRate, km: i.routeKm, durationMin: i.durationMin, ratePaise: 0,
  });
  // The agreed fare is the whole base fare; there is no distance line.
  const fare: FareBreakdown = { ...base, baseFare: base.distanceFare, distanceFare: 0 };
  return {
    fare,
    pricing: {
      schema: 2, source: 'tariff_v2', model: 'fixed_route', tariffVersion: i.tariffVersion, tariffClass: i.tariffClass, gstRate: i.gstRate,
      // The road distance is kept; no per-KM charge is added to an agreed fare, so a longer trip does not raise it.
      quotedKm: km, includedKm: km, extraKmRatePaise: 0, customerRatePaise: 0, customerBataPaise: 0, days: 1, minKmPerDay: 0,
      fixedRouteId: r.id, fixedRouteVersion: r.version, fixedRouteReversed: i.reversed, gstInFare: r.gstMode === 'included',
      packagePaise, discount: fare.discount, adminAdjustment: 0, adjustmentPercent, adjustmentDirection: direction,
      partner: { mode: 'NORMAL_RATE', ratePaise: 0, bataPaise: 0, minKm: 0, days: 1, basePaise: paise(r.partnerPayout) },
      pickupDate: istDate(i.pickupMs), endDate: null,
      gates: [...GATES_LOCAL, 'Fixed route fare: the agreed fare is charged for the route whatever the kilometres driven'],
    },
  };
}

/** True when both places lie inside the SAME configured city zone. No zones configured → false (gated, D15). */
export function withinCityZone(cfg: TariffConfig, a: { lat: number; lng: number }, b: { lat: number; lng: number }): CityZone | null {
  const dist = (p: { lat: number; lng: number }, z: CityZone) => {
    const R = 6371, rad = Math.PI / 180;
    const dLat = (p.lat - z.lat) * rad, dLng = (p.lng - z.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(z.lat * rad) * Math.cos(p.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  };
  return cfg.cityDrop.zones.find((z) => dist(a, z) <= z.radiusKm && dist(b, z) <= z.radiusKm) ?? null;
}

// ── Final fare from verified total KM ───────────────────────────────────────

export interface FinalInput {
  pricing: PricingSnapshot;
  /** Total KM the driver entered for the whole trip. */
  totalKm: number;
  /** Actual trip end instant. */
  endMs: number;
  /** Actual trip start instant (time-based round trips measure the hours used from it); absent = the booked pickup. */
  startMs?: number | null;
  /** Hourly rental only: extra hours billed at the booked extra-hour rate (domain/tripMeter.ts decides how many). */
  extraHours?: number;
  /** Customer-facing add-ons recorded at actuals (tolls are handled separately by the booking). */
}

export interface FinalResult {
  fare: FareBreakdown;
  billableKm: number;
  extraKm: number;
  days: number;
  extraKmPaise: number;
  /** Rental extra hours billed on this fare, paise (0 when none). */
  extraTimePaise: number;
  customerPackagePaise: number;
  /** Partner entitlement for a NORMAL_RATE duty, paise; null for marketplace / legacy payouts. */
  partnerPaise: number | null;
  /** Calendar days beyond the quoted days (trip ran into another date). */
  extraDays: number;
  /** Time-based round trip: the package the trip is finally billed on, and whether it was upgraded or ran past its coverage. */
  timeBased?: { packageId: string; label: string; upgraded: boolean; coverageExceeded: boolean; includedKm: number };
}

/**
 * Final fare = the LOCKED quoted package + only the distance beyond the quoted included KM
 * (never the whole trip priced again). A shorter trip never reduces the quoted package.
 * A round trip that runs into another Indian date adds the day's bata and daily minimum.
 */
export function finalizeFare(i: FinalInput): FinalResult {
  const result = finalizeFareWithoutAddOns(i);
  // The hill charge booked with the trip stays as booked. The partner's hill payout is already inside every payout that starts from
  // the quoted base; a time-based package is paid from its own amounts, so it is added there.
  // The night allowance and pet travel payouts work the same way as the hill payout.
  const hillPartner = (i.pricing.partner?.hillPaise ?? 0) + (i.pricing.partner?.nightPaise ?? 0) + (i.pricing.partner?.petPaise ?? 0) + (i.pricing.partner?.demandPaise ?? 0);
  const partnerPaise = result.partnerPaise !== null && result.timeBased && hillPartner > 0 ? result.partnerPaise + hillPartner : result.partnerPaise;
  const base = withLocalPassThroughFare(result.fare, i.pricing.localFare);
  // Bookings priced by the central GST engine keep CGST equal to SGST / UTGST; earlier bookings are billed as quoted.
  const even = <T extends Parameters<typeof balanceGst>[0]>(fare: T): T => (i.pricing.gst?.source ? balanceGst(fare) : fare);
  return { ...result, partnerPaise, fare: even(withPlatformFeeFare(withDemandChargeFare(withNightAllowanceFare(withHillChargeFare(withBookedAddOnFare(base, i.pricing.bookingAddOns), i.pricing.hillStation), i.pricing.nightAllowance), i.pricing.demand), i.pricing.platformFee)) };
}

function finalizeFareWithoutAddOns(i: FinalInput): FinalResult {
  const p = i.pricing;
  if (p.gst && p.gstInclusiveBase) {
    const base = p.gstInclusiveBase;
    const rawPricing: PricingSnapshot = { ...p, ...base, gst: undefined, gstInclusiveBase: undefined, gstRate: 0,
      // An office fare override is a net adjustment and must survive the inclusive snapshot.
      adminAdjustment: r2(p.adminAdjustment * (1 + p.gstRate)),
      // The extra-hour rate was saved net of GST and is not part of the inclusive snapshot: put the GST back on it.
      ...(typeof p.extraHourRatePaise === 'number' ? { extraHourRatePaise: Math.round(p.extraHourRatePaise * (1 + p.gstRate)) } : {}),
    };
    const result = finalizeFareWithoutAddOns({ ...i, pricing: rawPricing });
    const fare = withFareGst(result.fare, p.gst, true);
    return { ...result, fare, customerPackagePaise: taxableFromInclusivePaise(result.customerPackagePaise, p.gstRate), extraKmPaise: taxableFromInclusivePaise(result.extraKmPaise, p.gstRate), extraTimePaise: taxableFromInclusivePaise(result.extraTimePaise, p.gstRate) };
  }
  if (!(i.totalKm > 0) || !Number.isFinite(i.totalKm)) throw new TariffError('km-required', 'Enter the total kilometres driven.');
  const totalKm = Math.round(i.totalKm * 10) / 10;
  let packagePaise = p.packagePaise;
  let includedKm = p.includedKm;
  let days = p.days;
  let extraDays = 0;
  let timeFinal: ReturnType<typeof resolveTimeBasedFinal> | null = null;
  if (p.model === 'round_trip_time_based' && p.timeBased) {
    // The booked package, or the one the trip outgrew into, replaces the quoted package; only KM beyond ITS inclusion is extra.
    timeFinal = resolveTimeBasedFinal(p.timeBased, { startMs: i.startMs, endMs: i.endMs, totalKm });
    packagePaise = timeFinal.farePaise;
    includedKm = timeFinal.includedKm;
    days = p.timeBased.days ?? (p.timeBased.kind === 'same_day' ? 1 : 2);
  }
  if ((p.model === 'round_trip_calendar' || p.model === 'round_trip_overnight_combo') && p.endDate) {
    const actual = calendarDays(Date.parse(`${p.pickupDate}T12:00:00+05:30`), i.endMs);
    if (actual !== null && actual > p.days) {
      extraDays = actual - p.days;
      days = actual;
      // The new dates carry their own bata and their own daily minimum (the combo's "day 1" is already
      // flat-priced and not a day in this count — p.days is 2 for it, same as the calendar model).
      includedKm = p.includedKm + p.minKmPerDay * extraDays;
      packagePaise += p.customerBataPaise * extraDays + kmAmountPaise(p.minKmPerDay * extraDays, p.customerRatePaise);
    }
  }
  // round_trip_mini has no per-day rate of its own to extend from — a mini trip that runs past the quoted
  // calendar date is an open gate (see domain/tariff.ts module notes); its km overage still bills normally below.
  const extraKm = Math.max(0, Math.round((totalKm - includedKm) * 10) / 10);
  const businessTotal=p.model==='business_contract_per_km'&&typeof p.businessCustomerRatePaise==='number'
    ? kmAmountPaise(Math.max(totalKm,p.quotedKm),p.businessCustomerRatePaise):null;
  const local = p.localFare;
  const localRule = local?.kind === 'ride' ? local.rule : undefined;
  const extraKmPaise = businessTotal!==null
    // A contract entered including GST is stored with gstInFare; bookings saved before that mode was kept are read from it too.
    ? Math.max(0,(p.businessGstMode==='included'||p.gstInFare===true?taxableFromInclusivePaise(businessTotal,p.gstRate):businessTotal)-packagePaise)
    // A district Pickup & Drop ride is "never below the minimum fare": extra distance first uses up what the minimum already covered.
    : localRule ? paise(rideFare(localRule, Math.max(totalKm, p.quotedKm))) - paise(rideFare(localRule, p.quotedKm))
    : kmAmountPaise(extraKm, p.extraKmRatePaise);
  const extraTimePaise = p.model === 'rental_package' && Number.isInteger(i.extraHours) && i.extraHours! > 0 ? i.extraHours! * (p.extraHourRatePaise ?? 0) : 0;
  const total = packagePaise + extraKmPaise + extraTimePaise;
  const pre = r2(total / 100);
  // A ₹-per-km adjustment follows the km billed; an agreed route fare does not grow with the distance.
  const perKm = p.adjustmentPerKm ?? 0;
  const adjustedKm = Math.round((p.model === 'fixed_route' ? includedKm : Math.max(totalKm, includedKm)) * 10) / 10;
  const adjustmentAmount = perKm > 0 ? perKmAmount(perKm, p.adjustmentDirection, adjustedKm, pre)
    : p.adjustmentPercent > 0 ? (p.adjustmentDirection === 'decrease' ? -1 : 1) * r2((pre * p.adjustmentPercent) / 100) : 0;
  const subtotal = Math.max(0, r2(pre + adjustmentAmount + p.adminAdjustment));
  const discount = Math.min(p.discount, subtotal);
  const taxable = r2(subtotal - discount);
  const gst = gstOn(taxable, p.gstRate);
  const billableKm = Math.max(totalKm, includedKm);
  let partnerPaise: number | null = null;
  if (p.partner && p.model === 'airport_transfer') {
    // The quoted payout plus the partner rate for every KM driven beyond the quoted route.
    partnerPaise = p.partner.basePaise + kmAmountPaise(Math.max(0, Math.round((totalKm - includedKm) * 10) / 10), p.partner.ratePaise);
  } else if (p.partner && timeFinal) {
    // The package's own payout plus the partner rate for every KM beyond the package's inclusion.
    partnerPaise = timeFinal.partnerPaise + kmAmountPaise(extraKm, p.partner.ratePaise);
  } else if (p.partner?.localRule && localRule) {
    const own = p.partner.localRule;
    const extra = paise(rideFare(own, Math.max(totalKm, p.quotedKm))) - paise(rideFare(own, p.quotedKm));
    // A partner price change on the booking scaled ratePaise; the extra KM are paid at the same scale.
    const scale = own.extraPerKm > 0 ? p.partner.ratePaise / paise(own.extraPerKm) : 1;
    partnerPaise = p.partner.basePaise + Math.round(extra * scale);
  } else if (p.partner && p.model === 'rental_package') {
    // The agreed payout, plus the extra km and hours at the partner's own rates. Where none is entered, the partner gets
    // the same share of the customer's extras as of the package itself.
    const packageOnly = packagePaise - (local?.peakPaise ?? 0);
    const share = packageOnly > 0 ? Math.min(1, (p.partner.basePaise - (p.partner.peakPaise ?? 0)) / packageOnly) : 0;
    const own = p.partner.rentalRates;
    if (!own) {
      partnerPaise = p.partner.basePaise + Math.round((extraKmPaise + extraTimePaise) * share);
    } else {
      const ownExtraKm = Math.max(0, Math.round((totalKm - (own.includedKm || includedKm)) * 10) / 10);
      const kmPay = kmAmountPaise(ownExtraKm, own.extraKmPaise || Math.round(p.extraKmRatePaise * share));
      const hourPay = own.extraHourPaise && extraTimePaise > 0 ? i.extraHours! * own.extraHourPaise : Math.round(extraTimePaise * share);
      partnerPaise = p.partner.basePaise + kmPay + hourPay;
    }
  } else if (p.partner && p.model === 'fixed_route') {
    // A fixed route fare pays the partner its agreed payout.
    partnerPaise = p.partner.basePaise;
  } else if (p.partner) {
    const quotedPartnerKm = Math.max(p.quotedKm, p.model === 'round_trip_calendar' ? p.partner.minKm * p.partner.days : p.partner.minKm);
    const partnerKm = Math.max(totalKm, quotedPartnerKm, p.model === 'round_trip_calendar' ? p.partner.minKm * days : p.partner.minKm);
    // The agreed payout can include a scoped percentage adjustment. Rebuilding it from
    // rate + unchanged bata would lose that adjustment (and could reduce a shorter tour).
    // Keep the agreed base and add only usage beyond its saved distance/calendar days.
    partnerPaise = p.partner.basePaise + kmAmountPaise(partnerKm - quotedPartnerKm, p.partner.ratePaise) + p.partner.bataPaise * Math.max(0, days - p.partner.days);
  }
  const fare: FareBreakdown = {
    subtotalBeforeAdjustment: pre,
    globalAdjustment: perKm > 0 ? { id: 'fare-adjustment', name: 'Fare adjustment', direction: p.adjustmentDirection, percent: 0, perKm, km: adjustedKm, amount: adjustmentAmount }
      : p.adjustmentPercent > 0 ? { id: 'fare-adjustment', name: 'Fare adjustment', direction: p.adjustmentDirection, percent: p.adjustmentPercent, amount: adjustmentAmount } : null,
    discountDetail: discount > 0 ? { type: 'coupon', value: discount, amount: discount, source: 'coupon', reason: '' } : null,
    baseFare: 0,
    distanceFare: r2(pre - extraTimePaise / 100 - (p.customerBataPaise * days) / 100 - Math.max(0, kmAmountPaise(Math.max(0, includedKm - totalKm), p.customerRatePaise)) / 100),
    timeFare: r2(extraTimePaise / 100),
    nightCharge: 0,
    driverAllowance: r2((p.customerBataPaise * days) / 100),
    minimumFareAdjustment: Math.max(0, r2(kmAmountPaise(Math.max(0, includedKm - totalKm), p.customerRatePaise) / 100)),
    ...(p.adminAdjustment ? { adminAdjustment: p.adminAdjustment } : {}),
    subtotal, discount, taxableAmount: taxable, gstRate: p.gstRate, gst, total: r2(taxable + gst),
    distanceKm: totalKm, durationMin: 0, perKmRate: rupeesOf(p.extraKmRatePaise), perMinuteRate: 0,
  };
  if (timeFinal) {
    // A time-based package is one flat fare (driver allowance inside) plus the KM beyond it.
    fare.baseFare = r2(packagePaise / 100);
    fare.distanceFare = r2(extraKmPaise / 100);
    fare.driverAllowance = 0;
    fare.minimumFareAdjustment = 0;
  }
  if (local) {
    fare.driverAllowance = 0;
    fare.minimumFareAdjustment = 0;
    fare.nightCharge = r2(local.nightPaise / 100);
    if (local.peakPaise > 0) fare.peakCharge = r2(local.peakPaise / 100);
    if (localRule) {
      const parts = rideParts(localRule, Math.max(totalKm, p.quotedKm));
      fare.baseFare = parts.baseFare;
      fare.distanceFare = parts.extraKmCharge;
      fare.minimumFareAdjustment = parts.minimumTopUp;
    } else {
      fare.baseFare = r2((packagePaise - local.peakPaise - local.nightPaise) / 100);
      fare.distanceFare = r2(extraKmPaise / 100);
    }
  }
  if (p.gst) fare.gstDetails = { ...p.gst, ...gstComponents(fare.gst, p.gst.split) };
  return {
    fare, billableKm, extraKm, days, extraKmPaise, extraTimePaise, customerPackagePaise: packagePaise, partnerPaise, extraDays,
    ...(timeFinal ? { timeBased: { packageId: p.timeBased!.packageId, label: timeFinal.label, upgraded: timeFinal.upgraded, coverageExceeded: timeFinal.coverageExceeded, includedKm: timeFinal.includedKm } } : {}),
  };
}

/**
 * Final fare for a booking priced by the older admin-category engine. The quoted package
 * stays; only the kilometres beyond the quoted distance are added at the category's
 * extra-km rate, and GST follows the same rate as the quote.
 */
export function finalizeLegacyFare(args: { total: number; taxable: number; gstRate: number; discount: number; quotedKm: number; extraKmRate: number; totalKm: number }) {
  const totalKm = Math.round(args.totalKm * 10) / 10;
  const extraKm = Math.max(0, Math.round((totalKm - args.quotedKm) * 10) / 10);
  const extra = r2(extraKm * args.extraKmRate);
  const taxable = r2(args.taxable + extra);
  const gst = gstOn(taxable, args.gstRate);
  return { extraKm, extra, taxable, gst, total: taxable + gst, distanceKm: totalKm };
}

// ── Multicity itineraries ───────────────────────────────────────────────────

/** Per-KM touring rates of a Multicity itinerary for one class. */
export interface MulticityRates { customerRate: number; partnerRate: number; customerBata: number; partnerBata: number; minKmPerDay: number; extraKmRate: number; waitingPerHour?: number }

/**
 * Multicity rates of a class: the Round Trip rate card (a multi-day tour is billed the same way), then the Common Multicity
 * settings, then the brand's own. null when any rate is still missing after inheriting.
 * With fuel 'cng' the same layers are read from the CNG card: its prices are never filled in from Diesel; only the daily
 * minimum KM falls back to the standard one.
 */
export function multicityRatesFor(cfg: TariffConfig, brand: string | undefined, cls: TariffClass, fuel?: 'cng'): MulticityRates | null {
  const rt = classRates(cfg.roundTrip.classes, cls);
  const rtx = outstationExtraFor(cfg, cls, 'Round Trip');
  const r: Partial<MulticityRates> = { ...rt, extraKmRate: rtx?.extraKmRate, waitingPerHour: Number.isFinite(rtx?.waitingPerHour) ? rtx?.waitingPerHour : undefined };
  const layers = [cfg.brandOverrides?.common?.Multicity?.[cls], brand && brand !== 'common' ? cfg.brandOverrides?.[brand]?.Multicity?.[cls] : undefined];
  for (const ov of layers) {
    if (!ov) continue;
    for (const key of ['customerRate', 'partnerRate', 'customerBata', 'partnerBata', 'minKmPerDay', 'extraKmRate', 'waitingPerHour'] as const) if (isNum(ov[key])) r[key] = ov[key];
  }
  if (fuel === 'cng') {
    const c: Partial<CngRates> = { ...rt?.cng };
    const keys = [['cngCustomerRate', 'customerRate'], ['cngPartnerRate', 'partnerRate'], ['cngCustomerBata', 'customerBata'], ['cngPartnerBata', 'partnerBata'], ['cngExtraKmRate', 'extraKmRate'], ['cngMinKmPerDay', 'minKmPerDay']] as const;
    for (const ov of layers) for (const [from, to] of keys) if (ov && isNum(ov[from])) c[to] = ov[from];
    const minKm = isPos(c.minKmPerDay) ? c.minKmPerDay : r.minKmPerDay;
    const perExtraKm = c.extraKmRate ?? c.customerRate;
    if (!isPos(c.customerRate) || !isNum(c.partnerRate) || !isNum(c.customerBata) || !isNum(c.partnerBata) || !isPos(minKm) || !isPos(perExtraKm)) return null;
    return { customerRate: c.customerRate, partnerRate: c.partnerRate, customerBata: c.customerBata, partnerBata: c.partnerBata, minKmPerDay: minKm, extraKmRate: perExtraKm, ...(isNum(r.waitingPerHour) ? { waitingPerHour: r.waitingPerHour } : {}) };
  }
  const extraKmRate = r.extraKmRate ?? r.customerRate;
  if (!isPos(r.customerRate) || !isNum(r.partnerRate) || !isNum(r.customerBata) || !isNum(r.partnerBata) || !isPos(r.minKmPerDay) || !isPos(extraKmRate)) return null;
  return { customerRate: r.customerRate, partnerRate: r.partnerRate, customerBata: r.customerBata, partnerBata: r.partnerBata, minKmPerDay: r.minKmPerDay, extraKmRate, ...(isNum(r.waitingPerHour) ? { waitingPerHour: r.waitingPerHour } : {}) };
}

export interface MulticityQuote {
  totalKm: number; billableKm: number; days: number;
  distancePaise: number; bataPaise: number; packagePaise: number;
  taxablePaise: number; gstPaise: number; totalPaise: number; gstRate: number; gstIncluded: boolean;
  partnerPaise: number; rates: MulticityRates;
  /** Set when a base fare priced the tour (see domain/baseFare.ts). */
  baseFare?: BaseFareRate;
}

/**
 * Multicity tour = max(itinerary KM, daily minimum × calendar days) × rate + daily bata × days. GST is added on top, or
 * extracted from the fare when the GST policy says the fare already includes it. The partner is paid the same way at the
 * partner rates.
 */
export function quoteMulticity(i: { rates: MulticityRates; totalKm: number; days: number; gstRate: number; gstIncluded: boolean; baseFare?: BaseFareRate | null }): MulticityQuote {
  const r = i.rates;
  const totalKm = Math.round(i.totalKm * 10) / 10;
  const billableKm = Math.max(totalKm, r.minKmPerDay * i.days);
  const bf = i.baseFare ?? null;
  const distancePaise = bf ? baseFarePaise(paise(bf.customer), bf.km, billableKm, paise(r.customerRate)) : kmAmountPaise(billableKm, paise(r.customerRate));
  const bataPaise = paise(r.customerBata) * i.days;
  const packagePaise = distancePaise + bataPaise;
  const taxablePaise = i.gstIncluded ? taxableFromInclusivePaise(packagePaise, i.gstRate) : packagePaise;
  const gstPaise = i.gstIncluded ? packagePaise - taxablePaise : Math.round(gstOn(taxablePaise / 100, i.gstRate) * 100);
  return {
    totalKm, billableKm, days: i.days, distancePaise, bataPaise, packagePaise, taxablePaise, gstPaise, totalPaise: taxablePaise + gstPaise,
    gstRate: i.gstRate, gstIncluded: i.gstIncluded, rates: r,
    partnerPaise: (bf ? baseFarePaise(paise(bf.partner), bf.km, billableKm, paise(r.partnerRate)) : kmAmountPaise(billableKm, paise(r.partnerRate))) + paise(r.partnerBata) * i.days,
    ...(bf ? { baseFare: bf } : {}),
  };
}
