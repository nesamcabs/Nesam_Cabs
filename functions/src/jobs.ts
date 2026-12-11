// Periodic server jobs. One runner (runPeriodicJobs) is driven by whichever scheduler the
// deployment has:
//   • Firebase  → the `periodicJobs` scheduled function below (every 5 minutes, needs Blaze)
//   • Vercel    → POST/GET /api/cron/tick every 5-10 minutes (Vercel Pro, or any external cron
//                 that can send `Authorization: Bearer $CRON_SECRET`). A daily Hobby cron still
//                 works because every job below is WATERMARK / BACKLOG based, not "last N minutes".
// Every job is idempotent, paginated and bounded by a time budget, so a missed run, a retry or two
// overlapping runs only repeat harmless work.
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { runDutyPaymentJobs } from './dutyPayments';
import { DocumentData, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { releaseConfigOf } from './release';
import { announceToPartners, backfillOfferAudience, backfillOfferPlaces, backfillRoundTripDays, releaseDueLocalBookings } from './marketplace';
import { notify } from './notify';
import { reconcileBooking, reconcilePayout } from './reconcile';
import { clearResolvedFlags, runUnassignedAlerts } from './scheduler';
import { runStartAlerts } from './startAlerts';
import { runOfferEscalation } from './claims';
import { runBidAllot } from './bidAllot';
import { runSettlementOverdue } from './settlement';
import { formatDate, pickupInstant } from './domain/time';
import { expiryMs, trustedLicenceExpiry } from './domain/eligibility';
import { expiryOfflineOn } from './domain/updates';
import { text } from './shared';
import { runScheduledNotices } from './noticeCampaigns';
import { reconcilePublicContent } from './publicContent';
import { runLocalShiftSweep } from './localShifts';
import { runTimePackageUpgrades } from './timePackageJobs';
import { runAutoCancel } from './autoCancel';
import { runAutoApprovals } from './bookingOps';
import { runQueuedAutoPublishes } from './autoPublish';
import { sweepGstReview } from './gstDocuments';
import { sweepCommissionInvoices } from './gstCommission';
import { runIncentives } from './incentives';
import { DISPATCHING, endPriorityDispatch, runPriorityDispatchSweep } from './priorityDispatch';
import { deliverPendingPartnerNotices } from './notificationTriggers';
import { notifyNewVendorApplications } from './vendorOnboarding';
import { numberNewCustomers } from './customerCodes';
import { sweepIfStale } from './leadSweep';
import { runSosEscalation } from './updates';

const STATE_DOC = 'system/reconcile_state';
/** Something a job finds more than this long after it happened is still put right, but nobody is alerted about it. */
export const LATE_NEWS_MS = 24 * 3600_000;

export interface BacklogReport { retried: number; swept: number; failed: number; watermarkMs: number; hasMore: boolean }

/**
 * Settles every booking written since the stored watermark, oldest first, in pages, then retries
 * the bookings that failed before. The watermark only moves past documents that were processed
 * (or parked in reconcile_failures), so a worker that dies mid-run resumes where it stopped.
 */
export async function reconcileBacklog(budgetMs = 40000, pageSize = 100): Promise<BacklogReport> {
  const started = Date.now();
  const stateRef = db.doc(STATE_DOC);
  const state = (await stateRef.get()).data() ?? {};
  let watermark: Timestamp = state.watermark instanceof Timestamp ? state.watermark : Timestamp.fromMillis(Date.now() - 3 * 86400000);
  let retried = 0, swept = 0, failed = 0, hasMore = false;

  // 1. Retry what failed on an earlier run.
  const parked = await db.collection('reconcile_failures').orderBy('lastTriedAt').limit(50).get();
  for (const f of parked.docs) {
    if (Date.now() - started > budgetMs) { hasMore = true; break; }
    try {
      if (f.data().kind === 'payout') await reconcilePayout(f.id.replace(/^payout_/, ''));
      else await reconcileBooking(f.id.replace(/^booking_/, ''));
      await f.ref.delete();
      retried++;
    } catch (err) {
      await f.ref.set({ attempts: FieldValue.increment(1), lastTriedAt: FieldValue.serverTimestamp(), error: String((err as Error).message ?? err).slice(0, 300) }, { merge: true });
    }
  }

  // 2. Page through bookings written since the watermark.
  for (;;) {
    if (Date.now() - started > budgetMs) { hasMore = true; break; }
    const page = await db.collection('bookings').where('updatedAt', '>=', watermark).orderBy('updatedAt').limit(pageSize).get();
    if (page.empty) break;
    for (const d of page.docs) {
      try {
        await reconcileBooking(d.id);
        swept++;
      } catch (err) {
        failed++;
        await db.doc(`reconcile_failures/booking_${d.id}`).set({ kind: 'booking', bookingId: d.id, attempts: FieldValue.increment(1), lastTriedAt: FieldValue.serverTimestamp(), error: String((err as Error).message ?? err).slice(0, 300) }, { merge: true });
      }
      const u = d.data().updatedAt;
      if (u instanceof Timestamp && u.toMillis() >= watermark.toMillis()) watermark = u;
    }
    // A short page is the end of the backlog. A full page of identical timestamps cannot loop
    // forever: the watermark is nudged one millisecond past it.
    if (page.size < pageSize) break;
    if (page.docs.every((d) => (d.data().updatedAt as Timestamp)?.toMillis?.() === watermark.toMillis())) watermark = Timestamp.fromMillis(watermark.toMillis() + 1);
  }

  // 3. Open payout requests are few; keep their ledger debits in step.
  const openPayouts = await db.collection('payout_requests').where('status', 'in', ['Pending', 'Processing', 'Approved']).limit(200).get();
  for (const p of openPayouts.docs) {
    try { await reconcilePayout(p.id); } catch { /* retried next run */ }
  }

  // Move the mark back a minute so documents written while the run was in flight are seen again.
  const next = Timestamp.fromMillis(Math.max(0, watermark.toMillis() - 60000));
  await stateRef.set({ watermark: next, lastRunAt: FieldValue.serverTimestamp(), lastReport: { retried, swept, failed, hasMore } }, { merge: true });
  return { retried, swept, failed, watermarkMs: next.toMillis(), hasMore };
}

/** Closes offers whose cut-off passed with nobody assigned and tells staff once; the customer fare is untouched. */
export async function expireMarketplaceOffers(now = Date.now()): Promise<number> {
  const open = await db.collection('marketplace_trips').where('status', 'in', ['Open', 'Bidding', DISPATCHING]).get();
  let closed = 0;
  for (const m of open.docs) {
    const cutoff = (m.data().cutoffAt as Timestamp | undefined)?.toMillis?.();
    if (!cutoff || cutoff > now) continue;
    const done = await db.runTransaction(async (tx) => {
      const [snap, bids] = await Promise.all([tx.get(m.ref), tx.get(m.ref.collection('bids'))]);
      if (!snap.exists || !['Open', 'Bidding', DISPATCHING].includes(String(snap.data()!.status))) return false;
      const stamp = FieldValue.serverTimestamp();
      tx.update(m.ref, { status: 'Closed', closedReason: 'cutoff', closedAt: stamp, updatedAt: stamp });
      for (const b of bids.docs) if (b.data().status === 'Pending Review') tx.update(b.ref, { status: 'Rejected', reviewedAt: stamp });
      tx.update(db.doc(`bookings/${m.id}`), { fulfilmentRoute: FieldValue.delete(), updatedAt: stamp });
      return true;
    });
    if (!done) continue;
    closed++;
    await endPriorityDispatch(m.id, { why: 'unassigned' }).catch(() => null);
    // An offer found more than a day after its cut-off (the server's clock was not running) is closed quietly: old news.
    if (now - cutoff < LATE_NEWS_MS) await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'critical', sound: 'general', push: true,
      title: 'Marketplace offer closed with no partner', message: `${text(m.data().bookingId) || m.id} reached its cut-off unassigned. Assign a partner directly or publish again.`,
      bookingId: m.id, bookingCode: text(m.data().bookingId), cta: { label: 'Open booking', page: 'booking-detail', bookingId: m.id }, dedupeKey: `offer_cutoff_${m.id}`,
    }).catch(() => null);
  }
  return closed;
}

