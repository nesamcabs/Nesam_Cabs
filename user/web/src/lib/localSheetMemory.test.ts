import { beforeEach, describe, expect, it } from 'vitest';
import { clearLocalSpots, KEEP_MS, loadLocalSpots, saveLocalSpots, type LocalSpot } from './localSheetMemory';

const here = { id: 'a', name: 'Koduvilarpatty', address: 'Koduvilarpatty', lat: 9.98, lng: 77.47, type: 'other' as const };
const there = { ...here, id: 'b', name: 'Theni', lat: 10.01, lng: 77.48 };
const spot: LocalSpot = { pickup: here, drop: there, stage: 'when', hours: null, chosen: null, categoryId: 'bike' };

describe('Local sheet memory', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    globalThis.sessionStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as unknown as Storage;
  });

  it('keeps each service as it was left', () => {
    saveLocalSpots({ pickup: spot, hourly: { ...spot, drop: null, hours: 4 } }, 1000);
    const got = loadLocalSpots(2000);
    expect(got.pickup).toEqual(spot);
    expect(got.hourly).toEqual({ ...spot, drop: null, hours: 4 });
  });

  it('forgets after half an hour, and when cleared', () => {
    saveLocalSpots({ pickup: spot }, 1000);
    expect(loadLocalSpots(1000 + KEEP_MS + 1)).toEqual({});
    saveLocalSpots({ pickup: spot }, 1000);
    clearLocalSpots();
    expect(loadLocalSpots(1000)).toEqual({});
  });

  it('goes back to the step that asks for a missing place', () => {
    saveLocalSpots({ pickup: { ...spot, drop: null } }, 1000);
    expect(loadLocalSpots(1000).pickup?.stage).toBe('drop');
    saveLocalSpots({ pickup: { ...spot, pickup: null } }, 1000);
    expect(loadLocalSpots(1000).pickup).toBeUndefined();
  });
});
