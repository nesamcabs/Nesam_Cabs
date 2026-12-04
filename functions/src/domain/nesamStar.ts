// NESAM Star: one rating out of 5 for a NESAM Driver, a Fleet Driver or a NESAM Partner, from what customers gave and how
// the duties were actually done. Pure rules only (no Firebase), so the server and the tests use one implementation.
//
//   Driver    customer rating 40 · on-time reporting 25 · completed without cancelling 25 · duties done 10
//   Partner   completed without cancelling 35 · customer rating 30 · driver assigned on time 25 · duties done 10
//
//   stars = points out of 100 ÷ 20. A measure with too few records is left out and the others are scaled up, so nobody
//   loses points for something that never happened. Under 5 duty outcomes there is no star yet ("New").
//   Not taking an offered duty never counts. Customer / NESAM cancellations and a cancellation inside the grace time
//   never count.

import { DEFAULT_STAR_SETTINGS, NesamStarSettings } from './nesamStarSettings';

/** The order the parts are listed in, the heaviest first by default. */
const ORDER: Record<'driver' | 'vendor', readonly ('customer' | 'onTime' | 'completion' | 'activity')[]> = {
  driver: ['customer', 'onTime', 'completion', 'activity'],
  vendor: ['completion', 'customer', 'onTime', 'activity'],
};

/** The same starting value the priority score uses, so one early rating cannot move a star far. */
export const STAR_RATING_PRIOR = { mean: 4.5, weight: 5 } as const;

export type StarKind = 'driver' | 'vendor';
export type StarMeasureKey = 'customer' | 'onTime' | 'completion' | 'activity';
export type StarLevel = 'diamond' | 'gold' | 'silver' | 'watch';

export interface StarInputs {
  rating: { sum: number; count: number };
  /** A driver: arrivals by the reporting time. A partner: drivers assigned by the "Assign by" time. */
  onTime: { good: number; total: number };
  /** Duties the partner was responsible for that reached an outcome. */
  completion: { good: number; total: number };
  activity: { done: number; target: number };
}

export interface StarMeasure {
  key: StarMeasureKey;
  weight: number;
  /** 0–100 as shown; null when there is not enough to count it. */
  percent: number | null;
  good: number;
  total: number;
  /** Customer rating only: the real average customers gave. */
  average?: number | null;
}

export interface NesamStar {
  kind: StarKind;
  isNew: boolean;
  /** Duty outcomes in the window, and how many are needed for a star. */
  outcomes: number;
  needed: number;
  stars: number | null;
  level: StarLevel | null;
  measures: StarMeasure[];
  /** The fewest clean duties that would raise the star, when 20 or fewer would. */
  next: { duties: number; stars: number } | null;
}

export const starLevelOf = (stars: number, levels: NesamStarSettings['levels'] = DEFAULT_STAR_SETTINGS.levels): StarLevel =>
  (stars >= levels.diamond ? 'diamond' : stars >= levels.gold ? 'gold' : stars >= levels.silver ? 'silver' : 'watch');

/** The office's choices the rules need (domain/nesamStarSettings.ts). */
type Rules = Pick<NesamStarSettings, 'weights' | 'minRecords' | 'levels'>;

const count = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0);

function ratiosOf(i: StarInputs, minRecords: number): Record<StarMeasureKey, number | null> {
  const ratings = count(i.rating.count);
  const adjusted = (count(i.rating.sum) + STAR_RATING_PRIOR.mean * STAR_RATING_PRIOR.weight) / (ratings + STAR_RATING_PRIOR.weight);
  return {
    customer: ratings ? adjusted / 5 : null,
    onTime: i.onTime.total >= minRecords ? i.onTime.good / i.onTime.total : null,
    completion: i.completion.total > 0 ? i.completion.good / i.completion.total : null,
    activity: i.activity.target > 0 ? Math.min(count(i.activity.done) / i.activity.target, 1) : null,
  };
}

/** Stars to one decimal from whatever can be counted. */
function starsOf(kind: StarKind, i: StarInputs, rules: Rules): number {
  const ratios = ratiosOf(i, rules.minRecords);
  let points = 0;
  let of = 0;
  for (const [key, weight] of Object.entries(rules.weights[kind]) as [StarMeasureKey, number][]) {
    const r = ratios[key];
    if (r === null) continue;
    points += weight * r;
    of += weight;
  }
  // Out of 100, then ÷ 20 for stars: round(score / 2) / 10 keeps one decimal.
  return of ? Math.round((points / of) * 50 + 1e-9) / 10 : 0;
}

