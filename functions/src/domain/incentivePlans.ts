// The five incentives of Updates → Incentives (settings/updates.incentive). Pure: no Firebase, so the server and the
// tests use one implementation. The admin copy of the settings part is admin/src/domain/incentives.ts: keep them in step.
// Everything is off until the office switches it on.
import { AUTO_PUBLISH_TRIP_TYPES, type AutoPublishTripType } from './publishing';
import { incentiveOf, INCENTIVE_CHOSEN_MAX } from './updates';

export const INCENTIVE_KINDS = ['trips', 'star', 'onTime', 'noCancel', 'score'] as const;
export type IncentiveKind = (typeof INCENTIVE_KINDS)[number];
/** Paid after each Monday-to-Sunday week; `score` is paid after each calendar month. */
export const WEEKLY_KINDS: readonly IncentiveKind[] = ['trips', 'star', 'onTime', 'noCancel'];
export const INCENTIVE_NAMES: Record<IncentiveKind, string> = {
  trips: 'Trips bonus', star: 'Star bonus', onTime: 'On-time bonus', noCancel: 'No-cancel bonus', score: 'Monthly score bonus',
};
/** Incentives a NESAM Partner can also get; the other two are about one driver's own trips. */
export const PARTNER_KINDS: readonly IncentiveKind[] = ['trips', 'noCancel', 'score'];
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
  /** 'selected' = of the drivers, only those in `driverIds` get this one. */
  who: 'all' | 'selected';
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
  /** 'best' = one partner gets only the biggest weekly bonus. */
  stack: 'all' | 'best';
  /** Most rupees one payout run may give; 0 = no limit. */
  cap: number;
  plans: Record<IncentiveKind, Plan>;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const whole = (v: unknown, def: number, l: { min: number; max: number }) => (typeof v === 'number' && Number.isInteger(v) && v >= l.min && v <= l.max ? v : def);

const DEFAULTS: Record<IncentiveKind, Pick<Plan, 'minTrips' | 'bonus' | 'tiers'>> = {
  trips: { minTrips: 1, bonus: 500, tiers: [{ at: 10, bonus: 500 }] },
  star: { minTrips: 1, bonus: 300, tiers: [] },
  onTime: { minTrips: 5, bonus: 300, tiers: [] },
  noCancel: { minTrips: 5, bonus: 200, tiers: [] },
  score: { minTrips: 10, bonus: 500, tiers: [{ at: 80, bonus: 500 }, { at: 90, bonus: 1000 }] },
};

const idsOf = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(x)))].slice(0, INCENTIVE_CHOSEN_MAX) : []);

/** Whether a driver is one this incentive is for. */
export const planForDriver = (p: Plan, driverId: string): boolean => p.drivers && (p.who !== 'selected' || p.driverIds.includes(driverId));

function tiersOf(v: unknown, kind: IncentiveKind): Tier[] {
  const limit = kind === 'score' ? PLAN_LIMITS.score : PLAN_LIMITS.trips;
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
    const legacy = kind === 'trips' && !plans.trips;
    const p = legacy ? { on: old.on, drivers: old.drivers, vendors: old.vendors, tiers: [{ at: old.trips, bonus: old.bonus }] } as Record<string, unknown> : obj(plans[kind]);
    const stars = typeof p.minStars === 'number' && p.minStars >= PLAN_LIMITS.stars.min && p.minStars <= PLAN_LIMITS.stars.max ? Math.round(p.minStars * 10) / 10 : 4.8;
    // A list saved before each incentive had its own applies to every incentive until saved again.
    const own = p.who === 'all' || p.who === 'selected';
    return {
      who: own ? (p.who as 'all' | 'selected') : old.who,
      driverIds: own ? idsOf(p.driverIds) : old.driverIds,
      on: p.on === true,
      since: typeof p.since === 'number' && p.since > 0 ? p.since : 0,
      drivers: p.drivers !== false,
      vendors: PARTNER_KINDS.includes(kind) && p.vendors === true,
      skip: AUTO_PUBLISH_TRIP_TYPES.filter((t) => Array.isArray(p.skip) && p.skip.includes(t)),
      minTrips: whole(p.minTrips, DEFAULTS[kind].minTrips, PLAN_LIMITS.trips),
      bonus: whole(p.bonus, DEFAULTS[kind].bonus, PLAN_LIMITS.bonus),
      minStars: stars,
      minRated: whole(p.minRated, 5, PLAN_LIMITS.rated),
      tiers: kind === 'trips' || kind === 'score' ? tiersOf(p.tiers, kind) : [],
    };
  };
  return {
    stopOnPenalty: r.stopOnPenalty !== false,
    stopOnComplaint: r.stopOnComplaint !== false,
    stack: r.stack === 'best' ? 'best' : 'all',
    cap: whole(r.cap, 0, PLAN_LIMITS.cap),
    plans: Object.fromEntries(INCENTIVE_KINDS.map((k) => [k, plan(k)])) as Record<IncentiveKind, Plan>,
  };
}

