// Office controls kept per partner in partner_controls/{role}_{id}. Written only here (firestore.rules: no client writes).
//   • Payout hold: the partner keeps earning and sees the balance, but cannot request a payout until the office releases it.
// Master or a finance-right staff member, with a written reason; every change is audited and kept in a short history.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { docId } from './marketplace';
import { notifyInTx, pushAfterCommit, NotifyInput } from './notify';
import { requireAdmin, text } from './shared';

export const HISTORY_KEPT = 30;

/** The reason a partner's payouts are held, or null when they are not. Reads inside the payout transaction. */
export function payoutHoldReason(data: FirebaseFirestore.DocumentData | undefined): string | null {
  const h = data?.payoutHold;
  return h && h.on === true ? text(h.reason, 300) || 'Payouts are on hold.' : null;
}

export const setPayoutHold = onCall(async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper && !admin.permissions.includes('finance')) throw new HttpsError('permission-denied', 'Only the Master account or finance staff can hold or release payouts.');
  const input = request.data ?? {};
  const role = input.role === 'driver' || input.role === 'vendor' ? (input.role as 'driver' | 'vendor') : null;
  if (!role) throw new HttpsError('invalid-argument', 'Choose a partner.');
  if (typeof input.on !== 'boolean') throw new HttpsError('invalid-argument', 'Choose hold or release.');
  const partnerId = docId(input.partnerId, 'partner');
  const reason = text(input.reason, 300);
  if (reason.length < 5) throw new HttpsError('invalid-argument', 'Write the reason (at least 5 characters).');
  const ref = db.doc(`partner_controls/${role}_${partnerId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [profile, current] = await Promise.all([tx.get(db.doc(`${role}s/${partnerId}`)), tx.get(ref)]);
    if (!profile.exists) throw new HttpsError('not-found', 'Partner not found.');
    const was = payoutHoldReason(current.data()) !== null;
    if (was === input.on) return { changed: false };
    const stamp = new Date();
    const entry = { action: input.on ? 'hold' : 'release', reason, by: admin.uid, byName: admin.name, atMs: stamp.getTime() };
    const history = [...(Array.isArray(current.data()?.history) ? current.data()!.history : []), entry].slice(-HISTORY_KEPT);
    tx.set(ref, {
      role, partnerId, history, updatedAt: FieldValue.serverTimestamp(),
      payoutHold: { on: input.on, reason, by: admin.uid, byName: admin.name, at: FieldValue.serverTimestamp() },
    }, { merge: true });
    auditInTx(tx, {
      action: input.on ? 'payout_hold_set' : 'payout_hold_released', entity: 'partner', entityId: `${role}_${partnerId}`,
      performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: { held: was }, next: { held: input.on }, reason,
    });
    const note: NotifyInput = {
      recipientType: role, recipientId: partnerId, category: 'payments', severity: input.on ? 'warning' : 'success', sound: 'general',
      title: input.on ? 'Payouts on hold' : 'Payouts released',
      message: input.on ? `NESAM has put your payouts on hold: ${reason}. Your balance is safe in your wallet.` : 'NESAM has released your payouts. You can request a payout again.',
      push: true, sentBy: admin.uid,
    };
    pushes.push({ id: notifyInTx(tx, note), input: note });
    return { changed: true };
  });
  await pushAfterCommit(pushes);
  return { ok: true, changed: out.changed };
});

// ── Payout rules for one partner (replace the common Rules & Limits numbers for them only) ──

export const PAYOUT_OVERRIDE_LIMITS = { minPayout: { min: 100, max: 100000 }, holdHours: { min: 0, max: 720 } } as const;
export interface PayoutOverrides { minPayout: number | null; holdHours: number | null }

const inRange = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

export function payoutOverridesOf(data: FirebaseFirestore.DocumentData | undefined): PayoutOverrides {
  const o = data?.overrides ?? {};
  const L = PAYOUT_OVERRIDE_LIMITS;
  return { minPayout: inRange(o.minPayout, L.minPayout.min, L.minPayout.max) ? o.minPayout : null, holdHours: inRange(o.holdHours, L.holdHours.min, L.holdHours.max) ? o.holdHours : null };
}

export const setPartnerPayoutRules = onCall(async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper && !admin.permissions.includes('finance')) throw new HttpsError('permission-denied', 'Only the Master account or finance staff can change a partner\u2019s payout rules.');
  const input = request.data ?? {};
  const role = input.role === 'driver' || input.role === 'vendor' ? (input.role as 'driver' | 'vendor') : null;
  if (!role) throw new HttpsError('invalid-argument', 'Choose a partner.');
  const partnerId = docId(input.partnerId, 'partner');
  const L = PAYOUT_OVERRIDE_LIMITS;
  const minPayout = input.minPayout === null || input.minPayout === undefined ? null : input.minPayout;
  const holdHours = input.holdHours === null || input.holdHours === undefined ? null : input.holdHours;
  if (minPayout !== null && !inRange(minPayout, L.minPayout.min, L.minPayout.max)) throw new HttpsError('invalid-argument', `The minimum payout must be a whole amount from ₹${L.minPayout.min} to ₹${L.minPayout.max.toLocaleString('en-IN')}.`);
  if (holdHours !== null && !inRange(holdHours, L.holdHours.min, L.holdHours.max)) throw new HttpsError('invalid-argument', `The waiting time must be from ${L.holdHours.min} to ${L.holdHours.max} hours.`);
  const reason = text(input.reason, 300);
  if (reason.length < 5) throw new HttpsError('invalid-argument', 'Write the reason (at least 5 characters).');
  const ref = db.doc(`partner_controls/${role}_${partnerId}`);

  await db.runTransaction(async (tx) => {
    const [profile, current] = await Promise.all([tx.get(db.doc(`${role}s/${partnerId}`)), tx.get(ref)]);
    if (!profile.exists) throw new HttpsError('not-found', 'Partner not found.');
    const before = payoutOverridesOf(current.data());
    if (before.minPayout === minPayout && before.holdHours === holdHours) return;
    const entry = { action: 'payout_rules', reason, by: admin.uid, byName: admin.name, atMs: Date.now(), minPayout, holdHours };
    const history = [...(Array.isArray(current.data()?.history) ? current.data()!.history : []), entry].slice(-HISTORY_KEPT);
    tx.set(ref, { role, partnerId, history, overrides: { minPayout, holdHours }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    auditInTx(tx, {
      action: 'partner_payout_rules_set', entity: 'partner', entityId: `${role}_${partnerId}`, performedBy: admin.uid, performedByName: admin.name, role: 'admin',
      previous: before, next: { minPayout, holdHours }, reason,
    });
  });
  return { ok: true };
});
