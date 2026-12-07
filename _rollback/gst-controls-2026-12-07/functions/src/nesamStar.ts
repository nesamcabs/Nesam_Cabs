// NESAM Star: loading the records, answering the apps, and the office's monitor and settings (rules:
// domain/nesamStar.ts and domain/nesamStarSettings.ts). Stars are worked out when asked; none is stored, and none
// changes who is offered a duty. One partner and the whole board go through the same calculation, so they always agree.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, QueryDocumentSnapshot, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { bookingRulesOf, BookingRules, reportingMsOf } from './domain/bookingRules';
import { assignmentOutcomeOf, completionRecordsOf } from './domain/vendorReliability';
import { NesamStar, StarKind, arrivedOnTime, driverCompletionRecordsOf, nesamStarOf, withoutGraceCancellations } from './domain/nesamStar';
import { NesamStarSettings, starSettingsOf, validateStarSettings } from './domain/nesamStarSettings';
import { EXTRA_MONEY_COMPLAINTS } from './extraMoney';
import { requireAction, requireAdmin, requirePermission, text } from './shared';

const DAY_MS = 86400000;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
export const STAR_SETTINGS_PATH = 'settings/nesamStar';

const loadStarSettings = async () => starSettingsOf((await db.doc(STAR_SETTINGS_PATH).get()).data());

/** What one partner's star is made from. Lists may hold other partners' rows too: each is checked against `id`. */
interface Records {
  bookings: Map<string, DocumentData>;
  /** Cancellation requests approved inside the grace time, as `${partyId}|${bookingId}`. */
  grace: Set<string>;
  ratings: DocumentData[];
  /** Bookings that carry a "assign a driver by" obligation of this partner. */
  obligations: DocumentData[];
  approvedVehicles: number;
  complaints: DocumentData[];
}

export type PartnerStar = NesamStar & { extraMoney: number };

function starFrom(kind: StarKind, id: string, r: Records, s: NesamStarSettings, rules: BookingRules | null, nowMs: number): PartnerStar {
  const sinceMs = nowMs - s.workDays * DAY_MS;
  const ratingSinceMs = nowMs - s.ratingDays * DAY_MS;
  const graceIds = new Set([...r.grace].filter((k) => k.startsWith(`${id}|`)).map((k) => k.slice(id.length + 1)));

  const completion = new Map<string, boolean>();
  for (const [bookingId, raw] of r.bookings) {
    const b = withoutGraceCancellations(bookingId, raw, id, graceIds);
    const rows = kind === 'driver'
      ? driverCompletionRecordsOf(bookingId, b, id, sinceMs)
      : completionRecordsOf(bookingId, b, sinceMs).filter((x) => x.vendorId === id);
    for (const x of rows) completion.set(x.key, x.completed);
  }
  const completedIds = [...completion.keys()].filter((k) => k.startsWith('done_')).map((k) => k.slice(5));

  const rating = { sum: 0, count: 0 };
  for (const x of r.ratings) {
    const at = x.createdAt?.toMillis?.() ?? null;
    if ((kind === 'driver' ? x.driverId : x.vendorId) !== id) continue;
    if (at === null || at < ratingSinceMs || x.excludedFromScore === true || !Number.isInteger(x.stars) || x.stars < 1 || x.stars > 5) continue;
    rating.sum += x.stars;
    rating.count += 1;
  }

  const onTime = { good: 0, total: 0 };
  if (kind === 'driver') {
    for (const bookingId of completedIds) {
      const b = r.bookings.get(bookingId)!;
      const ok = rules ? arrivedOnTime(b, reportingMsOf(b, rules)) : null;
      if (ok === null) continue;
      onTime.total += 1;
      if (ok) onTime.good += 1;
    }
  } else {
    for (const b of r.obligations) {
      const outcome = assignmentOutcomeOf(b.vendorAssignmentDuty?.[id], b, nowMs);
      if (!outcome || outcome.atMs < sinceMs) continue;
      onTime.total += 1;
      if (outcome.onTime) onTime.good += 1;
    }
  }

  const rows = [...completion.values()];
  const star = nesamStarOf(kind, {
    rating, onTime,
    completion: { good: rows.filter(Boolean).length, total: rows.length },
    activity: { done: completedIds.length, target: s.dutyTarget * (kind === 'vendor' ? Math.max(1, r.approvedVehicles) : 1) },
  }, s);
  const field = kind === 'driver' ? 'driverId' : 'vendorId';
  const extraMoney = r.complaints.filter((c) => c[field] === id && c.status !== 'Dismissed' && (c.createdAt?.toMillis?.() ?? 0) >= ratingSinceMs).length;
  return { ...star, extraMoney };
}

