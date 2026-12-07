// Two things the office does with one partner's security deposit (Admin → Security Deposit).
//   setDepositRequirement  an amount of this partner's own, in place of the common one (0 puts the common one back).
//   moveWalletToDeposit    money the partner put in the working wallet is moved to the deposit, for one who did not know how
//                          to pay the deposit itself. Master account only, as other wallet entries; the wallet gets one
//                          `deposit_transfer` debit and the deposit grows by the same amount, in one transaction.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { PartnerType, walletTotals } from './domain/finance';
import { recomputeWallet, walletId } from './ledger';
import { docId } from './marketplace';
import { notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { setAsideFor } from './dutyPayments';
import { requestIdOf, requireAction, requireAdmin, requirePermission, text } from './shared';

const MAX_DEPOSIT = 1000000;

const partyOfInput = (input: Record<string, unknown>): { role: PartnerType; partnerId: string } => {
  const role = input.partyType === 'vendor' ? 'vendor' : input.partyType === 'driver' ? 'driver' : null;
  if (!role) throw new HttpsError('invalid-argument', 'Choose a vendor or a driver.');
  return { role, partnerId: docId(input.partyId, role) };
};
const ownerOf = (role: PartnerType, partnerId: string) => ({ partyType: role, partyId: partnerId, [role === 'vendor' ? 'vendorId' : 'driverId']: partnerId });

export const setDepositRequirement = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'finance');
  requireAction(admin, 'Accounts', 'approve');
  const input = (request.data ?? {}) as Record<string, unknown>;
  const { role, partnerId } = partyOfInput(input);
  const amount = input.requiredAmount as number;
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > MAX_DEPOSIT) throw new HttpsError('invalid-argument', 'Enter the amount in whole rupees.');
  const ref = db.doc(`partner_deposits/${role}_${partnerId}`);
  await db.runTransaction(async (tx) => {
    const [p, d] = await Promise.all([tx.get(db.doc(`${role}s/${partnerId}`)), tx.get(ref)]);
    if (!p.exists) throw new HttpsError('not-found', 'Partner not found.');
    if (role === 'driver' && p.data()!.vendorId) throw new HttpsError('failed-precondition', 'A fleet driver pays no deposit. Set it for the Nesam partner.');
    const stamp = FieldValue.serverTimestamp();
    tx.set(ref, {
      ...ownerOf(role, partnerId),
      ...(d.exists ? {} : { amount: 0, status: 'Not paid', reference: '' }),
      requiredAmount: amount || FieldValue.delete(), updatedAt: stamp, updatedBy: admin.uid,
    }, { merge: true });
    auditInTx(tx, { action: 'security_deposit_requirement_set', entity: 'partner_deposit', entityId: ref.id, performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: { requiredAmount: d.data()?.requiredAmount ?? 0 }, next: { requiredAmount: amount } });
  });
  return { ok: true };
});

export const moveWalletToDeposit = onCall(async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper) throw new HttpsError('permission-denied', 'Only the Master account can move wallet money to a deposit.');
  const input = (request.data ?? {}) as Record<string, unknown>;
  const { role, partnerId } = partyOfInput(input);
  const amount = input.amount as number;
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_DEPOSIT) throw new HttpsError('invalid-argument', 'Enter the amount in whole rupees.');
  const entryId = `deposit_move_${requestIdOf(input.requestId)}`;
  const entryRef = db.doc(`wallet_ledger/${entryId}`);
  const depRef = db.doc(`partner_deposits/${role}_${partnerId}`);
  // Shared with withdrawal requests, so the same money cannot leave both ways at once.
  const lock = db.doc(`payout_locks/${role}_${partnerId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [profile, existing, d, entries] = await Promise.all([
      tx.get(db.doc(`${role}s/${partnerId}`)), tx.get(entryRef), tx.get(depRef),
      tx.get(db.collection('wallet_ledger').where('walletId', '==', walletId(role, partnerId))), tx.get(lock),
    ]);
    if (!profile.exists) throw new HttpsError('not-found', 'Partner not found.');
    if (role === 'driver' && profile.data()!.vendorId) throw new HttpsError('failed-precondition', 'A fleet driver has no wallet or deposit.');
    if (existing.exists) {
      if (existing.data()!.actorId !== partnerId) throw new HttpsError('permission-denied', 'Request already used.');
      return { duplicate: true };
    }
    const status = d.exists ? String(d.data()!.status) : 'Not paid';
    if (!['Not paid', 'Active'].includes(status)) throw new HttpsError('failed-precondition', `This deposit is "${status}", so money cannot be added to it.`);
    const kept = await setAsideFor(tx, walletId(role, partnerId), '', false);
    const free = Math.max(0, Math.floor(walletTotals(entries.docs.map((x) => x.data())).available - kept));
    if (amount > free) throw new HttpsError('failed-precondition', `Only ${inr(free)} is free in this wallet.`);
    const total = (status === 'Active' ? Number(d.data()?.amount) || 0 : 0) + amount;
    if (total > MAX_DEPOSIT) throw new HttpsError('failed-precondition', `The deposit cannot go above ${inr(MAX_DEPOSIT)}.`);
    const stamp = FieldValue.serverTimestamp();
    const name = text(profile.data()!.companyName || profile.data()!.name, 120);
    tx.create(entryRef, {
      schema: 2, actorType: role, actorId: partnerId, walletId: walletId(role, partnerId), [`${role}Id`]: partnerId,
      type: 'deposit_transfer', direction: 'debit', netAmount: amount, grossAmount: amount, commissionAmount: 0, status: 'completed',
      bookingId: '', bookingCode: '', payoutRequestId: '', source: 'office', createdBy: admin.uid, createdByName: admin.name, createdAt: stamp, finalizedAt: stamp,
    });
    const history = [...(Array.isArray(d.data()?.history) ? d.data()!.history : []).slice(-19), { status: 'Active', amount: total, reference: 'Moved from wallet', by: admin.uid, byName: admin.name, at: Timestamp.now() }];
    tx.set(depRef, { ...ownerOf(role, partnerId), amount: total, status: 'Active', reference: 'Moved from wallet', history, updatedAt: stamp, updatedBy: admin.uid }, { merge: true });
    tx.set(lock, { updatedAt: stamp });
    auditInTx(tx, { action: 'wallet_moved_to_deposit', entity: 'partner_deposit', entityId: depRef.id, performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: { amount: d.data()?.amount ?? 0, status }, next: { amount: total, moved: amount, partner: name, entryId } });
    const note: NotifyInput = {
      recipientType: role, recipientId: partnerId, category: 'payments', severity: 'info', sound: 'general', push: true, sentBy: admin.uid,
      title: 'Moved to your security deposit', message: `NESAM moved ${inr(amount)} from your wallet to your security deposit. Deposit held: ${inr(total)}.`,
    };
    pushes.push({ id: notifyInTx(tx, note), input: note });
    return { duplicate: false };
  });
  await pushAfterCommit(pushes);
  await recomputeWallet(role, partnerId);
  return { ok: true, duplicate: out.duplicate };
});
