/**
 * Driver Priority Dispatch (functions/src/priorityDispatch.ts): settings, ranking preview, driver activity & ratings and the
 * per-booking dispatch history. Every decision is the server's; these calls only read or send what the office chose.
 */
import { callFunction } from "./callables";

export const PRIORITY_SERVICES = ["local", "airport", "outstation"] as const;
export type PriorityService = (typeof PRIORITY_SERVICES)[number];
export const PRIORITY_SERVICE_LABEL: Record<PriorityService, string> = {
  local: "Local, Rental",
  airport: "Airport",
  outstation: "One Way, Round Trip, Multicity",
};

export interface PrioritySettings {
  version: number;
  services: Record<PriorityService, { enabled: boolean; radiusKm: number }>;
  groupSize: number;
  firstStageSeconds: number;
  weights: { trips: number; hours: number; rating: number };
  lookbackDays: { trips: number; hours: number; rating: number };
  tripTarget: number;
  hoursTarget: number;
  dailyCapHours: number;
  ratingPrior: { mean: number; weight: number };
  onlineWithinMinutes: number;
  staleSeconds: number;
  updatedByName?: string;
  updatedAt?: unknown;
  reason?: string;
}

/** The server's defaults (domain/priorityScore.ts DEFAULT_PRIORITY_SETTINGS): every service starts off. */
export const DEFAULT_PRIORITY_SETTINGS: PrioritySettings = {
  version: 0,
  services: { local: { enabled: false, radiusKm: 25 }, airport: { enabled: false, radiusKm: 40 }, outstation: { enabled: false, radiusKm: 0 } },
  groupSize: 3, firstStageSeconds: 30, weights: { trips: 40, hours: 35, rating: 25 }, lookbackDays: { trips: 30, hours: 7, rating: 90 },
  tripTarget: 20, hoursTarget: 24, dailyCapHours: 8, ratingPrior: { mean: 4.5, weight: 5 }, onlineWithinMinutes: 120, staleSeconds: 180,
};

const obj = (v: unknown): Record<string, any> => (v && typeof v === "object" ? (v as Record<string, any>) : {});
const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** The stored record with the defaults for anything missing (the server applies the same rule). */
export function prioritySettingsOf(raw: unknown): PrioritySettings {
  const r = obj(raw), d = DEFAULT_PRIORITY_SETTINGS, s = obj(r.services), w = obj(r.weights), lb = obj(r.lookbackDays);
  return {
    version: n(r.version, 0),
    services: Object.fromEntries(PRIORITY_SERVICES.map((k) => [k, { enabled: obj(s[k]).enabled === true, radiusKm: n(obj(s[k]).radiusKm, d.services[k].radiusKm) }])) as PrioritySettings["services"],
    groupSize: n(r.groupSize, d.groupSize), firstStageSeconds: n(r.firstStageSeconds, d.firstStageSeconds),
    weights: { trips: n(w.trips, d.weights.trips), hours: n(w.hours, d.weights.hours), rating: n(w.rating, d.weights.rating) },
    lookbackDays: { trips: n(lb.trips, d.lookbackDays.trips), hours: n(lb.hours, d.lookbackDays.hours), rating: n(lb.rating, d.lookbackDays.rating) },
    tripTarget: n(r.tripTarget, d.tripTarget), hoursTarget: n(r.hoursTarget, d.hoursTarget), dailyCapHours: n(r.dailyCapHours, d.dailyCapHours),
    ratingPrior: { ...d.ratingPrior }, onlineWithinMinutes: n(r.onlineWithinMinutes, d.onlineWithinMinutes), staleSeconds: n(r.staleSeconds, d.staleSeconds),
    updatedByName: typeof r.updatedByName === "string" ? r.updatedByName : "", updatedAt: r.updatedAt, reason: typeof r.reason === "string" ? r.reason : "",
  };
}

export const savePrioritySettings = (settings: Omit<PrioritySettings, "version">, reason: string, expectedVersion: number) =>
  callFunction<unknown, { version: number }>("savePriorityDispatchSettings", { settings, reason, expectedVersion });

