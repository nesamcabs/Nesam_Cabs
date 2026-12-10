import { serviceLabel } from "../domain/serviceNames";
import type { RentalPackageRule } from './rentalPackageRule';
import { useEffect, useState } from "react";
import { subscribeToDocument } from "./adminFirestoreService";

/** Vehicle classes the tariff prices. Innova has its own rates only once saved; until then it is priced at the SUV rates. */
// "suv" is SUV 6+1 and "suv7" is SUV 7+1; a class with no rates of its own (Innova, SUV 7+1) uses the SUV rates.
export type TariffClass = "hatchback" | "sedan" | "suv" | "suv7" | "innova" | "crysta";
export const TARIFF_CLASSES: readonly TariffClass[] = ["hatchback", "sedan", "suv", "suv7", "innova", "crysta"];
/** Vehicles of the Extra charges settings: the car classes, then Auto and Bike (local vehicles, no outstation rates). */
export type ChargeClass = TariffClass | "auto" | "bike";
export const CHARGE_CLASSES: readonly ChargeClass[] = [...TARIFF_CLASSES, "auto", "bike"];
export const FALLS_BACK_TO_SUV = (c: TariffClass): boolean => c === "innova" || c === "suv7";
/** Every vehicle is priced from its own rates; until they are entered it uses a sibling's (Hatchback → Sedan, Innova and SUV 7+1 → SUV 6+1). */
export const FALLBACK_CLASS = (c: TariffClass): TariffClass | undefined => (c === "innova" || c === "suv7" ? "suv" : c === "hatchback" ? "sedan" : undefined);
export const CLASS_LABEL: Record<TariffClass, string> = { hatchback: "Hatchback", sedan: "Sedan", suv: "SUV 6+1", suv7: "SUV 7+1", innova: "Innova", crysta: "Innova Crysta" };

export const RENTAL_HOURS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;
/** Minimum rental hours of a category that has none saved yet (the server applies the same default). */
export const DEFAULT_RENTAL_MIN_HOURS: Record<TariffClass, number> = { hatchback: 1, sedan: 1, suv: 1, suv7: 1, innova: 1, crysta: 1 };

/** A class's CNG rate card as saved on the base rates (the server keeps it only when complete). */
export interface CngRates { customerRate: number; customerBata: number; partnerRate: number; partnerBata: number; extraKmRate?: number; minKmPerDay?: number; minKm?: number }
export interface OneWayRates { customerRate: number; customerBata: number; partnerRate: number; partnerBata: number; cng?: Partial<CngRates> }
/** Time-based round trip (Customer UX v8): 5-hour / 8-hour / Morning Return amounts of one class, in rupees. */
export interface TimeBasedAmounts { fiveFare: number; fiveKm: number; fivePartner: number; eightFare: number; eightKm: number; eightPartner: number; morningFare?: number; morningKm?: number; morningPartner?: number; extra?: Record<string, { fare: number; km: number; partner: number }>; fullFare?: number; fullKm?: number; fullPartner?: number }
/** Diesel / Petrol amounts, and optionally CNG's own set. */
export interface TimeBasedClassRates extends TimeBasedAmounts { cng?: TimeBasedAmounts }
/** Shared settings; minutes are minutes after IST midnight (1425 = 11:45 PM). */
/** Names the office gave the round-trip packages (blank = the standard name). */
export interface PackageNames { five?: string; eight?: string; full?: string; morning?: string; next?: string }
export interface TimeBasedSettings { enabled: boolean; cutoffMinutes: number; morningCutoffMinutes: number; nextDayEightFromMinutes: number; nextDayFiveFromMinutes: number; shortKmLimit: number; fiveKmLimit?: number; lateNightEndMinutes?: number; fiveHours: number; eightHours: number; extraSlabs?: { hours: number; kmLimit: number; name?: string }[]; names?: PackageNames }
/** Hill Station Allowance / Charge (Customer UX v8): one One-Way and one Round-Trip slab per vehicle class, rupees. */
export interface HillSlab { customer: number; partner: number }
export interface HillStationSettings { enabled: boolean; chargePer: 'trip' | 'station'; classes?: Partial<Record<TariffClass, { oneWay?: HillSlab; roundTrip?: HillSlab }>>; stations?: import('../domain/hillStations').HillStation[]; disabledStations?: string[]; removedStations?: string[] }
export interface RoundTripRates extends OneWayRates { minKmPerDay: number; timeBased?: TimeBasedClassRates }

