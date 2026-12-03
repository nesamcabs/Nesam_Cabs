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
  /** The duties (booking ids) taken through Go-To on `day` (the phone's date, yyyy-m-d). */
  goToDay?: { day: string; trips: string[] };
}

/** This many duties a day can be taken through Go-To. Switching it on and off by itself uses nothing. */
export const GOTO_PER_DAY = 2;
const dayOf = (at: Date) => `${at.getFullYear()}-${at.getMonth() + 1}-${at.getDate()}`;
const takenToday = (prefs: DrivePrefs, at: Date) => (prefs.goToDay?.day === dayOf(at) ? prefs.goToDay.trips : []);
/** The Go-To duties still left today. */
export const goToLeft = (prefs: DrivePrefs, at = new Date()) => Math.max(0, GOTO_PER_DAY - takenToday(prefs, at).length);
/** Heads to a place. Unchanged when today's Go-To duties are used up. */
export const startGoTo = (prefs: DrivePrefs, placeId: string, at = new Date()): DrivePrefs =>
  goToLeft(prefs, at) ? { ...prefs, goTo: placeId } : prefs;
/** A duty taken while heading somewhere: it counts as one of today's, and Go-To switches off. */
export const takeOnGoTo = (prefs: DrivePrefs, bookingId: string, at = new Date()): DrivePrefs => {
  if (!goToPlace(prefs)) return prefs;
  const trips = takenToday(prefs, at);
  return { ...prefs, goTo: '', goToDay: { day: dayOf(at), trips: trips.includes(bookingId) ? trips : [...trips, bookingId] } };
};
/** A Go-To duty that was cancelled was never driven, so it is not counted. */
export const releaseGoTo = (prefs: DrivePrefs, cancelled: string[]): DrivePrefs => {
  const day = prefs.goToDay;
  return day?.trips.some((id) => cancelled.includes(id)) ? { ...prefs, goToDay: { ...day, trips: day.trips.filter((id) => !cancelled.includes(id)) } } : prefs;
};

/** A saved place with a map point, which Go-To needs to tell which duties head that way. */
export type PinnedPlace = GoPlace & { lat: number; lng: number };
export const isPinned = (p: GoPlace): p is PinnedPlace => typeof p.lat === 'number' && typeof p.lng === 'number';
/** The place Go-To is heading to, or null while it is off (also once that place is deleted). */
export const goToPlace = (prefs: DrivePrefs): PinnedPlace | null => prefs.places.filter(isPinned).find((p) => p.id === prefs.goTo) ?? null;

/** The most places a driver can save: one. Another can be added only after that one is deleted. */
export const MAX_PLACES = 1;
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
      ...(typeof d.goToDay?.day === 'string' && Array.isArray(d.goToDay.trips) ? { goToDay: d.goToDay } : null),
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
