// The rating penalty (rules in domain/ratingPenalty.ts). When a customer's rating is counted, a priced one is either
// held for the office (Confirm / Waive) or cut from the wallet at once. The state is kept on the rating record
// (`driverRatings/{id}.penalty`): Waiting → Applied or Waived. A vendor answers for its drivers: their charge comes
// from the vendor's wallet, never the driver's.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Timestamp, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { autoTripTypeOf, AUTO_PUBLISH_TRIP_TYPES } from './domain/publishing';
import { MAX_RATING_PENALTY, RATING_PENALTY_FIELDS, isPenaltyAmount, ratingPenaltyFor, ratingPenaltyRulesOf } from './domain/ratingPenalty';
import { recomputeWallet, walletId } from './ledger';
import { notifyAdmins, notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { requireAction, requirePermission, text } from './shared';

const OPERATIONS_DOC = 'settings/operations';

interface Charge { amount: number; party: 'driver' | 'vendor'; partyId: string; partyName: string }
type Pushes = { id: string; input: NotifyInput }[];

/** The penalty record, the wallet debit and the partner's notice. The id is the rating, so a trip is charged once. */
function chargeInTx(tx: Transaction, ratingId: string, r: DocumentData, c: Charge, actor: { uid: string; name: string; role: 'admin' | 'system' }, pushes: Pushes): string {
  const id = `rating_${ratingId}`;
  const stamp = FieldValue.serverTimestamp();
  const code = text(r.tripCode, 60);
  const why = `${r.stars} star rating from the customer${code ? ` on ${code}` : ''}.${text(r.reason, 80) ? ` Customer reason: ${text(r.reason, 80)}.` : ''}`;
  const vendor = c.party === 'vendor';
  tx.create(db.doc(`penalties/${id}`), {
    id, entityType: vendor ? 'Vendor' : 'Driver', entityId: c.partyId, entityName: c.partyName,
    driverId: vendor ? '' : c.partyId, vendorId: vendor ? c.partyId : '',
    // The fleet driver on the duty may read the vendor's charge on their Penalties page.
    dutyDriverId: vendor ? text(r.driverId, 128) : '',
    category: 'Low customer rating', reason: why, description: why, notes: '',
    amount: c.amount, customerCompensation: 0, bookingDocumentId: text(r.bookingId, 128), bookingCode: code,
    incidentDate: new Date(Date.now() + 19800000).toISOString().slice(0, 10),
    incidentId: id, failure: 'low_rating', ratingId, auto: actor.role === 'system', liableParty: { type: c.party, id: c.partyId, name: c.partyName }, appliedAt: stamp,
    status: 'Deducted', requiresAcknowledgement: false, acknowledged: false,
    issuedBy: actor.uid, issuedByName: actor.name, issuedAt: stamp, createdBy: actor.uid, createdAt: stamp, updatedAt: stamp,
    deductedAt: stamp, deductedBy: actor.uid, ledgerEntryId: `penalty_${id}`,
    history: [{ status: 'Deducted', by: actor.uid, byName: actor.name, at: Timestamp.now(), note: actor.role === 'system' ? 'Cut automatically' : 'Confirmed by the office' }],
  });
  tx.set(db.doc(`wallet_ledger/penalty_${id}`), {
    schema: 2, actorType: c.party, actorId: c.partyId, walletId: walletId(c.party, c.partyId), [vendor ? 'vendorId' : 'driverId']: c.partyId,
    type: 'penalty_deduction', direction: 'debit', netAmount: c.amount, grossAmount: c.amount, commissionAmount: 0, status: 'completed',
    bookingId: text(r.bookingId, 128), bookingCode: code, payoutRequestId: '', penaltyId: id, source: 'penalty', createdAt: stamp, finalizedAt: stamp,
  });
  auditInTx(tx, { action: 'penalty_issued', entity: 'penalty', entityId: id, performedBy: actor.uid, performedByName: actor.name, role: actor.role, bookingId: text(r.bookingId, 128) || undefined, next: { party: c.party, partyId: c.partyId, amount: c.amount, stars: r.stars, ratingId }, reason: why });
  const n: NotifyInput = {
    recipientType: c.party, recipientId: c.partyId, category: 'penalties', severity: 'critical', sound: 'general', event: 'penalty',
    title: `Penalty of ${inr(c.amount)} for a low rating`, message: why, bookingId: text(r.bookingId, 128) || undefined, bookingCode: code,
    cta: { label: 'View penalty', page: 'penalties' }, push: true, sentBy: actor.uid,
  };
  pushes.push({ id: notifyInTx(tx, n), input: n });
  return id;
}

/** Called once, when a rating is first counted. */
export async function applyRatingPenalty(ratingId: string): Promise<void> {
  const ref = db.doc(`driverRatings/${ratingId}`);
  const pushes: Pushes = [];
  const done = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, ops] = await Promise.all([tx.get(ref), tx.get(db.doc(OPERATIONS_DOC))]);
    const r = snap.data();
    if (!r || r.penalty || !r.driverId) return null;
    const rules = ratingPenaltyRulesOf(ops.data());
    const service = AUTO_PUBLISH_TRIP_TYPES.find((t) => t === r.tripType) ?? autoTripTypeOf({ service: r.serviceName });
    const amount = ratingPenaltyFor(rules, service, Number(r.stars));
    if (!amount) return null;
    const driver = (await tx.get(db.doc(`drivers/${r.driverId}`))).data();
    if (!driver) return null;
    const vendorId = text(r.vendorId, 128) || text(driver.vendorId, 128);
    const vendor = vendorId ? (await tx.get(db.doc(`vendors/${vendorId}`))).data() : null;
    if (vendorId && !vendor) return null;
    const charge: Charge = {
      amount, party: vendorId ? 'vendor' : 'driver', partyId: vendorId || String(r.driverId),
      partyName: text(vendor ? vendor.companyName || vendor.name : driver.name, 120),
    };
    const auto = rules.mode === 'auto';
    const penaltyId = auto ? chargeInTx(tx, ratingId, r, charge, { uid: 'system', name: 'Rating penalty', role: 'system' }, pushes) : '';
    tx.update(ref, { penalty: { ...charge, service, status: auto ? 'Applied' : 'Waiting', penaltyId, at: Timestamp.now() } });
    return { auto, charge, driverName: text(r.driverName, 80), stars: Number(r.stars) };
  });
  if (!done) return;
  await pushAfterCommit(pushes);
  if (done.auto) await recomputeWallet(done.charge.party, done.charge.partyId);
  else {
    await notifyAdmins({
      category: 'penalties', severity: 'warning', title: 'Rating penalty waiting',
      message: `${inr(done.charge.amount)} · ${done.stars} star for ${done.driverName || 'a driver'}. Confirm or waive it in Driver Ratings.`,
      dedupeKey: `rating-penalty:${ratingId}`, push: true,
    });
  }
}