/** Tells the next audience of a published duty when its wave opens. No-op unless release waves are enabled. */
export async function runReleaseWaves(now = Date.now()): Promise<number> {
  const settings = (await db.doc('settings/operations').get()).data();
  const cfg = releaseConfigOf(settings);
  if (!cfg.enabled) return 0;
  const open = await db.collection('marketplace_trips').where('status', '==', 'Open').get();
  let sent = 0;
  for (const m of open.docs) {
    const o = m.data();
    const published = (o.publishedAt as Timestamp | undefined)?.toMillis?.();
    if (!published) continue;
    const age = (now - published) / 1000;
    const bookingSnap = await db.doc(`bookings/${m.id}`).get();
    if (!bookingSnap.exists) continue;
    if (age >= cfg.ownersAllSeconds && !o.wave2At) {
      sent += await announceToPartners(m.id, bookingSnap.data()!, o, 'otherOwners', cfg.topRatedMin).catch(() => 0);
      await m.ref.update({ wave2At: FieldValue.serverTimestamp() });
    }
    if (age >= cfg.vendorsSeconds && !o.wave3At) {
      sent += await announceToPartners(m.id, bookingSnap.data()!, o, 'vendors', cfg.topRatedMin).catch(() => 0);
      await m.ref.update({ wave3At: FieldValue.serverTimestamp() });
    }
  }
  return sent;
}

