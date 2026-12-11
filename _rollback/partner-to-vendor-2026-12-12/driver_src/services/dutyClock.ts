// When the driver went on duty, kept on this phone so the duty switch can show how long they have been online. It starts when
// the duty status turns Online (or On Trip), lasts through closing and reopening the app, and is forgotten on going offline.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

const keyOf = (driverId: string) => `nesam.driver.dutySince.${driverId}`;

/** The moment this duty began (ms), or null while off duty. */
export function useDutySince(driverId: string, online: boolean): number | null {
  const [since, setSince] = useState<number | null>(null);
  // The last duty's start is dropped at once, so the next one never shows it.
  if (!online && since !== null) setSince(null);
  useEffect(() => {
    if (!driverId) return undefined;
    const key = keyOf(driverId);
    if (!online) {
      void Promise.resolve(AsyncStorage.removeItem(key)).catch(() => undefined);
      return undefined;
    }
    let alive = true;
    const begin = async () => {
      const saved = Number(await AsyncStorage.getItem(key));
      if (saved > 0 && saved <= Date.now()) return saved;
      const started = Date.now();
      await AsyncStorage.setItem(key, String(started));
      return started;
    };
    void begin()
      .catch(() => Date.now())
      .then((at) => {
        if (alive) setSince(at);
      });
    return () => {
      alive = false;
    };
  }, [driverId, online]);
  return online ? since : null;
}
