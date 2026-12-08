// Auto Publish (Booking Rules → Booking Automation). Approval stamps `autoPublish.state: 'queued'` on a booking the rule
// applies to (bookingOps.ts), so only bookings approved while it is on are ever published by the system; one already waiting in
// To publish has no stamp and stays for the office. Publishing goes through the same function as the office's Publish duty
// (marketplace.ts publishDuty), which re-reads the stamp in its transaction: a retry, a second event or an office publish that
// lands first leaves exactly one publication. A booking that cannot be published stays in To publish with the reason.
import { HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { PAYOUT_NOT_SET } from './domain/finance';
import { bookingRulesOf, millisOf } from './domain/bookingRules';
import { partnerRulesOf } from './domain/partnerRules';
import { pickupInstant } from './domain/time';
import { DRIVER_GROUPS, OFFER_AUDIENCES } from './domain/publishing';
import { publishDuty, sendAutoPublishNotice } from './marketplace';
import { notify } from './notify';
import { text } from './shared';

const MAX_ATTEMPTS = 5;
/** The wait after the first passing fault; it doubles each time (1, 2, 4, 8 minutes before the office is asked). */
const RETRY_BASE_MS = 60000;
const TRANSIENT = ['aborted', 'cancelled', 'deadline-exceeded', 'internal', 'resource-exhausted', 'unavailable', 'unknown'];

export interface AutoPublishResult { state: 'published' | 'review' | 'queued' | 'skipped'; reason: string; partnersNotified: number }
const result = (state: AutoPublishResult['state'], reason = '', partnersNotified = 0): AutoPublishResult => ({ state, reason, partnersNotified });

/** The short reason the office sees on the booking. */
function reviewReasonOf(err: HttpsError): string {
  const d = (err.details ?? {}) as { review?: string; code?: string };
  if (d.review) return d.review;
  if (d.code === 'expired') return 'Claim cutoff passed';
  if (err.message === PAYOUT_NOT_SET) return 'Payout review required';
  if (/verify the fare/i.test(err.message)) return 'Fare verification required';
  return 'Publish review required';
}

async function recordFailure(bookingId: string, reason: string, detail: string, transient: boolean): Promise<AutoPublishResult> {
  const ref = db.doc(`bookings/${bookingId}`);
  const out = await db.runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data();
    if (!b || b.autoPublish?.state !== 'queued') return null;
    const stamp = FieldValue.serverTimestamp();
    // Two runs that fail at the same time are one attempt: the second finds the retry already scheduled.
    if (transient && (millisOf(b.autoPublish.nextAttemptAt) ?? 0) > Date.now()) return { state: 'queued' as const, code: '' };
    const attempts = (Number(b.autoPublish.attempts) || 0) + 1;
    // A passing fault is tried again by the periodic job; it reaches the office only if it keeps failing.
    if (transient && attempts < MAX_ATTEMPTS) {
      const nextAttemptAt = Timestamp.fromMillis(Date.now() + RETRY_BASE_MS * 2 ** (attempts - 1));
      tx.update(ref, { 'autoPublish.attempts': attempts, 'autoPublish.nextAttemptAt': nextAttemptAt, 'autoPublish.detail': detail, updatedAt: stamp });
      return { state: 'queued' as const, code: '' };
    }
    const { mode, audience } = b.autoPublish;
    const driverGroup = text(b.autoPublish.driverGroup);
    tx.update(ref, { 'autoPublish.state': 'review', 'autoPublish.reason': reason, 'autoPublish.detail': detail, 'autoPublish.attempts': attempts, 'autoPublish.failedAt': stamp, updatedAt: stamp });
    tx.create(ref.collection('events').doc(), { type: 'auto_publish_failed', actorId: 'system', actorRole: 'system', auto: true, mode, audience, ...(driverGroup ? { driverGroup } : {}), reason, note: detail, at: stamp });
    auditInTx(tx, { action: 'booking_auto_publish_failed', entity: 'booking', entityId: bookingId, performedBy: 'system', performedByName: 'Auto publish', role: 'system', bookingId, next: { mode, audience, ...(driverGroup ? { driverGroup } : {}), reason }, reason: detail });
    return { state: 'review' as const, code: text(b.bookingId) || bookingId };
  });
  if (!out) return result('skipped');
  if (out.state === 'review') {
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'warning', sound: 'general', push: true,
      title: `${reason} · ${out.code}`, message: `${out.code} was approved but not published automatically: ${detail}`.slice(0, 400),
      bookingId, bookingCode: out.code, cta: { label: 'Open booking', page: 'booking-detail', bookingId }, dedupeKey: `auto_publish_review_${bookingId}`,
    }).catch(() => null);
  }
  return result(out.state, reason);
}

