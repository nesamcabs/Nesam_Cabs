// The driver's own Drive-page choices, kept on this phone only: the trip types switched off, the saved Go-To places and the
// one Go-To is heading to. Nothing here is sent to the server, and no other app reads it.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

/** A place saved under Go-To: an address and, when it was saved from the phone's position, its coordinates. */
export interface GoPlace {
  id: string;
  name: string;
  address: string;
  lat?: number;
  lng?: number;
}

export interface DrivePrefs {
  /** Trip type names (utils/tripName) the driver does not want to be offered. */
  off: string[];
  places: GoPlace[];
  /** The id of the place Go-To is heading to: only duties on the way there are offered. Empty or absent: Go-To is off. */
  goTo?: string;
}

/** A saved place with a map point, which Go-To needs to tell which duties head that way. */
export type PinnedPlace = GoPlace & { lat: number; lng: number };
export const isPinned = (p: GoPlace): p is PinnedPlace => typeof p.lat === 'number' && typeof p.lng === 'number';
/** The place Go-To is heading to, or null while it is off (also once that place is deleted). */
export const goToPlace = (prefs: DrivePrefs): PinnedPlace | null => prefs.places.filter(isPinned).find((p) => p.id === prefs.goTo) ?? null;

/** The most places a driver can save. */
export const MAX_PLACES = 5;
const EMPTY: DrivePrefs = { off: [], places: [] };
const keyOf = (driverId: string) => `nesam.driver.drive.${driverId}`;

const cache = new Map<string, DrivePrefs>();
const loading = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

function parse(raw: string | null | undefined): DrivePrefs {
  try {
    const d = JSON.parse(raw || '{}') as Partial<DrivePrefs>;
    return {
      ...(typeof d.goTo === 'string' && d.goTo ? { goTo: d.goTo } : null),
      off:Array.isArray(d.off) ? d.off.filter((x): x is string => typeof x === 'string') : [],
      places: Array.isArray(d.places) ? d.places.filter((p) => !!p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.address === 'string') : [],
    };
  } catch {
    return EMPTY;
  }
}

function load(driverId: string): Promise<void> {
  let pending = loading.get(driverId);
  if (!pending) {
    pending = Promise.resolve(AsyncStorage.getItem(keyOf(driverId)))
      .then((raw) => {
        cache.set(driverId, parse(raw));
        emit();
      })
      .catch(() => undefined);
    loading.set(driverId, pending);
  }
  return pending;
}

/** Changes the driver's choices and saves them. */
export async function updateDrivePrefs(driverId: string, change: (p: DrivePrefs) => DrivePrefs): Promise<void> {
  if (!driverId) return;
  // What is already saved is read first, so a change never replaces it with an empty list.
  await load(driverId);
  const next = change(cache.get(driverId) ?? EMPTY);
  cache.set(driverId, next);
  emit();
  await AsyncStorage.setItem(keyOf(driverId), JSON.stringify(next));
}

export function useDrivePrefs(driverId: string): DrivePrefs {
  useEffect(() => {
    if (driverId) void load(driverId);
  }, [driverId]);
  const read = () => cache.get(driverId) ?? EMPTY;
  return useSyncExternalStore(subscribe, read, read);
}