/** Tells the partners who waited for "Paid first" about one duty, once its time is up (depositWave.ts). */
export async function sendDepositWave(bookingId: string, now = Date.now()): Promise<{ sent: number; early: boolean }> {
  const ref = db.doc(`marketplace_trips/${bookingId}`);
  const [m, booking] = await Promise.all([ref.get(), db.doc(`bookings/${bookingId}`).get()]);
  const offer = m.data();
  const wave = offer?.depositWave;
  if (!offer || !wave || wave.sentAt || !booking.exists || !['Open', 'Bidding'].includes(String(offer.status))) return { sent: 0, early: false };
  if (((wave.dueAt as Timestamp | undefined)?.toMillis?.() ?? 0) > now) return { sent: 0, early: true };
  await ref.update({ 'depositWave.sentAt': FieldValue.serverTimestamp() });
  const sent = await announceToPartners(bookingId, booking.data()!, offer, wave.audience, wave.topRatedMin, text(wave.tag, 200));
  return { sent, early: false };
}

/** Any deposit wave the queue did not send. */
export async function runDepositWaves(now = Date.now()): Promise<number> {
  const open = await db.collection('marketplace_trips').where('status', 'in', ['Open', 'Bidding']).limit(300).get();
  let sent = 0;
  for (const m of open.docs) {
    if (!m.data().depositWave || m.data().depositWave.sentAt) continue;
    sent += (await sendDepositWave(m.id, now).catch(() => ({ sent: 0 }))).sent;
  }
  return sent;
}

// ── Document expiry reminders ───────────────────────────────────────────────

export const REMINDER_DAYS = [20, 7, 3, 1] as const;
const DRIVER_DOCS: [string, string][] = [['licenseExpiry', 'driving licence']];
const VEHICLE_DOCS: [string, string][] = [['insuranceExpiry', 'insurance'], ['fitnessExpiry', 'fitness certificate'], ['permitExpiry', 'permit'], ['pucExpiry', 'PUC certificate'], ['rcExpiry', 'registration']];

/** The reminder threshold a document is currently inside (smallest day count ≥ days left), or null. */
export function reminderBucket(daysLeft: number): number | null {
  if (daysLeft < 0) return 0;
  for (const d of [...REMINDER_DAYS].sort((a, b) => a - b)) if (daysLeft <= d) return d;
  return null;
}