/** The office's rule: a bidding duty whose bidding would already be closed goes out as Fixed payout, at the full driver payout. */
async function tooCloseToBid(bookingId: string): Promise<boolean> {
  const [booking, ops] = await Promise.all([db.doc(`bookings/${bookingId}`).get(), db.doc('settings/operations').get()]);
  const pickup = pickupInstant(booking.data() ?? {});
  if (!pickup || !bookingRulesOf(ops.data()).bidRule.urgentFixed) return false;
  return pickup.getTime() - partnerRulesOf(ops.data()).bidCloseMinutes * 60000 <= Date.now();
}

/** Publishes one queued booking. Never throws. */
export async function runAutoPublish(bookingId: string): Promise<AutoPublishResult> {
  try {
    const queued = (await db.doc(`bookings/${bookingId}`).get()).data()?.autoPublish;
    if (queued?.state !== 'queued') return result('skipped');
    if (!OFFER_AUDIENCES.includes(queued.audience) || !DRIVER_GROUPS.includes(queued.driverGroup ?? '')) return await recordFailure(bookingId, 'Audience review required', 'The saved audience is not supported. Publish it yourself.', false);
    const mode = queued.mode === 'bid' && !(await tooCloseToBid(bookingId)) ? 'bid_review' as const : 'accept_offer' as const;
    const out = await publishDuty(bookingId, { kind: 'auto' }, { mode, audience: queued.audience, driverGroup: queued.driverGroup ?? '' });
    return out.published ? result('published', '', out.partnersNotified) : result('skipped', out.skipped);
  } catch (err) {
    console.warn('auto publish failed', bookingId, err);
    const business = err instanceof HttpsError && !TRANSIENT.includes(err.code);
    const reason = business ? reviewReasonOf(err as HttpsError) : 'Publish review required';
    const detail = business ? (err as HttpsError).message : 'Automatic publishing failed. Publish it yourself or check the server log.';
    return recordFailure(bookingId, reason, detail, !business).catch((e) => { console.warn('auto publish failure not recorded', bookingId, e); return result('queued'); });
  }
}

/**
 * The periodic job (and the open admin panel's minute check): queued bookings whose retry is due, then published duties whose
 * partners have not all been told. Safe to run any number of times at once.
 */
export async function runQueuedAutoPublishes(nowMs = Date.now()): Promise<{ checked: number; published: number; notices: number }> {
  const snap = await db.collection('bookings').where('autoPublish.state', '==', 'queued').limit(100).get();
  let published = 0;
  for (const d of snap.docs) {
    if ((millisOf(d.data().autoPublish?.nextAttemptAt) ?? 0) > nowMs) continue;
    if ((await runAutoPublish(d.id)).state === 'published') published++;
  }
  const untold = await db.collection('bookings').where('autoPublish.notified', '==', false).limit(100).get();
  for (const d of untold.docs) await sendAutoPublishNotice(d.id).catch((err) => console.warn('auto publish notice failed', d.id, err));
  return { checked: snap.size, published, notices: untold.size };
}
