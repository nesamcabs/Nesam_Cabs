// Rating popup (Admin → Driver Ratings → Rating popup): whether the customer app asks for a rating in a popup after a
// trip, how many times, and for how long. Saved in settings/operations under `ratingPopup`, with the audit log.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { MAX_POPUP_SHOWS, MAX_POPUP_WINDOW_HOURS, ratingPopupRulesOf, wholeBetween } from './domain/ratingPopup';
import { requireAction, requirePermission } from './shared';

const OPERATIONS_DOC = 'settings/operations';

export const saveRatingPopupRules = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'engagement');
  requireAction(actor, 'Support', 'edit');
  const input = (request.data ?? {}) as Record<string, any>;
  const bad = (m: string): never => { throw new HttpsError('invalid-argument', m); };
  if (typeof input.enabled !== 'boolean') bad('Choose on or off for the rating popup.');
  if (!wholeBetween(input.maxShows, MAX_POPUP_SHOWS)) bad(`Times to show: enter a whole number from 1 to ${MAX_POPUP_SHOWS}.`);
  if (!wholeBetween(input.windowHours, MAX_POPUP_WINDOW_HOURS)) bad(`Hours after the trip: enter a whole number from 1 to ${MAX_POPUP_WINDOW_HOURS}.`);
  const next = { enabled: input.enabled as boolean, maxShows: input.maxShows as number, windowHours: input.windowHours as number };
  const ref = db.doc(OPERATIONS_DOC);
  return db.runTransaction(async (tx) => {
    const before = ratingPopupRulesOf((await tx.get(ref)).data());
    if (typeof input.expectedVersion === 'number' && input.expectedVersion !== before.version) {
      throw new HttpsError('failed-precondition', 'The rating popup settings were changed by someone else. Reload and review them before saving.');
    }
    const version = before.version + 1;
    const ratingPopup = { ...next, version, updatedBy: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp() };
    tx.set(ref, { ratingPopup, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    auditInTx(tx, {
      action: 'rating_popup_rules_saved', entity: 'settings', entityId: 'operations.ratingPopup', performedBy: actor.uid, performedByName: actor.name, role: 'admin',
      previous: { enabled: before.enabled, maxShows: before.maxShows, windowHours: before.windowHours }, next,
      reason: 'Rating popup changed',
    });
    return { version };
  });
});
