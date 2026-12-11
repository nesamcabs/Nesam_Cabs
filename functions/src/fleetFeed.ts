// DVF-07 (11 Dec 2026): a vendor's (fleet) driver never receives the partner's commercial terms.
//
// The Driver app hides payouts from a fleet driver on screen, but the records themselves (the trip, the open duties, the
// priority offers and the driver's own bids) carry what NESAM pays the vendor, the commission and the margin, and a signed-in
// fleet driver could read them with the Firebase SDK. With settings/security.fleetRedaction on, the rules refuse those reads
// for a fleet driver and the app asks this function instead, which sends the same records with every money field taken out.
// Owner drivers are not affected: their payout is their own.
//
// Dates are sent as { __ts: milliseconds } so the app can turn them back into Firestore Timestamps for its usual mappers.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { text } from './shared';

/** Keys never sent to a fleet driver, at any depth. */
const REDACT = /payout|commission|margin/i;
const REDACT_KEYS = new Set(['finance', 'partner', 'partnerCommitment', 'escalation', 'ceiling', 'startOffer', 'lastCounterRate', 'privatePricing', 'pricingPrivate']);

export function redactForFleet(v: unknown, depth = 0): unknown {
  if (depth > 12) return null;
  if (v instanceof Timestamp) return { __ts: v.toMillis() };
  if (v instanceof Date) return { __ts: v.getTime() };
  if (Array.isArray(v)) return v.map((x) => redactForFleet(x, depth + 1));
  if (v && typeof v === 'object') {
    // Firestore values without a plain shape (GeoPoint, DocumentReference …) are sent as their plain fields.
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (REDACT.test(k) || REDACT_KEYS.has(k)) continue;
      out[k] = redactForFleet(x, depth + 1);
    }
    return out;
  }
  return v;
}

const rows = (docs: { id: string; data(): DocumentData }[]) => docs.map((d) => ({ id: d.id, data: redactForFleet(d.data()) }));

/** The parts a fleet driver's app reads. `history` adds closed trips (asked for now and then, not every refresh). */
export const getFleetDriverFeed = onCall({ timeoutSeconds: 30 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const me = (await db.doc(`drivers/${uid}`).get()).data();
  if (!me) throw new HttpsError('permission-denied', 'Only a driver can read this.');
  const vendorId = text(me.vendorId, 128);
  if (!vendorId) throw new HttpsError('failed-precondition', 'This is for a Nesam partner’s driver. Your trips load as before.', { code: 'not-fleet' });
  const wanted = new Set(Array.isArray(request.data?.parts) ? (request.data.parts as unknown[]).map(String) : ['trips', 'offers', 'dispatch', 'bids']);
  const history = request.data?.history === true;
  const [active, closed, offers, dispatch, bids] = await Promise.all([
    wanted.has('trips') ? db.collection('bookings').where('assignedDriverId', '==', uid).where('status', 'in', ['Confirmed', 'Assigned', 'Ongoing']).limit(100).get() : null,
    wanted.has('trips') && history ? db.collection('bookings').where('assignedDriverId', '==', uid).where('status', 'in', ['Completed', 'Cancelled', 'Rejected']).limit(300).get() : null,
    // Exactly what the rules let a vendor driver list: open duties for Drivers or All partners.
    wanted.has('offers') ? db.collection('marketplace_trips').where('status', 'in', ['Open', 'Bidding']).where('audience', 'in', ['all', 'drivers']).limit(300).get() : null,
    wanted.has('dispatch') ? db.collection('dispatch_offers').where('driverId', '==', uid).orderBy('updatedAt', 'desc').limit(30).get() : null,
    wanted.has('bids') ? db.collectionGroup('bids').where('driverId', '==', uid).limit(100).get() : null,
  ]);
  return {
    serverTime: Date.now(),
    ...(active ? { trips: rows([...active.docs, ...(closed?.docs ?? [])]), history } : {}),
    ...(offers ? { offers: rows(offers.docs) } : {}),
    ...(dispatch ? { dispatch: rows(dispatch.docs) } : {}),
    ...(bids ? { bids: bids.docs.map((d) => ({ id: d.id, tripId: d.ref.parent.parent?.id ?? '', data: redactForFleet(d.data()) })) } : {}),
  };
});
