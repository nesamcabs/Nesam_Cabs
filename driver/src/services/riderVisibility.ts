// While the driver is online the app sends their position to the server about once a minute, so riders nearby see the vehicle
// on their map (functions/src/riderVisibility.ts). It runs on every page while the app is open; the Drive page shows whether
// riders can see the driver and, if not, why. It stops as soon as the driver goes offline.
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { callFunction } from './callables';
import { getCurrentPosition, getLocationPermission } from './locationService';

export interface RiderVisibility {
  state: 'off' | 'checking' | 'visible' | 'hidden';
  reason: string;
}

export const PING_EVERY_MS = 60_000;
/** Sooner after a reading or a send that failed, which usually clears by itself. */
export const RETRY_MS = 15_000;
const NO_PERMISSION = 'Allow location access for NESAM Driver.';
const OFF: RiderVisibility = { state: 'off', reason: '' };

let current: RiderVisibility = OFF;
const listeners = new Set<() => void>();
function publish(next: RiderVisibility) {
  if (next.state === current.state && next.reason === current.reason) return;
  current = next;
  listeners.forEach((l) => l());
}
export const riderVisibility = (): RiderVisibility => current;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const useRiderVisibility = (): RiderVisibility => useSyncExternalStore(subscribe, riderVisibility, riderVisibility);

/** One position sent to the server: what riders now see, and how long to wait before the next one. */
export async function sendRiderPing(): Promise<{ seen: RiderVisibility; wait: number }> {
  const hidden = (reason: string, wait: number) => ({ seen: { state: 'hidden' as const, reason }, wait });
  let location: { lat: number; lng: number };
  try {
    // A refused permission is not asked for again from here, or the phone would prompt every minute.
    const permission = await getLocationPermission();
    if (permission === 'denied' || permission === 'blocked') return hidden(NO_PERMISSION, PING_EVERY_MS);
    const p = await getCurrentPosition(10000);
    location = { lat: p.lat, lng: p.lng };
  } catch (e) {
    return hidden(e instanceof Error && e.message ? e.message : 'Your location could not be read.', RETRY_MS);
  }
  try {
    const r = await callFunction<unknown, { visible?: boolean; reason?: string }>('driverPresencePing', { location }, 15000);
    return r?.visible ? { seen: { state: 'visible', reason: '' }, wait: PING_EVERY_MS } : hidden(r?.reason || 'The server did not accept your position.', PING_EVERY_MS);
  } catch {
    return hidden('Your location could not be sent. Trying again.', RETRY_MS);
  }
}

/** Mounted once for the signed-in driver (DriverData). */
export function useRiderPings(online: boolean): void {
  useEffect(() => {
    if (!online) return undefined;
    let alive = true;
    let sending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    publish({ state: 'checking', reason: '' });
    const run = async () => {
      if (sending) return;
      sending = true;
      clearTimeout(timer);
      const { seen, wait } = await sendRiderPing();
      sending = false;
      if (!alive) return;
      publish(seen);
      timer = setTimeout(() => void run(), wait);
    };
    void run();
    // Coming back to the app sends a position at once: timers are slowed while it is in the background.
    const back = AppState.addEventListener('change', (state) => {
      if (state === 'active') void run();
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      back?.remove();
      publish(OFF);
    };
  }, [online]);
}
