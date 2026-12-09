// How busy each PIN code is right now, from the local bookings of the last few minutes. Used twice: the automatic high demand
// charge (domain/localPricing.ts demandExtra) and the Driver app's "Busy areas" map (busyAreas below).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { approved } from './shared';
import { defaultSettings, isPin, parseSettings, settingsDoc } from './domain/localPricing';

/** What a booking carries so it can be counted: the pickup's PIN code and a locality name (never the street address). */
export function demandFields(pickupAddress: string | undefined, local: { pin: string; district: string; sameDistrict: boolean } | null | undefined): { pickupPin?: string; pickupAreaName?: string } {
  if (!local?.sameDistrict) return {};
  const parts = (pickupAddress ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const at = parts.findIndex((x, i) => i > 0 && x.toLowerCase().startsWith(local.district.toLowerCase()));
  const before = at > 0 ? parts[at - 1]! : '';
  return { pickupPin: local.pin, pickupAreaName: before && before.length <= 40 && !/\d/.test(before) ? before : local.district };
}

export interface RecentBooking { pin: string; name: string; lat: number; lng: number }

/** The bookings of the last minutes that count. One customer counts once per area, so repeat bookings cannot push a fare up. */
export function countable(rows: { id: string; data: Record<string, any> }[]): RecentBooking[] {
  const seen = new Set<string>();
  const out: RecentBooking[] = [];
  for (const { id, data: b } of rows) {
    if (!isPin(b.pickupPin) || b.status === 'Cancelled' || b.status === 'Rejected') continue;
    const who = `${b.pickupPin}|${b.customerId || b.phoneMasked || id}`;
    if (seen.has(who)) continue;
    seen.add(who);
    out.push({ pin: b.pickupPin, name: String(b.pickupAreaName ?? ''), lat: Number(b.pickupLat), lng: Number(b.pickupLng) });
  }
  return out;
}

async function recentBookings(windowMins: number): Promise<RecentBooking[]> {
  const since = Timestamp.fromMillis(Date.now() - windowMins * 60000);
  const snap = await db.collection('bookings').where('createdAt', '>=', since).limit(1000).get();
  return countable(snap.docs.map((d) => ({ id: d.id, data: d.data() })));
}

/** How many bookings came from one PIN code. A failed count means "not busy": a fare is never raised on a guess. */
export async function areaBookings(pin: string, windowMins: number): Promise<number> {
  try {
    return (await recentBookings(windowMins)).filter((b) => b.pin === pin).length;
  } catch (error) {
    console.warn('[areaDemand] count failed', error instanceof Error ? error.message : error);
    return 0;
  }
}

export interface BusyArea { pin: string; name: string; lat: number; lng: number; bookings: number; level: 'very' | 'busy' }

/** The areas with at least two bookings, busiest first. The point shown is rounded to about a kilometre. */
export function busyAreasOf(bookings: RecentBooking[], veryFrom: number): BusyArea[] {
  const byPin = new Map<string, RecentBooking[]>();
  for (const b of bookings) if (Number.isFinite(b.lat) && Number.isFinite(b.lng)) byPin.set(b.pin, [...(byPin.get(b.pin) ?? []), b]);
  const mid = (values: number[]) => Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100;
  return [...byPin.entries()]
    .filter(([, list]) => list.length >= 2)
    .map(([pin, list]): BusyArea => ({
      pin, name: list.find((b) => b.name)?.name || `PIN ${pin}`, lat: mid(list.map((b) => b.lat)), lng: mid(list.map((b) => b.lng)),
      bookings: list.length, level: list.length >= veryFrom ? 'very' : 'busy',
    }))
    .sort((a, b) => b.bookings - a.bookings)
    .slice(0, 10);
}

/** Driver app: where the bookings are coming from now. Counts only — nothing about any customer. */
export const busyAreas = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const driver = await db.doc(`drivers/${uid}`).get();
  if (!driver.exists || !approved(driver.data()!.status)) throw new HttpsError('permission-denied', 'Your driver account is not active.');
  const [nesam, common] = await db.getAll(db.doc(settingsDoc('nesam')), db.doc(settingsDoc('common')));
  const saved = nesam!.exists ? nesam! : common!.exists ? common! : null;
  const { demand } = saved ? parseSettings(saved.data()) : defaultSettings();
  const windowMins = Math.min(180, Math.max(10, demand.windowMins));
  const veryFrom = Math.max(2, demand.steps[0]?.bookings ?? 5);
  return { windowMins, areas: busyAreasOf(await recentBookings(windowMins), veryFrom) };
});