/** Puts an online driver offline because a paper has expired, and tells them once. A driver on a trip is never touched. */
export async function takeOfflineForExpiredPaper(driverId: string, what: string, on: string): Promise<boolean> {
  const ref = db.doc(`drivers/${driverId}`);
  const snap = await ref.get();
  const presence = snap.data()?.presenceStatus;
  if (!snap.exists || !presence || presence === 'Offline') return false;
  // The driver app writes 'On Trip' itself (DVF-08): it is believed only while the driver really holds a duty.
  if (presence === 'On Trip') {
    const holding = await db.collection('bookings').where('assignedDriverId', '==', driverId).where('status', 'in', ['Assigned', 'Ongoing']).limit(1).get();
    if (!holding.empty) return false;
  }
  await ref.update({ presenceStatus: 'Offline', updatedAt: FieldValue.serverTimestamp() });
  await notify({
    recipientType: 'driver', recipientId: driverId, category: 'general', severity: 'critical', sound: 'general', push: true,
    title: `Taken offline: ${what} expired`, message: `Your ${what} expired on ${on}, so NESAM has taken you offline. Upload the renewal to go online again.`,
    dedupeKey: `docexp_offline_${driverId}_${what}_${on}`,
  }).catch(() => null);
  return true;
}

/**
 * Reminds owners 20 / 7 / 3 / 1 days before a driver or vehicle document expires and tells staff
 * which future bookings the expiry would break. Each (document, expiry date, bucket) notifies once.
 */
export async function runDocumentExpiryReminders(now = Date.now()): Promise<{ checked: number; reminded: number }> {
  let checked = 0, reminded = 0;
  // Updates → Expired Papers: an expired licence or vehicle paper also takes the driver offline (off until switched on).
  const offlineOnExpiry = expiryOfflineOn((await db.doc('settings/updates').get().catch(() => null))?.data());
  const [drivers, vehicles] = await Promise.all([
    db.collection('drivers').where('status', '==', 'Approved').get(),
    db.collection('vehicles').where('docStatus', '==', 'Approved').get(),
  ]);
  // DVF-01: an approved record's licence date has been seen by the office. Keep it beside the driver's own date, so that
  // once the driver uploads a newer one (documents Pending) duty checks still use the approved date. Written only when
  // it differs, and only if the record has not changed since it was read.
  for (const d of drivers.docs) {
    const x = d.data();
    const own = expiryMs(x.licenseExpiry);
    if (x.docStatus !== 'Approved' || own === null || own === expiryMs(x.verifiedLicenseExpiry)) continue;
    await d.ref.update({ verifiedLicenseExpiry: x.licenseExpiry }, { lastUpdateTime: d.updateTime }).catch(() => null);
  }
  const groups: { id: string; kind: 'driver' | 'vehicle'; data: DocumentData; docs: [string, string][] }[] = [
    ...drivers.docs.map((d) => ({ id: d.id, kind: 'driver' as const, data: d.data(), docs: DRIVER_DOCS })),
    ...vehicles.docs.map((d) => ({ id: d.id, kind: 'vehicle' as const, data: d.data(), docs: VEHICLE_DOCS })),
  ];
  for (const g of groups) {
    for (const [field, what] of g.docs) {
      // A driver's renewed licence date counts only once the office approves it (DVF-01).
      const at = expiryMs(g.kind === 'driver' && field === 'licenseExpiry' ? trustedLicenceExpiry(g.data) : g.data[field]);
      if (at === null) continue;
      checked++;
      const daysLeft = Math.floor((at - now) / 86400000);
      if (offlineOnExpiry && at < now) {
        const driverId = g.kind === 'driver' ? g.id : text(g.data.assignedDriverId);
        if (driverId) await takeOfflineForExpiredPaper(driverId, what, formatDate(new Date(at))).catch((err) => console.warn('[jobs] expired paper offline failed', err));
      }
      const bucket = reminderBucket(daysLeft);
      if (bucket === null) continue;
      const subject = g.kind === 'driver' ? text(g.data.name) || 'Your' : text(g.data.vehicleNumber) || 'A vehicle';
      const when = formatDate(new Date(at));
      const recipient = g.kind === 'driver' ? { type: 'driver' as const, id: g.id } : g.data.vendorId ? { type: 'vendor' as const, id: String(g.data.vendorId) } : g.data.assignedDriverId ? { type: 'driver' as const, id: String(g.data.assignedDriverId) } : null;
      const key = `docexp_${g.kind}_${g.id}_${field}_${when}_${bucket}`;
      const title = bucket === 0 ? `${what[0]!.toUpperCase()}${what.slice(1)} has expired` : `${what[0]!.toUpperCase()}${what.slice(1)} expires in ${Math.max(0, daysLeft)} day${daysLeft === 1 ? '' : 's'}`;
      const message = `${subject}${g.kind === 'driver' ? ' ' : ' · '}${what} ${bucket === 0 ? 'expired on' : 'expires on'} ${when}. Upload the renewal to keep taking duties.`;
      if (recipient) {
        const id = await notify({ recipientType: recipient.type, recipientId: recipient.id, category: 'general', severity: bucket <= 3 ? 'critical' : 'warning', sound: 'general', push: true, title, message, dedupeKey: key }).catch(() => null);
        if (id) reminded++;
      }
      // Staff: which assigned future duties would be affected.
      const field2 = g.kind === 'driver' ? 'assignedDriverId' : 'assignedVehicleId';
      const future = await db.collection('bookings').where(field2, '==', g.id).where('status', 'in', ['Assigned', 'Confirmed']).get();
      const hit = future.docs.filter((b) => { const p = pickupInstant(b.data()); return p && p.getTime() > at; });
      if (hit.length) {
        await notify({
          recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'critical', sound: 'general', push: true,
          title: 'Document expiry puts assigned trips at risk', message: `${subject} ${what} ${bucket === 0 ? 'has expired' : `expires ${when}`}. Affected: ${hit.map((b) => text(b.data().bookingId) || b.id).slice(0, 5).join(', ')}${hit.length > 5 ? '…' : ''}.`,
          dedupeKey: `docexp_admin_${key}`,
        }).catch(() => null);
      }
    }
  }
  return { checked, reminded };
}