/**
 * The rate class a vehicle category is priced as. Same order as the server (functions/src/quote.ts tariffClassOf and
 * domain/eligibility.ts dutyClassOf): a saved tariffClass, then a saved dutyClass, then the name, then the seats.
 */
export function tariffClassOfCategory(c: { name?: string; seatingCapacity?: number; recommendedPassengers?: number; tariffClass?: unknown; dutyClass?: unknown }): TariffClass {
  // A tariffClass saved on the category (an older "Priced as" setting) is ignored: each vehicle is priced from its own name and seats.
  const duty = String(c.dutyClass ?? "").trim().toLowerCase();
  if (duty === "suv6") return "suv";
  if ((["sedan", "suv7", "innova", "crysta"] as string[]).includes(duty)) return duty === "sedan" && /(hatch|wagon\s?r|alto|i10|celerio|kwid|tiago|micro)/i.test(c.name || "") ? "hatchback" : (duty as TariffClass);
  const name = (c.name || "").trim().toLowerCase();
  const seats = Number(c.seatingCapacity) || Number(c.recommendedPassengers) || 4;
  if (/crysta/.test(name)) return "crysta";
  if (/innova/.test(name)) return "innova";
  if (/(suv|xuv|ertiga|marazzo|carens|xl6|scorpio|fortuner|muv|mpv)/.test(name)) return seats >= 7 || /7\s*\+\s*1/.test(name) ? "suv7" : "suv";
  if (/(hatch|wagon\s?r|alto|i10|celerio|kwid|tiago|micro)/.test(name)) return "hatchback";
  if (/(sedan|dzire|etios|aura|verna|mini|swift|auto)/.test(name)) return "sedan";
  return seats >= 7 ? "suv7" : seats >= 6 ? "suv" : "sedan";
}
export interface OutstationExtra { extraKmRate: number; waitingPerHour: number }
export interface LocalFare { minKm: number; customerRate: number; partnerRate: number; extraKmRate: number; waitingPerHour: number; enabled: boolean }
export interface RentalPackage { customerFare: number; partnerPayout: number; includedKm: number; extraKmRate: number; extraHourRate: number; gstMode: "included" | "excluded"; enabled: boolean }
export interface Zone { id: string; name: string; lat: number; lng: number; radiusKm: number }

/** Waiting / hill / roof-carrier rates of one side, in rupees. Absent = not configured; 0 = explicit "no charge". */
export interface ExtraChargeSide { waitingPerHour?: number; hill?: number; carrier?: number }
export interface ExtraChargeRow { customer?: ExtraChargeSide; partner?: ExtraChargeSide }
/** tariff_v2.extraCharges: keyed by the real vehicle category id; `version` counts saves of this section only. */
export interface ExtraCharges { version?: number; freeWaitingMinutes?: number; waitingRoundingMinutes?: number; waitingRoundingScope?: "per_stop" | "combined"; taxTreatment?: "no_gst" | "tariff_gst"; categories?: Record<string, ExtraChargeRow> }

/** Brand identifier used across booking portals and admin. */
export type BrandId = "nesam" | "people_taxi" | "onewaycarrentals";
export const BRANDS: { id: BrandId; name: string; tag: string }[] = [
  { id: "nesam", name: "Nesam Cabs", tag: "Company Core" },
  { id: "people_taxi", name: "People Taxi", tag: "Blue Transit" },
  { id: "onewaycarrentals", name: "One Way Car Rentals", tag: "Emerald Drops" },
];

export const BRAND_LABELS: Record<BrandId, string> = {
  nesam: "Nesam Cabs",
  people_taxi: "People Taxi",
  onewaycarrentals: "One Way Car Rentals",
};

/** Services with their own rates in the fare workspace. */
export const WORKSPACE_SERVICES = ["Local Rental", "One Way", "Round Trip", "Multicity", "Airport Taxi"] as const;
/** The "Pickup & Drop" choice of the Service list: city-wise fares, not a rate card of its own (see Pricing). */
export const PICKUP_DROP = "Pickup & Drop";
export { serviceLabel };
export type WorkspaceService = (typeof WORKSPACE_SERVICES)[number];
export type FareWorkspaceScope = { brand: BrandId | "common"; service: WorkspaceService };

