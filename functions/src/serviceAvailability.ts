// Services open for booking (Admin → Master Settings → Services open for booking). See domain/serviceAvailability.ts.
//   • loadServiceAvailability / assertServiceOpen – the customer quote, booking and multicity enquiry stop here when the service is
//     switched off for that brand. The office's own booking screens do not call this, so phone bookings continue.
//   • saveServiceAvailability – the only writer: audited and versioned, mirrored to public_config for the websites and apps.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import type { BrandId } from './brandContext';
import {
  AVAILABILITY_BRANDS, MESSAGE_MAX, SERVICE_KEYS, SERVICE_LABELS, closedMessage, isServiceClosed, parseServiceAvailability, type ServiceAvailability, type ServiceKey,
} from './domain/serviceAvailability';
import { requireAction, requirePermission, text } from './shared';

export const SERVICE_AVAILABILITY_DOC = 'settings/service_availability';
export const SERVICE_AVAILABILITY_PUBLIC = 'public_config/service_availability';

export async function loadServiceAvailability(): Promise<ServiceAvailability> {
  const snap = await db.doc(SERVICE_AVAILABILITY_DOC).get();
  return parseServiceAvailability(snap.exists ? snap.data() : null);
}

/** Stops a customer quote / booking / enquiry for a service that is switched off for this brand. */
export async function assertServiceOpen(brand: BrandId, key: ServiceKey): Promise<void> {
  const cfg = await loadServiceAvailability();
  if (isServiceClosed(cfg, brand, key)) throw new HttpsError('failed-precondition', closedMessage(cfg, key), { reason: 'service_closed', service: key });
}

export const saveServiceAvailability = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'system');
  requireAction(actor, 'Settings', 'edit');
  const input = request.data ?? {};
  if (!input.closed || typeof input.closed !== 'object' || Array.isArray(input.closed)) throw new HttpsError('invalid-argument', 'Send the services that are switched off.');
  const sent = parseServiceAvailability({ closed: input.closed, messages: input.messages });
  // A message longer than the limit is refused rather than cut, so the office sees what customers will read.
  for (const key of SERVICE_KEYS) {
    const m = input.messages && typeof input.messages === 'object' ? (input.messages as Record<string, unknown>)[key] : '';
    if (typeof m === 'string' && m.trim().length > MESSAGE_MAX) throw new HttpsError('invalid-argument', `The ${SERVICE_LABELS[key]} message can be up to ${MESSAGE_MAX} characters.`);
  }
  const reason = text(input.reason, 200);

  const ref = db.doc(SERVICE_AVAILABILITY_DOC);
  return db.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    const before = parseServiceAvailability(current.exists ? current.data() : null);
    if (typeof input.expectedVersion === 'number' && input.expectedVersion !== before.version) {
      throw new HttpsError('failed-precondition', 'Services open for booking were changed by someone else. Reload and review them before saving.');
    }
    const version = before.version + 1;
    const next = { closed: sent.closed, messages: sent.messages, version };
    tx.set(ref, { ...next, updatedBy: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp() });
    tx.set(db.doc(SERVICE_AVAILABILITY_PUBLIC), { ...next, updatedAt: FieldValue.serverTimestamp() });
    // What changed, in words, for the audit log: "People Taxi: Local off".
    const changes: string[] = [];
    for (const brand of AVAILABILITY_BRANDS) {
      for (const key of SERVICE_KEYS) {
        const was = before.closed[brand].includes(key);
        const now = next.closed[brand].includes(key);
        if (was !== now) changes.push(`${brand}: ${SERVICE_LABELS[key]} ${now ? 'off' : 'on'}`);
      }
    }
    auditInTx(tx, {
      action: 'service_availability_saved', entity: 'service_availability', entityId: 'global', performedBy: actor.uid, performedByName: actor.name,
      role: 'admin', previous: before, next, reason: reason || (changes.length ? changes.join('; ') : 'Services open for booking saved'),
    });
    return { version, changes };
  });
});
