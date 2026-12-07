// Automatic Driver Priority Dispatch: the settings, the priority score, the ranking and how a driver's time is counted.
// Pure functions only (no Firebase), so the server, the admin preview and the tests use one implementation.
//
//   score = trips (40) + Active Duty Hours (35) + customer rating (25)   (weights and targets are admin settings)
//     trips   = wTrips × min(completedTrips in the last 30 days / tripTarget, 1)
//     hours   = wHours × min(eligibleHours in the last 7 days / hoursTarget, 1)   eligible = Σ per India day min(active, dailyCap)
//     rating  = wRating × adjusted / 5,  adjusted = (ratingSum + 5 × 4.5) / (ratingCount + 5)   (last 90 days, verified, not excluded)
//
// The score only decides who is in the first group; inside the group the first valid accept wins.
import { localModeOf } from './localShift';

export const PRIORITY_SERVICES = ['local', 'airport', 'outstation'] as const;
export type PriorityService = (typeof PRIORITY_SERVICES)[number];
export const PRIORITY_SERVICE_LABEL: Record<PriorityService, string> = {
  local: 'Local, Rental',
  airport: 'Airport',
  outstation: 'One Way, Round Trip, Multicity',
};

export interface PrioritySettings {
  version: number;
  /** Per service: on / off, and how far (straight line) a driver may be from the pickup; 0 = no area limit. */
  services: Record<PriorityService, { enabled: boolean; radiusKm: number }>;
  /** Drivers in the first group; 0 opens the duty to every eligible driver at once. */
  groupSize: number;
  firstStageSeconds: number;
  weights: { trips: number; hours: number; rating: number };
  lookbackDays: { trips: number; hours: number; rating: number };
  tripTarget: number;
  hoursTarget: number;
  /** Most Active Duty Hours counted for one India day (score only; the hours shown are never capped). */
  dailyCapHours: number;
  /** Starting value that keeps a first rating from moving the score too much (fixed by policy: 5 ratings of 4.5). */
  ratingPrior: { mean: number; weight: number };
  /** A pickup within this many minutes needs drivers who are online now (with a live session). */
  onlineWithinMinutes: number;
  /** A gap between two heartbeats longer than this is a stale session: none of that time is counted. */
  staleSeconds: number;
}

export const DEFAULT_PRIORITY_SETTINGS: PrioritySettings = Object.freeze({
  version: 0,
  services: { local: { enabled: false, radiusKm: 25 }, airport: { enabled: false, radiusKm: 40 }, outstation: { enabled: false, radiusKm: 0 } },
  groupSize: 3,
  firstStageSeconds: 30,
  weights: { trips: 40, hours: 35, rating: 25 },
  lookbackDays: { trips: 30, hours: 7, rating: 90 },
  tripTarget: 20,
  hoursTarget: 24,
  dailyCapHours: 8,
  ratingPrior: { mean: 4.5, weight: 5 },
  onlineWithinMinutes: 120,
  staleSeconds: 180,
}) as PrioritySettings;

/** Allowed ranges: [min, max, whole numbers only]. */
export const LIMITS = {
  groupSize: [0, 20, true], firstStageSeconds: [10, 600, true], weight: [0, 100, false], tripsDays: [1, 90, true], hoursDays: [1, 30, true],
  ratingDays: [7, 365, true], tripTarget: [1, 500, true], hoursTarget: [1, 200, false], dailyCapHours: [1, 24, false], radiusKm: [0, 300, false],
  onlineWithinMinutes: [0, 1440, true], staleSeconds: [60, 900, true],
} as const;

