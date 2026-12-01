// The customer app's "rate your driver" popup (Admin → Driver Ratings → Rating popup), as pure rules. After a trip is
// completed the popup is shown at most `maxShows` times, and only within `windowHours` of the completion. Saved in
// settings/operations under `ratingPopup`. People Taxi carries the same rules in src/core/data/ratingPopup.ts.

export const MAX_POPUP_SHOWS = 10;
export const MAX_POPUP_WINDOW_HOURS = 168;

export interface RatingPopupRules {
  /** Off: no popup. The rating card on the trip page stays. */
  enabled: boolean;
  /** The most times the popup is shown for one trip. */
  maxShows: number;
  /** How long after the trip is completed the popup may still be shown. */
  windowHours: number;
  version: number;
}

export const RATING_POPUP_DEFAULTS: RatingPopupRules = { enabled: true, maxShows: 3, windowHours: 24, version: 0 };

export const wholeBetween = (v: unknown, max: number): boolean => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max;

/** The saved rules, from settings/operations (defaults until saved: on, 3 times within 24 hours). */
export function ratingPopupRulesOf(ops: Record<string, any> | null | undefined): RatingPopupRules {
  const r = ops?.ratingPopup;
  if (!r || typeof r !== 'object') return RATING_POPUP_DEFAULTS;
  return {
    enabled: r.enabled !== false,
    maxShows: wholeBetween(r.maxShows, MAX_POPUP_SHOWS) ? r.maxShows : RATING_POPUP_DEFAULTS.maxShows,
    windowHours: wholeBetween(r.windowHours, MAX_POPUP_WINDOW_HOURS) ? r.windowHours : RATING_POPUP_DEFAULTS.windowHours,
    version: Number.isInteger(r.version) ? r.version : 0,
  };
}
