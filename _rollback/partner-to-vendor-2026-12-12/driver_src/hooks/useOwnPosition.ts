// The driver's position for "how far is this pickup" on duty cards. It never asks for permission: it reads the position only
// when location access is already allowed and the phone's GPS (location services) is on, so the distance shows only then.
// Every card on a screen shares one reading, taken again at most once a minute while the cards are open.
import { useEffect, useState } from 'react';
import * as Location from 'expo-location';

export interface OwnPosition {
  lat: number;
  lng: number;
}

const FRESH_MS = 60_000;
/** How often an open card looks again, so switching GPS on or off shows or hides the distance without leaving the page. */
const CHECK_MS = 20_000;
let shared: { at: number; value: Promise<OwnPosition | null> } | null = null;

async function read(): Promise<OwnPosition | null> {
  try {
    const permission = await Location.getForegroundPermissionsAsync();
    if (!permission?.granted) return null;
    // GPS switched off: no distance, even if the phone still remembers an earlier position.
    if (!(await Location.hasServicesEnabledAsync())) return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 }).catch(() => null);
    const position = last ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    return position ? { lat: position.coords.latitude, lng: position.coords.longitude } : null;
  } catch {
    return null;
  }
}

/** `enabled`: pass false while nothing on screen needs the position; the phone is then not asked for it. */
export function useOwnPosition(enabled = true): OwnPosition | null {
  const [position, setPosition] = useState<OwnPosition | null>(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    const look = () => {
      // A reading that found nothing is not kept for the full minute: GPS may have just been switched on.
      if (!shared || Date.now() - shared.at > FRESH_MS) {
        const reading = { at: Date.now(), value: read() };
        shared = reading;
        void reading.value.then((value) => {
          if (!value && shared === reading) reading.at = Date.now() - FRESH_MS + CHECK_MS / 2;
        });
      }
      void shared.value.then((value) => {
        if (alive) setPosition(value);
      });
    };
    look();
    const timer = setInterval(look, CHECK_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [enabled]);
  return enabled ? position : null;
}