type Limit = readonly [number, number, boolean];
const inRange = (v: unknown, [min, max, whole]: Limit): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max && (!whole || Number.isInteger(v));
const pick = (v: unknown, l: Limit, d: number) => (inRange(v, l) ? v : d);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The stored settings with the defaults for anything missing or out of range (never throws). */
export function prioritySettingsOf(raw: unknown): PrioritySettings {
  const r = obj(raw), d = DEFAULT_PRIORITY_SETTINGS;
  const sv = obj(r.services), w = obj(r.weights), lb = obj(r.lookbackDays);
  const services = Object.fromEntries(PRIORITY_SERVICES.map((k) => {
    const s = obj(sv[k]);
    return [k, { enabled: s.enabled === true, radiusKm: pick(s.radiusKm, LIMITS.radiusKm, d.services[k].radiusKm) }];
  })) as PrioritySettings['services'];
  let weights = { trips: pick(w.trips, LIMITS.weight, d.weights.trips), hours: pick(w.hours, LIMITS.weight, d.weights.hours), rating: pick(w.rating, LIMITS.weight, d.weights.rating) };
  if (Math.abs(weights.trips + weights.hours + weights.rating - 100) > 1e-6) weights = { ...d.weights };
  return {
    version: Number.isInteger(r.version) ? (r.version as number) : 0,
    services,
    groupSize: pick(r.groupSize, LIMITS.groupSize, d.groupSize),
    firstStageSeconds: pick(r.firstStageSeconds, LIMITS.firstStageSeconds, d.firstStageSeconds),
    weights,
    lookbackDays: { trips: pick(lb.trips, LIMITS.tripsDays, d.lookbackDays.trips), hours: pick(lb.hours, LIMITS.hoursDays, d.lookbackDays.hours), rating: pick(lb.rating, LIMITS.ratingDays, d.lookbackDays.rating) },
    tripTarget: pick(r.tripTarget, LIMITS.tripTarget, d.tripTarget),
    hoursTarget: pick(r.hoursTarget, LIMITS.hoursTarget, d.hoursTarget),
    dailyCapHours: pick(r.dailyCapHours, LIMITS.dailyCapHours, d.dailyCapHours),
    ratingPrior: { ...d.ratingPrior },
    onlineWithinMinutes: pick(r.onlineWithinMinutes, LIMITS.onlineWithinMinutes, d.onlineWithinMinutes),
    staleSeconds: pick(r.staleSeconds, LIMITS.staleSeconds, d.staleSeconds),
  };
}

/** Strict check of what the admin saves: every field present and in range, weights adding up to 100. */
export function validatePrioritySettings(raw: unknown): { ok: true; value: Omit<PrioritySettings, 'version'> } | { ok: false; error: string } {
  const r = obj(raw), sv = obj(r.services), w = obj(r.weights), lb = obj(r.lookbackDays);
  const bad = (error: string) => ({ ok: false as const, error });
  for (const k of PRIORITY_SERVICES) {
    const s = obj(sv[k]);
    if (typeof s.enabled !== 'boolean') return bad(`${PRIORITY_SERVICE_LABEL[k]}: choose on or off.`);
    if (!inRange(s.radiusKm, LIMITS.radiusKm)) return bad(`${PRIORITY_SERVICE_LABEL[k]}: service area from 0 to 300 km (0 = no limit).`);
  }
  const checks: [unknown, Limit, string][] = [
    [r.groupSize, LIMITS.groupSize, 'First group size: whole number from 0 to 20.'],
    [r.firstStageSeconds, LIMITS.firstStageSeconds, 'First stage time: whole seconds from 10 to 600.'],
    [w.trips, LIMITS.weight, 'Regular trips weight: 0 to 100.'],
    [w.hours, LIMITS.weight, 'Active Duty Hours weight: 0 to 100.'],
    [w.rating, LIMITS.weight, 'Customer rating weight: 0 to 100.'],
    [lb.trips, LIMITS.tripsDays, 'Trips lookback: whole days from 1 to 90.'],
    [lb.hours, LIMITS.hoursDays, 'Duty hours lookback: whole days from 1 to 30.'],
    [lb.rating, LIMITS.ratingDays, 'Ratings lookback: whole days from 7 to 365.'],
    [r.tripTarget, LIMITS.tripTarget, 'Trip target: whole trips from 1 to 500.'],
    [r.hoursTarget, LIMITS.hoursTarget, 'Hours target: 1 to 200 hours.'],
    [r.dailyCapHours, LIMITS.dailyCapHours, 'Daily scoring cap: 1 to 24 hours.'],
    [r.onlineWithinMinutes, LIMITS.onlineWithinMinutes, 'Online-now window: whole minutes from 0 to 1440.'],
    [r.staleSeconds, LIMITS.staleSeconds, 'Stale session gap: whole seconds from 60 to 900.'],
  ];
  for (const [v, l, msg] of checks) if (!inRange(v, l)) return bad(msg);
  const total = (w.trips as number) + (w.hours as number) + (w.rating as number);
  if (Math.abs(total - 100) > 1e-6) return bad(`The three weights must add up to 100 (now ${Math.round(total * 100) / 100}).`);
  const parsed = prioritySettingsOf({ ...r, version: 0 });
  const { version: _v, ...value } = parsed;
  void _v;
  return { ok: true, value };
}

// ── Score ──────────────────────────────────────────────────────────────────

