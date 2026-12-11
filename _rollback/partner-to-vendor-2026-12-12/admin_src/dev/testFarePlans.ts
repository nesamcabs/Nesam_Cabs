// Sample fares for trying the customer apps: what to fill, with which amounts, and how to take it back. The page that runs it
// is testFares.ts (this computer only). Every read and save goes through `FareIO`, so a test can run the same plans against
// the server's own checks without a database. Nothing here decides a real price.
import type { saveNightAllowance, saveTariffSection } from "../services/bookingOpsService";
import type { saveLocalFares } from "../services/localFareService";
import { ALL_BRAND_KEYS, categoryOffersBrand, categoryStatusForBrand } from "../services/categoryService";
import {
  FALLBACK_CLASS, TARIFF_CLASSES, outstationExtraFor, resolveRate, tariffClassOfCategory,
  type BrandFareOverride, type Tariff, type TariffClass, type TimeBasedAmounts, type TimeBasedClassRates, type WorkspaceService,
} from "../services/tariffService";
import { LOCAL_HOURS, localOnlyClassOf, ruleIsSet, rowIsSet, type BrandFares, type LevelRates, type LocalClass, type LocalRule, type RentalRow } from "../domain/localPricing";
import type { VehicleCategory } from "../types";

export const STATE = "33"; // Tamil Nadu
const REASON = "Test fares for checking the customer app (temporary)";
const UNDO_REASON = "Test fares removed";
const SERVICES: WorkspaceService[] = ["One Way", "Round Trip", "Multicity", "Airport Taxi"];
type Field = keyof BrandFareOverride;

export interface NightSaved { enabled?: boolean; amount?: number; classes?: Record<string, number>; partnerClasses?: Record<string, number>; version?: number }
export interface FareIO {
  tariff(): Promise<Tariff | null>;
  categories(): Promise<VehicleCategory[]>;
  localFares(district: string): Promise<{ fares: BrandFares; version: number }>;
  night(): Promise<NightSaved | undefined>;
  saveTariffSection: typeof saveTariffSection;
  saveLocalFares: typeof saveLocalFares;
  saveNightAllowance: typeof saveNightAllowance;
}
export interface Choice { outstation: boolean; time: boolean; local: boolean; night: boolean; districts: string[]; replace: boolean }

/** How one saved change is taken back. */
export type Undo =
  | { kind: "tariff"; service: WorkspaceService; cls: TariffClass; data: Partial<Record<Field, number | null>> }
  | { kind: "time"; data: unknown }
  | { kind: "local"; district: string; data: BrandFares }
  | { kind: "night"; enabled: boolean; amount: number; classes: Record<string, number>; partnerClasses: Record<string, number> };
/** One save. `save` returns how to take it back, or null when nothing needed saving after all. */
export interface Plan { label: string; count: number; save: () => Promise<Undo | null> }

// ── Sample amounts ──────────────────────────────────────────────────────────
// Ordinary Tamil Nadu amounts per vehicle, moved a little at random so two vehicles never look alike. Partners get about 82%.
const KM: Record<LocalClass, number> = { hatchback: 13, sedan: 14, suv: 19, suv7: 20, innova: 21, crysta: 24, auto: 14, bike: 8 };
const BATA: Record<TariffClass, number> = { hatchback: 300, sedan: 300, suv: 400, suv7: 400, innova: 450, crysta: 500 };
const AIRPORT: Record<TariffClass, number> = { hatchback: 850, sedan: 950, suv: 1350, suv7: 1450, innova: 1600, crysta: 1900 };
const LOCAL_BASE: Record<LocalClass, number> = { bike: 30, auto: 50, hatchback: 90, sedan: 100, suv: 150, suv7: 160, innova: 180, crysta: 220 };
const HOUR: Record<LocalClass, number> = { bike: 80, auto: 140, hatchback: 220, sedan: 240, suv: 330, suv7: 350, innova: 390, crysta: 460 };
const to = (n: number, step: number) => Math.max(step, Math.round(n / step) * step);
const about = (n: number, step: number, spread = 0.06) => to(n * (1 - spread + Math.random() * spread * 2), step);
const partnerOf = (customer: number, step: number) => Math.min(customer, to(customer * 0.82, step));

