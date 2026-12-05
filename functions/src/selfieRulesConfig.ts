// Driver verification (Admin → Service & Fare Settings → Driver verification): for each service, whether a selfie is asked,
// and on every duty or once a day. Saved in settings/operations under `driverSelfie`, with the settings
// permission and the audit log every other setting uses. A change applies from the next On Duty, order or ring.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { SELFIE_SERVICES, TRIP_SERVICES, type TripSelfieRule, selfieRulesOf } from './domain/selfieRules';
import { requireAction, requirePermission } from './shared';

const OPERATIONS_DOC = 'settings/operations';

export const saveSelfieRules = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'pricing');
  requireAction(actor, 'Settings', 'edit');
  const input = (request.data ?? {}) as Record<string, any>;
  const bad = (m: string): never => { throw new HttpsError('invalid-argument', m); };
  if (typeof input.enabled !== 'boolean') bad('Choose on or off for the daily selfie.');
  // An admin page that does not send a group leaves the saved one as it is.
  const rulesFor = (sent: any, services: readonly string[]): Record<string, TripSelfieRule> | null => {
    if (sent === undefined) return null;
    const out: Record<string, TripSelfieRule> = {};
    for (const s of services) {
      const r = sent?.[s];
      if (typeof r?.on !== 'boolean' || (r.mode !== 'duty' && r.mode !== 'day')) bad('Choose on or off, and every duty or once a day, for each service.');
      out[s] = { on: r.on, mode: r.mode };
    }
    return out;
  };
  const local = rulesFor(input.local, SELFIE_SERVICES);
  const trip = rulesFor(input.trip, TRIP_SERVICES);
  const reason = String(input.reason ?? '').trim().slice(0, 300);
  const ref = db.doc(OPERATIONS_DOC);
  return db.runTransaction(async (tx) => {
    const ops = (await tx.get(ref)).data() ?? {};
    const before = selfieRulesOf(ops);
    if (typeof input.expectedVersion === 'number' && input.expectedVersion !== before.version) {
      throw new HttpsError('failed-precondition', 'Driver verification was changed by someone else. Reload and review it before saving.');
    }
    const version = before.version + 1;
    const nextLocal = local ?? before.local;
    const nextTrip = trip ?? before.trip;
    const driverSelfie = { enabled: input.enabled, local: nextLocal, trip: nextTrip, version, updatedBy: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp() };
    tx.set(ref, { driverSelfie, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    auditInTx(tx, {
      action: 'driver_selfie_rules_saved', entity: 'settings', entityId: 'operations.driverSelfie', performedBy: actor.uid, performedByName: actor.name, role: 'admin',
      previous: { enabled: before.enabled, local: before.local, trip: before.trip }, next: { enabled: input.enabled, local: nextLocal, trip: nextTrip },
      reason: reason || 'Driver verification changed',
    });
    return { version };
  });
});
