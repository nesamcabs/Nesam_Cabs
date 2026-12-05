// The trip meter for Local rides (Pickup & Drop and Hourly Rental): the driver types nothing. The Driver app collects GPS
// points while the trip runs; the server cleans them, adds up the distance and decides what is billed. Time is measured
// from the server's own start stamp.
//   • Pickup & Drop: the booked fare stands. Only a ride more than 1 km longer than booked is billed on the GPS distance.
//   • Hourly Rental: billed on the GPS distance (beyond the package's included KM) and on the hours used: 15 minutes past
//     the package are free; more than that bills every started extra hour.
//   • A weak GPS record never raises a Pickup & Drop fare. Every doubtful record is flagged for the office to review.
import type { LocalMode } from './localShift';

export const RENTAL_GRACE_MINUTES = 15;
export const PICKUP_DROP_TOLERANCE_KM = 1;

/** A reading rougher than this (metres) is ignored. */
const MAX_ACCURACY_M = 60;
/** Movement smaller than this (or than the reading's own accuracy) is a standing car's jitter. */
const JITTER_M = 25;
/** Faster than this between two readings is a GPS jump, not driving. */
const MAX_SPEED_KMPH = 150;
/** A silence longer than this is a gap: its distance is the straight line times the road factor. */
const GAP_MS = 120_000;
const ROAD_FACTOR = 1.3;
/** Below this share of the trip time with readings, or with this share of the distance estimated, the record is partial. */
const GOOD_COVERAGE = 0.8;
const MAX_ESTIMATED_SHARE = 0.3;
export const MAX_POINTS = 6000;

export interface TrackPoint {
  /** Epoch ms on the phone. */
  t: number;
  lat: number;
  lng: number;
  /** Metres. */
  acc?: number;
  /** The phone said this reading came from a mock-location app. */
  mock?: boolean;
}

export interface TrackMeasure {
  km: number;
  /** The part of `km` estimated across gaps. */
  gapKm: number;
  points: number;
  mocked: number;
  /** Share of the trip time with readings, 0–1. */
  coverage: number;
  quality: 'good' | 'partial' | 'none';
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The usable readings of what a phone sent: real coordinates inside the trip's own time, oldest first, one per instant. */
export function cleanPoints(raw: unknown, startMs = 0, endMs = Number.MAX_SAFE_INTEGER): TrackPoint[] {
  if (!Array.isArray(raw)) return [];
  const byTime = new Map<number, TrackPoint>();
  for (const p of raw as Partial<TrackPoint>[]) {
    if (!p || !num(p.t) || !num(p.lat) || !num(p.lng) || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180 || (p.lat === 0 && p.lng === 0)) continue;
    // A minute of leeway for the phone's clock.
    if (p.t < startMs - 60_000 || p.t > endMs + 60_000) continue;
    byTime.set(p.t, { t: p.t, lat: p.lat, lng: p.lng, ...(num(p.acc) && p.acc >= 0 ? { acc: Math.round(p.acc) } : {}), ...(p.mock === true ? { mock: true } : {}) });
  }
  return [...byTime.values()].sort((a, b) => a.t - b.t).slice(0, MAX_POINTS);
}

function kmBetween(a: TrackPoint, b: TrackPoint): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Adds up the distance of a trip's readings (see the module notes for what is ignored or estimated). */
export function measureTrack(points: TrackPoint[], startMs: number, endMs: number): TrackMeasure {
  const mocked = points.filter((p) => p.mock).length;
  const usable = points.filter((p) => !p.mock && (p.acc === undefined || p.acc <= MAX_ACCURACY_M)).sort((a, b) => a.t - b.t);
  const duration = Math.max(1, endMs - startMs);
  let km = 0, gapKm = 0, silent = 0, used = usable.length ? 1 : 0;
  let anchor = usable[0];
  let seen = anchor ? Math.max(startMs, anchor.t) : startMs;
  if (anchor && anchor.t - startMs > GAP_MS) silent += anchor.t - startMs;
  for (const p of usable.slice(1)) {
    const quiet = p.t - seen;
    const isGap = quiet > GAP_MS;
    if (isGap) silent += quiet;
    const d = kmBetween(anchor!, p);
    const floor = Math.max(JITTER_M, p.acc ?? 0) / 1000;
    if (d < floor) { seen = p.t; used += 1; continue; }
    const hours = (p.t - anchor!.t) / 3_600_000;
    // A jump is skipped; the next reading is measured from the same place, over a longer time.
    if (!(hours > 0) || d / hours > MAX_SPEED_KMPH) { seen = p.t; continue; }
    if (isGap) { gapKm += d * ROAD_FACTOR; km += d * ROAD_FACTOR; } else km += d;
    anchor = p; seen = p.t; used += 1;
  }
  if (used && endMs - seen > GAP_MS) silent += endMs - seen;
  const coverage = used ? Math.max(0, Math.min(1, 1 - silent / duration)) : 0;
  const round = (n: number) => Math.round(n * 10) / 10;
  const quality: TrackMeasure['quality'] = used < 2 ? 'none' : coverage < GOOD_COVERAGE || gapKm > km * MAX_ESTIMATED_SHARE ? 'partial' : 'good';
  return { km: round(km), gapKm: round(gapKm), points: used, mocked, coverage: Math.round(coverage * 100) / 100, quality };
}

export interface BilledKm {
  km: number;
  /** What the figure is: the booked distance, the GPS distance, or the rental package's included KM (no GPS record). */
  basis: 'booked' | 'gps' | 'included';
}

export function billedKm(mode: LocalMode, bookedKm: number, includedKm: number, m: TrackMeasure): BilledKm {
  const atLeast = (n: number) => Math.max(0.1, Math.round(n * 10) / 10);
  if (mode === 'rental') return m.quality === 'none' ? { km: atLeast(includedKm), basis: 'included' } : { km: atLeast(m.km), basis: 'gps' };
  if (!(bookedKm > 0)) return { km: atLeast(m.km), basis: 'gps' };
  return m.quality === 'good' && m.km > bookedKm + PICKUP_DROP_TOLERANCE_KM ? { km: atLeast(m.km), basis: 'gps' } : { km: atLeast(bookedKm), basis: 'booked' };
}

/** Extra hours a rental is billed: none within the grace, otherwise every started hour past the package. */
export function rentalExtraHours(usedMinutes: number, packageHours: number, graceMinutes = RENTAL_GRACE_MINUTES): number {
  if (!(packageHours > 0) || !num(usedMinutes)) return 0;
  const over = usedMinutes - packageHours * 60;
  return over > graceMinutes ? Math.ceil(over / 60) : 0;
}

/** Why the office should look at this trip's meter; '' when the record is sound. */
export function meterReviewReason(m: TrackMeasure): string {
  if (m.mocked > 0) return 'Mock location readings were found on this trip';
  if (m.quality === 'none') return 'No GPS record of this trip: distance not measured';
  if (m.quality === 'partial') return 'GPS record is incomplete: please check the distance';
  return '';
}
