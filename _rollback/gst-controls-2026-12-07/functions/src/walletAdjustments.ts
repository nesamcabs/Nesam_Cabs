// Office wallet adjustments: a manual credit or debit on a partner's wallet.
//   • Master account only, with a written reason, and a ceiling per entry.
//   • An entry is never edited or deleted: a wrong one is reversed by an opposite entry, once.
//   • Idempotent: the same request id (or reversing the same entry again) writes nothing new.
// A debit is a confirmed due, so a partner it leaves in the negative can pay it like any other due (planDues).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { audit, auditInTx } from './audit';
import type { PartnerType } from './domain/finance';
import { recomputeWallet, walletId } from './ledger';
import { docId } from './marketplace';
import { notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { requestIdOf, requireAdmin, text } from './shared';

export const MAX_ADJUSTMENT_RUPEES = 100000;
const TYPE = 'office_adjustment';

export const officeWalletAdjustment = onCall(async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper) throw new HttpsError('permission-denied', 'Only the Master account can adjust a partner wallet.');
  const input = request.data ?? {};
  const role: PartnerType | null = input.role === 'driver' || input.role === 'vendor' ? input.role : null;
  if (!role) throw new HttpsError('invalid-argument', 'Choose a partner.');
  const partnerId = docId(input.partnerId, 'partner');
  const reason = text(input.reason, 300);
  if (reason.length < 10) throw new HttpsError('invalid-argument', 'Give the reason (at least 10 characters). The partner sees it.');
  const reversesId = input.reversesEntryId ? docId(input.reversesEntryId, 'entry') : '';
  const amount = reversesId ? 0 : input.amount;
  if (!reversesId) {
    if (input.direction !== 'credit' && input.direction !== 'debit') throw new HttpsError('invalid-argument', 'Choose credit or debit.');
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 1 || amount > MAX_ADJUSTMENT_RUPEES || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) {
      throw new HttpsError('invalid-argument', `Enter an amount from ₹1 to ₹${MAX_ADJUSTMENT_RUPEES.toLocaleString('en-IN')}.`);
    }
  }
  const entryId = reversesId ? `adjust_reversal_${reversesId}` : `adjust_${requestIdOf(input.requestId)}`;
  const out = await applyAdjustment(admin, { role, partnerId, reason, reversesId, direction: input.direction, amount, entryId });
  return { ok: true, duplicate: out.duplicate };
});

export interface AdjustmentParams { role: PartnerType; partnerId: string; reason: string; reversesId: string; direction: 'credit' | 'debit'; amount: number | undefined; entryId: string }

