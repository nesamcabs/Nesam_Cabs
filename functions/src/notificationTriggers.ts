// Staff decision notices. When staff approve, reject or suspend a driver or vendor in the console, the admin app files a
// request in `partner_notice_requests` (firestore.rules: active staff only, sentBy = the writer). This trigger turns it
// into an ordinary notification with notify() — stored in that partner's own inbox, pushed to that partner's app and
// logged — so every inbox record, without exception, is written by the server. The request is marked Delivered (or
// Skipped) with the notification id; a retried event never notifies twice (dedupe on the request id).
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { requireAdmin } from './shared';
import { nextSweepMark } from './domain/sweepMark';
import { notify, type NotificationCategory, type NotificationSeverity, type NotifyInput } from './notify';

export const PARTNER_NOTICE_REQUESTS = 'partner_notice_requests';

const CATEGORIES: NotificationCategory[] = ['approvals', 'general'];
const SEVERITIES: NotificationSeverity[] = ['info', 'success', 'warning', 'critical'];
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The notification a staff request describes, or null when it is not a valid one. */
export function noticeFromRequest(requestId: string, data: Record<string, unknown> | undefined): NotifyInput | null {
  if (!data) return null;
  const audience = data.audience === 'driver' || data.audience === 'vendor' ? data.audience : null;
  const recipientId = str(data.recipientId, 128);
  const title = str(data.title, 140);
  if (!audience || !recipientId || !title) return null;
  const pick = <T extends string>(v: unknown, allowed: T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
  const severity = pick(data.severity, SEVERITIES, 'info');
  return {
    recipientType: audience,
    recipientId,
    category: pick(data.category, CATEGORIES, 'approvals'),
    severity,
    sound: 'approval',
    ...(severity === 'success' ? { event: 'documents_approved' as const } : {}),
    title,
    message: str(data.message, 500),
    push: true,
    sentBy: str(data.sentBy, 128) || 'staff',
    dedupeKey: `partner_notice_${requestId}`,
    meta: { requestId },
  };
}

/** Delivers one filed request (once: a request already handled, or delivered by an earlier attempt, is left as it is). */
export async function deliverPartnerNotice(requestId: string, data?: Record<string, unknown>): Promise<'Delivered' | 'Skipped' | 'done'> {
  const ref = db.doc(`${PARTNER_NOTICE_REQUESTS}/${requestId}`);
  const d = data ?? (await ref.get()).data();
  if (d?.status === 'Delivered' || d?.status === 'Skipped') return 'done';
  const n = noticeFromRequest(requestId, d);
  if (!n) {
    await ref.set({ status: 'Skipped', error: 'Not a valid partner notice.', processedAt: FieldValue.serverTimestamp() }, { merge: true });
    return 'Skipped';
  }
  // null = already delivered by an earlier attempt (the dedupe key is the request id).
  const notificationId = await notify(n);
  await ref.set({ status: 'Delivered', ...(notificationId ? { notificationId } : {}), processedAt: FieldValue.serverTimestamp() }, { merge: true });
  return 'Delivered';
}

export const onPartnerNoticeRequested = onDocumentCreated(`${PARTNER_NOTICE_REQUESTS}/{requestId}`, async (event) => {
  await deliverPartnerNotice(event.params.requestId, event.data?.data());
});

/**
 * The admin panel's request to deliver a notice it has just filed. The API has no Firestore trigger, so without this the
 * driver or vendor would never get it. Only the staff member who filed it may ask (firestore.rules signs it with their uid).
 */
export const sendPartnerNotice = onCall(async (request) => {
  const admin = await requireAdmin(request.auth);
  const requestId = typeof request.data?.requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(request.data.requestId) ? request.data.requestId : '';
  if (!requestId) throw new HttpsError('invalid-argument', 'Missing notice.');
  const snap = await db.doc(`${PARTNER_NOTICE_REQUESTS}/${requestId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Notice not found.');
  if (snap.data()?.sentBy !== admin.uid && !admin.isSuper) throw new HttpsError('permission-denied', 'Only the staff member who wrote this notice can send it.');
  return { status: await deliverPartnerNotice(requestId, snap.data()) };
});

/** How far back the periodic job looks for a notice still to deliver. Older ones are not sent late: the news would be stale. */
export const PARTNER_NOTICE_CATCH_UP_MS = 24 * 3600_000;

/** Where the periodic delivery has reached (filing time of the notices already looked at). */
const NOTICE_SWEEP_DOC = 'system/partner_notice_sweep';
const NOTICE_PAGE = 100;
const millisOf = (v: unknown): number => (v instanceof Timestamp ? v.toMillis() : 0);

/**
 * Periodic job (jobs.ts): any notice of the last day that was filed but not delivered (the panel closed, a dropped call).
 * Pages on from a stored mark, so however many notices a day brings, each is looked at; one that fails holds the mark
 * and is tried again next run (until it is a day old).
 */
export async function deliverPendingPartnerNotices(now = Date.now()): Promise<{ checked: number; delivered: number }> {
  const mark = db.doc(NOTICE_SWEEP_DOC);
  const savedMs = millisOf((await mark.get()).data()?.createdFrom);
  const startMs = Math.max(savedMs, now - PARTNER_NOTICE_CATCH_UP_MS);
  const page = await db.collection(PARTNER_NOTICE_REQUESTS).where('createdAt', '>=', Timestamp.fromMillis(startMs)).orderBy('createdAt').limit(NOTICE_PAGE).get();
  let delivered = 0;
  let heldMs: number | null = null;
  for (const d of page.docs) {
    if (d.data().status) continue;
    try {
      if ((await deliverPartnerNotice(d.id, d.data())) === 'Delivered') delivered++;
    } catch (err) {
      console.warn('partner notice not delivered', d.id, err);
      if (heldMs === null) heldMs = Math.max(startMs, millisOf(d.data().createdAt));
    }
  }
  const next = heldMs ?? nextSweepMark(startMs, page.docs.map((d) => millisOf(d.data().createdAt)).filter(Boolean), NOTICE_PAGE);
  if (next !== savedMs) await mark.set({ createdFrom: Timestamp.fromMillis(next) }, { merge: true });
  return { checked: page.size, delivered };
}