/** Whether a plan pays for the period that ended at `endMs`. */
export const planPays = (p: Plan, endMs: number): boolean => p.on && p.since < endMs;

/** The calendar month (India time) that ended last: key '2026-11' with its bounds in ms. */
export function lastMonthIST(nowMs: number): { key: string; startMs: number; endMs: number } {
  const IST = 19800000;
  const local = new Date(nowMs + IST);
  const endMs = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - IST;
  const startMs = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1) - IST;
  return { key: new Date(startMs + IST).toISOString().slice(0, 7), startMs, endMs };
}

/** The calendar month (India time) running now. */
export function thisMonthIST(nowMs: number): { key: string; startMs: number; endMs: number } {
  const local = new Date(nowMs + 19800000);
  return lastMonthIST(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 15));
}

/** What one partner did in the period. */
export interface PartnerFacts {
  /** Completed trips. `onTime`: reached the pickup by the reporting time, null when it cannot be said. */
  trips: { service: AutoPublishTripType; onTime: boolean | null }[];
  /** Customer stars on those trips. */
  ratings: { service: AutoPublishTripType; stars: number }[];
  /** Duties that failed by this partner's own doing. */
  failures: { service: AutoPublishTripType }[];
  penalised: boolean;
  complained: boolean;
  /** NESAM Score %, only worked out for the monthly bonus. */
  score: number | null;
}
export const noFacts = (): PartnerFacts => ({ trips: [], ratings: [], failures: [], penalised: false, complained: false, score: null });

const countedTrips = (p: Plan, f: PartnerFacts) => f.trips.filter((t) => !p.skip.includes(t.service));
const topTier = (tiers: Tier[], reached: number): Tier | null => [...tiers].reverse().find((t) => reached >= t.at) ?? null;

/** The bonus one incentive gives this partner, with the line shown in the wallet; null when not earned. */
export function earned(kind: IncentiveKind, p: Plan, f: PartnerFacts): { bonus: number; why: string } | null {
  const trips = countedTrips(p, f);
  if (kind === 'trips') {
    const t = topTier(p.tiers, trips.length);
    return t ? { bonus: t.bonus, why: `${trips.length} trips` } : null;
  }
  if (kind === 'star') {
    const rated = f.ratings.filter((r) => !p.skip.includes(r.service));
    const average = rated.length ? rated.reduce((s, r) => s + r.stars, 0) / rated.length : 0;
    return rated.length >= p.minRated && average >= p.minStars - 1e-9 ? { bonus: p.bonus, why: `${(Math.floor(average * 10) / 10).toFixed(1)} stars from ${rated.length} ratings` } : null;
  }
  if (kind === 'onTime') {
    // Money only for arrivals that were recorded: one late arrival ends it, and a trip with no record does not count.
    const good = trips.filter((t) => t.onTime === true).length;
    return !trips.some((t) => t.onTime === false) && good >= p.minTrips ? { bonus: p.bonus, why: `${good} trips on time, none late` } : null;
  }
  if (kind === 'noCancel') {
    return trips.length >= p.minTrips && !f.failures.some((x) => !p.skip.includes(x.service)) ? { bonus: p.bonus, why: `${trips.length} trips, no cancellation` } : null;
  }
  if (f.score === null || trips.length < p.minTrips) return null;
  const t = topTier(p.tiers, f.score);
  return t ? { bonus: t.bonus, why: `NESAM Score ${f.score}%` } : null;
}

export interface Award { role: 'driver' | 'vendor'; partnerId: string; kind: IncentiveKind; bonus: number; why: string; trips: number }

/**
 * Who gets what for one period. `kinds`: the incentives of this run. `blocked`: drivers the office blocked.
 * `capped`: earned awards left out because the run's money limit was reached.
 */