/** The same record after `n` more duties done on time and without cancelling. */
const afterCleanDuties = (i: StarInputs, n: number): StarInputs => ({
  rating: i.rating,
  onTime: i.onTime.total > 0 ? { good: i.onTime.good + n, total: i.onTime.total + n } : i.onTime,
  completion: { good: i.completion.good + n, total: i.completion.total + n },
  activity: { done: i.activity.done + n, target: i.activity.target },
});

export function nesamStarOf(kind: StarKind, i: StarInputs, rules: Rules = DEFAULT_STAR_SETTINGS): NesamStar {
  const ratios = ratiosOf(i, rules.minRecords);
  const isNew = i.completion.total < rules.minRecords;
  const stars = isNew ? null : starsOf(kind, i, rules);
  const measures = ORDER[kind].map((key): StarMeasure => {
    const weight = rules.weights[kind][key];
    const r = ratios[key];
    const records = key === 'customer' ? { good: count(i.rating.count), total: count(i.rating.count) }
      : key === 'activity' ? { good: i.activity.done, total: i.activity.target }
        : i[key];
    const average = key === 'customer' && i.rating.count ? Math.round((i.rating.sum / i.rating.count) * 10) / 10 : null;
    // The customer line shows the real average; the others show their own rate.
    const percent = key === 'customer' ? (average === null ? null : Math.round(average * 20)) : r === null ? null : Math.round(r * 100);
    return { key, weight, percent, good: records.good, total: records.total, ...(key === 'customer' ? { average } : {}) };
  });
  let next: NesamStar['next'] = null;
  if (stars !== null && stars < 5) {
    for (let n = 1; n <= 20 && !next; n++) {
      const after = starsOf(kind, afterCleanDuties(i, n), rules);
      if (after > stars) next = { duties: n, stars: after };
    }
  }
  return { kind, isNew, outcomes: i.completion.total, needed: rules.minRecords, stars, level: stars === null ? null : starLevelOf(stars, rules.levels), measures, next };
}

// ── Reading one booking ────────────────────────────────────────────────────

type Doc = Record<string, any>;
const millis = (v: unknown): number | null => {
  const t = v as { toMillis?: () => number } | null | undefined;
  return t && typeof t.toMillis === 'function' ? t.toMillis() : null;
};

/** A partner's own cancellation made inside the grace time (`graceBookings`) is taken off the booking before it is counted. */
export function withoutGraceCancellations(bookingId: string, b: Doc, partyId: string, graceBookings: ReadonlySet<string>): Doc {
  if (!graceBookings.has(bookingId) || !Array.isArray(b.failures)) return b;
  return { ...b, failures: (b.failures as Doc[]).filter((f) => !(f?.partyId === partyId && f?.kind === 'partner_cancelled')) };
}

/**
 * What one booking says about a driver finishing duties since `sinceMs`. A Fleet Driver's partner holds the commitment, so
 * of the partner's failures only a no-show, which records the driver, is the driver's own.
 */
export function driverCompletionRecordsOf(bookingId: string, b: Doc, driverId: string, sinceMs: number): { key: string; completed: boolean }[] {
  const out: { key: string; completed: boolean }[] = [];
  const within = (at: number | null) => at !== null && at >= sinceMs;
  const mine = b.assignedDriverId === driverId;
  if (mine && b.status === 'Completed' && within(millis(b.completedAt) ?? millis(b.tripEndedAt))) out.push({ key: `done_${bookingId}`, completed: true });
  if (mine && b.status === 'Cancelled' && b.cancellation?.fault === 'driver' && !b.cancellation?.auto && within(millis(b.cancellation?.at) ?? millis(b.cancelledAt))) {
    out.push({ key: `fault_${bookingId}`, completed: false });
  }
  for (const f of Array.isArray(b.failures) ? (b.failures as Doc[]) : []) {
    const own = (f?.party === 'driver' && f.partyId === driverId) || (f?.kind === 'driver_no_show' && f.driverId === driverId);
    if (!own || !within(millis(f.at))) continue;
    out.push({ key: `fail_${bookingId}_${f.commitmentId || millis(f.at)}`, completed: false });
  }
  return out;
}

/** Was the driver at the pickup by the reporting time? Read to the minute, as Late Arrival is. Null when it cannot be said. */
export function arrivedOnTime(b: Doc, reportingMs: number | null): boolean | null {
  const reached = millis(b.reachedPickupAt);
  if (reached === null || reportingMs === null) return null;
  return Math.floor((reached - reportingMs) / 60000) < 1;
}
