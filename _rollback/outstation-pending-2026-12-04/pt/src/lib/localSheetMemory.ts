// What the rider has chosen on the Local / Rental sheet, kept for each of the two services. A stray tap on Rental, the
// menu or another tab no longer starts the choosing over. Kept for this browser tab only, and for half an hour after the
// last change: a pickup older than that may no longer be where the rider is.
import type { GeoPlace } from '@core/types';
import { isValidLatLng } from '@core/utils/geo';

export type LocalMode = 'pickup' | 'hourly';
export type LocalStage = 'pickup' | 'drop' | 'when';

export interface LocalSpot {
  pickup: GeoPlace | null;
  drop: GeoPlace | null;
  stage: LocalStage;
  hours: number | null;
  /** The scheduled date and time; null = "Ride now". */
  chosen: { date: string; time: string } | null;
  categoryId: string;
}

export type LocalSpots = Partial<Record<LocalMode, LocalSpot>>;

const KEY = 'peopletaxi.localsheet.v1';
export const KEEP_MS = 30 * 60 * 1000;

function place(p: unknown): GeoPlace | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as GeoPlace;
  return isValidLatLng(o) && typeof o.name === 'string' ? o : null;
}

/** A stored spot, trusted only as far as its places go: a step that is missing one falls back to the step that asks for it. */
function spot(mode: LocalMode, value: unknown): LocalSpot | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const pickup = place(v.pickup);
  if (!pickup) return null;
  const drop = mode === 'pickup' ? place(v.drop) : null;
  const wanted: LocalStage = v.stage === 'when' || v.stage === 'drop' ? v.stage : 'pickup';
  const stage: LocalStage = wanted === 'when' && mode === 'pickup' && !drop ? 'drop' : wanted === 'drop' && mode === 'hourly' ? 'pickup' : wanted;
  const c = v.chosen as { date?: unknown; time?: unknown } | null | undefined;
  return {
    pickup,
    drop,
    stage,
    hours: typeof v.hours === 'number' ? v.hours : null,
    chosen: c && typeof c.date === 'string' && typeof c.time === 'string' ? { date: c.date, time: c.time } : null,
    categoryId: typeof v.categoryId === 'string' ? v.categoryId : '',
  };
}

export function loadLocalSpots(now = Date.now()): LocalSpots {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { at?: number; spots?: Record<string, unknown> } | null;
    if (!saved?.spots || typeof saved.at !== 'number' || now - saved.at > KEEP_MS) return {};
    const out: LocalSpots = {};
    for (const mode of ['pickup', 'hourly'] as const) {
      const s = spot(mode, saved.spots[mode]);
      if (s) out[mode] = s;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveLocalSpots(spots: LocalSpots, now = Date.now()): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ at: now, spots }));
  } catch {
    /* storage unavailable */
  }
}

export function clearLocalSpots(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}