export function awardsFor(
  s: IncentiveSettings, kinds: readonly IncentiveKind[], endMs: number,
  partners: { role: 'driver' | 'vendor'; partnerId: string; facts: PartnerFacts }[], blocked: readonly string[] = [],
): { awards: Award[]; capped: Award[]; blockedCount: number } {
  let blockedCount = 0;
  const all: Award[] = [];
  for (const { role, partnerId, facts } of partners) {
    if ((s.stopOnPenalty && facts.penalised) || (s.stopOnComplaint && facts.complained)) continue;
    const mine: Award[] = [];
    for (const kind of kinds) {
      const p = s.plans[kind];
      if (!planPays(p, endMs) || !(role === 'driver' ? planForDriver(p, partnerId) : p.vendors)) continue;
      const got = earned(kind, p, facts);
      if (got) mine.push({ role, partnerId, kind, ...got, trips: facts.trips.length });
    }
    if (!mine.length) continue;
    if (role === 'driver' && blocked.includes(partnerId)) { blockedCount++; continue; }
    all.push(...(s.stack === 'best' ? [mine.reduce((a, b) => (b.bonus > a.bonus ? b : a))] : mine));
  }
  // The busiest partners first, so a money limit runs out on the same people however often the check is run.
  all.sort((a, b) => b.trips - a.trips || a.partnerId.localeCompare(b.partnerId) || INCENTIVE_KINDS.indexOf(a.kind) - INCENTIVE_KINDS.indexOf(b.kind));
  const awards: Award[] = [];
  const capped: Award[] = [];
  let spent = 0;
  for (const a of all) {
    if (s.cap && spent + a.bonus > s.cap) { capped.push(a); continue; }
    spent += a.bonus;
    awards.push(a);
  }
  return { awards, capped, blockedCount };
}

// ── What a driver sees in the app ──────────────────────────────────────────

const SERVICE_NAMES: Record<AutoPublishTripType, string> = { local: 'Local', rental: 'Rental', one_way: 'One Way', round_trip: 'Round Trip', multicity: 'Multicity', airport: 'Airport' };

export interface DriverIncentive {
  kind: IncentiveKind;
  title: string;
  monthly: boolean;
  /** The slabs: reach `at` (of `unit`) to get `bonus` rupees. */
  tiers: Tier[];
  unit: 'trips' | 'ratings' | 'score';
  done: number;
  /** Rupees it would pay if the period ended now. */
  earned: number;
  /** The condition beyond the slab, in the driver's words. */
  note: string;
  /** 'All trips', or the services that count. */
  services: string;
}

/** One incentive as the driver app shows it, from the same rules the payout uses. */
export function driverIncentive(kind: IncentiveKind, p: Plan, f: PartnerFacts): DriverIncentive {
  const trips = countedTrips(p, f);
  const rated = f.ratings.filter((r) => !p.skip.includes(r.service));
  const monthly = kind === 'score';
  const span = monthly ? 'month' : 'week';
  let tiers = p.tiers;
  let unit: DriverIncentive['unit'] = 'trips';
  let done = trips.length;
  let note = '';
  if (kind === 'star') {
    const average = rated.length ? Math.floor((rated.reduce((s, r) => s + r.stars, 0) / rated.length) * 10) / 10 : null;
    tiers = [{ at: p.minRated, bonus: p.bonus }];
    unit = 'ratings';
    done = rated.length;
    note = `Average ${p.minStars.toFixed(1)} stars or more${average === null ? '' : `. Yours: ${average.toFixed(1)}`}`;
  } else if (kind === 'onTime') {
    tiers = [{ at: p.minTrips, bonus: p.bonus }];
    done = trips.filter((t) => t.onTime === true).length;
    note = trips.some((t) => t.onTime === false) ? `A late arrival ended it for this ${span}` : 'Reach every pickup by the reporting time';
  } else if (kind === 'noCancel') {
    tiers = [{ at: p.minTrips, bonus: p.bonus }];
    note = f.failures.some((x) => !p.skip.includes(x.service)) ? `A cancelled duty ended it for this ${span}` : 'Finish every duty without cancelling';
  } else if (kind === 'score') {
    unit = 'score';
    done = f.score ?? 0;
    note = `At least ${p.minTrips} trips in the month. Done: ${trips.length}`;
  }
  const services = p.skip.length ? Object.entries(SERVICE_NAMES).filter(([k]) => !p.skip.includes(k as AutoPublishTripType)).map(([, v]) => v).join(', ') : 'All trips';
  return { kind, title: INCENTIVE_NAMES[kind], monthly, tiers, unit, done, earned: earned(kind, p, f)?.bonus ?? 0, note, services };
}
