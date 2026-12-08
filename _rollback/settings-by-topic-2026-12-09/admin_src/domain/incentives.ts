// Updates → Incentives: the office settings (settings/updates.incentive). The settings part is a copy of
// functions/src/domain/incentivePlans.ts: keep them in step. The server decides who is paid.
import { AUTO_PUBLISH_TRIP_TYPES, type AutoPublishTripType } from "./publishing";
import { incentiveOf, INCENTIVE_CHOSEN_MAX } from "./updates";

export const INCENTIVE_KINDS = ["trips", "star", "onTime", "noCancel", "score"] as const;
export type IncentiveKind = (typeof INCENTIVE_KINDS)[number];
/** Paid after each Monday-to-Sunday week; `score` is paid after each calendar month. */
export const WEEKLY_KINDS: readonly IncentiveKind[] = ["trips", "star", "onTime", "noCancel"];
export const INCENTIVE_NAMES: Record<IncentiveKind, string> = {
  trips: "Trips bonus", star: "Star bonus", onTime: "On-time bonus", noCancel: "No-cancel bonus", score: "Monthly score bonus",
};
/** Incentives a NESAM Partner can also get; the other two are about one driver"s own trips. */
export const PARTNER_KINDS: readonly IncentiveKind[] = ["trips", "noCancel", "score"];
export const MAX_TIERS = 5;
export const PLAN_LIMITS = {
  trips: { min: 1, max: 500 }, bonus: { min: 1, max: 100000 }, stars: { min: 3, max: 5 }, rated: { min: 1, max: 100 },
  score: { min: 1, max: 100 }, cap: { min: 0, max: 10000000 },
} as const;

/** `at` = completed trips (trips bonus) or NESAM Score % (score bonus). */
export interface Tier { at: number; bonus: number }
export interface Plan {
  on: boolean;
  /** When the office last switched it on (ms). A period that had already ended by then is never paid. */
  since: number;
  drivers: boolean;
  vendors: boolean;
  /** "selected" = of the drivers, only those in `driverIds` get this one. */
  who: "all" | "selected";
  driverIds: string[];
  /** Services whose trips do not count. */
  skip: AutoPublishTripType[];
  /** Counted trips needed (on-time, no-cancel, score). */
  minTrips: number;
  bonus: number;
  minStars: number;
  minRated: number;
  tiers: Tier[];
}
export interface IncentiveSettings {
  stopOnPenalty: boolean;
  stopOnComplaint: boolean;
  /** "best" = one partner gets only the biggest weekly bonus. */
  stack: "all" | "best";
  /** Most rupees one payout run may give; 0 = no limit. */
  cap: number;
  plans: Record<IncentiveKind, Plan>;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const whole = (v: unknown, def: number, l: { min: number; max: number }) => (typeof v === "number" && Number.isInteger(v) && v >= l.min && v <= l.max ? v : def);

const DEFAULTS: Record<IncentiveKind, Pick<Plan, "minTrips" | "bonus" | "tiers">> = {
  trips: { minTrips: 1, bonus: 500, tiers: [{ at: 10, bonus: 500 }] },
  star: { minTrips: 1, bonus: 300, tiers: [] },
  onTime: { minTrips: 5, bonus: 300, tiers: [] },
  noCancel: { minTrips: 5, bonus: 200, tiers: [] },
  score: { minTrips: 10, bonus: 500, tiers: [{ at: 80, bonus: 500 }, { at: 90, bonus: 1000 }] },
};

const idsOf = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(x)))].slice(0, INCENTIVE_CHOSEN_MAX) : []);

function tiersOf(v: unknown, kind: IncentiveKind): Tier[] {
  const limit = kind === "score" ? PLAN_LIMITS.score : PLAN_LIMITS.trips;
  const list = (Array.isArray(v) ? v : []).map((t) => ({ at: whole(obj(t).at, 0, limit), bonus: whole(obj(t).bonus, 0, PLAN_LIMITS.bonus) })).filter((t) => t.at && t.bonus);
  const unique = list.filter((t, i) => list.findIndex((x) => x.at === t.at) === i).sort((a, b) => a.at - b.at).slice(0, MAX_TIERS);
  return unique.length ? unique : DEFAULTS[kind].tiers.map((t) => ({ ...t }));
}

