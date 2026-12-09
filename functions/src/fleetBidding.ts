// A Nesam partner's switch for their own drivers' bidding (vendors/{uid}.fleetBidding). Off until the partner switches it
// on and accepts that every bid their drivers place binds them: an awarded bid is their duty, paid at the driver's amount,
// with its responsibility and penalties theirs. Written only here; the partner and their drivers may read it
// (firestore.rules: the vendor and drivers attached to it).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { approved, text } from './shared';
import { cardShown, type VendorCardSettings } from './domain/vendorCardVisibility';
import { CARD_HIDDEN } from './fleetDuties';

export const FLEET_BIDDING_OFF = 'Your Nesam partner has not switched on driver bidding. You can still accept a duty at its payout.';

export const fleetBiddingOn = (vendor: { fleetBidding?: unknown } | null | undefined): boolean => vendor?.fleetBidding === true;

/** On for this partner's drivers: they switched it on and the office has not hidden the switch from them (settings/vendor_card_visibility). */
export const fleetBiddingAllowed = (vendor: { fleetBidding?: unknown } | null | undefined, shown: VendorCardSettings | null | undefined, vendorId: string): boolean =>
  fleetBiddingOn(vendor) && cardShown(shown, vendorId, 'bidding');

export const setFleetBidding = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const enabled = request.data?.enabled;
  if (typeof enabled !== 'boolean') throw new HttpsError('invalid-argument', 'Choose on or off.');
  if (enabled && request.data?.acceptResponsibility !== true) throw new HttpsError('invalid-argument', 'Accept the responsibility for your drivers’ bids to switch this on.', { code: 'consent-required' });
  const ref = db.doc(`vendors/${uid}`);
  return db.runTransaction(async (tx) => {
    const vendor = (await tx.get(ref)).data();
    const shown = (await tx.get(db.doc('settings/vendor_card_visibility'))).data();
    if (!vendor || !approved(vendor.status)) throw new HttpsError('permission-denied', 'Only an approved Nesam partner can change this.');
    if (!cardShown(shown, uid, 'bidding')) throw new HttpsError('permission-denied', CARD_HIDDEN, { code: 'card-hidden' });
    const before = fleetBiddingOn(vendor);
    if (before === enabled) return { ok: true, enabled };
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, { fleetBidding: enabled, fleetBiddingAt: stamp, ...(enabled ? { fleetBiddingAcceptedAt: stamp } : {}), updatedAt: stamp });
    const name = text(vendor.companyName || vendor.name);
    auditInTx(tx, { action: 'fleet_bidding_changed', entity: 'vendor', entityId: uid, performedBy: uid, performedByName: name, role: 'vendor', previous: { fleetBidding: before }, next: { fleetBidding: enabled, responsibilityAccepted: enabled } });
    return { ok: true, enabled };
  });
});