export interface ScoreInputs { completedTrips: number; eligibleHours: number; ratingSum: number; ratingCount: number }
export interface ScoreBreakdown {
  trips: { count: number; points: number };
  hours: { eligible: number; points: number };
  /** `average` is the actual average of the counted ratings (null: no ratings yet); `adjusted` is only the value used for the score. */
  rating: { count: number; average: number | null; adjusted: number; points: number };
  total: number;
  /** "73.88": two decimals for display only. Ranking always uses `total`. */
  display: string;
}

const r2 = (n: number) => Math.round(n * 100 + 1e-7) / 100;

export function priorityScore(i: ScoreInputs, s: Pick<PrioritySettings, 'weights' | 'tripTarget' | 'hoursTarget' | 'ratingPrior'>): ScoreBreakdown {
  const trips = Math.max(0, i.completedTrips || 0);
  const hours = Math.max(0, i.eligibleHours || 0);
  const count = Math.max(0, i.ratingCount || 0);
  const sum = Math.max(0, i.ratingSum || 0);
  const tripPoints = s.weights.trips * Math.min(trips / s.tripTarget, 1);
  const hourPoints = s.weights.hours * Math.min(hours / s.hoursTarget, 1);
  const priorSum = s.ratingPrior.weight * s.ratingPrior.mean;
  // One division at the end keeps the textbook example exact (25 × 94.5 / 100 = 23.625).
  const ratingPoints = (s.weights.rating * (sum + priorSum)) / ((count + s.ratingPrior.weight) * 5);
  const adjusted = (sum + priorSum) / (count + s.ratingPrior.weight);
  const total = tripPoints + hourPoints + ratingPoints;
  return {
    trips: { count: trips, points: tripPoints },
    hours: { eligible: hours, points: hourPoints },
    rating: { count, average: count > 0 ? sum / count : null, adjusted, points: ratingPoints },
    total,
    display: r2(total).toFixed(2),
  };
}

// ── Ranking ────────────────────────────────────────────────────────────────

export interface Rankable { driverId: string; score: number; lastOfferedAtMs: number | null }
const EPS = 1e-9;

/**
 * Highest score first. Equal scores: the driver whose last priority offer was longest ago first (never offered = first),
 * then the stable driver ID. Never uses the rounded display value.
 */
export function compareRank(a: Rankable, b: Rankable): number {
  if (Math.abs(a.score - b.score) > EPS) return b.score - a.score;
  const la = a.lastOfferedAtMs ?? Number.NEGATIVE_INFINITY;
  const lb = b.lastOfferedAtMs ?? Number.NEGATIVE_INFINITY;
  if (la !== lb) return la < lb ? -1 : 1;
  return a.driverId < b.driverId ? -1 : a.driverId > b.driverId ? 1 : 0;
}
export const rankDrivers = <T extends Rankable>(rows: T[]): T[] => [...rows].sort(compareRank);

// ── The first group ────────────────────────────────────────────────────────

/** The three sides of an All-partners duty. A vendor driver has a vendor; an owner driver has none. */
const SIDES: readonly ((c: { kind: 'driver' | 'vendor'; vendorId: string }) => boolean)[] = [
  (c) => c.kind === 'vendor',
  (c) => c.kind === 'driver' && !!c.vendorId,
  (c) => c.kind === 'driver' && !c.vendorId,
];

/**
 * Who gets the duty first. `ranked` is every eligible partner, best first; the scores are not changed here.
 *   Drivers only   the top `size`.
 *   All partners   the best vendor, the best vendor driver and the best owner driver; places still free (a side with nobody
 *                  eligible, or a group larger than three) go to the best of everyone left. A group smaller than three takes
 *                  the best of those three.
 * Returned in ranking order; the group is offered the duty together, so the order gives nobody a head start.
 */
export function firstGroupOf<T extends { kind: 'driver' | 'vendor'; vendorId: string }>(ranked: readonly T[], size: number, audience: 'all' | 'drivers'): T[] {
  if (audience !== 'all') return ranked.slice(0, size);
  const leaders = new Set(SIDES.map((side) => ranked.find(side)).filter((c): c is T => !!c));
  const picked = new Set(ranked.filter((c) => leaders.has(c)).slice(0, size));
  for (const c of ranked) {
    if (picked.size >= size) break;
    picked.add(c);
  }
  return ranked.filter((c) => picked.has(c));
}

// ── Which service a booking is ─────────────────────────────────────────────

