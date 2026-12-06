// The older platform commission policy (business_config/commission). There is no screen or function to set it any more:
// partner payouts come from the partner rates in Service & Fare Settings. A policy that was saved earlier is still read, so
// trips created under it keep their stored rate and category-engine duties keep their offer.
import { Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { CommissionPolicy, parseCommissionPolicy } from './domain/finance';
import { commissionFallbackOf } from './domain/updates';

export const COMMISSION_DOC = 'business_config/commission';

/**
 * The saved older policy (if any), with the office's Updates → Commission rules added for duties that have no partner rate.
 * Those rules are used last, so a saved policy or a tariff partner rate always comes first. Nothing is added while they are off.
 */
export async function loadCommissionPolicy(tx?: Transaction): Promise<CommissionPolicy | null> {
  const ref = db.doc(COMMISSION_DOC);
  const updates = db.doc('settings/updates');
  const [snap, upd] = tx ? await Promise.all([tx.get(ref), tx.get(updates)]) : await Promise.all([ref.get(), updates.get()]);
  const saved = snap.exists ? parseCommissionPolicy(snap.data()) : null;
  const tripTypes = commissionFallbackOf(upd.data());
  if (!Object.keys(tripTypes).length) return saved;
  return saved ? { ...saved, tripTypes } : { base: 'taxable', global: null, services: {}, categories: {}, tripTypes, version: 0 };
}