/** A sample for one box. `have` gives the amount already there (or just chosen) for another box of the same vehicle. */
function sample(key: Field, service: WorkspaceService, cls: TariffClass, have: (k: Field) => number | undefined): number | undefined {
  const perDay = service === "Round Trip" || service === "Multicity";
  const km = KM[cls] - (perDay ? 1 : 0), air = AIRPORT[cls];
  const share = (k: Field, step: number, otherwise: number) => partnerOf(have(k) ?? otherwise, step);
  switch (key) {
    case "customerRate": return about(km, 0.5);
    case "partnerRate": return service === "Airport Taxi" ? share("extraKmRate", 0.5, km) : share("customerRate", 0.5, km);
    case "customerBata": return about(BATA[cls], 10);
    case "partnerBata": return share("customerBata", 10, BATA[cls]);
    case "customerBase": return about(air, 10);
    case "partnerBase": return share("customerBase", 10, air);
    case "minKm": return service === "Airport Taxi" ? 25 : 130;
    case "minKmPerDay": return 250;
    case "extraKmRate": return service === "Airport Taxi" ? about(km + 2, 0.5) : have("customerRate") ?? about(km, 0.5);
    case "carrierCharge": return about(300, 10, 0.15);
    case "partnerCarrierCharge": return share("carrierCharge", 10, 300);
    case "petCharge": return about(400, 10, 0.15);
    case "partnerPetCharge": return share("petCharge", 10, 400);
    case "waitingPerHour": return about(120 + BATA[cls] / 10, 5);
    case "partnerWaitingPerHour": return share("waitingPerHour", 5, 150);
    case "hillCharge": return about(BATA[cls], 10);
    case "partnerHillCharge": return share("hillCharge", 10, BATA[cls]);
    case "cngCustomerRate": return to((have("customerRate") ?? km) - 1, 0.5);
    case "cngPartnerRate": return service === "Airport Taxi" ? share("cngExtraKmRate", 0.5, km - 1) : share("cngCustomerRate", 0.5, km - 1);
    case "cngCustomerBata": return have("customerBata") ?? BATA[cls];
    case "cngPartnerBata": return share("cngCustomerBata", 10, BATA[cls]);
    case "cngCustomerBase": return to((have("customerBase") ?? air) * 0.93, 10);
    case "cngPartnerBase": return share("cngCustomerBase", 10, air);
    case "cngMinKm": return have("minKm") ?? 25;
    case "cngExtraKmRate": return service === "Airport Taxi" ? to((have("extraKmRate") ?? km + 2) - 1, 0.5) : have("cngCustomerRate") ?? km - 1;
    case "cngMinKmPerDay": return have("minKmPerDay") ?? 250;
    default: return undefined;
  }
}

const EXTRAS: Field[] = ["carrierCharge", "petCharge", "partnerCarrierCharge", "partnerPetCharge", "waitingPerHour", "partnerWaitingPerHour", "hillCharge", "partnerHillCharge"];
/** The boxes of a service, in the order they depend on each other (the same boxes as the fare table). */
function boxesOf(service: WorkspaceService, cng: boolean): Field[] {
  const perDay = service === "Round Trip" || service === "Multicity";
  const main: Field[] = service === "Airport Taxi" ? ["customerBase", "minKm", "extraKmRate", "partnerBase", "partnerRate"]
    : ["customerRate", "customerBata", perDay ? "minKmPerDay" : "minKm", "extraKmRate", "partnerRate", "partnerBata"];
  const gas: Field[] = !cng ? [] : service === "Airport Taxi" ? ["cngCustomerBase", "cngMinKm", "cngExtraKmRate", "cngPartnerBase", "cngPartnerRate"]
    : ["cngCustomerRate", "cngCustomerBata", "cngExtraKmRate", ...(perDay ? ["cngMinKmPerDay" as Field] : []), "cngPartnerRate", "cngPartnerBata"];
  return [...main, ...EXTRAS, ...gas];
}

