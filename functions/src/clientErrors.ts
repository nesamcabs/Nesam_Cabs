// DVF-20 (11 Dec 2026): errors in the Driver and Partner apps reach the office (no paid service, no new library).
//
// Each app catches what would otherwise crash it or fail silently (a JavaScript error, a rejected promise) and sends a short
// description here. Errors are grouped: one record per kind of error (client_error_groups/{key}) with a count, the newest
// app version, platform and page, and one sample stack, so a crash on many phones is one record, not thousands of writes.
// Phone numbers, OTPs, Aadhaar-like numbers and e-mail addresses are removed before anything is stored.
// Signed-in users only (a crash before sign-in is not reported). Native (Java) crashes need a native crash reporter; see
// AUDITS/DVF_P1_IMPLEMENTATION for the Crashlytics / Sentry option, which needs the owner's approval.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { createHash } from 'crypto';
import { db } from './admin';
import { text } from './shared';

const APPS = ['driver', 'vendor', 'customer', 'admin'];

/** Removes personal data that can turn up in an error message: e-mails, phone numbers, OTPs, long numbers. */
export function scrubError(v: string): string {
  return v
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>')
    .replace(/\+?\d[\d\s-]{5,}\d/g, '<number>')
    .replace(/\b(otp|pin|code)\b\s*[:=]?\s*\S+/gi, '$1 <hidden>');
}

/** The same error from many phones is one group: the app, the message and the first line of the stack. */
export function errorGroupKey(app: string, message: string, stack: string): string {
  const firstFrame = stack.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith(message.slice(0, 20))) ?? '';
  return createHash('sha1').update(`${app}|${message}|${firstFrame.replace(/:\d+:\d+/g, '')}`).digest('hex').slice(0, 24);
}

/** A phone stuck in a crash loop sends at most this many reports an hour (per server instance). */
const PER_HOUR = 30;
const recent = new Map<string, number[]>();

export const reportClientError = onCall({ timeoutSeconds: 20 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const d = (request.data ?? {}) as Record<string, unknown>;
  const message = scrubError(text(d.message, 300));
  if (!message) throw new HttpsError('invalid-argument', 'Nothing to report.');
  const now = Date.now();
  const mine = (recent.get(uid) ?? []).filter((t) => now - t < 3600000);
  if (mine.length >= PER_HOUR) return { ok: true, dropped: true };
  mine.push(now);
  recent.set(uid, mine);
  if (recent.size > 5000) recent.clear();
  const app = APPS.includes(String(d.app)) ? String(d.app) : 'unknown';
  const stack = scrubError(text(d.stack, 2000));
  const fatal = d.fatal === true;
  const ref = db.doc(`client_error_groups/${errorGroupKey(app, message, stack)}`);
  const latest = {
    app, message, lastAt: FieldValue.serverTimestamp(), lastUserId: uid,
    lastAppVersion: text(d.appVersion, 20), lastPlatform: text(d.platform, 12), lastRoute: scrubError(text(d.route, 80)),
  };
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) {
      tx.create(ref, { ...latest, sampleStack: stack, count: 1, fatalCount: fatal ? 1 : 0, users: [uid], firstAt: FieldValue.serverTimestamp(), status: 'New' });
      return;
    }
    const users: string[] = Array.isArray(snap.data()!.users) ? snap.data()!.users : [];
    tx.update(ref, {
      // Read in this transaction above: the counts are written whole.
      ...latest, count: (Number(snap.data()!.count) || 0) + 1, ...(fatal ? { fatalCount: (Number(snap.data()!.fatalCount) || 0) + 1 } : {}),
      // How many different people hit it (the first 50 are kept).
      ...(users.includes(uid) || users.length >= 50 ? {} : { users: [...users, uid] }),
    });
  });
  return { ok: true };
});
