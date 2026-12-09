// A Nesam partner's switch for whether their own drivers are shown NESAM duties (vendors/{uid}.fleetDuties). On until the
// partner switches it off: then their drivers are not shown, rung or told about a new duty, and cannot accept, bid on or
// request one. A trip already assigned to a driver is not touched, and the partner may still assign trips themselves.
// Written only here; the partner and their drivers may read it (firestore.rules: the vendor and drivers attached to it).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { approved, text } from './shared';
import { cardShown } from './domain/vendorCardVisibility';

export const CARD_HIDDEN = 'The office has not opened this switch for your account.';

export const FLEET_DUTIES_OFF = 'Your Nesam partner has switched off duties for their drivers.';

export const fleetDutiesOn = (vendor: { fleetDuties?: unknown } | null | undefined): boolean => vendor?.fleetDuties !== false;

export const setFleetDuties = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const enabled = request.data?.enabled;
  if (typeof enabled !== 'boolean') throw new HttpsError('invalid-argument', 'Choose on or off.');
  const ref = db.doc(`vendors/${uid}`);
  return db.runTransaction(async (tx) => {
    const vendor = (await tx.get(ref)).data();
    const shown = (await tx.get(db.doc('settings/vendor_card_visibility'))).data();
    if (!vendor || !approved(vendor.status)) throw new HttpsError('permission-denied', 'Only an approved Nesam partner can change this.');
    if (!cardShown(shown, uid, 'duties')) throw new HttpsError('permission-denied', CARD_HIDDEN, { code: 'card-hidden' });
    const before = fleetDutiesOn(vendor);
    if (before === enabled) return { ok: true, enabled };
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, { fleetDuties: enabled, fleetDutiesAt: stamp, updatedAt: stamp });
    const name = text(vendor.companyName || vendor.name);
    auditInTx(tx, { action: 'fleet_duties_changed', entity: 'vendor', entityId: uid, performedBy: uid, performedByName: name, role: 'vendor', previous: { fleetDuties: before }, next: { fleetDuties: enabled } });
    return { ok: true, enabled };
  });
});