/** The amount a box already shows for All brands (older shared rates included), as the fare table shows it. */
function currentOf(t: Tariff | null, service: WorkspaceService, cls: TariffClass, key: Field): number | undefined {
  const perDay = service === "Round Trip" || service === "Multicity";
  const fallback = FALLBACK_CLASS(cls);
  const one = t?.oneWay?.classes?.[cls] ?? (fallback ? t?.oneWay?.classes?.[fallback] : undefined);
  const round = t?.roundTrip?.classes?.[cls] ?? (fallback ? t?.roundTrip?.classes?.[fallback] : undefined);
  const card = service === "One Way" ? one : perDay ? round : undefined;
  const extra = service === "One Way" ? outstationExtraFor(t, cls, "One Way") : perDay ? outstationExtraFor(t, cls, "Round Trip") : undefined;
  const old = t?.extraCharges?.categories?.[`cat-${cls}`] ?? t?.extraCharges?.categories?.[cls];
  const base: Partial<Record<Field, number | undefined>> = {
    customerRate: card?.customerRate, customerBata: card?.customerBata, partnerRate: card?.partnerRate, partnerBata: card?.partnerBata,
    minKm: service === "One Way" ? t?.oneWay?.minKm : undefined, minKmPerDay: perDay ? round?.minKmPerDay : undefined,
    extraKmRate: service === "Airport Taxi" ? undefined : extra?.extraKmRate,
    customerBase: service === "Airport Taxi" ? t?.airport?.customerBase : undefined, partnerBase: service === "Airport Taxi" ? t?.airport?.partnerBase : undefined,
    petCharge: t?.petCharge, carrierCharge: old?.customer?.carrier, partnerCarrierCharge: old?.partner?.carrier,
    waitingPerHour: old?.customer?.waitingPerHour ?? extra?.waitingPerHour, partnerWaitingPerHour: old?.partner?.waitingPerHour,
    hillCharge: old?.customer?.hill, partnerHillCharge: old?.partner?.hill,
    cngCustomerRate: card?.cng?.customerRate, cngCustomerBata: card?.cng?.customerBata, cngPartnerRate: card?.cng?.partnerRate, cngPartnerBata: card?.cng?.partnerBata,
    cngExtraKmRate: card?.cng?.extraKmRate, cngMinKmPerDay: card?.cng?.minKmPerDay,
  };
  return resolveRate(t, "common", service, cls, key, base[key]).value;
}

const ownOverride = (t: Tariff | null, service: WorkspaceService, cls: TariffClass) => t?.brandOverrides?.common?.[service]?.[cls];

// ── Vehicles ────────────────────────────────────────────────────────────────

interface Vehicles { classes: { cls: TariffClass; cng: boolean }[]; local: LocalClass[] }
/** The rate classes of the vehicle categories some brand offers and has switched on (as the fare tables list them). */
function vehiclesOf(rows: VehicleCategory[]): Vehicles {
  const active = rows.filter((c) => c.status === "Active" && ALL_BRAND_KEYS.some((b) => categoryOffersBrand(c, b) && categoryStatusForBrand(c, b) === "Active"));
  const classes = TARIFF_CLASSES.flatMap((cls) => {
    const cats = active.filter((c) => !localOnlyClassOf(c.name) && tariffClassOfCategory(c) === cls);
    return cats.length ? [{ cls, cng: cats.some((c) => c.cngEnabled === true) }] : [];
  });
  const small = (["auto", "bike"] as const).filter((k) => active.some((c) => localOnlyClassOf(c.name) === k));
  return { classes, local: [...classes.map((c) => c.cls), ...small] };
}

// ── Outstation and airport ──────────────────────────────────────────────────