/** One wallet entry, written once for its entry id. Shared by the single and the bulk adjustment. */
export async function applyAdjustment(admin: Awaited<ReturnType<typeof requireAdmin>>, p: AdjustmentParams): Promise<{ duplicate: boolean }> {
  const { role, partnerId, reason, reversesId, amount, entryId } = p;
  const input = { direction: p.direction };
  const ref = db.doc(`wallet_ledger/${entryId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [profile, existing, original] = await Promise.all([
      tx.get(db.doc(`${role}s/${partnerId}`)), tx.get(ref), reversesId ? tx.get(db.doc(`wallet_ledger/${reversesId}`)) : Promise.resolve(null),
    ]);
    if (!profile.exists) throw new HttpsError('not-found', 'Partner not found.');
    const p = profile.data()!;
    if (role === 'driver' && p.vendorId) throw new HttpsError('failed-precondition', 'A vendor’s driver has no wallet. Adjust the vendor’s wallet.');
    if (existing.exists) {
      if (existing.data()!.actorId !== partnerId) throw new HttpsError('permission-denied', 'Request already used.');
      return { duplicate: true };
    }
    let direction = input.direction as 'credit' | 'debit';
    let value = amount as number;
    if (reversesId) {
      const o = original?.data();
      if (!original?.exists || !o || o.type !== TYPE || o.actorId !== partnerId || o.actorType !== role) throw new HttpsError('failed-precondition', 'Only an office adjustment of this partner can be reversed.');
      if (o.reversesEntryId) throw new HttpsError('failed-precondition', 'A reversal cannot be reversed. Add a new adjustment.');
      direction = o.direction === 'credit' ? 'debit' : 'credit';
      value = Number(o.netAmount);
    }
    const stamp = FieldValue.serverTimestamp();
    const name = text(p.companyName || p.name, 120);
    tx.create(ref, {
      schema: 2, actorType: role, actorId: partnerId, walletId: walletId(role, partnerId), [`${role}Id`]: partnerId,
      type: TYPE, direction, netAmount: value, grossAmount: value, commissionAmount: 0, status: direction === 'credit' ? 'available' : 'completed',
      bookingId: '', bookingCode: '', payoutRequestId: '', source: 'office', note: reason, reversesEntryId: reversesId, createdBy: admin.uid, createdByName: admin.name, createdAt: stamp,
    });
    auditInTx(tx, {
      action: reversesId ? 'wallet_adjustment_reversed' : 'wallet_adjusted', entity: 'wallet', entityId: walletId(role, partnerId),
      performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: reversesId ? { entryId: reversesId } : null, next: { entryId, direction, amount: value, partner: name }, reason,
    });
    const note: NotifyInput = {
      recipientType: role, recipientId: partnerId, category: 'payments', severity: direction === 'credit' ? 'success' : 'warning', sound: 'general',
      title: direction === 'credit' ? 'Wallet credit from NESAM' : 'Wallet debit from NESAM',
      message: `${inr(value)} ${direction === 'credit' ? 'added to' : 'deducted from'} your wallet: ${reason}`, push: true, sentBy: admin.uid,
    };
    pushes.push({ id: notifyInTx(tx, note), input: note });
    return { duplicate: false };
  });
  await pushAfterCommit(pushes);
  await recomputeWallet(role, partnerId);
  return { duplicate: out.duplicate };
}


export const MAX_BULK_PARTNERS = 100;

/**
 * The same credit or debit for many partners at once (Master account only). Each partner gets their own ordinary
 * office-adjustment entry, so each can be reversed alone. A partner that fails (no wallet, not found) does not stop the rest;
 * running the same request again writes nothing twice.
 */
export const officeBulkWalletAdjustment = onCall({ timeoutSeconds: 300 }, async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper) throw new HttpsError('permission-denied', 'Only the Master account can adjust partner wallets.');
  const input = request.data ?? {};
  const reason = text(input.reason, 300);
  if (reason.length < 10) throw new HttpsError('invalid-argument', 'Give the reason (at least 10 characters). Each partner sees it.');
  if (input.direction !== 'credit' && input.direction !== 'debit') throw new HttpsError('invalid-argument', 'Choose credit or debit.');
  const amount = input.amount;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 1 || amount > MAX_ADJUSTMENT_RUPEES || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) {
    throw new HttpsError('invalid-argument', `Enter an amount from ₹1 to ₹${MAX_ADJUSTMENT_RUPEES.toLocaleString('en-IN')}.`);
  }
  const requestId = requestIdOf(input.requestId);
  const list: unknown[] = Array.isArray(input.partners) ? input.partners : [];
  if (!list.length || list.length > MAX_BULK_PARTNERS) throw new HttpsError('invalid-argument', `Choose from 1 to ${MAX_BULK_PARTNERS} partners.`);
  const seen = new Set<string>();
  const partners: { role: PartnerType; partnerId: string }[] = [];
  for (const p of list) {
    const r = (p ?? {}) as { role?: unknown; partnerId?: unknown };
    if (r.role !== 'driver' && r.role !== 'vendor') throw new HttpsError('invalid-argument', 'Every partner needs a role.');
    const partnerId = docId(r.partnerId, 'partner');
    if (seen.has(`${r.role}_${partnerId}`)) continue;
    seen.add(`${r.role}_${partnerId}`);
    partners.push({ role: r.role, partnerId });
  }
  const done: string[] = [];
  const failed: { role: string; partnerId: string; why: string }[] = [];
  for (const p of partners) {
    try {
      await applyAdjustment(admin, { ...p, reason, reversesId: '', direction: input.direction, amount, entryId: `adjust_${requestId}_${p.role}_${p.partnerId}` });
      done.push(`${p.role}_${p.partnerId}`);
    } catch (e) {
      failed.push({ ...p, why: e instanceof HttpsError ? e.message : 'Not saved.' });
    }
  }
  await audit({
    action: 'wallet_bulk_adjusted', entity: 'wallet', entityId: requestId, performedBy: admin.uid, performedByName: admin.name, role: 'admin',
    next: { direction: input.direction, amount, saved: done.length, failed: failed.length }, reason,
  }).catch(() => undefined);
  return { ok: true, saved: done.length, failed };
});
