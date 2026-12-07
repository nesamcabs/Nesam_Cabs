// Weekly incentive (Updates → Weekly Incentive). Once a week has ended, a partner with enough completed trips in it gets a
// bonus in the wallet. Safe to run again and again: each partner's entry for a week has a fixed id, so it is written once.
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { audit } from './audit';
import { incentiveBlocksOf, incentiveOf, incentiveWinners, lastWeekIST } from './domain/updates';
import { recomputeWallet, walletId } from './ledger';
import { notify, inr } from './notify';

export async function runWeeklyIncentive(now = Date.now()): Promise<{ week: string; paid: number; skipped: string }> {
  const settings = (await db.doc('settings/updates').get()).data();
  const rule = incentiveOf(settings);
  const week = lastWeekIST(now);
  if (!rule.on) return { week: week.key, paid: 0, skipped: 'off' };
  const marker = db.doc(`incentive_runs/${week.key}`);
  if ((await marker.get()).exists) return { week: week.key, paid: 0, skipped: 'already done' };

  const trips = await db.collection('bookings')
    .where('completedAt', '>=', new Date(week.startMs)).where('completedAt', '<', new Date(week.endMs)).limit(20000).get();
  const counts = { driver: new Map<string, number>(), vendor: new Map<string, number>() };
  for (const t of trips.docs) {
    const f = t.data().finance as { partnerType?: string; partnerId?: string } | undefined;
    if (t.data().status !== 'Completed' || !f?.partnerId || (f.partnerType !== 'driver' && f.partnerType !== 'vendor')) continue;
    const m = counts[f.partnerType];
    m.set(f.partnerId, (m.get(f.partnerId) ?? 0) + 1);
  }
  let paid = 0;
  let blockedCount = 0;
  for (const role of ['driver', 'vendor'] as const) {
    if (role === 'driver' ? !rule.drivers : !rule.vendors) continue;
    // Drivers: only the chosen ones when the office chose a list; anyone the office blocked for this week is skipped.
    const blocked = role === 'driver' ? incentiveBlocksOf(settings, week.key) : [];
    const only = role === 'driver' && rule.who === 'selected' ? rule.driverIds : null;
    blockedCount += incentiveWinners(rule, counts[role], { only }).filter((id) => blocked.includes(id)).length;
    for (const partnerId of incentiveWinners(rule, counts[role], { only, blocked })) {
      const ref = db.doc(`wallet_ledger/incentive_${week.key}_${role}_${partnerId}`);
      const note = `Weekly incentive: ${counts[role].get(partnerId)} trips in the week of ${week.key}`;
      const written = await db.runTransaction(async (tx) => {
        const [profile, existing] = await Promise.all([tx.get(db.doc(`${role}s/${partnerId}`)), tx.get(ref)]);
        if (!profile.exists || existing.exists) return false;
        tx.create(ref, {
          schema: 2, actorType: role, actorId: partnerId, walletId: walletId(role, partnerId), [`${role}Id`]: partnerId,
          type: 'office_adjustment', direction: 'credit', netAmount: rule.bonus, grossAmount: rule.bonus, commissionAmount: 0, status: 'available',
          bookingId: '', bookingCode: '', payoutRequestId: '', source: 'incentive', note, reversesEntryId: '',
          createdBy: 'system', createdByName: 'NESAM weekly incentive', createdAt: FieldValue.serverTimestamp(),
        });
        return true;
      });
      if (!written) continue;
      paid++;
      await recomputeWallet(role, partnerId);
      await notify({
        recipientType: role, recipientId: partnerId, category: 'payments', severity: 'success', sound: 'general', push: true,
        title: 'Weekly incentive', message: `${inr(rule.bonus)} added to your wallet: ${note}.`, dedupeKey: `incentive_${week.key}_${role}_${partnerId}`,
      }).catch(() => null);
    }
  }
  await marker.set({ week: week.key, paid, blocked: blockedCount, bonus: rule.bonus, trips: rule.trips, at: FieldValue.serverTimestamp() });
  await audit({ action: 'weekly_incentive_paid', entity: 'incentive', entityId: week.key, performedBy: 'system', role: 'system', next: { paid, blocked: blockedCount, bonus: rule.bonus, trips: rule.trips } }).catch(() => undefined);
  return { week: week.key, paid, skipped: '' };
}
