// Driver verification (Admin → Service & Fare Settings → Driver verification): whether Local and Rental duty asks for a
// selfie, and how many times a day for each service. Saved in settings/operations under `driverSelfie`, with the settings
// permission and the audit log every other setting uses. A change applies from the next On Duty, order or ring.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { MAX_SELFIES_PER_DAY, SELFIE_SERVICES, TRIP_SERVICES, type TripSelfieRule, selfieRulesOf } from './domain/selfieRules';
import { requireAction, requirePermission } from './shared';

const OPERATIONS_DOC = 'settings/operations';

export const saveSelfieRules = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'pricing');
  requireAction(actor, 'Settings', 'edit');
  const input = (request.data ?? {}) as Record<string, any>;
  const bad = (m: string): never => { throw new HttpsError('invalid-argument', m); };
  if (typeof input.enabled !== 'boolean') bad('Choose on or off for the daily selfie.');
  const perDay: Record<string, number> = {};
  for (const s of SELFIE_SERVICES) {
    const n = input.perDay?.[s];
    if (!Number.isInteger(n) || n < 1 || n > MAX_SELFIES_PER_DAY) bad(`Selfies a day: enter a whole number from 1 to ${MAX_SELFIES_PER_DAY} for each service.`);
    perDay[s] = n;
  }
  // The other duties. An admin page that does not send them leaves the saved ones as they are.
  let trip: Record<string, TripSelfieRule> | null = null;
  if (input.trip !== undefined) {
    trip = {};
    for (const s of TRIP_SERVICES) {
      const r = input.trip?.[s];
      if (typeof r?.on !== 'boolean' || (r.mode !== 'duty' && r.mode !== 'day')) bad('Choose on or off, and every duty or once a day, for each service.');
      trip[s] = { on: r.on, mode: r.mode };
    }
  }
  const reason = String(input.reason ?? '').trim().slice(0, 300);
  const ref = db.doc(OPERATIONS_DOC);
  return db.runTransaction(async (tx) => {
    const ops = (await tx.get(ref)).data() ?? {};
    const before = selfieRulesOf(ops);
    if (typeof input.expectedVersion === 'number' && input.expectedVersion !== before.version) {
      throw new HttpsError('failed-precondition', 'Driver verification was changed by someone else. Reload and review it before saving.');
    }
    const version = before.version + 1;
    const nextTrip = trip ?? before.trip;
    const driverSelfie = { enabled: input.enabled, perDay, trip: nextTrip, version, updatedBy: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp() };
    tx.set(ref, { driverSelfie, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    auditInTx(tx, {
      action: 'driver_selfie_rules_saved', entity: 'settings', entityId: 'operations.driverSelfie', performedBy: actor.uid, performedByName: actor.name, role: 'admin',
      previous: { enabled: before.enabled, perDay: before.perDay, trip: before.trip }, next: { enabled: input.enabled, perDay, trip: nextTrip },
      reason: reason || 'Driver verification changed',
    });
    return { version };
  });
});