function tariffPlans(io: FareIO, t: Tariff | null, v: Vehicles, replace: boolean): Plan[] {
  return SERVICES.flatMap((service) => v.classes.flatMap(({ cls, cng }) => {
    const chosen: Partial<Record<Field, number>> = {};
    const have = (k: Field) => chosen[k] ?? currentOf(t, service, cls, k);
    for (const key of boxesOf(service, cng)) {
      const now = currentOf(t, service, cls, key);
      // A charge or allowance saved as 0 is a decision ("none"); a rate of 0 cannot price a trip.
      if (!replace && now !== undefined && (now > 0 || EXTRAS.includes(key) || /Bata$/.test(key))) continue;
      const value = sample(key, service, cls, have);
      if (value !== undefined) chosen[key] = value;
    }
    const keys = Object.keys(chosen) as Field[];
    if (!keys.length) return [];
    return [{
      label: `${service} · ${cls}`, count: keys.length,
      save: async () => {
        const own = ownOverride(await io.tariff(), service, cls);
        const before = Object.fromEntries(keys.map((k) => [k, typeof own?.[k] === "number" ? (own[k] as number) : null])) as Partial<Record<Field, number | null>>;
        await io.saveTariffSection({ section: "brandOverride", brand: "common", service, class: cls, expectedVersion: 0, reason: REASON, data: chosen });
        return { kind: "tariff", service, cls, data: before };
      },
    }];
  }));
}

// ── Round Trip packages ─────────────────────────────────────────────────────

const TIME_DEFAULTS = { cutoffMinutes: 1425, morningCutoffMinutes: 540, nextDayEightFromMinutes: 900, nextDayFiveFromMinutes: 1320, shortKmLimit: 150, fiveKmLimit: 100, lateNightEndMinutes: 60, fiveHours: 5, eightHours: 8 };
const packagesOf = (t: Tariff | null, c: TariffClass) => t?.roundTrip?.classes?.[c]?.timeBased ?? t?.roundTrip?.packages?.[c];
/** Whether a class has its Round Trip day rates for All brands (the server asks for them before its packages), as the card checks. */
function hasDayRates(t: Tariff | null, c: TariffClass, cng: boolean): boolean {
  const card = t?.roundTrip?.classes?.[c], own = ownOverride(t, "Round Trip", c);
  const v = cng
    ? [own?.cngCustomerRate ?? card?.cng?.customerRate, own?.cngPartnerRate ?? card?.cng?.partnerRate, own?.cngCustomerBata ?? card?.cng?.customerBata, own?.cngPartnerBata ?? card?.cng?.partnerBata]
    : [own?.customerRate ?? card?.customerRate, own?.partnerRate ?? card?.partnerRate, own?.customerBata ?? card?.customerBata, own?.partnerBata ?? card?.partnerBata];
  return v.every((x) => typeof x === "number") && ((own?.minKmPerDay ?? card?.minKmPerDay) ?? 0) > 0;
}
function packageAmounts(cls: TariffClass): TimeBasedAmounts {
  const rate = KM[cls];
  const five = about(rate * 100 + 200, 10), eight = Math.max(five + 200, about(rate * 150 + 350, 10)), morning = eight + 300;
  return { fiveFare: five, fiveKm: 100, fivePartner: partnerOf(five, 10), eightFare: eight, eightKm: 150, eightPartner: partnerOf(eight, 10), morningFare: morning, morningKm: 150, morningPartner: partnerOf(morning, 10) };
}

/** CNG packages a little below the Diesel / Petrol ones, same kilometres. */
function cngPackages(p: TimeBasedAmounts): TimeBasedAmounts {
  const less = (fare: number, floor = 0) => Math.max(floor, to(fare * 0.93, 10));
  const five = less(p.fiveFare), eight = less(p.eightFare, five + 10);
  const out: TimeBasedAmounts = { fiveFare: five, fiveKm: p.fiveKm, fivePartner: partnerOf(five, 10), eightFare: eight, eightKm: p.eightKm, eightPartner: partnerOf(eight, 10) };
  if (p.morningFare && p.morningKm) { const m = less(p.morningFare); Object.assign(out, { morningFare: m, morningKm: p.morningKm, morningPartner: partnerOf(m, 10) }); }
  return out;
}