export function priorityServiceOf(b: { tripType?: unknown; service?: unknown; distanceKm?: unknown; pricing?: { model?: unknown } | null; autoReleaseEligible?: unknown }): PriorityService {
  const tripType = typeof b.tripType === 'string' ? b.tripType : '';
  const service = typeof b.service === 'string' ? b.service.toLowerCase() : '';
  const model = b.pricing && typeof b.pricing === 'object' ? String(b.pricing.model ?? '') : '';
  if (tripType === 'Airport Taxi' || /airport/.test(service) || model === 'airport_transfer') return 'airport';
  if (b.autoReleaseEligible === true || localModeOf(b)) return 'local';
  return 'outstation';
}

// ── Counting a driver's time ───────────────────────────────────────────────

export const ACTIVITY_KINDS = ['login', 'online', 'active', 'trip'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export type ActivityState = Record<ActivityKind, boolean>;
export type DayTotals = Record<ActivityKind, number>;
export interface ActivityRecord { lastBeatMs: number; lastState: ActivityState | null; days: Record<string, DayTotals> }

const IST_MS = 330 * 60000;
export const DAY_MS = 86400000;
/** YYYY-MM-DD of an instant on the India calendar. */
export const istDay = (ms: number): string => new Date(ms + IST_MS).toISOString().slice(0, 10);
/** The instant the India day containing `ms` ends. */
const istDayEnd = (ms: number): number => Math.floor((ms + IST_MS) / DAY_MS) * DAY_MS + DAY_MS - IST_MS;
export const KEEP_DAYS = 40;

const emptyDay = (): DayTotals => ({ login: 0, online: 0, active: 0, trip: 0 });

/**
 * One heartbeat. The time since the driver's previous heartbeat (from any device: the cursor is per driver, so two phones
 * signed in at once never count the same minute twice) is credited, split at India midnight, to each kind that was true at
 * both ends of the gap. A gap longer than `staleSeconds` is a stale session and credits nothing. Seconds are stored.
 */
export function creditHeartbeat(rec: ActivityRecord | null, nowMs: number, state: ActivityState, staleSeconds: number): { record: ActivityRecord; creditedMs: number } {
  const days: Record<string, DayTotals> = {};
  for (const [k, v] of Object.entries(rec?.days ?? {})) days[k] = { ...emptyDay(), ...v };
  const last = rec?.lastBeatMs ?? 0;
  const prev = rec?.lastState ?? null;
  let credited = 0;
  if (last > 0 && nowMs > last && nowMs - last <= staleSeconds * 1000 && prev) {
    let from = last;
    while (from < nowMs) {
      const to = Math.min(nowMs, istDayEnd(from));
      const key = istDay(from);
      const day = (days[key] ??= emptyDay());
      const secs = (to - from) / 1000;
      for (const k of ACTIVITY_KINDS) if (prev[k] && state[k]) day[k] = Math.round((day[k] + secs) * 1000) / 1000;
      from = to;
    }
    credited = nowMs - last;
  }
  const oldest = istDay(nowMs - KEEP_DAYS * DAY_MS);
  for (const k of Object.keys(days)) if (k < oldest) delete days[k];
  // A heartbeat that arrives late (an older device's request) never moves the cursor back.
  const lastBeatMs = Math.max(last, nowMs);
  return { record: { lastBeatMs, lastState: nowMs >= last ? state : prev, days }, creditedMs: credited };
}

export interface HoursSummary { login: number; online: number; active: number; trip: number; eligible: number }

/** Hours of each kind over the last `lookbackDays` India days (today included), and the capped hours the score uses. */
export function hoursSummary(days: Record<string, Partial<DayTotals>> | undefined, nowMs: number, lookbackDays: number, dailyCapHours: number): HoursSummary {
  const out: HoursSummary = { login: 0, online: 0, active: 0, trip: 0, eligible: 0 };
  for (let i = 0; i < lookbackDays; i++) {
    const d = days?.[istDay(nowMs - i * DAY_MS)];
    if (!d) continue;
    for (const k of ACTIVITY_KINDS) out[k] += (Number(d[k]) || 0) / 3600;
    out.eligible += Math.min((Number(d.active) || 0) / 3600, dailyCapHours);
  }
  for (const k of [...ACTIVITY_KINDS, 'eligible'] as const) out[k] = Math.round(out[k] * 1000) / 1000;
  return out;
}

/** What a driver's state is for one heartbeat. `available` = could take a duty now (online, not on a trip, duty not paused). */
export function activityStateOf(i: { online: boolean; onTrip: boolean; accountActive: boolean; localShift: null | { active: boolean } }): ActivityState {
  const online = i.accountActive && i.online;
  const available = online && !i.onTrip && (i.localShift ? i.localShift.active : true);
  return { login: true, online, active: available, trip: i.onTrip };
}
