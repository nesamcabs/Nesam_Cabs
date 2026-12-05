// Keeps the trip meter's GPS going while the driver is in Google Maps or the screen is off (Android). It runs as a
// foreground service with a visible "trip in progress" notification, which needs only the "while using the app"
// location permission. The task must be defined as soon as the app's code loads, so index.ts imports this file.
// Elsewhere (web, iOS) nothing starts and the meter records while the app is open (hooks/useTripMeter.ts).
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { addTripPoint, sendTripPoints } from './tripMeter';

export const TRIP_METER_TASK = 'nesam-trip-meter';
/** The trip being metered, kept on the phone: the task can run when nothing else of the app does. */
const ACTIVE_KEY = 'nesam.driver.meter.active';
const SEND_EVERY_MS = 60_000;
const ANDROID = Platform.OS === 'android';

let lastSent = 0;

/** One batch of readings from the phone: keep them, and send what is waiting about once a minute. */
export async function takeTripReadings(locations: Location.LocationObject[], now = Date.now()): Promise<void> {
  const bookingId = await Promise.resolve(AsyncStorage.getItem(ACTIVE_KEY)).catch(() => null);
  if (!bookingId) return;
  for (const l of locations) {
    await addTripPoint(
      bookingId,
      { lat: l.coords.latitude, lng: l.coords.longitude, accuracy: l.coords.accuracy ?? 0, heading: null, speed: null, ...(l.mocked ? { mocked: true } : {}) },
      l.timestamp,
    );
  }
  if (now - lastSent < SEND_EVERY_MS) return;
  lastSent = now;
  try {
    await sendTripPoints(bookingId);
  } catch (err) {
    // The trip has been closed or taken away meanwhile: stop recording. Anything else (no network) is sent later.
    if (/not in progress|not assigned to you|no longer exists/i.test(String((err as { message?: unknown })?.message ?? ''))) await stopBackgroundMeter();
  }
}

if (ANDROID) {
  TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(TRIP_METER_TASK, async ({ data, error }) => {
    if (!error && data?.locations?.length) await takeTripReadings(data.locations);
  });
}

/** True when the phone now records the trip by itself. False: the caller records while the app is open. */
export async function startBackgroundMeter(bookingId: string): Promise<boolean> {
  if (!ANDROID) return false;
  try {
    await AsyncStorage.setItem(ACTIVE_KEY, bookingId);
    await Location.startLocationUpdatesAsync(TRIP_METER_TASK, {
      accuracy: Location.Accuracy.High,
      // Every 10 seconds, moving or not: a waiting car must not look like lost GPS.
      timeInterval: 10_000,
      distanceInterval: 0,
      pausesUpdatesAutomatically: false,
      foregroundService: {
        notificationTitle: 'NESAM trip in progress',
        notificationBody: 'Recording the trip distance.',
        notificationColor: '#E31E24',
        killServiceOnDestroy: false,
      },
    });
    return true;
  } catch {
    // No permission yet, or the app is not on screen: Android refuses to start the service then.
    return false;
  }
}

export async function stopBackgroundMeter(): Promise<void> {
  if (!ANDROID) return;
  try {
    await AsyncStorage.removeItem(ACTIVE_KEY);
    if (await Location.hasStartedLocationUpdatesAsync(TRIP_METER_TASK)) await Location.stopLocationUpdatesAsync(TRIP_METER_TASK);
  } catch {
    // Nothing was running.
  }
}
