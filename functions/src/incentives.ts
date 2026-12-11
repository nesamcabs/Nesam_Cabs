// Incentives (Updates → Incentives). Once a week (and, for the score bonus, a month) has ended, partners who earned a
// bonus get it in the wallet. Safe to run again and again: each partner's entry for a period has a fixed id, so it is
// written once. Rules: domain/incentivePlans.ts.
import { DocumentData, FieldValue } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { db } from './admin';
import { audit } from './audit';
import { bookingRulesOf, reportingMsOf } from './domain/bookingRules';
import {
  Award, INCENTIVE_NAMES, IncentiveKind, IncentiveSettings, PartnerFacts, WEEKLY_KINDS, awardsFor, driverIncentive, incentiveSettingsOf, lastMonthIST, noFacts,
  planForDriver, planPays, thisMonthIST,
} from './domain/incentivePlans';
import { arrivedOnTime, driverCompletionRecordsOf, withoutGraceCancellations } from './domain/nesamStar';
import { starSettingsOf } from './domain/nesamStarSettings';
import { autoTripTypeOf } from './domain/publishing';
import { incentiveBlocksOf, lastWeekIST, thisWeekIST } from './domain/updates';
import { completionRecordsOf } from './domain/vendorReliability';
import { EXTRA_MONEY_COMPLAINTS } from './extraMoney';
import { recomputeWallet, walletId } from './ledger';
import { loadNesamStar, STAR_SETTINGS_PATH } from './nesamStar';
import { notify, inr } from './notify';

type Role = 'driver' | 'vendor';
interface Period { key: string; startMs: number; endMs: number }

/** Everything the incentives of one period look at, per partner who completed a trip in it. `mine`: one driver only. */
async function factsFor(period: Period, kinds: readonly IncentiveKind[], mine = '') {
  const from = new Date(period.startMs);
  const to = new Date(period.endMs);
  const on = (k: IncentiveKind) => kinds.includes(k);
  const [done, failed, cancelled, requests, ratings, penalties, complaints, operations] = await Promise.all([
    // One driver's records are read by their id; equality filters only, so no composite index is needed.
    mine ? db.collection('bookings').where('assignedDriverId', '==', mine).where('status', '==', 'Completed').limit(2000).get()
      : db.collection('bookings').where('completedAt', '>=', from).where('completedAt', '<', to).limit(20000).get(),
    on('noCancel') ? db.collection('bookings').where('lastFailure.at', '>=', from).limit(5000).get() : null,
    on('noCancel') ? db.collection('bookings').where('cancellation.at', '>=', from).limit(5000).get() : null,
    on('noCancel') ? db.collection('partner_requests').where('type', '==', 'cancellation').limit(5000).get() : null,
    !on('star') ? null : mine ? db.collection('driverRatings').where('driverId', '==', mine).limit(2000).get()
      : db.collection('driverRatings').where('createdAt', '>=', from).limit(20000).get(),
    mine ? db.collection('penalties').where('driverId', '==', mine).limit(500).get()
      : db.collection('penalties').where('createdAt', '>=', from).where('createdAt', '<', to).limit(5000).get(),
    mine ? db.collection(EXTRA_MONEY_COMPLAINTS).where('driverId', '==', mine).limit(500).get()
      : db.collection(EXTRA_MONEY_COMPLAINTS).where('createdAt', '>=', from).where('createdAt', '<', to).limit(2000).get(),
    on('onTime') ? db.doc('settings/operations').get() : null,
  ]);
  const rules = operations ? bookingRulesOf(operations.data()) : null;

  const partners = new Map<string, { role: Role; partnerId: string; facts: PartnerFacts }>();
  const byTrip = new Map<string, { key: string; service: ReturnType<typeof autoTripTypeOf> }>();
  for (const x of done.docs) {
    const b = x.data();
    const f = b.finance as { partnerType?: string; partnerId?: string } | undefined;
    if (b.status !== 'Completed' || !f?.partnerId || (f.partnerType !== 'driver' && f.partnerType !== 'vendor')) continue;
    if (mine && (f.partnerType !== 'driver' || f.partnerId !== mine)) continue;
    const at = b.completedAt?.toMillis?.() ?? 0;
    if (at < period.startMs || at >= period.endMs) continue;
    const key = `${f.partnerType}:${f.partnerId}`;
    const row = partners.get(key) ?? { role: f.partnerType as Role, partnerId: f.partnerId, facts: noFacts() };
    partners.set(key, row);
    const service = autoTripTypeOf(b);
    row.facts.trips.push({ service, onTime: rules && row.role === 'driver' ? arrivedOnTime(b, reportingMsOf(b, rules)) : null });
    byTrip.set(x.id, { key, service });
  }

  for (const x of ratings?.docs ?? []) {
    const r = x.data();
    const trip = byTrip.get(x.id);
    if (!trip || r.excludedFromScore === true || !Number.isInteger(r.stars) || r.stars < 1 || r.stars > 5) continue;
    partners.get(trip.key)!.facts.ratings.push({ service: trip.service, stars: r.stars });
  }

  // A driver with no completed trip yet still has failures, penalties and complaints.
  if (mine && !partners.has(`driver:${mine}`)) partners.set(`driver:${mine}`, { role: 'driver', partnerId: mine, facts: noFacts() });

  if (on('noCancel')) {
    // A cancellation inside the grace time never counts against a partner (as for the NESAM Star).
    const grace = (requests?.docs ?? []).map((d) => d.data()).filter((r) => r.status === 'Approved' && r.rule === 'grace');
    const bookings = new Map<string, DocumentData>();
    for (const x of [...done.docs, ...(failed?.docs ?? []), ...(cancelled?.docs ?? [])]) bookings.set(x.id, x.data());
    for (const { role, partnerId, facts } of partners.values()) {
      const graceIds = new Set(grace.filter((r) => r.partyId === partnerId).map((r) => String(r.bookingId)));
      for (const [bookingId, raw] of bookings) {
        const b = withoutGraceCancellations(bookingId, raw, partnerId, graceIds);
        const records = (since: number) => (role === 'driver'
          ? driverCompletionRecordsOf(bookingId, b, partnerId, since)
          : completionRecordsOf(bookingId, b, since).filter((r) => r.vendorId === partnerId)).filter((r) => !r.completed).map((r) => r.key);
        const later = new Set(records(period.endMs));
        for (const key of records(period.startMs)) if (!later.has(key)) facts.failures.push({ service: autoTripTypeOf(b) });
      }
    }
  }

  const mark = (docs: DocumentData[], skip: string, field: 'penalised' | 'complained') => {
    for (const d of docs) {
      const at = d.createdAt?.toMillis?.() ?? 0;
      if (d.status === skip || at < period.startMs || at >= period.endMs) continue;
      for (const key of [d.driverId ? `driver:${d.driverId}` : '', d.vendorId ? `vendor:${d.vendorId}` : '']) {
        const row = partners.get(key);
        if (row) row.facts[field] = true;
      }
    }
  };
  mark(penalties.docs.map((d) => d.data()), 'Waived', 'penalised');
  mark(complaints.docs.map((d) => d.data()), 'Dismissed', 'complained');
  return [...partners.values()];
}

