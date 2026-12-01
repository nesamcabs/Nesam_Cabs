// Vendor Reliability: loading the records (rules: domain/vendorReliability.ts), the "assign a driver by" record kept on a
// booking, and the admin vendor profile's read.
//
// bookings/{id}.vendorAssignmentDuty.{vendorId} = { openedAt, assignBy, via, assignedAt?, assignedBy?, closedAt?, closedBy? }
// bookings/{id}.vendorAssignmentAt = when the latest such obligation opened (for the 30-day query).
// The record stays on the booking when the assignment is later released, changed or removed.
import { partnerRulesOf } from './domain/partnerRules';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { VendorReliability, assignmentOutcomeOf, completionRecordsOf, reliabilityOf } from './domain/vendorReliability';
import { requireAdmin, text } from './shared';

const DAY_MS = 86400000;
/** An obligation falls due, or is met, at most this long after it opens (Booking Rules allow 72 hours). */
const OPENED_SLACK_DAYS = 10;

/** Booking fields when a vendor takes on a duty it must still give a driver (accept, bid award, office to vendor). */
export function openVendorAssignment(vendorId: string, assignByMs: number, via: 'accept' | 'bid' | 'office', nowMs = Date.now()): Record<string, unknown> {
  return {
    [`vendorAssignmentDuty.${vendorId}`]: { openedAt: Timestamp.fromMillis(nowMs), assignBy: Timestamp.fromMillis(assignByMs), via },
    vendorAssignmentAt: Timestamp.fromMillis(nowMs),
  };
}

const isOpen = (b: DocumentData, vendorId: string) => {
  const r = vendorId ? b.vendorAssignmentDuty?.[vendorId] : null;
  return !!r && !r.assignedAt && !r.closedAt;
};

/** Booking fields when the vendor (or its driver, taking the vendor's own order) names the driver: only the first time counts. */
export function vendorAssignmentMet(b: DocumentData, vendorId: string, by: 'vendor' | 'fleet_driver', nowMs = Date.now()): Record<string, unknown> {
  return isOpen(b, vendorId) ? { [`vendorAssignmentDuty.${vendorId}.assignedAt`]: Timestamp.fromMillis(nowMs), [`vendorAssignmentDuty.${vendorId}.assignedBy`]: by } : {};
}

/** Booking fields when the obligation ends without the vendor naming a driver (office, or the duty was released). */
export function closeVendorAssignment(b: DocumentData, vendorId: string, closedBy: string, nowMs = Date.now()): Record<string, unknown> {
  return isOpen(b, vendorId) ? { [`vendorAssignmentDuty.${vendorId}.closedAt`]: Timestamp.fromMillis(nowMs), [`vendorAssignmentDuty.${vendorId}.closedBy`]: closedBy } : {};
}

/** The reliability of each vendor asked for (a vendor without records gets an empty one). */
export async function loadVendorReliability(vendorIds: readonly string[], nowMs = Date.now()): Promise<Map<string, VendorReliability>> {
  const out = new Map<string, VendorReliability>();
  if (!vendorIds.length) return out;
  const rules = partnerRulesOf((await db.doc('settings/operations').get()).data());
  const limits = { minRecords: rules.reliabilityMinRecords, startScore: rules.reliabilityStartScore };
  const sinceMs = nowMs - rules.reliabilityDays * DAY_MS;
  const since = Timestamp.fromMillis(sinceMs);
  const [completed, failed, cancelled, obligations] = await Promise.all([
    db.collection('bookings').where('status', '==', 'Completed').where('completedAt', '>=', since).limit(10000).get(),
    db.collection('bookings').where('lastFailure.at', '>=', since).limit(5000).get(),
    db.collection('bookings').where('cancellation.at', '>=', since).limit(5000).get(),
    db.collection('bookings').where('vendorAssignmentAt', '>=', Timestamp.fromMillis(sinceMs - OPENED_SLACK_DAYS * DAY_MS)).limit(10000).get(),
  ]);
  const completion = new Map<string, Map<string, boolean>>();
  for (const snap of [...completed.docs, ...failed.docs, ...cancelled.docs]) {
    for (const r of completionRecordsOf(snap.id, snap.data(), sinceMs)) {
      const rows = completion.get(r.vendorId) ?? new Map<string, boolean>();
      rows.set(r.key, r.completed);
      completion.set(r.vendorId, rows);
    }
  }
  const timing = new Map<string, { good: number; total: number }>();
  for (const snap of obligations.docs) {
    const b = snap.data();
    for (const [vendorId, record] of Object.entries((b.vendorAssignmentDuty ?? {}) as Record<string, DocumentData>)) {
      const outcome = assignmentOutcomeOf(record, b, nowMs);
      if (!outcome || outcome.atMs < sinceMs) continue;
      const t = timing.get(vendorId) ?? { good: 0, total: 0 };
      timing.set(vendorId, { good: t.good + (outcome.onTime ? 1 : 0), total: t.total + 1 });
    }
  }
  for (const id of vendorIds) {
    const rows = [...(completion.get(id)?.values() ?? [])];
    out.set(id, reliabilityOf({ good: rows.filter(Boolean).length, total: rows.length }, timing.get(id) ?? { good: 0, total: 0 }, limits));
  }
  return out;
}

/** Admin → Vendors → Vendor Profile → Reliability. */
export const getVendorReliability = onCall({ timeoutSeconds: 60 }, async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper && !admin.permissions.includes('people') && !admin.permissions.includes('operations')) {
    throw new HttpsError('permission-denied', 'Vendor reliability needs people or operations access.');
  }
  const vendorId = text(request.data?.vendorId, 128);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(vendorId)) throw new HttpsError('invalid-argument', 'Invalid vendor.');
  if (!(await db.doc(`vendors/${vendorId}`).get()).exists) throw new HttpsError('not-found', 'Vendor not found.');
  const nowMs = Date.now();
  const reliability = (await loadVendorReliability([vendorId], nowMs)).get(vendorId)!;
  const rules = partnerRulesOf((await db.doc('settings/operations').get()).data());
  return { vendorId, nowMs, windowDays: rules.reliabilityDays, minRecords: rules.reliabilityMinRecords, startScore: rules.reliabilityStartScore, ...reliability };
});
