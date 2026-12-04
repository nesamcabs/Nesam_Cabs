// When the "rate your driver" popup is shown. The office sets the rules (Admin → Driver Ratings → Rating popup); the
// server copy is functions/src/domain/ratingPopup.ts. Keep the two in step.
import type { TripRecord } from '../types';

export const MAX_POPUP_SHOWS = 10;
export const MAX_POPUP_WINDOW_HOURS = 168;

/** The least time between two showings, so a rider who closes it is not asked again straight away. */
export const POPUP_GAP_MS = 30 * 60 * 1000;

export interface RatingPopupRules {
  enabled: boolean;
  maxShows: number;
  windowHours: number;
}

export const RATING_POPUP_DEFAULTS: RatingPopupRules = { enabled: true, maxShows: 3, windowHours: 24 };

const whole = (v: unknown, max: number, fallback: number) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max ? (v as number) : fallback);

/** The saved rules, from settings/operations (defaults until saved: on, 3 times within 24 hours). */
export function ratingPopupRulesOf(ops: Record<string, any> | null | undefined): RatingPopupRules {
  const r = ops?.ratingPopup;
  if (!r || typeof r !== 'object') return RATING_POPUP_DEFAULTS;
  return {
    enabled: r.enabled !== false,
    maxShows: whole(r.maxShows, MAX_POPUP_SHOWS, RATING_POPUP_DEFAULTS.maxShows),
    windowHours: whole(r.windowHours, MAX_POPUP_WINDOW_HOURS, RATING_POPUP_DEFAULTS.windowHours),
  };
}

/** How often the popup has been shown for each trip on this device, and when it was last shown. */
export type PopupMemory = Record<string, { shows: number; at: number }>;

/**
 * The trip the popup may ask about: the newest completed trip, while it is unrated and inside the window. An older trip
 * is never asked about in its place, so one rider is not chased through a list of past trips.
 */
export function ratingPopupCandidate(trips: readonly TripRecord[], rules: RatingPopupRules, now: number): TripRecord | null {
  if (!rules.enabled) return null;
  let latest: TripRecord | null = null;
  for (const t of trips) {
    if (t.status !== 'Completed' || !t.completedAt) continue;
    if (!latest || t.completedAt.getTime() > latest.completedAt!.getTime()) latest = t;
  }
  if (!latest || latest.rating != null) return null;
  return now - latest.completedAt!.getTime() < rules.windowHours * 3600000 ? latest : null;
}

/** Whether the popup may be shown for this trip now. */
export function ratingPopupDue(tripId: string, rules: RatingPopupRules, memory: PopupMemory, now: number): boolean {
  const seen = memory[tripId];
  return !seen || (seen.shows < rules.maxShows && now - seen.at >= POPUP_GAP_MS);
}

/** One more showing, dropping trips too old for any window. */
export function ratingPopupShown(tripId: string, memory: PopupMemory, now: number): PopupMemory {
  const keep = Object.entries(memory).filter(([, m]) => now - m.at < MAX_POPUP_WINDOW_HOURS * 3600000);
  return { ...Object.fromEntries(keep), [tripId]: { shows: (memory[tripId]?.shows ?? 0) + 1, at: now } };
}
