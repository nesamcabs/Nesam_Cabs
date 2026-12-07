// Two office rules about partner money (admin sidebar "Updates"), both off until switched on:
//   • a partner who has not paid the mandatory security deposit sees duties but cannot take a new one;
//   • a partner gets a share of the customer's no-show charge, from what the customer actually paid.
import { HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { recomputeWallet, walletId } from './ledger';
import { inr, notify } from './notify';
import { text } from './shared';
import { autoTripTypeOf } from './domain/publishing';
import { depositShortfall, noShowShareAmount, noShowShareOf } from './domain/updates';
import { depositDueOf, depositOpensAt } from './domain/securityDeposit';
import { formatDateTime12 } from './domain/time';

/** Refuses a new duty while the mandatory deposit is short. Reads only; call before the transaction writes. */
export async function assertDutyDeposit(tx: Transaction, kind: 'driver' | 'vendor', uid: string, reader: 'self' | 'fleet' | 'office'): Promise<void> {
  const settings = (await tx.get(db.doc('settings/updates'))).data();
  if ((settings?.depositGate as Record<string, unknown> | undefined)?.[kind] !== true) return;
  const policy = (await tx.get(db.doc('settings/security_deposit'))).data();
  const deposit = (await tx.get(db.doc(`partner_deposits/${kind}_${uid}`))).data();
  const short = depositShortfall(settings, kind, policy, deposit);
  if (!short) return;
  const amount = `₹${short.toLocaleString('en-IN')}`;
  const message = reader === 'self' ? `Pay your security deposit (${amount}) to take a new duty. You can pay it from your Wallet.`
    : reader === 'fleet' ? `Your fleet partner has ${amount} of security deposit to pay. Ask them to pay it, then try again.`
    : `This fleet partner has ${amount} of security deposit to pay, so it cannot take a new duty.`;
  throw new HttpsError('failed-precondition', message, { code: 'deposit-unpaid', short });
}

/**
 * Security Deposit → "Paid first": a partner whose deposit is not fully paid gets a new duty only after the office's
 * minutes from publication. Reads only; call before the transaction writes.
 */
export async function assertDepositPriority(tx: Transaction, kind: 'driver' | 'vendor', uid: string, publishedMs: number, nowMs: number, reader: 'self' | 'fleet' = 'self'): Promise<void> {
  const policy = (await tx.get(db.doc('settings/security_deposit'))).data();
  const opens = depositOpensAt(policy, publishedMs);
  if (!opens || nowMs >= opens) return;
  const deposit = (await tx.get(db.doc(`partner_deposits/${kind}_${uid}`))).data();
  if (!depositDueOf(kind, policy, deposit)) return;
  const at = formatDateTime12(new Date(opens));
  const message = reader === 'fleet' ? `This duty is first for partners who paid the security deposit. It opens to you at ${at}.`
    : `This duty is first for those who paid the security deposit. It opens to you at ${at}. Pay your deposit to get duties first.`;
  throw new HttpsError('failed-precondition', message, { code: 'not-released', opensAtMs: opens });
}

/** Of these deposit holders (`driver_{uid}` / `vendor_{uid}`), the ones who still have security deposit to pay. */
export async function unpaidDepositHolders(policy: unknown, holders: string[]): Promise<Set<string>> {
  const ids = [...new Set(holders)];
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 300) {
    const snaps = await db.getAll(...ids.slice(i, i + 300).map((id) => db.doc(`partner_deposits/${id}`)));
    for (const s of snaps) if (depositDueOf(s.id.startsWith('vendor_') ? 'vendor' : 'driver', policy, s.data())) out.add(s.id);
  }
  return out;
}

/**
 * Credits the partner's share once a booking has closed as a customer no-show. Safe to call again: one entry per booking.
 * A fleet trip pays the Nesam partner (fleet drivers have no wallet); the office can reverse it like any wallet credit.
 */
export async function creditNoShowShare(bookingId: string): Promise<number> {
  const rule = noShowShareOf((await db.doc('settings/updates').get()).data());
  if (!rule.on) return 0;
  const b = (await db.doc(`bookings/${bookingId}`).get()).data();
  if (!b || b.status !== 'Cancelled' || b.cancellation?.outcome !== 'Customer No-Show') return 0;
  const role = b.assignedVendorId ? 'vendor' : 'driver';
  const partnerId = String((role === 'vendor' ? b.assignedVendorId : b.assignedDriverId) ?? '');
  if (!partnerId) return 0;
  if (role === 'driver' && (await db.doc(`drivers/${partnerId}`).get()).data()?.vendorId) return 0;
  const amount = noShowShareAmount(rule, role, Number(b.cancellation.charge), Number(b.cancellation.amountPaid), autoTripTypeOf(b));
  if (!amount) return 0;
  const code = text(b.bookingId, 40) || bookingId;
  try {
    await db.doc(`wallet_ledger/noshow_share_${bookingId}`).create({
      schema: 2, actorType: role, actorId: partnerId, walletId: walletId(role, partnerId), [`${role}Id`]: partnerId,
      type: 'office_adjustment', direction: 'credit', netAmount: amount, grossAmount: amount, commissionAmount: 0, status: 'available',
      bookingId: '', bookingCode: code, payoutRequestId: '', source: 'no_show_share', note: `Your share of the customer no-show charge · ${code}`,
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    if ((err as { code?: number }).code === 6) return 0; // already credited
    throw err;
  }
  await recomputeWallet(role, partnerId);
  await notify({ recipientType: role, recipientId: partnerId, category: 'payments', severity: 'success', title: 'No-show share added', message: `${inr(amount)} added to your wallet for the customer no-show on ${code}.`, push: true });
  return amount;
}
