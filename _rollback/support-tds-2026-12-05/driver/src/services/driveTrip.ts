// Which trip the Drive page is running. Set when the driver slides to start (or accepts a ride that runs at once) and kept on
// the phone, so a refresh stays in the trip; cleared when the driver closes its finished or cancelled summary.
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'nesam.driveTrip';
const listeners = new Set<() => void>();
/** undefined until the phone's copy has been read. */
let current: string | null | undefined;
let reading = false;

const publish = (next: string | null) => {
  current = next;
  listeners.forEach((l) => l());
};

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (current === undefined && !reading) {
    reading = true;
    void Promise.resolve(AsyncStorage.getItem(KEY))
      .catch(() => null)
      .then((saved) => {
        reading = false;
        if (current === undefined) publish(saved ?? null);
      });
  }
  return () => {
    listeners.delete(listener);
  };
}

export const useDriveTripId = () => useSyncExternalStore(subscribe, () => current);

export function openOnDrive(tripId: string) {
  if (current === tripId) return;
  publish(tripId);
  void Promise.resolve(AsyncStorage.setItem(KEY, tripId)).catch(() => undefined);
}

export function closeDriveTrip() {
  publish(null);
  void Promise.resolve(AsyncStorage.removeItem(KEY)).catch(() => undefined);
}
