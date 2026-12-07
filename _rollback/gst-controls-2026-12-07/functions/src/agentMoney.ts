// The agent's own wallet: agent_ledger entries and the agent_wallets read model, both server-written. Kept apart from
// the partner wallet (ledger.ts), whose entries and balances this never touches. Ids are deterministic per event.
import { DocumentData, FieldValue, Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { db } from './admin';
import { agentSplit, agentWalletTotals } from './domain/agent';

export const agentLedgerRef = (id: string) => db.doc(`agent_ledger/${id}`);

export async function recomputeAgentWallet(agentId: string): Promise<void> {
  const entries = await db.collection('agent_ledger').where('agentId', '==', agentId).get();
  await db.doc(`agent_wallets/${agentId}`).set({ agentId, ...agentWalletTotals(entries.docs.map((d) => d.data())), updatedAt: FieldValue.serverTimestamp() });
}

const isPaid = (b: DocumentData) => b.payment === 'Paid' || b.paymentStatus === 'Paid';

/**
 * Credits the agent's share of one completed agent booking, once. It waits as pending until the customer's payment is
 * on record, like the driver's own earning. Safe to call any number of times.
 */
export async function syncAgentShare(bookingId: string): Promise<void> {
  const entryRef = agentLedgerRef(`share_${bookingId}`);
  const agentId = await db.runTransaction(async (tx) => {
    const [booking, terms, entry] = await Promise.all([tx.get(db.doc(`bookings/${bookingId}`)), tx.get(db.doc(`agent_bookings/${bookingId}`)), tx.get(entryRef)]);
    const b = booking.data();
    const t = terms.data();
    const finance = b?.finance;
    if (!b || !t || b.status !== 'Completed' || finance?.schema !== 1 || typeof finance.partnerPayout !== 'number') return '';
    const status = isPaid(b) ? 'available' : 'pending';
    const stamp = FieldValue.serverTimestamp();
    if (!entry.exists) {
      const split = agentSplit({ quotedTaxable: Number(t.quotedTaxable) || 0, finalTaxable: Number(finance.taxableAmount) || 0, payout: finance.partnerPayout, companyPercent: Number(t.companyPercent) });
      tx.create(entryRef, {
        agentId: t.agentId, type: 'share', direction: 'credit', amount: split.agent, status, bookingId, bookingCode: String(t.bookingCode ?? bookingId),
        margin: split.margin, companyShare: split.company, createdAt: stamp, ...(status === 'available' ? { finalizedAt: stamp } : {}),
      });
      tx.update(terms.ref, { split, updatedAt: stamp });
    } else if (entry.data()!.status === 'pending' && status === 'available') {
      tx.update(entryRef, { status, finalizedAt: stamp });
    } else {
      return '';
    }
    return String(t.agentId);
  });
  if (agentId) await recomputeAgentWallet(agentId);
}

/**
 * A cash agent duty leaves the partner owing the difference between the cash collected and the payout, taken from the
 * wallet after the trip. It is offered only to a partner whose wallet can cover it now. Call before the first write.
 */
export async function assertAgentCashCover(tx: Transaction, b: DocumentData, payout: number, kind: 'driver' | 'vendor', uid: string, reader: 'self' | 'fleet' | 'office' = 'self'): Promise<void> {
  if (b.agentBooking !== true || b.paymentMethod !== 'Cash') return;
  const needed = Math.max(0, Math.ceil((Number(b.fare) || 0) - payout));
  if (!needed) return;
  const available = Number((await tx.get(db.doc(`wallets/${kind}_${uid}`))).data()?.available) || 0;
  if (available >= needed) return;
  const rupees = `₹${needed.toLocaleString('en-IN')}`;
  const message = reader === 'self' ? `This is a cash duty: ${rupees} is taken from your wallet after the trip. Add money to your wallet and try again.`
    : reader === 'fleet' ? `This is a cash duty: your fleet partner’s wallet needs ${rupees}. Ask them to recharge it.`
    : `This partner’s wallet is below ${rupees}, which this cash duty takes after the trip.`;
  throw new HttpsError('failed-precondition', message, { code: 'wallet-low', minimum: needed });
}
