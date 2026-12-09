// Base fare settings (Extra charges → Base fare): one common record for every brand, with a switch for each service and, per
// vehicle, the customer amount, the partner amount and the km it covers (see domain/baseFare.ts).
// business_config/base_fare is the only record; saved here only, audited and versioned. New bookings use it; a booking keeps
// the fare it was quoted with.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { BASE_FARE_CLASSES, BASE_FARE_SERVICES, MAX_BASE_FARE, MAX_BASE_KM, parseBaseFare, type BaseFareConfig } from './domain/baseFare';
import { requirePermission, requireAction } from './shared';

export const BASE_FARE_DOC = 'business_config/base_fare';

const isAmount = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;

export const saveBaseFare = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'pricing');
  requireAction(actor, 'Settings', 'edit');
  const input = request.data ?? {};

  // The switches: only the four services, each true or false.
  if (!input.enabled || typeof input.enabled !== 'object' || Array.isArray(input.enabled)) throw new HttpsError('invalid-argument', 'Send the on / off switch of each service.');
  const enabled: BaseFareConfig['enabled'] = {};
  for (const [k, v] of Object.entries(input.enabled as Record<string, unknown>)) {
    if (!(BASE_FARE_SERVICES as readonly string[]).includes(k)) throw new HttpsError('invalid-argument', 'Choose a supported service.');
    if (typeof v !== 'boolean') throw new HttpsError('invalid-argument', 'Each service must be on or off.');
    if (v) enabled[k as keyof typeof enabled] = true;
  }

  // The amounts, vehicle by vehicle and service by service. A cell left out or sent as null is cleared (that vehicle keeps its usual fare).
  if (!input.rates || typeof input.rates !== 'object' || Array.isArray(input.rates)) throw new HttpsError('invalid-argument', 'Send the base fare of each vehicle.');
  const rates: BaseFareConfig['rates'] = {};
  for (const [cls, byService] of Object.entries(input.rates as Record<string, unknown>)) {
    if (!(BASE_FARE_CLASSES as readonly string[]).includes(cls)) throw new HttpsError('invalid-argument', 'Choose a supported vehicle category.');
    if (!byService || typeof byService !== 'object' || Array.isArray(byService)) continue;
    for (const [service, raw] of Object.entries(byService as Record<string, unknown>)) {
      if (!(BASE_FARE_SERVICES as readonly string[]).includes(service)) throw new HttpsError('invalid-argument', 'Choose a supported service.');
      if (raw === null || raw === undefined) continue;
      const r = raw as Record<string, unknown>;
      if (typeof raw !== 'object' || Array.isArray(raw)) throw new HttpsError('invalid-argument', 'Send the amounts of each base fare.');
      // A row with nothing typed is "no base fare for this vehicle".
      if (!r.customer && !r.partner && !r.km) continue;
      if (!isAmount(r.customer, MAX_BASE_FARE) || !(r.customer > 0)) throw new HttpsError('invalid-argument', `Enter what the customer pays as a base fare above zero, up to ${MAX_BASE_FARE.toLocaleString('en-IN')} rupees.`);
      if (!isAmount(r.partner, MAX_BASE_FARE) || !(r.partner > 0)) throw new HttpsError('invalid-argument', `Enter what the partner gets for the base fare, above zero, up to ${MAX_BASE_FARE.toLocaleString('en-IN')} rupees.`);
      if (!isAmount(r.km, MAX_BASE_KM) || !(r.km > 0)) throw new HttpsError('invalid-argument', `Enter the km the base fare covers, above zero, up to ${MAX_BASE_KM.toLocaleString('en-IN')} km.`);
      const out = (rates[cls as keyof typeof rates] ??= {});
      out[service as keyof typeof out] = { customer: Math.round(r.customer * 100) / 100, partner: Math.round(r.partner * 100) / 100, km: Math.round(r.km * 100) / 100 };
    }
  }
  // A switch that is on must have at least one vehicle with an amount, otherwise it would do nothing.
  for (const s of BASE_FARE_SERVICES) {
    if (enabled[s] && !Object.values(rates).some((byService) => byService?.[s])) {
      throw new HttpsError('invalid-argument', `Enter the base fare of at least one vehicle for ${s}, or switch it off.`);
    }
  }

  const ref = db.doc(BASE_FARE_DOC);
  return db.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    const before = parseBaseFare(current.exists ? current.data() : null);
    if (typeof input.expectedVersion === 'number' && input.expectedVersion !== before.version) {
      throw new HttpsError('failed-precondition', 'The base fare was changed by someone else. Reload and review it before saving.');
    }
    const version = before.version + 1;
    const next = { enabled, rates, version };
    tx.set(ref, { ...next, updatedBy: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp() });
    auditInTx(tx, {
      action: 'base_fare_saved', entity: 'base_fare', entityId: 'global', performedBy: actor.uid, performedByName: actor.name,
      role: 'admin', previous: before, next, reason: 'Base fare changed',
    });
    return { version };
  });
});