function timePlans(io: FareIO, t: Tariff | null, v: Vehicles, replace: boolean): Plan[] {
  // A vehicle with packages but no CNG ones gets only the CNG ones (its own packages stay).
  const wanted = v.classes.filter(({ cls, cng }) => replace || !packagesOf(t, cls) || (cng && !packagesOf(t, cls)?.cng));
  if (!wanted.length) return [];
  return [{
    label: "Round Trip · 5-hour, 8-hour and Morning Return packages", count: wanted.length * 9,
    save: async () => {
      // Read again: the Round Trip rates saved just before are needed first. A vehicle still without them is left out.
      const now = await io.tariff();
      const next: [TariffClass, TimeBasedClassRates][] = wanted.flatMap(({ cls, cng }): [TariffClass, TimeBasedClassRates][] => {
        if (!hasDayRates(now, cls, false)) return [];
        const had = packagesOf(now, cls);
        const gas = cng && hasDayRates(now, cls, true);
        if (replace || !had) { const p = packageAmounts(cls); return [[cls, { ...p, ...(gas ? { cng: cngPackages(p) } : {}) }]]; }
        return gas && !had.cng ? [[cls, { ...had, cng: cngPackages(had) }]] : [];
      });
      if (!next.length) return null;
      const { enabled: wasOn = false, ...times } = { ...TIME_DEFAULTS, ...(now?.roundTrip?.timeBased ?? {}) } as typeof TIME_DEFAULTS & { enabled?: boolean };
      await io.saveTariffSection({ section: "roundTripTimeBased", expectedVersion: 0, reason: REASON, data: { enabled: true, settings: times, classes: Object.fromEntries(next) } });
      return { kind: "time", data: { enabled: wasOn, settings: times, classes: Object.fromEntries(next.map(([cls]) => [cls, packagesOf(now, cls) ?? null])) } };
    },
  }];
}

// ── Pickup & Drop and Hourly Rental ─────────────────────────────────────────

const small = (cls: LocalClass) => cls === "auto" || cls === "bike";
function ride(cls: LocalClass): LocalRule {
  const base = about(LOCAL_BASE[cls], 5);
  return { minimumFare: base, baseFare: base, includedKm: small(cls) ? 1.5 : 2, extraPerKm: about(KM[cls] + 4, 0.5), freeWaitMins: 5, waitPerMin: small(cls) ? 1 : 2 };
}
const payout = (r: LocalRule): LocalRule => ({ ...r, minimumFare: partnerOf(r.minimumFare, 5), baseFare: partnerOf(r.baseFare, 5), extraPerKm: partnerOf(r.extraPerKm, 0.5), waitPerMin: partnerOf(r.waitPerMin, 0.5) });
function packageOf(cls: LocalClass, hours: number): RentalRow {
  const fare = about(HOUR[cls] * hours * (1 - Math.min(0.2, hours * 0.012)), 10, 0.01);
  return { customerFare: fare, partnerPayout: partnerOf(fare, 10), includedKm: hours * 10, extraKmRate: to(KM[cls] + 2, 0.5), extraHourRate: to(HOUR[cls], 10) };
}