export const BRAND_SUPPORTED_SERVICES: Record<BrandId, readonly WorkspaceService[]> = {
  nesam: ["Local Rental", "One Way", "Round Trip", "Multicity", "Airport Taxi"],
  people_taxi: ["Local Rental", "One Way", "Round Trip", "Multicity", "Airport Taxi"],
  onewaycarrentals: ["Local Rental", "One Way", "Round Trip", "Multicity", "Airport Taxi"],
};

export interface BrandFareOverride {
  rentalPackageRule?: RentalPackageRule;
  partnerWaitingPerHour?: number;
  partnerHillCharge?: number;
  partnerCarrierCharge?: number;
  /** Pet travel per trip for this vehicle: what the customer pays, and what the partner gets. */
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
  cngCustomerBase?: number;
  cngPartnerBase?: number;
  cngMinKm?: number;
  cngCustomerRate?: number;
  cngCustomerBata?: number;
  cngPartnerRate?: number;
  cngPartnerBata?: number;
  cngExtraKmRate?: number;
  cngMinKmPerDay?: number;
  partnerBata?: number;
  extraKmRate?: number;
  waitingPerHour?: number;
  hillCharge?: number;
  carrierCharge?: number;
  rentalPackages?: Record<string, { customerFare?: number; partnerPayout?: number; includedKm?: number; extraKmRate?: number; extraHourRate?: number }>;
  minRentalHours?: number;
  enabled?: boolean;
}

/** business_config/tariff_v2 as stored. Anything absent is "not configured" — never zero. */
export interface FareGstRule {
  supplierState: string; rate: number; mode: 'included' | 'excluded'; classification: 'passenger' | 'rental'; reference: string;
  supplyType?: 'taxable' | 'exempt' | 'non_gst'; itcOption?: 'not_set' | 'restricted' | 'full'; discountBasis?: 'before_gst' | 'final_price';
  tollTax?: 'not_taxable' | 'taxable_included' | 'taxable_added'; parkingTax?: 'not_taxable' | 'taxable_included' | 'taxable_added';
  policyBasis?: string; effectiveFrom?: string;
}
export interface FareGstPolicy { default?: FareGstRule; states?: Record<string, FareGstRule>; scheduled?: { state: string; rule: FareGstRule }[] }
export interface Tariff {
  rental?: { classes?: Partial<Record<TariffClass, { firstHour?: number; laterHour?: number; partnerPerHour?: number }>> };
  petCharge?: number;
  fareGst?: Record<string, Record<string, FareGstPolicy>>;
  version?: number;
  gstRate?: number;
  oneWay?: { minKm?: number; classes?: Partial<Record<TariffClass, Partial<OneWayRates>>> };
  roundTrip?: { maxDays?: number; timeBased?: TimeBasedSettings; packages?: Partial<Record<TariffClass, TimeBasedClassRates>>; classes?: Partial<Record<TariffClass, Partial<RoundTripRates>>> };
  cityDrop?: { baseKm?: number; zones?: Zone[] };
  outstationExtras?: Partial<Record<TariffClass, Partial<OutstationExtra>>>;
  oneWayExtras?: Partial<Record<TariffClass, Partial<OutstationExtra>>>;
  roundTripExtras?: Partial<Record<TariffClass, Partial<OutstationExtra>>>;
  airport?: { customerBase?: number; partnerBase?: number };
  localPickupDrop?: Record<string, { cityName?: string; classes?: Partial<Record<TariffClass, Partial<LocalFare>>> }>;
  rentalPackages?: Partial<Record<TariffClass, { minHours?: number; packages?: Partial<Record<string, Partial<RentalPackage>>> }>>;
  extraCharges?: ExtraCharges;
  hillStation?: HillStationSettings;
  brandOverrides?: Partial<Record<string, Partial<Record<string, Partial<Record<TariffClass, BrandFareOverride>>>>>>;
  /** Display only: the % shown as a higher struck-out price, by brand then service. */
  displayMarkup?: Record<string, Record<string, number>>;
  /** Struck-out price by vehicle with switched-off services / vehicles, by brand or "common". */
  strikeRules?: Record<string, { enabled: boolean; percent?: number; classes?: Partial<Record<ChargeClass, number>>; offServices?: string[]; offClasses?: string[]; offByClass?: Partial<Record<ChargeClass, string[]>> }>;
}