// ── Runner ──────────────────────────────────────────────────────────────────

export interface PeriodicRunOptions {
  /** Stop starting new jobs after this long (a server that may run only a minute). Unset: run them all. */
  budgetMs?: number;
  /** The job to begin with (where the last run stopped), so every job gets its turn. */
  startAt?: number;
  /** Time for the backlog reconcile (default 40 s). */
  reconcileBudgetMs?: number;
  /** Told the job to begin with next time, before each job starts (saved, so a run cut off mid-job resumes there). */
  onNext?: (next: number) => Promise<unknown>;
  /**
   * When each job last ran (ms), for JOB_CADENCE_MS: a job with a slower cadence is skipped until it is due. Unset: every
   * job runs (the Firebase schedule, /api/cron/tick and the tests). The jobs that ran are returned in report._ranAt.
   */
  lastRun?: Record<string, number>;
  nowMs?: number;
}

/**
 * How often a job needs to run (Phase 0, 11 Dec 2026). Every job not listed runs on each heartbeat (10 minutes): dispatch,
 * offers, cancellations, alerts, payments, notices, local duty and the reconcile are time-critical. These are not: their
 * work is measured in days (document expiry buckets, overdue settlements, weekly / monthly incentives) or they only catch
 * up older records, so once an hour is enough and saves the full scans of every approved driver and vehicle.
 */
export const JOB_CADENCE_MS: Readonly<Record<string, number>> = {
  documentExpiry: 60 * 60_000,
  settlementOverdue: 60 * 60_000,
  weeklyIncentive: 60 * 60_000,
  publicContent: 60 * 60_000,
  roundTripDays: 60 * 60_000,
  offerPlaces: 60 * 60_000,
  offerAudience: 60 * 60_000,
};

/** Whether a job is due now given when it last ran. Pure, for the tests. */
export function jobDue(name: string, lastRunMs: number | undefined, nowMs: number): boolean {
  const every = JOB_CADENCE_MS[name] ?? 0;
  // A little early still counts, so an hourly job keeps its hour on a 10-minute clock that drifts a few seconds.
  return !every || !lastRunMs || nowMs - lastRunMs >= every - 60_000;
}