async function credit(period: Period, a: Award, label: string): Promise<boolean> {
  // The trips bonus keeps the entry id it always had, so a week already paid is never paid again.
  const id = `incentive_${period.key}_${a.role}_${a.partnerId}${a.kind === 'trips' ? '' : `_${a.kind}`}`;
  const ref = db.doc(`wallet_ledger/${id}`);
  const note = `${INCENTIVE_NAMES[a.kind]}: ${a.why}, ${label}`;
  const written = await db.runTransaction(async (tx) => {
    const [profile, existing] = await Promise.all([tx.get(db.doc(`${a.role}s/${a.partnerId}`)), tx.get(ref)]);
    if (!profile.exists || existing.exists) return false;
    tx.create(ref, {
      schema: 2, actorType: a.role, actorId: a.partnerId, walletId: walletId(a.role, a.partnerId), [`${a.role}Id`]: a.partnerId,
      type: 'office_adjustment', direction: 'credit', netAmount: a.bonus, grossAmount: a.bonus, commissionAmount: 0, status: 'available',
      bookingId: '', bookingCode: '', payoutRequestId: '', source: 'incentive', incentive: a.kind, note, reversesEntryId: '',
      createdBy: 'system', createdByName: 'NESAM incentive', createdAt: FieldValue.serverTimestamp(),
    });
    return true;
  });
  if (!written) return false;
  await recomputeWallet(a.role, a.partnerId);
  await notify({
    recipientType: a.role, recipientId: a.partnerId, category: 'payments', severity: 'success', sound: 'general', push: true,
    title: INCENTIVE_NAMES[a.kind], message: `${inr(a.bonus)} added to your wallet: ${note}.`, dedupeKey: id,
  }).catch(() => null);
  return true;
}

export interface RunResult { period: string; paid: number; skipped: string }

