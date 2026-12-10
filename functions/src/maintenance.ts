// Updates → Pause New Work. While a switch is on, a customer cannot start a booking, or a partner cannot take a new duty.
// Running trips, wallets and every office function are untouched. Read from settings/updates (cached for half a minute).
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { db } from './admin';
import { PAUSED_CALLABLES, pauseRuleOf, pickupAllowed, serviceAreaOf, serviceClosedInState, servicesClosedInState } from './domain/updates';
import { AVAILABILITY_BRANDS, SERVICE_KEYS, SERVICE_LABELS, isServiceClosed, type ServiceKey } from './domain/serviceAvailability';
import { loadServiceAvailability } from './serviceAvailability';
import { GST_STATES } from './domain/gst';
import { fareBoardingState } from './fareGstContext';
import { rateLimited } from './http/util';
import { requestIp } from './security';
import { inIndia } from './shared';

let cache: { at: number; settings: unknown } | null = null;
const CACHE_MS = 30_000;

async function updatesSettings(): Promise<unknown> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return cache.settings;
  const settings = (await db.doc('settings/updates').get()).data() ?? {};
  cache = { at: now, settings };
  return settings;
}

/** The words to show when `callable` is paused for this caller; null when it may run. Office staff are never paused, and a failed look-up never pauses anyone. */
export async function pausedMessage(callable: string, uid: string): Promise<string | null> {
  const key = Object.prototype.hasOwnProperty.call(PAUSED_CALLABLES, callable) ? PAUSED_CALLABLES[callable] : undefined;
  if (!key) return null;
  try {
    const rule = pauseRuleOf(await updatesSettings(), key);
    if (!rule.on) return null;
    return (await db.doc(`admins/${uid}`).get()).exists ? null : rule.message;
  } catch {
    return null;
  }
}

/** Throws the office's words when this function is paused for the caller. */
export async function assertNotPaused(callable: string, uid: string): Promise<void> {
  const message = await pausedMessage(callable, uid);
  if (message) throw new HttpsError('unavailable', message, { code: 'paused' });
}

/** Updates → Service Area: refuses a pickup in a state the office has not opened. Staff are exempt; an unknown state or a failed look-up never refuses. */
export async function assertPickupInArea(stateCode: string, uid: string): Promise<void> {
  let rule;
  try { rule = serviceAreaOf(await updatesSettings()); } catch { return; }
  if (pickupAllowed(rule, stateCode)) return;
  if ((await db.doc(`admins/${uid}`).get().catch(() => null))?.exists) return;
  throw new HttpsError('failed-precondition', rule.message, { code: 'outside-service-area' });
}

/** Updates → Service Area → Services in a state: refuses a service the office has switched off for a pickup in that state. Staff are exempt. */
export async function assertServiceInState(stateCode: string, key: ServiceKey, uid: string | undefined): Promise<void> {
  let rule;
  try { rule = serviceAreaOf(await updatesSettings()); } catch { return; }
  if (!serviceClosedInState(rule, stateCode, key)) return;
  if (uid && (await db.doc(`admins/${uid}`).get().catch(() => null))?.exists) return;
  const state = GST_STATES.find(([code]) => code === stateCode)?.[1] ?? 'this state';
  throw new HttpsError('failed-precondition', `${SERVICE_LABELS[key]} bookings from ${state} are not available right now. Please choose another service or call us.`, { code: 'service-closed-in-state', service: key });
}

/**
 * Public: the services a pickup at this place cannot be booked for, so the customer sites can show "Coming soon" before any
 * fare is asked. Two switches count: Service Area → services in a state (found exactly as the quote finds the pickup's state)
 * and, when the site sends its brand, Services open for booking. The quote and the booking still refuse such a service on
 * their own; this only decides what the page shows.
 */
export const serviceAreaGate = onCall(async (request) => {
  if (rateLimited(`gate:${request.auth?.uid || requestIp(request) || 'unknown'}`, 60, 60_000)) throw new HttpsError('resource-exhausted', 'Too many requests. Please wait a moment.');
  const p = request.data?.pickup;
  const lat = p?.lat;
  const lng = p?.lng;
  if (!inIndia(lat, lng)) throw new HttpsError('invalid-argument', 'Choose a place in India.');
  const brand = AVAILABILITY_BRANDS.find((b) => b === request.data?.brand);
  const [rule, everywhere] = await Promise.all([
    updatesSettings().then(serviceAreaOf).catch(() => null),
    brand ? loadServiceAvailability().then((cfg) => SERVICE_KEYS.filter((k) => isServiceClosed(cfg, brand, k))).catch(() => [] as ServiceKey[]) : Promise.resolve([] as ServiceKey[]),
  ]);
  const byState = !!rule?.on && Object.keys(rule.closed).length > 0;
  // Nothing is switched off: no need to look the state up.
  if (!byState && !everywhere.length) return { state: '', stateName: '', closed: [] as ServiceKey[] };
  const id = typeof p.id === 'string' ? p.id.slice(0, 150) : '';
  const state = await fareBoardingState({ id: id || 'pin', name: '', address: '', type: 'other', lat: lat as number, lng: lng as number }, id);
  let inState = rule && byState ? servicesClosedInState(rule, state) : [];
  // Office staff are never refused by the state switch (assertServiceInState), so they do not see it as "Coming soon".
  if (inState.length && request.auth?.uid && (await db.doc(`admins/${request.auth.uid}`).get().catch(() => null))?.exists) inState = [];
  const closed = SERVICE_KEYS.filter((k) => inState.includes(k) || everywhere.includes(k));
  return { state, stateName: GST_STATES.find(([code]) => code === state)?.[1] ?? '', closed };
});

export function resetPauseCache(): void { cache = null; }
