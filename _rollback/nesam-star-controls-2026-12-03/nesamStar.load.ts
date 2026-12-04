// NESAM Star: loading one partner's records and answering the apps (rules: domain/nesamStar.ts). Worked out when asked;
// nothing is stored, and it does not change who is offered a duty.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { bookingRulesOf, reportingMsOf } from './domain/bookingRules';
import { assignmentOutcomeOf, completionRecordsOf } from './domain/vendorReliability';
import {
  NesamStar, STAR_DUTY_TARGET, STAR_RATING_DAYS, STAR_WORK_DAYS, StarKind,
  arrivedOnTime, driverCompletionRecordsOf, nesamStarOf, withoutGraceCancellations,
} from './domain/nesamStar';
import { extraMoneyCount } from './extraMoney';
import { requireAdmin, text } from './shared';

const DAY_MS = 86400000;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

/** The star, with the extra money complaints of the last 90 days (shown beside it; they do not change the number). */
export async function loadNesamStar(kind: StarKind, id: string, nowMs = Date.now()): Promise<NesamStar & { extraMoney: number }> {
  const sinceMs = nowMs - STAR_WORK_DAYS * DAY_MS;
  const since = Timestamp.fromMillis(sinceMs);
  const ratingSinceMs = nowMs - STAR_RATING_DAYS * DAY_MS;
  const field = kind === 'driver' ? 'assignedDriverId' : 'assignedVendorId';
  const [done, failed, cancelled, requests, ratings] = await Promise.all([
    db.collection('bookings').where(field, '==', id).where('status', '==', 'Completed').limit(2000).get(),
    db.collection('bookings').where('lastFailure.at', '>=', since).limit(5000).get(),
    db.collection('bookings').where('cancellation.at', '>=', since).limit(5000).get(),
    db.collection('partner_requests').where('partyId', '==', id).where('type', '==', 'cancellation').limit(500).get(),
    db.collection('driverRatings').where(kind === 'driver' ? 'driverId' : 'vendorId', '==', id).limit(2000).get(),
  ]);
  const grace = new Set(requests.docs.map((x) => x.data()).filter((r) => r.status === 'Approved' && r.rule === 'grace').map((r) => String(r.bookingId)));
  const bookings = new Map<string, DocumentData>();
  for (const snap of [...done.docs, ...failed.docs, ...cancelled.docs]) bookings.set(snap.id, withoutGraceCancellations(snap.id, snap.data(), id, grace));

  const completion = new Map<string, boolean>();
  for (const [bookingId, b] of bookings) {
    const rows = kind === 'driver'
      ? driverCompletionRecordsOf(bookingId, b, id, sinceMs)
      : completionRecordsOf(bookingId, b, sinceMs).filter((r) => r.vendorId === id);
    for (const r of rows) completion.set(r.key, r.completed);
  }
  const completedIds = [...completion.keys()].filter((k) => k.startsWith('done_')).map((k) => k.slice(5));

  const rating = { sum: 0, count: 0 };
  for (const snap of ratings.docs) {
    const r = snap.data();
    const at = r.createdAt?.toMillis?.() ?? null;
    if (at === null || at < ratingSinceMs || r.excludedFromScore === true || !Number.isInteger(r.stars) || r.stars < 1 || r.stars > 5) continue;
    rating.sum += r.stars;
    rating.count += 1;
  }

  const onTime = { good: 0, total: 0 };
  let target = STAR_DUTY_TARGET;
  if (kind === 'driver') {
    const rules = bookingRulesOf((await db.doc('settings/operations').get()).data());
    for (const bookingId of completedIds) {
      const b = bookings.get(bookingId)!;
      const ok = arrivedOnTime(b, reportingMsOf(b, rules));
      if (ok === null) continue;
      onTime.total += 1;
      if (ok) onTime.good += 1;
    }
  } else {
    const [obligations, vehicles] = await Promise.all([
      // An obligation falls due at most a few days after it opens.
      db.collection('bookings').where('vendorAssignmentAt', '>=', Timestamp.fromMillis(sinceMs - 10 * DAY_MS)).limit(10000).get(),
      db.collection('vehicles').where('vendorId', '==', id).limit(500).get(),
    ]);
    for (const snap of obligations.docs) {
      const b = snap.data();
      const outcome = assignmentOutcomeOf(b.vendorAssignmentDuty?.[id], b, nowMs);
      if (!outcome || outcome.atMs < sinceMs) continue;
      onTime.total += 1;
      if (outcome.onTime) onTime.good += 1;
    }
    target = STAR_DUTY_TARGET * Math.max(1, vehicles.docs.filter((v) => v.data().docStatus === 'Approved').length);
  }

  const rows = [...completion.values()];
  const star = nesamStarOf(kind, {
    rating, onTime,
    completion: { good: rows.filter(Boolean).length, total: rows.length },
    activity: { done: completedIds.length, target },
  });
  return { ...star, extraMoney: await extraMoneyCount(kind === 'driver' ? 'driverId' : 'vendorId', id, ratingSinceMs) };
}

/**
 * A driver reads their own star; a partner their own or one of their Fleet Drivers'; the office (people or operations
 * access) anyone's. `driverId` / `vendorId` say whose; with neither it is the caller's.
 */
export const getNesamStar = onCall({ timeoutSeconds: 60 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const driverId = text(request.data?.driverId, 128);
  const vendorId = text(request.data?.vendorId, 128);
  if ((driverId && !ID.test(driverId)) || (vendorId && !ID.test(vendorId))) throw new HttpsError('invalid-argument', 'Invalid account.');

  const [ownDriver, ownVendor] = await Promise.all([db.doc(`drivers/${uid}`).get(), db.doc(`vendors/${uid}`).get()]);
  let kind: StarKind;
  let id: string;
  if (!driverId && !vendorId) {
    if (!ownDriver.exists && !ownVendor.exists) throw new HttpsError('permission-denied', 'Only a driver or partner account has a NESAM Star.');
    kind = ownDriver.exists ? 'driver' : 'vendor';
    id = uid;
  } else {
    kind = driverId ? 'driver' : 'vendor';
    id = driverId || vendorId;
    const target = await db.doc(`${kind === 'driver' ? 'drivers' : 'vendors'}/${id}`).get();
    const mine = id === uid || (kind === 'driver' && ownVendor.exists && target.data()?.vendorId === uid);
    if (!mine) {
      const admin = await requireAdmin(request.auth);
      if (!admin.isSuper && !admin.permissions.includes('people') && !admin.permissions.includes('operations')) {
        throw new HttpsError('permission-denied', 'NESAM Star needs people or operations access.');
      }
    }
    if (!target.exists) throw new HttpsError('not-found', 'Account not found.');
  }
  return loadNesamStar(kind, id);
});