export const decideRatingPenalty = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'compliance');
  requireAction(admin, 'Penalties', 'create');
  const ratingId = text(request.data?.ratingId, 128);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(ratingId)) throw new HttpsError('invalid-argument', 'Invalid rating.');
  const decision = request.data?.decision;
  if (decision !== 'confirm' && decision !== 'waive') throw new HttpsError('invalid-argument', 'Choose confirm or waive.');
  const ref = db.doc(`driverRatings/${ratingId}`);
  const pushes: Pushes = [];
  const charged = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const r = (await tx.get(ref)).data();
    const p = r?.penalty;
    if (!r || !p) throw new HttpsError('not-found', 'There is no penalty on this rating.');
    if (p.status !== 'Waiting') throw new HttpsError('failed-precondition', `This penalty is already ${String(p.status).toLowerCase()}.`);
    const charge: Charge = { amount: Number(p.amount), party: p.party === 'vendor' ? 'vendor' : 'driver', partyId: String(p.partyId), partyName: text(p.partyName, 120) };
    const penaltyId = decision === 'confirm' ? chargeInTx(tx, ratingId, r, charge, { uid: admin.uid, name: admin.name, role: 'admin' }, pushes) : '';
    tx.update(ref, { penalty: { ...p, status: decision === 'confirm' ? 'Applied' : 'Waived', penaltyId, decidedBy: admin.uid, decidedByName: admin.name, decidedAt: Timestamp.now() } });
    if (decision === 'waive') {
      auditInTx(tx, { action: 'rating_penalty_waived', entity: 'driver_rating', entityId: ratingId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId: text(r.bookingId, 128) || undefined, previous: { status: 'Waiting', amount: charge.amount }, next: { status: 'Waived' }, reason: 'Waived by the office' });
    }
    return decision === 'confirm' ? charge : null;
  });
  await pushAfterCommit(pushes);
  if (charged) await recomputeWallet(charged.party, charged.partyId);
  return { ok: true };
});

export const saveRatingPenaltyRules = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'compliance');
  requireAction(actor, 'Penalties', 'create');
  const input = (request.data ?? {}) as Record<string, any>;
  const bad = (m: string): never => { throw new HttpsError('invalid-argument', m); };
  if (input.mode !== 'office' && input.mode !== 'auto') bad('Choose Office confirms or Auto cut.');
  const services: Record<string, unknown> = {};
  for (const type of AUTO_PUBLISH_TRIP_TYPES) {
    const s = input.services?.[type];
    if (typeof s?.on !== 'boolean') bad('Choose on or off for every service.');
    if (!RATING_PENALTY_FIELDS.every((f) => isPenaltyAmount(s[f]))) bad(`Enter whole rupees from 0 to ${MAX_RATING_PENALTY.toLocaleString('en-IN')}.`);
    services[type] = { on: s.on, one: s.one, two: s.two, three: s.three };
  }
  const ref = db.doc(OPERATIONS_DOC);
  return db.runTransaction(async (tx) => {
    const before = ratingPenaltyRulesOf((await tx.get(ref)).data());
    if (typeof input.expectedVersion === 'number' && input.expectedVersion !== before.version) {
      throw new HttpsError('failed-precondition', 'The rating penalty was changed by someone else. Reload and review it before saving.');
    }
    const version = before.version + 1;
    const ratingPenalty = { mode: input.mode, services, version, updatedBy: actor.uid, updatedByName: actor.name, updatedAt: FieldValue.serverTimestamp() };
    // Both maps are always written whole (all six services), so a merge cannot leave an old value behind.
    tx.set(ref, { ratingPenalty, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    auditInTx(tx, {
      action: 'rating_penalty_rules_saved', entity: 'settings', entityId: 'operations.ratingPenalty', performedBy: actor.uid, performedByName: actor.name, role: 'admin',
      previous: { mode: before.mode, services: before.services }, next: { mode: input.mode, services }, reason: 'Rating penalty changed',
    });
    return { version };
  });
});
