// How busy each PIN code is right now, from the bookings of the last few minutes. Used by the automatic high demand charge
// (Local and Rental: domain/localPricing.ts demandExtra; the other services: business_config/demand_pricing, saved here) and by
// the Driver app's "Busy areas" map (busyAreas below).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { approved, requireAction, requirePermission, text } from './shared';
import { withPincode } from './placePincode';
import { placePincode } from './domain/hillStations';
import { districtPinsOf } from './domain/pincodeLookup';
import { istDate } from './domain/tariff';
import type { GeoPlace } from './domain/types';
import {
  LOCAL_BRANDS, TRIP_DEMAND_DOC, daysAhead, defaultSettings, isPin, isTripDemandService, parseSettings, parseTripDemand, parseTripDemandRule, settingsDoc,
  tripDemandProblem, tripDemandRuleOf, type TripDemandRule,
} from './domain/localPricing';

/** What a booking carries so it can be counted: the pickup's PIN code and, when the district is known, a locality name (never the street address). */
export function demandFields(pickupAddress: string | undefined, local: { pin: string; district: string; sameDistrict: boolean } | null | undefined, otherPin?: string | null): { pickupPin?: string; pickupAreaName?: string } {
  const district = local?.sameDistrict ? local.district : '';
  const pin = local?.sameDistrict ? local.pin : otherPin;
  if (!isPin(pin)) return {};
  if (!district) return { pickupPin: pin };
  const parts = (pickupAddress ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const at = parts.findIndex((x, i) => i > 0 && x.toLowerCase().startsWith(district.toLowerCase()));
  const before = at > 0 ? parts[at - 1]! : '';
  return { pickupPin: pin, pickupAreaName: before && before.length <= 40 && !/\d/.test(before) ? before : district };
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

/** Advance bookings already made for one travel date from these PIN codes. Local rides are not counted; one customer counts once. */
export function countForDate(rows: { id: string; data: Record<string, any> }[], pins: ReadonlySet<string>): number {
  const seen = new Set<string>();
  for (const { id, data: b } of rows) {
    if (b.status === 'Cancelled' || b.status === 'Rejected') continue;
    if (b.tripType === 'Local Rental' || b.autoReleaseEligible === true || b.service === 'Local') continue;
    // An older booking has no saved PIN code: the one written in its pickup address is used.
    const pin = isPin(b.pickupPin) ? b.pickupPin : /\b[1-9]\d{5}\b/.exec(String(b.pickupAddress ?? ''))?.[0];
    if (pin && pins.has(pin)) seen.add(String(b.customerId || b.phoneMasked || id));
  }
  return seen.size;
}

/** How many bookings the pickup's district already has for the travel date. A failed count means "not busy". */
async function dateBookings(pin: string, pickupAt: Date): Promise<number> {
  try {
    const start = Date.parse(`${istDate(pickupAt.getTime())}T00:00:00+05:30`);
    const snap = await db.collection('bookings').where('pickupAt', '>=', Timestamp.fromMillis(start)).where('pickupAt', '<', Timestamp.fromMillis(start + 86_400_000)).limit(2000).get();
    return countForDate(snap.docs.map((d) => ({ id: d.id, data: d.data() })), districtPinsOf(pin) ?? new Set([pin]));
  } catch (error) {
    console.warn('[areaDemand] date count failed', error instanceof Error ? error.message : error);
    return 0;
  }
}

/** What the price of a One Way, Round Trip, Multicity or Airport trip needs: the service's rule and how busy it is. */
export interface TripDemand { rule: TripDemandRule; bookings: number; dateBookings: number; at: number; pin: string }

/** null while the service has no high demand charge, or the pickup has no PIN code. Costs one read while it is off. */
export async function loadTripDemand(brand: string, service: string, pickup: GeoPlace, pickupAt: Date): Promise<TripDemand | null> {
  if (!isTripDemandService(service)) return null;
  const rule = tripDemandRuleOf(parseTripDemand((await db.doc(TRIP_DEMAND_DOC).get()).data()), brand || 'nesam', service);
  if (!rule.enabled && !rule.date.enabled) return null;
  const pin = placePincode(pickup) || (await withPincode(pickup)).pincode;
  if (!pin) return null;
  const at = Date.now();
  // Only what can change this trip's price is counted.
  const [bookings, forDate] = await Promise.all([
    rule.enabled && pickupAt.getTime() - at <= rule.withinHours * 3_600_000 ? areaBookings(pin, rule.windowMins) : 0,
    rule.date.enabled && daysAhead(at, pickupAt.getTime()) <= rule.date.withinDays ? dateBookings(pin, pickupAt) : 0,
  ]);
  return { rule, bookings, dateBookings: forDate, at, pin };
}

/** Office: one brand's high demand rule for one service. A change prices new quotes only. */
export const saveDemandPricing = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'pricing');
  requireAction(actor, 'Settings', 'edit');
  const input = request.data ?? {};
  const bad = (m: string) => new HttpsError('invalid-argument', m);
  const reason = text(input.reason, 300);
  if (reason.length < 5) throw bad('Give a short reason for the change.');
  const brand = text(input.brand, 50);
  if (!(LOCAL_BRANDS as readonly string[]).includes(brand)) throw bad('Choose a brand.');
  const service = text(input.service, 30);
  if (!isTripDemandService(service)) throw bad('Choose a service.');
  if (!input.rule || typeof input.rule !== 'object') throw bad('Nothing to save.');
  if (typeof input.expectedVersion !== 'number' || !Number.isInteger(input.expectedVersion) || input.expectedVersion < 0) throw bad('Reload the page before saving.');
  const rule = parseTripDemandRule(input.rule);
  const problem = tripDemandProblem(rule);
  if (problem) throw bad(problem);
  const ref = db.doc(TRIP_DEMAND_DOC);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = Number(snap.data()?.version) || 0;
    if (current !== input.expectedVersion) throw new HttpsError('failed-precondition', 'These settings were changed by someone else. Reload and review them before saving.');
    const rules = parseTripDemand(snap.data());
    rules[brand] = { ...rules[brand], [service]: rule };
    const version = current + 1;
    tx.set(ref, { rules, version, updatedBy: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp() });
    auditInTx(tx, { action: 'demand_pricing_saved', entity: 'demand_pricing', entityId: `${brand}_${service}`, performedBy: actor.uid, performedByName: actor.name, role: 'admin', reason, meta: { brand, service, enabled: rule.enabled, travelDate: rule.date.enabled, version } });
    return { version };
  });
});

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