export function incentiveSettingsOf(settings: unknown): IncentiveSettings {
  const r = obj(obj(settings).incentive);
  const plans = obj(r.plans);
  // A rule saved before there were several incentives is the trips bonus.
  const old = incentiveOf(settings);
  const plan = (kind: IncentiveKind): Plan => {
    const legacy = kind === "trips" && !plans.trips;
    const p = legacy ? { on: old.on, drivers: old.drivers, vendors: old.vendors, tiers: [{ at: old.trips, bonus: old.bonus }] } as Record<string, unknown> : obj(plans[kind]);
    const stars = typeof p.minStars === "number" && p.minStars >= PLAN_LIMITS.stars.min && p.minStars <= PLAN_LIMITS.stars.max ? Math.round(p.minStars * 10) / 10 : 4.8;
    // A list saved before each incentive had its own applies to every incentive until saved again.
    const own = p.who === "all" || p.who === "selected";
    return {
      who: own ? (p.who as "all" | "selected") : old.who,
      driverIds: own ? idsOf(p.driverIds) : old.driverIds,
      on: p.on === true,
      since: typeof p.since === "number" && p.since > 0 ? p.since : 0,
      drivers: p.drivers !== false,
      vendors: PARTNER_KINDS.includes(kind) && p.vendors === true,
      skip: AUTO_PUBLISH_TRIP_TYPES.filter((t) => Array.isArray(p.skip) && p.skip.includes(t)),
      minTrips: whole(p.minTrips, DEFAULTS[kind].minTrips, PLAN_LIMITS.trips),
      bonus: whole(p.bonus, DEFAULTS[kind].bonus, PLAN_LIMITS.bonus),
      minStars: stars,
      minRated: whole(p.minRated, 5, PLAN_LIMITS.rated),
      tiers: kind === "trips" || kind === "score" ? tiersOf(p.tiers, kind) : [],
    };
  };
  return {
    stopOnPenalty: r.stopOnPenalty !== false,
    stopOnComplaint: r.stopOnComplaint !== false,
    stack: r.stack === "best" ? "best" : "all",
    cap: whole(r.cap, 0, PLAN_LIMITS.cap),
    plans: Object.fromEntries(INCENTIVE_KINDS.map((k) => [k, plan(k)])) as Record<IncentiveKind, Plan>,
  };
}


/** Why the form cannot be saved yet; "" when it can. */
export function incentiveProblem(s: IncentiveSettings): string {
  const inside = (v: number, l: { min: number; max: number }) => Number.isInteger(v) && v >= l.min && v <= l.max;
  for (const kind of INCENTIVE_KINDS) {
    const p = s.plans[kind];
    if (!p.on) continue;
    const name = INCENTIVE_NAMES[kind];
    if (!p.drivers && !p.vendors) return `${name}: choose who gets it.`;
    if (p.drivers && p.who === "selected" && !p.driverIds.length) return `${name}: choose at least one driver, or pick All drivers.`;
    if (p.skip.length === AUTO_PUBLISH_TRIP_TYPES.length) return `${name}: choose at least one service.`;
    if (kind === "trips" || kind === "score") {
      const limit = kind === "score" ? PLAN_LIMITS.score : PLAN_LIMITS.trips;
      if (p.tiers.some((t) => !inside(t.at, limit))) return `${name}: each ${kind === "score" ? "score must be from 1 to 100" : "trip count must be from 1 to 500"}.`;
      if (p.tiers.some((t) => !inside(t.bonus, PLAN_LIMITS.bonus))) return `${name}: each bonus must be from ₹1 to ₹1,00,000.`;
      if (new Set(p.tiers.map((t) => t.at)).size !== p.tiers.length) return `${name}: two slabs have the same ${kind === "score" ? "score" : "trip count"}.`;
    } else if (!inside(p.bonus, PLAN_LIMITS.bonus)) return `${name}: the bonus must be from ₹1 to ₹1,00,000.`;
    if (kind !== "trips" && kind !== "star" && !inside(p.minTrips, PLAN_LIMITS.trips)) return `${name}: trips must be from 1 to 500.`;
    if (kind === "star") {
      if (!(p.minStars >= PLAN_LIMITS.stars.min && p.minStars <= PLAN_LIMITS.stars.max)) return `${name}: stars must be from 3 to 5.`;
      if (!inside(p.minRated, PLAN_LIMITS.rated)) return `${name}: rated trips must be from 1 to 100.`;
    }
  }
  if (!inside(s.cap, PLAN_LIMITS.cap)) return "The money limit must be ₹1,00,00,000 or less.";
  return "";
}

/**
 * What to write. A plan switched on now is stamped, so a week or month that had already ended is not paid. The old
 * single-rule fields follow the trips bonus.
 */
export function incentiveToSave(next: IncentiveSettings, saved: unknown, nowMs = Date.now()) {
  const before = incentiveSettingsOf(saved);
  const plans = Object.fromEntries(INCENTIVE_KINDS.map((k) => {
    const p = next.plans[k];
    const since = p.on && !before.plans[k].on ? nowMs : before.plans[k].since;
    return [k, { ...p, since, tiers: [...p.tiers].sort((a, b) => a.at - b.at) }];
  })) as Record<IncentiveKind, Plan>;
  const trips = plans.trips;
  return { ...next, plans, on: trips.on, trips: trips.tiers[0].at, bonus: trips.tiers[0].bonus, drivers: trips.drivers, vendors: trips.vendors, who: trips.who, driverIds: trips.driverIds };
}