/** Vendor Reliability (functions/src/domain/vendorReliability.ts). A rate is null with too few records (Rules & Limits). */
export interface ReliabilityMeasure { rate: number | null; good: number; total: number }
export interface VendorReliabilityScore { completion: ReliabilityMeasure; onTime: ReliabilityMeasure; score: number | null }
/** minRecords and startScore are absent from a server that does not have Rules & Limits yet: 5 and 75 apply there. */
export interface VendorReliabilityResult extends VendorReliabilityScore { vendorId: string; nowMs: number; windowDays: number; rankingScore: number; minRecords?: number; startScore?: number }
export const getVendorReliability = (vendorId: string) => callFunction<unknown, VendorReliabilityResult>("getVendorReliability", { vendorId }, 90000);
export const reliabilityRateText = (rate: number | null) => (rate === null ? "Not enough data" : `${rate.toFixed(1)}%`);
export const reliabilityScoreText = (score: number | null) => (score === null ? "Not enough data" : `${score.toFixed(2)} / 100`);

export interface RankRow {
  /** 'vendor' rows are ranked by Vendor Reliability; `driverId` is then the vendor's ID. Absent on older records. */
  kind?: "driver" | "vendor"; reliability?: VendorReliabilityScore | null;
  rank: number; driverId: string; name: string; vendorId?: string; vehicleNumber: string; score: number; display: string;
  trips: number; tripPoints: number; hours: number; hourPoints: number; ratingCount: number; ratingAverage: number | null; ratingAdjusted: number; ratingPoints: number;
  online: boolean; awayKm: number | null; lastOfferedAtMs: number | null;
}
export interface RankingPreview {
  /** Whom this ranking is for: drivers only, or all eligible partners (vendors too). */
  audience?: "all" | "drivers";
  bookingId: string; bookingCode: string; service: PriorityService; serviceLabel: string; enabled: boolean; requireOnline: boolean;
  groupSize: number; firstStageSeconds: number; settingsVersion: number; eligible: RankRow[]; group: string[]; excluded: { driverId: string; name: string; reason: string }[];
}
/** Read-only: never publishes. `settings` previews values that are not saved yet. */
export const previewRanking = (booking: string, settings?: Omit<PrioritySettings, "version">, audience?: "all" | "drivers") =>
  callFunction<unknown, RankingPreview>("previewPriorityRanking", { booking, ...(settings ? { settings } : {}), ...(audience ? { audience } : {}) }, 90000);

export interface HoursSummary { login: number; online: number; active: number; trip: number; eligible: number }
export interface DriverActivityRow {
  driverId: string; name: string; phone: string; vendorId: string; vendorName: string; presenceStatus: string; lastBeatMs: number | null; lastOfferedAtMs: number | null;
  hours: { week: HoursSummary; month: HoursSummary }; completedTrips: number; actualRating: number | null; reviewCount: number; scoreRatings: number; score: RankRow;
}
export interface DriverReview {
  id: string; bookingId: string; tripCode: string; stars: number; createdAtMs: number | null; source: string; feedback: string; reason: string; tags: string[];
  excludedFromScore: boolean; exclusion: { excluded: boolean; reason: string; byName: string; at?: unknown } | null; customerName: string;
}
export interface DriverActivityResult { nowMs: number; settingsVersion: number; lookbackDays: { trips: number; hours: number; rating: number }; dailyCapHours: number; rows: DriverActivityRow[]; ratings: DriverReview[] }
export const getDriverActivity = (driverId?: string) => callFunction<unknown, DriverActivityResult>("getDriverActivity", driverId ? { driverId } : {}, 90000);

export const setReviewExclusion = (ratingId: string, excluded: boolean, reason: string) =>
  callFunction<unknown, { ok: boolean }>("setRatingScoreExclusion", { ratingId, excluded, reason });

/** The admin panel's own countdown: asks the server to open a first stage that is over (the server decides by its clock). */
export const tickPriorityDispatch = (bookingId: string) => callFunction<unknown, { ok: boolean; state: string }>("priorityDispatchTick", { bookingId });

export const DISPATCH_STATE_LABEL: Record<string, string> = {
  first_stage: "Priority group", open_to_all: "Open to all eligible", assigned: "Accepted", manual: "Office assigned", cancelled: "Cancelled", unassigned: "Unassigned", closed: "Closed",
};
export const hoursText = (h: number) => (h > 0 ? `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, "0")}m` : "0h");