/** Journey-specific rates take precedence; old shared rates remain a backwards-compatible fallback. */
export function outstationExtraFor(t: Tariff | null | undefined, cls: TariffClass, trip: "One Way" | "Round Trip") {
  const specific = trip === "One Way" ? t?.oneWayExtras : t?.roundTripExtras;
  return specific?.[cls] ?? t?.outstationExtras?.[cls]
    ?? (FALLBACK_CLASS(cls) ? specific?.[FALLBACK_CLASS(cls)!] ?? t?.outstationExtras?.[FALLBACK_CLASS(cls)!] : undefined);
}

/** Live tariff document: undefined = loading, null = nothing saved yet. */
export function useTariff(): { tariff: Tariff | null | undefined; error: string | null } {
  const [tariff, setTariff] = useState<Tariff | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => subscribeToDocument<Tariff>("business_config/tariff_v2", (t) => { setTariff(t); setError(null); }, setError), []);
  return { tariff, error };
}

export const rentalMinHours = (t: Tariff | null | undefined, cls: TariffClass): number => DEFAULT_RENTAL_MIN_HOURS[cls];

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const inr = (n: unknown): string => (finite(n) ? `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}` : "—");

/** A saved local fare is usable only when every field is a valid number (the server drops anything else). */
export function validLocalFare(f: Partial<LocalFare> | undefined): f is LocalFare {
  return !!f && [f.minKm, f.customerRate, f.partnerRate, f.extraKmRate].every((v) => finite(v) && v > 0) && finite(f.waitingPerHour) && f.waitingPerHour >= 0 && typeof f.enabled === "boolean";
}

export function validPackage(p: Partial<RentalPackage> | undefined): p is RentalPackage {
  return !!p && [p.customerFare, p.partnerPayout, p.includedKm, p.extraKmRate, p.extraHourRate].every((v) => finite(v) && v > 0) && (p.gstMode === "included" || p.gstMode === "excluded") && typeof p.enabled === "boolean";
}

export type RateSource = "common" | "override";

export interface RateValue {
  value: number | undefined;
  source: RateSource;
  label: string;
  isExplicitZero: boolean;
}

/** Resolves the effective value and whether it originates from a Brand override or the Common baseline. */
export function resolveRate(
  tariff: Tariff | null | undefined,
  brandId: BrandId | "common",
  service: WorkspaceService,
  cls: TariffClass,
  field: keyof BrandFareOverride,
  commonValue: number | undefined
): RateValue {
  const shared = tariff?.brandOverrides?.common?.[service]?.[cls]?.[field];
  if (typeof shared === "number" && Number.isFinite(shared)) commonValue = shared;
  if (brandId === "common") {
    return {
      value: commonValue,
      source: "common",
      label: "Common baseline",
      isExplicitZero: commonValue === 0,
    };
  }

  const brandOverride = tariff?.brandOverrides?.[brandId]?.[service]?.[cls];
  const overrideVal = brandOverride ? (brandOverride[field] as number | undefined) : undefined;

  if (typeof overrideVal === "number" && Number.isFinite(overrideVal)) {
    return {
      value: overrideVal,
      source: "override",
      label: `${BRAND_LABELS[brandId]} override`,
      isExplicitZero: overrideVal === 0,
    };
  }

  return {
    value: commonValue,
    source: "common",
    label: "Common rate (inherited)",
    isExplicitZero: commonValue === 0,
  };
}

/** Identifies which brands still inherit the common value for a specific service, category and field. */
export function getInheritingBrands(
  tariff: Tariff | null | undefined,
  service: WorkspaceService,
  cls: TariffClass,
  field: keyof BrandFareOverride
): { inheriting: string[]; overridden: { brand: string; value: number }[] } {
  const inheriting: string[] = [];
  const overridden: { brand: string; value: number }[] = [];

  for (const b of BRANDS) {
    const val = tariff?.brandOverrides?.[b.id]?.[service]?.[cls]?.[field] as number | undefined;
    if (typeof val === "number" && Number.isFinite(val)) {
      overridden.push({ brand: b.name, value: val });
    } else {
      inheriting.push(b.name);
    }
  }

  return { inheriting, overridden };
}