async function localPlans(io: FareIO, districts: string[], v: Vehicles, replace: boolean): Promise<Plan[]> {
  const plans: Plan[] = [];
  for (const district of districts) {
    const { fares, version } = await io.localFares(district);
    const level: LevelRates = { customer: { ...fares.district.customer }, partner: { ...fares.district.partner }, rental: { ...fares.district.rental } };
    let count = 0;
    for (const cls of v.local) {
      if (replace || !ruleIsSet(level.customer![cls])) { level.customer![cls] = ride(cls); count += 6; }
      if (replace || !ruleIsSet(level.partner![cls])) { level.partner![cls] = payout(level.customer![cls]!); count += 6; }
      const rows = { ...level.rental![cls] };
      for (const h of LOCAL_HOURS) if (replace || !rowIsSet(rows[String(h)])) { rows[String(h)] = packageOf(cls, h); count += 5; }
      level.rental![cls] = rows;
    }
    if (!count) continue;
    plans.push({
      label: `${district} · Pickup & Drop and Hourly Rental`, count,
      save: async () => {
        // The version read with the rates: a change made since then is refused, never overwritten.
        await io.saveLocalFares({ brand: "common", state: STATE, district, reason: REASON, fares: { data: { ...fares, district: level }, expectedVersion: version } });
        return { kind: "local", district, data: fares };
      },
    });
  }
  return plans;
}

// ── Night allowance ─────────────────────────────────────────────────────────

async function nightPlans(io: FareIO, v: Vehicles, replace: boolean): Promise<Plan[]> {
  const raw = await io.night();
  const had = { enabled: raw?.enabled === true, amount: Number(raw?.amount) || 0, classes: raw?.classes ?? {}, partnerClasses: raw?.partnerClasses ?? {} };
  const todo = v.classes.filter(({ cls }) => replace || (!((had.classes[cls] ?? 0) > 0) && !had.amount));
  if (!todo.length) return [];
  return [{
    label: "Night allowance", count: todo.length * 2,
    save: async () => {
      const classes: Record<string, number> = {}, partnerClasses: Record<string, number> = {};
      for (const { cls } of todo) { classes[cls] = about(BATA[cls] * 0.8, 10); partnerClasses[cls] = partnerOf(classes[cls]!, 10); }
      await io.saveNightAllowance({ enabled: true, amount: had.amount, classes, partnerClasses, expectedVersion: raw?.version ?? 0 });
      // A vehicle with no amount of its own used the common one; its partner got nothing extra.
      return {
        kind: "night", enabled: had.enabled, amount: had.amount,
        classes: Object.fromEntries(todo.map(({ cls }) => [cls, had.classes[cls] ?? had.amount])),
        partnerClasses: Object.fromEntries(todo.map(({ cls }) => [cls, had.partnerClasses[cls] ?? 0])),
      };
    },
  }];
}

// ── Plan and undo ───────────────────────────────────────────────────────────

/** Works out every save; nothing is written. The plans are in the order they must run (rates before the packages that need them). */
export async function planFares(io: FareIO, c: Choice): Promise<{ vehicles: LocalClass[]; plans: Plan[] }> {
  const [tariff, rows] = await Promise.all([io.tariff(), io.categories()]);
  const v = vehiclesOf(rows);
  if (!v.classes.length) return { vehicles: [], plans: [] };
  const plans: Plan[] = [];
  if (c.outstation) plans.push(...tariffPlans(io, tariff, v, c.replace));
  if (c.time) plans.push(...timePlans(io, tariff, v, c.replace));
  if (c.night) plans.push(...await nightPlans(io, v, c.replace));
  if (c.local) plans.push(...await localPlans(io, c.districts, v, c.replace));
  return { vehicles: v.local, plans };
}

/** Puts back what one save replaced. Run the undos newest first. */
export async function undoFares(io: FareIO, u: Undo): Promise<void> {
  if (u.kind === "tariff") await io.saveTariffSection({ section: "brandOverride", brand: "common", service: u.service, class: u.cls, expectedVersion: 0, reason: UNDO_REASON, data: u.data });
  else if (u.kind === "time") await io.saveTariffSection({ section: "roundTripTimeBased", expectedVersion: 0, reason: UNDO_REASON, data: u.data });
  else if (u.kind === "local") await io.saveLocalFares({ brand: "common", state: STATE, district: u.district, reason: UNDO_REASON, fares: { data: u.data, expectedVersion: (await io.localFares(u.district)).version } });
  else await io.saveNightAllowance({ enabled: u.enabled, amount: u.amount, classes: u.classes, partnerClasses: u.partnerClasses });
}
