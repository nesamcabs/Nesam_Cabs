// Rating penalty: a fixed amount for a 1, 2 or 3 star rating, with its own switch for each service.
// Keep in step with functions/src/domain/ratingPenalty.ts (the server is the authority).

export const MAX_RATING_PENALTY = 10000;
export const RATING_PENALTY_FIELDS = ["one", "two", "three"] as const;
export type StarField = (typeof RATING_PENALTY_FIELDS)[number];

export const RATING_PENALTY_SERVICES = [
  ["local", "Local"], ["rental", "Rental"], ["one_way", "One Way"],
  ["round_trip", "Round Trip"], ["multicity", "Multicity"], ["airport", "Airport"],
] as const;
export type PenaltyService = (typeof RATING_PENALTY_SERVICES)[number][0];

export interface ServicePenalty { on: boolean; one: number; two: number; three: number }
export type PenaltyMode = "office" | "auto";
export interface RatingPenaltyRules { mode: PenaltyMode; services: Record<PenaltyService, ServicePenalty>; version: number; updatedByName?: string }

const start = (one: number, two: number): ServicePenalty => ({ on: false, one, two, three: 0 });
const DEFAULTS: Record<PenaltyService, ServicePenalty> = {
  local: start(100, 50), rental: start(200, 100), one_way: start(300, 150),
  round_trip: start(300, 150), multicity: start(300, 150), airport: start(200, 100),
};

export const isPenaltyAmount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MAX_RATING_PENALTY;

export function ratingPenaltyRulesOf(settings: unknown): RatingPenaltyRules {
  const saved = ((settings as { ratingPenalty?: Record<string, any> } | null | undefined)?.ratingPenalty ?? {}) as Record<string, any>;
  const services = {} as Record<PenaltyService, ServicePenalty>;
  for (const [key] of RATING_PENALTY_SERVICES) {
    const s = saved.services?.[key] ?? {};
    const d = DEFAULTS[key];
    const amount = (v: unknown, fallback: number) => (isPenaltyAmount(v) ? v : fallback);
    services[key] = { on: s.on === true, one: amount(s.one, d.one), two: amount(s.two, d.two), three: amount(s.three, d.three) };
  }
  return {
    mode: saved.mode === "auto" ? "auto" : "office",
    services,
    version: Number.isInteger(saved.version) ? saved.version : 0,
    updatedByName: typeof saved.updatedByName === "string" ? saved.updatedByName : undefined,
  };
}