/** The jobs in the order they run, beginning with `startAt` and going round once. Pure, for the tests. */
export function jobOrder(count: number, startAt = 0): number[] {
  const start = count ? ((Math.trunc(startAt) % count) + count) % count : 0;
  return Array.from({ length: count }, (_, i) => (start + i) % count);
}

export async function runPeriodicJobs(opts: PeriodicRunOptions = {}): Promise<Record<string, unknown>> {
  const report: Record<string, unknown> = {};
  const steps: [string, () => Promise<unknown>][] = [
    ['reconcile', () => reconcileBacklog(opts.reconcileBudgetMs)],
    ['autoApprove', () => runAutoApprovals()],
    ['autoPublish', () => runQueuedAutoPublishes()],
    ['autoCancel', () => runAutoCancel()],
    ['startAlerts', () => runStartAlerts()],
    ['unassigned', async () => { const r = await runUnassignedAlerts(); await clearResolvedFlags(); return r; }],
    // What Firestore triggers do on Firebase, for the API (no triggers there).
    ['partnerNotices', () => deliverPendingPartnerNotices()],
    ['vendorApplications', () => notifyNewVendorApplications()],
    ['customerNumbers', () => numberNewCustomers()],
    ['escalation', () => runOfferEscalation()],
    ['bidAllot', () => runBidAllot()],
    ['cutoff', () => expireMarketplaceOffers()],
    ['waves', () => runReleaseWaves()],
    ['depositWaves', () => runDepositWaves()],
    ['priorityDispatch', () => runPriorityDispatchSweep()],
    ['localRelease', () => releaseDueLocalBookings()],
    ['roundTripDays', () => backfillRoundTripDays()],
    ['offerPlaces', () => backfillOfferPlaces()],
    ['offerAudience', () => backfillOfferAudience()],
    ['settlementOverdue', () => runSettlementOverdue()],
    ['documentExpiry', () => runDocumentExpiryReminders()],
    ['scheduledNotices', () => runScheduledNotices()],
    ['publicContent', () => reconcilePublicContent()],
    ['localDuty', () => runLocalShiftSweep()],
    ['timePackages', () => runTimePackageUpgrades()],
    ['gstDocuments', () => sweepGstReview()],
    ['commissionInvoices', () => sweepCommissionInvoices()],
    ['dutyPayments', () => runDutyPaymentJobs()],
    ['weeklyIncentive', () => runIncentives()],
    // Customer Leads (does nothing while Lead Settings has the system off). Shares the admin page's two-minute lock, so the
    // page and this job never sweep at the same time.
    ['leads', async () => { await sweepIfStale(); return 'checked'; }],
    // DVF-14: an SOS nobody marked handled is sent again after a few minutes (once).
    ['sosEscalation', () => runSosEscalation()],
  ];
  const started = Date.now();
  const ranAt: Record<string, number> = {};
  const skipped: string[] = [];
  const order = jobOrder(steps.length, opts.startAt);
  for (let i = 0; i < order.length; i++) {
    const [name, fn] = steps[order[i]];
    if (opts.budgetMs && i > 0 && Date.now() - started > opts.budgetMs) {
      report._next = order[i];
      report._left = order.length - i;
      break;
    }
    if (opts.lastRun && !jobDue(name, opts.lastRun[name], opts.nowMs ?? Date.now())) { skipped.push(name); continue; }
    if (opts.onNext) await opts.onNext(order[i]).catch(() => null);
    try { report[name] = await fn(); } catch (err) { report[name] = { error: String((err as Error).message ?? err).slice(0, 200) }; console.error(`[jobs] ${name} failed`, err); }
    ranAt[name] = Date.now();
  }
  if (opts.lastRun) {
    report._ranAt = ranAt;
    if (skipped.length) report._skipped = skipped;
  }
  return report;
}

export const periodicJobs = onSchedule({ schedule: 'every 5 minutes', timeZone: 'Asia/Kolkata', timeoutSeconds: 300, memory: '512MiB', secrets: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET'] }, async () => {
  console.log('periodic jobs', JSON.stringify(await runPeriodicJobs()));
});