const graceOf = (docs: QueryDocumentSnapshot[]) => new Set(docs.map((x) => x.data()).filter((x) => x.status === 'Approved' && x.rule === 'grace').map((x) => `${x.partyId}|${x.bookingId}`));
const operationsRules = async () => bookingRulesOf((await db.doc('settings/operations').get()).data());
/** An obligation falls due at most a few days after it opens. */
const obligationsSince = (sinceMs: number) => db.collection('bookings').where('vendorAssignmentAt', '>=', Timestamp.fromMillis(sinceMs - 10 * DAY_MS)).limit(10000).get();

export async function loadNesamStar(kind: StarKind, id: string, s: NesamStarSettings, nowMs = Date.now()): Promise<PartnerStar> {
  const since = Timestamp.fromMillis(nowMs - s.workDays * DAY_MS);
  const field = kind === 'driver' ? 'assignedDriverId' : 'assignedVendorId';
  const party = kind === 'driver' ? 'driverId' : 'vendorId';
  const [done, failed, cancelled, requests, ratings, complaints, rules, obligations, vehicles] = await Promise.all([
    db.collection('bookings').where(field, '==', id).where('status', '==', 'Completed').limit(2000).get(),
    db.collection('bookings').where('lastFailure.at', '>=', since).limit(5000).get(),
    db.collection('bookings').where('cancellation.at', '>=', since).limit(5000).get(),
    db.collection('partner_requests').where('partyId', '==', id).where('type', '==', 'cancellation').limit(500).get(),
    db.collection('driverRatings').where(party, '==', id).limit(2000).get(),
    db.collection(EXTRA_MONEY_COMPLAINTS).where(party, '==', id).limit(500).get(),
    kind === 'driver' ? operationsRules() : null,
    kind === 'vendor' ? obligationsSince(since.toMillis()) : null,
    kind === 'vendor' ? db.collection('vehicles').where('vendorId', '==', id).limit(500).get() : null,
  ]);
  const bookings = new Map<string, DocumentData>();
  for (const x of [...done.docs, ...failed.docs, ...cancelled.docs]) bookings.set(x.id, x.data());
  return starFrom(kind, id, {
    bookings, grace: graceOf(requests.docs), ratings: ratings.docs.map((x) => x.data()),
    obligations: obligations?.docs.map((x) => x.data()) ?? [],
    approvedVehicles: vehicles?.docs.filter((v) => v.data().docStatus === 'Approved').length ?? 0,
    complaints: complaints.docs.map((x) => x.data()),
  }, s, rules, nowMs);
}

