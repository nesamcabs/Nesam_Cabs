// Rating penalty (Admin → Driver Ratings → Rating penalty): a fixed amount for a 1, 2 or 3 star rating, with its own
// switch for each service. Saved in settings/operations under `ratingPenalty`. Every service is off until the office
// turns it on. Pure; the admin copy is admin/src/domain/ratingPenalty.ts.
import { AUTO_PUBLISH_TRIP_TYPES, type AutoPublishTripType } from './publishing';

export const MAX_RATING_PENALTY = 10000;
export const RATING_PENALTY_FIELDS = ['one', 'two', 'three'] as const;

export interface RatingPenaltyService { on: boolean; one: number; two: number; three: number }
export interface RatingPenaltyRules {
  /** office: the office confirms each charge first. auto: cut from the wallet as soon as the customer rates. */
  mode: 'office' | 'auto';
  services: Record<AutoPublishTripType, RatingPenaltyService>;
  version: number;
}

const start = (one: number, two: number): RatingPenaltyService => ({ on: false, one, two, three: 0 });
export const DEFAULT_RATING_PENALTY: RatingPenaltyRules['services'] = {
  local: start(100, 50), rental: start(200, 100), one_way: start(300, 150),
  round_trip: start(300, 150), multicity: start(300, 150), airport: start(200, 100),
};

export const isPenaltyAmount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_RATING_PENALTY;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

export function ratingPenaltyRulesOf(settings: unknown): RatingPenaltyRules {
  const saved = obj(obj(settings).ratingPenalty);
  const services = {} as RatingPenaltyRules['services'];
  for (const type of AUTO_PUBLISH_TRIP_TYPES) {
    const s = obj(obj(saved.services)[type]);
    const d = DEFAULT_RATING_PENALTY[type];
    const amount = (v: unknown, fallback: number) => (isPenaltyAmount(v) ? v : fallback);
    services[type] = { on: s.on === true, one: amount(s.one, d.one), two: amount(s.two, d.two), three: amount(s.three, d.three) };
  }
  return { mode: saved.mode === 'auto' ? 'auto' : 'office', services, version: Number.isInteger(saved.version) ? (saved.version as number) : 0 };
}

/** What this rating costs: 0 when the service is off or the stars carry no amount (4 and 5 never do). */
export function ratingPenaltyFor(rules: RatingPenaltyRules, service: AutoPublishTripType, stars: number): number {
  const s = rules.services[service];
  if (!s?.on || !Number.isInteger(stars) || stars < 1 || stars > 3) return 0;
  return s[RATING_PENALTY_FIELDS[stars - 1]];
}
