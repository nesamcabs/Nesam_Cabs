// While a Local or Rental trip is running, the phone's position is recorded for the trip meter (services/tripMeter.ts).
// On Android a background service does it (services/tripBackground.ts), so Google Maps or a dark screen leaves no gap.
// Where that cannot run (web, or the service was refused) it records while the app is open; the screen is already kept
// awake for the trip (useTripLocationSharing).
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { getCurrentPosition, watchPosition } from '../services/locationService';
import { addTripPoint, sendTripPoints } from '../services/tripMeter';
import { startBackgroundMeter, stopBackgroundMeter } from '../services/tripBackground';
import type { TripDetails } from '../types/driver';

const SEND_EVERY_MS = 60_000;
/** A standing car reports nothing: after this long without a reading one is asked for, so waiting is not read as lost GPS. */
const QUIET_MS = 45_000;

/** `ready`: the driver's trips have loaded. Before that, a running recording is left as it is. */
export function useTripMeter(trip: TripDetails | null, ready = true): void {
  const bookingId = trip && trip.localMode && trip.status === 'Ongoing' && trip.subStatus === 'Trip Started' ? trip.id : null;

  // Signing out stops the recording.
  useEffect(() => () => void stopBackgroundMeter(), []);

  useEffect(() => {
    if (!ready) return undefined;
    if (!bookingId) {
      void stopBackgroundMeter();
      return undefined;
    }
    let alive = true;
    let background = false;
    let stopWatch: (() => void) | null = null;
    let quiet: ReturnType<typeof setInterval> | null = null;
    let lastAt = 0;
    const take: Parameters<typeof watchPosition>[0] = (p) => {
      if (!alive) return;
      lastAt = Date.now();
      void addTripPoint(bookingId, p);
    };
    const watchHere = () => {
      if (stopWatch) return;
      stopWatch = watchPosition(take, () => undefined);
      quiet = setInterval(() => {
        if (Date.now() - lastAt >= QUIET_MS) getCurrentPosition(8000).then(take).catch(() => undefined);
      }, QUIET_MS / 3);
    };
    const stopHere = () => {
      stopWatch?.();
      stopWatch = null;
      if (quiet) clearInterval(quiet);
      quiet = null;
    };
    const record = () =>
      void startBackgroundMeter(bookingId).then((started) => {
        if (!alive) return;
        background = started;
        if (started) stopHere();
        else watchHere();
      });
    record();
    // Android only starts the service while the app is on screen: try again when the driver comes back.
    const back = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !background) record();
    });
    // Best effort: what cannot be sent now is sent on the next round or with the trip's end.
    const send = setInterval(() => void sendTripPoints(bookingId).catch(() => undefined), SEND_EVERY_MS);
    return () => {
      alive = false;
      stopHere();
      clearInterval(send);
      back?.remove();
    };
  }, [bookingId, ready]);
}
