// The trip meter for Local and Rental rides: GPS readings are kept on the phone while the trip runs, sent to the server
// about once a minute, and the server works out the kilometres, hours and amount (functions/src/domain/tripMeter.ts).
// Nothing is typed by the driver. Readings not yet sent survive an app restart.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { callFunction } from './callables';
import { CLIENT_PLATFORM } from './platform';
import type { DevicePosition } from './locationService';
import type { TollReceipt } from '../types/driver';

export interface TrackPoint {
  t: number;
  lat: number;
  lng: number;
  acc?: number;
  mock?: boolean;
}

/** What the server says the trip comes to if it ends now. */
export interface TripBill {
  endAtMs: number;
  km: number;
  usedMinutes: number;
  packageHours: number;
  extraHours: number;
  fare: number;
  toCollect: number;
  /** The GPS record is doubtful: the office will look at this trip. */
  review: boolean;
}

type Fix = { lat: number; lng: number; accuracy?: number | null; capturedAt?: number | null };

const BATCH = 500;
const MAX_KEPT = 5000;
/** Readings closer together than this add nothing. */
const MIN_GAP_MS = 4000;
const keyOf = (bookingId: string) => `nesam.driver.meter.${bookingId}`;
const kept = new Map<string, TrackPoint[]>();
const loading = new Map<string, Promise<TrackPoint[]>>();

function load(bookingId: string): Promise<TrackPoint[]> {
  const have = kept.get(bookingId);
  if (have) return Promise.resolve(have);
  let pending = loading.get(bookingId);
  if (!pending) {
    pending = Promise.resolve(AsyncStorage.getItem(keyOf(bookingId)))
      .then((text) => {
        const saved: unknown = text ? JSON.parse(text) : [];
        return Array.isArray(saved) ? (saved as TrackPoint[]) : [];
      })
      .catch(() => [] as TrackPoint[])
      .then((list) => {
        kept.set(bookingId, list);
        loading.delete(bookingId);
        return list;
      });
    loading.set(bookingId, pending);
  }
  return pending;
}

const save = (bookingId: string) => Promise.resolve(AsyncStorage.setItem(keyOf(bookingId), JSON.stringify(kept.get(bookingId) ?? []))).catch(() => undefined);

export async function addTripPoint(bookingId: string, p: DevicePosition, now = Date.now()): Promise<void> {
  const list = await load(bookingId);
  const last = list[list.length - 1];
  if (last && now - last.t < MIN_GAP_MS) return;
  list.push({ t: now, lat: p.lat, lng: p.lng, ...(p.accuracy ? { acc: Math.round(p.accuracy) } : {}), ...(p.mocked ? { mock: true } : {}) });
  if (list.length > MAX_KEPT) list.splice(0, list.length - MAX_KEPT);
  await save(bookingId);
}

/** Sends what has not been sent yet, oldest first. Throws when the server cannot take it; the readings are then kept. */
export async function sendTripPoints(bookingId: string): Promise<void> {
  const list = await load(bookingId);
  for (let round = 0; list.length && round < MAX_KEPT / BATCH; round += 1) {
    const batch = list.slice(0, BATCH);
    await callFunction<unknown, { ok: boolean }>('recordTripTrack', { bookingId, points: batch, platform: CLIENT_PLATFORM });
    // Readings taken while this batch was on its way stay in the list.
    const through = batch[batch.length - 1]!.t;
    while (list.length && list[0]!.t <= through) list.shift();
    await save(bookingId);
  }
}

export async function pendingTripPoints(bookingId: string): Promise<TrackPoint[]> {
  return (await load(bookingId)).slice(-BATCH);
}

export async function clearTripMeter(bookingId: string): Promise<void> {
  kept.delete(bookingId);
  await Promise.resolve(AsyncStorage.removeItem(keyOf(bookingId))).catch(() => undefined);
}

export async function fetchTripBill(bookingId: string, location: Fix | null, tolls: TollReceipt[]): Promise<TripBill> {
  await sendTripPoints(bookingId);
  return callFunction<unknown, TripBill>('previewTripEnd', {
    bookingId,
    location: location ? { lat: location.lat, lng: location.lng, accuracy: location.accuracy ?? undefined, capturedAt: location.capturedAt ?? undefined } : undefined,
    tolls,
    platform: CLIENT_PLATFORM,
  });
}

/** The server in front of this app does not have the meter yet: the trip is then closed the earlier way. */
export const meterUnavailable = (err: unknown): boolean => /^(unknown function\.?|not[ _-]?found)$/i.test(String((err as { message?: unknown })?.message ?? '').trim());