/**
 * A driver reads their own star; a partner their own or one of their Fleet Drivers'; the office (people or operations
 * access) anyone's. `driverId` / `vendorId` say whose; with neither it is the caller's. While the office has stars
 * hidden from the apps, drivers and partners get `{ off: true }`.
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
  let office = false;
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
      office = true;
    }
    if (!target.exists) throw new HttpsError('not-found', 'Account not found.');
  }
  const s = await loadStarSettings();
  if (!office && !s.showInApps) return { off: true };
  const star = await loadNesamStar(kind, id, s);
  return office || s.complaints.showOnCard ? star : { ...star, extraMoney: 0 };
});

// ── Office: Driver ratings → NESAM Star ───────────────────────────────────

/** Every approved driver and partner with their star, from one pass over the records. */
export const getNesamStarBoard = onCall({ timeoutSeconds: 120 }, async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper && !admin.permissions.includes('people') && !admin.permissions.includes('operations') && !admin.permissions.includes('engagement')) {
    throw new HttpsError('permission-denied', 'The star board needs people, operations or engagement access.');
  }
  const s = await loadStarSettings();
  const nowMs = Date.now();
  const since = Timestamp.fromMillis(nowMs - s.workDays * DAY_MS);
  const ratingSince = Timestamp.fromMillis(nowMs - s.ratingDays * DAY_MS);
  const [drivers, vendors, done, failed, cancelled, requests, ratings, complaints, rules, obligations, vehicles] = await Promise.all([
    db.collection('drivers').where('status', '==', 'Approved').limit(1000).get(),
    db.collection('vendors').where('status', 'in', ['APPROVED', 'Approved', 'Active']).limit(500).get(),
    // By time only (no composite index needed); the rules below count a completion only on a Completed booking.
    db.collection('bookings').where('completedAt', '>=', since).limit(10000).get(),
    db.collection('bookings').where('lastFailure.at', '>=', since).limit(5000).get(),
    db.collection('bookings').where('cancellation.at', '>=', since).limit(5000).get(),
    db.collection('partner_requests').where('type', '==', 'cancellation').limit(5000).get(),
    db.collection('driverRatings').where('createdAt', '>=', ratingSince).limit(10000).get(),
    db.collection(EXTRA_MONEY_COMPLAINTS).where('createdAt', '>=', ratingSince).limit(2000).get(),
    operationsRules(),
    obligationsSince(since.toMillis()),
    db.collection('vehicles').where('docStatus', '==', 'Approved').limit(5000).get(),
  ]);

  // Each partner's own rows, so a large fleet is not read through once per partner.
  const rowsBy = <T>(into: Map<string, T[]>, key: unknown, row: T) => { const k = text(key, 128); if (k) into.set(k, [...(into.get(k) ?? []), row]); };
  const bookings = new Map<string, DocumentData>();
  for (const x of [...done.docs, ...failed.docs, ...cancelled.docs]) bookings.set(x.id, x.data());
  const bookingsOf = new Map<string, [string, DocumentData][]>();
  for (const [bookingId, b] of bookings) {
    const ids = new Set<string>([b.assignedDriverId, b.assignedVendorId, ...(Array.isArray(b.failures) ? b.failures.flatMap((f: DocumentData) => [f?.partyId, f?.driverId]) : [])].filter((v): v is string => typeof v === 'string' && !!v));
    for (const id of ids) rowsBy(bookingsOf, id, [bookingId, b] as [string, DocumentData]);
  }
  const ratingsOf = new Map<string, DocumentData[]>();
  for (const x of ratings.docs) { const r = x.data(); rowsBy(ratingsOf, r.driverId, r); if (r.vendorId !== r.driverId) rowsBy(ratingsOf, r.vendorId, r); }
  const complaintsOf = new Map<string, DocumentData[]>();
  for (const x of complaints.docs) { const c = x.data(); rowsBy(complaintsOf, c.driverId, c); if (c.vendorId !== c.driverId) rowsBy(complaintsOf, c.vendorId, c); }
  const obligationsOf = new Map<string, DocumentData[]>();
  for (const x of obligations.docs) { const b = x.data(); for (const vendorId of Object.keys(b.vendorAssignmentDuty ?? {})) rowsBy(obligationsOf, vendorId, b); }
  const vehiclesOf = new Map<string, number>();
  for (const x of vehicles.docs) { const v = text(x.data().vendorId, 128); if (v) vehiclesOf.set(v, (vehiclesOf.get(v) ?? 0) + 1); }
  const grace = graceOf(requests.docs);

  const rowOf = (kind: StarKind, id: string, d: DocumentData) => {
    const star = starFrom(kind, id, {
      bookings: new Map(bookingsOf.get(id) ?? []), grace, ratings: ratingsOf.get(id) ?? [], obligations: obligationsOf.get(id) ?? [],
      approvedVehicles: vehiclesOf.get(id) ?? 0, complaints: complaintsOf.get(id) ?? [],
    }, s, rules, nowMs);
    return {
      id, role: kind === 'vendor' ? 'partner' as const : text(d.vendorId) ? 'fleet' as const : 'driver' as const,
      name: text(kind === 'vendor' ? d.companyName || d.name : d.name, 80), phone: text(d.phone, 20), vendorName: kind === 'driver' ? text(d.vendorName, 80) : '',
      stars: star.stars, level: star.level, isNew: star.isNew, outcomes: star.outcomes, extraMoney: star.extraMoney, measures: star.measures,
    };
  };
  return {
    nowMs, workDays: s.workDays, ratingDays: s.ratingDays, minRecords: s.minRecords,
    rows: [...drivers.docs.map((x) => rowOf('driver', x.id, x.data())), ...vendors.docs.map((x) => rowOf('vendor', x.id, x.data()))],
  };
});

export const getNesamStarSettings = onCall(async (request) => {
  const admin = await requireAdmin(request.auth);
  const s = await loadStarSettings();
  return { settings: s, canSave: admin.isSuper || admin.permissions.includes('engagement') };
});

export const saveNesamStarSettings = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'engagement');
  requireAction(actor, 'Support', 'edit');
  const v = validateStarSettings(request.data?.settings);
  if (!v.ok) throw new HttpsError('invalid-argument', v.error);
  const ref = db.doc(STAR_SETTINGS_PATH);
  return db.runTransaction(async (tx) => {
    const before = starSettingsOf((await tx.get(ref)).data());
    if (typeof request.data?.expectedVersion === 'number' && request.data.expectedVersion !== before.version) {
      throw new HttpsError('failed-precondition', 'These settings were changed by someone else. Reload and review them before saving.');
    }
    const next = { ...v.value, version: before.version + 1 };
    tx.set(ref, { ...next, updatedBy: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp() });
    auditInTx(tx, { action: 'nesam_star_settings_saved', entity: 'settings', entityId: 'nesamStar', performedBy: actor.uid, performedByName: actor.name, role: 'admin', previous: before, next });
    return { version: next.version };
  });
});