async function run(settingsDoc: unknown, s: IncentiveSettings, period: Period, kinds: readonly IncentiveKind[], monthly: boolean): Promise<RunResult> {
  const live = kinds.filter((k) => planPays(s.plans[k], period.endMs));
  if (!live.length) return { period: period.key, paid: 0, skipped: 'off' };
  const runKey = monthly ? `month-${period.key}` : period.key;
  const marker = db.doc(`incentive_runs/${runKey}`);
  if ((await marker.get()).exists) return { period: period.key, paid: 0, skipped: 'already done' };

  const partners = await factsFor(period, live);
  if (live.includes('score')) {
    const star = starSettingsOf((await db.doc(STAR_SETTINGS_PATH).get()).data());
    const p = s.plans.score;
    for (const row of partners) {
      if (!(row.role === 'driver' ? p.drivers : p.vendors) || row.facts.trips.filter((t) => !p.skip.includes(t.service)).length < p.minTrips) continue;
      // INC-01 (Phase 0): the score as it stood at the end of the month being paid, not whenever this job happens to run.
      const { stars } = await loadNesamStar(row.role, row.partnerId, star, period.endMs);
      row.facts.score = stars === null ? null : Math.round(stars * 20);
    }
  }
  // The office's Block button is for a week's incentives; the monthly bonus has no block.
  const { awards, capped, blockedCount } = awardsFor(s, live, period.endMs, partners, monthly ? [] : incentiveBlocksOf(settingsDoc, period.key));
  const label = monthly ? `month ${period.key}` : `week of ${period.key}`;
  let paid = 0;
  let amount = 0;
  for (const a of awards) {
    if (!(await credit(period, a, label))) continue;
    paid++;
    amount += a.bonus;
  }
  const summary = { paid, amount, blocked: blockedCount, overLimit: capped.length, incentives: live };
  await marker.set({ week: runKey, ...summary, at: FieldValue.serverTimestamp() });
  await audit({ action: monthly ? 'monthly_incentive_paid' : 'weekly_incentive_paid', entity: 'incentive', entityId: runKey, performedBy: 'system', role: 'system', next: summary }).catch(() => undefined);
  return { period: period.key, paid, skipped: '' };
}

export async function runIncentives(now = Date.now()): Promise<{ week: RunResult; month: RunResult }> {
  const settings = (await db.doc('settings/updates').get()).data();
  const s = incentiveSettingsOf(settings);
  const week = await run(settings, s, lastWeekIST(now), WEEKLY_KINDS, false);
  const month = await run(settings, s, lastMonthIST(now), ['score'], true);
  return { week, month };
}

/**
 * Driver app: the incentives this driver can get in the running week and month, with the slabs and how far they are.
 * A fleet driver has no wallet, and a driver the office blocked for the week is shown no weekly ones.
 */
export const getMyIncentives = onCall({ timeoutSeconds: 60 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const [driver, settings] = await Promise.all([db.doc(`drivers/${uid}`).get(), db.doc('settings/updates').get()]);
  if (!driver.exists) throw new HttpsError('permission-denied', 'Only a driver account has incentives.');
  const none = { week: null, month: null };
  if (driver.data()!.vendorId) return none;
  const s = incentiveSettingsOf(settings.data());
  const now = Date.now();

  const view = async (period: Period, kinds: readonly IncentiveKind[], monthly: boolean) => {
    const live = kinds.filter((k) => planPays(s.plans[k], period.endMs) && planForDriver(s.plans[k], uid));
    if (!live.length || (!monthly && incentiveBlocksOf(settings.data(), period.key).includes(uid))) return null;
    const row = (await factsFor(period, live, uid)).find((p) => p.partnerId === uid)!;
    if (live.includes('score')) {
      const { stars } = await loadNesamStar('driver', uid, starSettingsOf((await db.doc(STAR_SETTINGS_PATH).get()).data()));
      row.facts.score = stars === null ? null : Math.round(stars * 20);
    }
    const stopped = s.stopOnPenalty && row.facts.penalised ? 'penalty' : s.stopOnComplaint && row.facts.complained ? 'complaint' : '';
    return {
      startMs: period.startMs, endMs: period.endMs, stopped, onlyBiggest: !monthly && s.stack === 'best' && live.length > 1,
      items: live.map((k) => driverIncentive(k, s.plans[k], row.facts)),
    };
  };
  const [week, month] = await Promise.all([view(thisWeekIST(now), WEEKLY_KINDS, false), view(thisMonthIST(now), ['score'], true)]);
  return { week, month };
});
