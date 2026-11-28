// The vendor's own position, for "how far is this pickup" on duty cards (as on the NESAM Driver cards). It is used on the
// website only (the Android app is built without any location permission), stays in the browser and is never sent anywhere.
// Permission is asked only when the vendor presses "Show km"; once allowed, the cards show the distance by themselves.
// Every card shares one reading, taken again at most once a minute while the cards are open.
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

export interface OwnPosition {
  lat: number;
  lng: number;
}

export interface OwnPositionState {
  position: OwnPosition | null;
  /** No position yet, and asking for it can still work. */
  canAsk: boolean;
}

const FRESH_MS = 60_000;
/** How often open cards look again, so allowing or blocking location shows or hides the distance without leaving the page. */
const CHECK_MS = 20_000;
const BLOCKED = 'Location is blocked. Allow it in your browser’s site settings to see how far each pickup is.';
const UNREADABLE = 'Your location could not be read. Check that location is switched on, then try again.';

const NONE: OwnPositionState = { position: null, canAsk: false };
let state: OwnPositionState = NONE;
let readAt = 0;
let reading = false;
/** Pressed in this visit: stands in for the permission state in a browser that cannot report it. */
let asked = false;
const listeners = new Set<() => void>();

const geo = () => (Platform.OS === 'web' && typeof navigator !== 'undefined' ? navigator.geolocation : undefined);

function publish(next: OwnPositionState) {
  if (next.canAsk === state.canAsk && next.position?.lat === state.position?.lat && next.position?.lng === state.position?.lng) return;
  state = next;
  listeners.forEach((l) => l());
}

function read(onFail?: (message: string) => void) {
  const source = geo();
  if (!source || reading) return;
  reading = true;
  source.getCurrentPosition(
    (p) => {
      reading = false;
      readAt = Date.now();
      publish({ position: { lat: p.coords.latitude, lng: p.coords.longitude }, canAsk: false });
    },
    (err) => {
      reading = false;
      readAt = 0;
      const blocked = err.code === 1;
      if (blocked) asked = false;
      publish({ position: null, canAsk: !blocked });
      onFail?.(blocked ? BLOCKED : UNREADABLE);
    },
    { enableHighAccuracy: false, maximumAge: FRESH_MS, timeout: 15_000 },
  );
}

async function permission(): Promise<'granted' | 'prompt' | 'denied' | 'unknown'> {
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state;
  } catch {
    return 'unknown';
  }
}

/** Reads the position if that needs no question to the vendor; otherwise only says whether asking is possible. */
export async function lookForPosition(): Promise<void> {
  if (!geo()) return;
  const allowed = await permission();
  if (allowed === 'granted' || (allowed === 'unknown' && asked)) {
    if (Date.now() - readAt >= FRESH_MS) read();
    return;
  }
  readAt = 0;
  publish({ position: null, canAsk: allowed !== 'denied' });
}

/** The vendor pressed "Show km": the browser asks for permission if it has to. */
export function askForPosition(onFail?: (message: string) => void): void {
  asked = true;
  read(onFail);
}

export const ownPosition = (): OwnPositionState => state;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useOwnPosition(): OwnPositionState {
  const current = useSyncExternalStore(subscribe, ownPosition, ownPosition);
  useEffect(() => {
    void lookForPosition();
    const timer = setInterval(() => void lookForPosition(), CHECK_MS);
    return () => clearInterval(timer);
  }, []);
  return current;
}

export function kmBetween(a: OwnPosition, b: OwnPosition): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "~5 km" and how it is read aloud. A duty's pickup position is rounded to about a kilometre, so the distance is a whole number. */
export function distanceAway(here: OwnPosition | null, pickup: { lat?: number; lng?: number }): { distance: string; accessibilityLabel: string } | undefined {
  if (!here || pickup.lat == null || pickup.lng == null) return undefined;
  const km = kmBetween(here, { lat: pickup.lat, lng: pickup.lng });
  if (km < 1) return { distance: '< 1 km', accessibilityLabel: 'Pickup is less than a kilometre away' };
  return { distance: `~${Math.round(km)} km`, accessibilityLabel: `Pickup is about ${Math.round(km)} kilometres away` };
}
