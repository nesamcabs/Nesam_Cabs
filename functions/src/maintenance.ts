// Updates → Pause New Work. While a switch is on, a customer cannot start a booking, or a partner cannot take a new duty.
// Running trips, wallets and every office function are untouched. Read from settings/updates (cached for half a minute).
import { HttpsError } from 'firebase-functions/v2/https';
import { db } from './admin';
import { PAUSED_CALLABLES, pauseRuleOf, pickupAllowed, serviceAreaOf, serviceClosedInState } from './domain/updates';
import { SERVICE_LABELS, type ServiceKey } from './domain/serviceAvailability';
import { GST_STATES } from './domain/gst';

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

export function resetPauseCache(): void { cache = null; }
