import { describe, expect, it } from 'vitest';
import type { TripRecord } from '@core/types';
import { POPUP_GAP_MS, RATING_POPUP_DEFAULTS as rules, ratingPopupCandidate, ratingPopupDue, ratingPopupRulesOf, ratingPopupShown, type PopupMemory } from '@core/data/ratingPopup';

const HOUR = 3600000;
const NOW = Date.parse('2026-12-01T12:00:00Z');
const trip = (id: string, hoursAgo: number, patch: Partial<TripRecord> = {}) =>
  ({ id, status: 'Completed', rating: null, completedAt: new Date(NOW - hoursAgo * HOUR), ...patch }) as TripRecord;

describe('rating popup', () => {
  it('is on, 3 times within 24 hours, until the office changes it', () => {
    expect(ratingPopupRulesOf(null)).toEqual({ enabled: true, maxShows: 3, windowHours: 24 });
    expect(ratingPopupRulesOf({ ratingPopup: { enabled: false, maxShows: 5, windowHours: 48 } })).toEqual({ enabled: false, maxShows: 5, windowHours: 48 });
    expect(ratingPopupRulesOf({ ratingPopup: { maxShows: 0, windowHours: 'x' } })).toEqual({ enabled: true, maxShows: 3, windowHours: 24 });
  });

  it('asks about the newest completed trip inside the window', () => {
    expect(ratingPopupCandidate([trip('a', 30), trip('b', 2), trip('c', 5)], rules, NOW)?.id).toBe('b');
    expect(ratingPopupCandidate([trip('a', 23.9)], rules, NOW)?.id).toBe('a');
    expect(ratingPopupCandidate([trip('a', 24)], rules, NOW)).toBeNull();
    expect(ratingPopupCandidate([trip('a', 1, { status: 'Cancelled' })], rules, NOW)).toBeNull();
    expect(ratingPopupCandidate([trip('a', 1)], { ...rules, enabled: false }, NOW)).toBeNull();
  });

  it('does not fall back to an older trip once the newest is rated', () => {
    expect(ratingPopupCandidate([trip('old', 5), trip('new', 1, { rating: 4 })], rules, NOW)).toBeNull();
  });

  it('shows at most the set number of times, with a gap between', () => {
    let memory: PopupMemory = {};
    let at = NOW;
    for (let i = 0; i < 3; i += 1) {
      expect(ratingPopupDue('a', rules, memory, at)).toBe(true);
      memory = ratingPopupShown('a', memory, at);
      expect(ratingPopupDue('a', rules, memory, at + POPUP_GAP_MS - 1)).toBe(false);
      at += POPUP_GAP_MS;
    }
    expect(ratingPopupDue('a', rules, memory, at + HOUR)).toBe(false);
    expect(ratingPopupDue('a', { ...rules, maxShows: 4 }, memory, at)).toBe(true);
  });

  it('forgets trips older than the longest window', () => {
    expect(Object.keys(ratingPopupShown('b', { a: { shows: 1, at: NOW - 169 * HOUR } }, NOW))).toEqual(['b']);
  });
});
