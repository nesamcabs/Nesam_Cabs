// SEC-02 / COM-01 / COM-02 (Phase 0): the gate every SMS passes (providers.ts sendSms), and the Communication Hub's
// server side.
//
// Limits are kept in Firestore, so they hold across every server instance (the older in-memory limiter in http/util.ts
// counts per instance only): per number per hour and per day, and all SMS per India day. Over a limit the SMS is not
// sent (the message still goes by WhatsApp / email / in-app where the caller sends those) and the office is told once a
// day when the daily cap is reached. Marketing SMS needs consent (comm_consent) and DLT switched on. With DLT switched on
// (comm_config/sms.dltEnforced), every purpose needs its own approved template (comm_templates/{purpose}).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { createHash, createHmac } from 'crypto';
import { db } from './admin';
import { auditInTx } from './audit';
import { notify } from './notify';
import { requireAdmin, requireAction, text } from './shared';
import {
  DEFAULT_SMS_CONFIG, PURPOSE_CATEGORY, SMS_PURPOSES, SmsConfig, SmsPurpose, countSms, dltVerdict, smsConfigOf, templateOf,
} from './domain/smsPolicy';

export const SMS_CONFIG_DOC = 'comm_config/sms';
const quotaRef = (key: string) => db.doc(`sms_quota/${key}`);
const dayRef = (day: string) => db.doc(`sms_usage/${day}`);
const consentRef = (key: string) => db.doc(`comm_consent/${key}`);
const istDay = (ms: number) => new Date(ms + 5.5 * 3600_000).toISOString().slice(0, 10);

/** A number's key: never the number itself (the pepper, when set, keeps the 10-digit space from being walked). */
export function phoneKey(e164OrDigits: string): string {
  const digits = String(e164OrDigits ?? '').replace(/\D/g, '').slice(-10);
  const pepper = (process.env.OTP_PEPPER ?? '').trim();
  return (pepper.length >= 16 ? createHmac('sha256', pepper).update(digits) : createHash('sha256').update(`nesam-sms:${digits}`)).digest('hex').slice(0, 40);
}

let cached: { at: number; cfg: SmsConfig } | null = null;
export async function loadSmsConfig(): Promise<SmsConfig> {
  if (cached && Date.now() - cached.at < 60_000) return cached.cfg;
  const cfg = smsConfigOf((await db.doc(SMS_CONFIG_DOC).get().catch(() => null))?.data());
  cached = { at: Date.now(), cfg };
  return cfg;
}

export interface SmsGate { ok: boolean; status?: 'not_configured' | 'failed'; reason?: string; templateId?: string; variables?: Record<string, string> }

/**
 * Decides whether an SMS may go now, and counts it when it may. `purpose`: which kind of message; `values`: what the
 * caller can put in the template's variables. Never throws: a database failure lets the message through (the provider's
 * own limits remain) rather than silently cutting off OTPs.
 */
export async function smsGate(toE164: string, purpose: SmsPurpose | undefined, values: Record<string, string> = {}): Promise<SmsGate> {
  const p: SmsPurpose = purpose && (SMS_PURPOSES as readonly string[]).includes(purpose) ? purpose : 'notice';
  const now = Date.now();
  try {
    const cfg = await loadSmsConfig();
    const key = phoneKey(toE164);
    const [tpl, consent] = await Promise.all([
      cfg.dltEnforced || PURPOSE_CATEGORY[p] === 'promotional' ? db.doc(`comm_templates/${p}`).get() : Promise.resolve(null),
      PURPOSE_CATEGORY[p] === 'promotional' || PURPOSE_CATEGORY[p] === 'service_explicit' ? consentRef(key).get() : Promise.resolve(null),
    ]);
    if (consent?.data()?.marketingOptOut === true && PURPOSE_CATEGORY[p] !== 'service_explicit') return { ok: false, status: 'failed', reason: 'This number has opted out of promotional messages.' };
    if (consent?.data()?.noticesOptOut === true && PURPOSE_CATEGORY[p] === 'service_explicit') return { ok: false, status: 'failed', reason: 'This number has opted out of notices.' };
    const dlt = dltVerdict(p, cfg, templateOf(p, tpl?.data()), values, now);
    if (!dlt.ok) return { ok: false, status: dlt.status, reason: dlt.reason };
    const day = istDay(now);
    const limited = await db.runTransaction(async (tx) => {
      const [q, d] = await Promise.all([tx.get(quotaRef(key)), tx.get(dayRef(day))]);
      const counted = countSms(q.data(), now, cfg);
      const sent = Number(d.data()?.sent ?? 0);
      if (counted.over) {
        tx.set(dayRef(day), { day, blockedPerNumber: FieldValue.increment(1) }, { merge: true });
        return counted.over === 'hour' ? 'Too many messages to this number in the last hour.' : 'Too many messages to this number today.';
      }
      if (sent >= cfg.dailyCap) {
        tx.set(dayRef(day), { day, blockedDailyCap: FieldValue.increment(1) }, { merge: true });
        return 'capped';
      }
      tx.set(quotaRef(key), { ...counted.next, updatedAt: FieldValue.serverTimestamp() });
      tx.set(dayRef(day), { day, sent: FieldValue.increment(1), [`byPurpose.${p}`]: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return '';
    });
    if (limited === 'capped') {
      await notify({
        recipientType: 'admin', recipientId: 'admin', category: 'general', severity: 'critical', sound: 'general', push: true,
        title: 'Daily SMS limit reached', message: `${cfg.dailyCap} SMS have been sent today, the limit set in the Communication Hub. Further SMS wait until tomorrow; WhatsApp, email and app notifications continue. Check for misuse, or raise the limit.`,
        dedupeKey: `sms_cap_${day}`,
      }).catch(() => null);
      return { ok: false, status: 'failed', reason: 'The daily SMS limit is reached.' };
    }
    if (limited) return { ok: false, status: 'failed', reason: limited };
    return { ok: true, ...(dlt.templateId ? { templateId: dlt.templateId, variables: dlt.variables } : {}) };
  } catch (err) {
    console.warn('[sms] gate unavailable; sending without it', String((err as Error)?.message ?? err).slice(0, 160));
    return { ok: true };
  }
}

// ── Communication Hub (admin) ──────────────────────────────────────────────

async function hubStaff(auth: Parameters<typeof requireAdmin>[0], action: 'view' | 'edit') {
  const admin = await requireAdmin(auth);
  if (!admin.isSuper && !admin.permissions.includes('engagement') && !admin.permissions.includes('system')) throw new HttpsError('permission-denied', 'The Communication Hub needs Communication or Settings access.');
  requireAction(admin, 'Communication', action);
  return admin;
}

/** The hub's whole state: DLT settings, templates, the last 30 days of SMS use and the estimated spend. */
export const getCommHub = onCall(async (request) => {
  await hubStaff(request.auth, 'view');
  const days = Array.from({ length: 30 }, (_, i) => istDay(Date.now() - i * 86400_000));
  const [cfgSnap, templates, usage] = await Promise.all([
    db.doc(SMS_CONFIG_DOC).get(), db.collection('comm_templates').get(), Promise.all(days.map((d) => dayRef(d).get())),
  ]);
  const cfg = smsConfigOf(cfgSnap.data());
  const rows = usage.map((s, i) => ({ day: days[i], sent: Number(s.data()?.sent ?? 0), blocked: Number(s.data()?.blockedPerNumber ?? 0) + Number(s.data()?.blockedDailyCap ?? 0), byPurpose: s.data()?.byPurpose ?? {} }));
  const month = rows.reduce((a, r) => a + r.sent, 0);
  return {
    config: cfg, purposes: SMS_PURPOSES.map((p) => ({ purpose: p, category: PURPOSE_CATEGORY[p] })),
    templates: templates.docs.map((d) => ({ id: d.id, ...templateOf(d.id as SmsPurpose, d.data()), updatedByName: text(d.data().updatedByName) })),
    usage: rows, last30Days: { sent: month, estimatedCost: Math.round(month * cfg.costPerSms * 100) / 100 },
    provider: { sms: (process.env.SMS_PROVIDER ?? '').trim() || null, legacyTemplate: !!(process.env.SMS_MSG91_TEMPLATE_ID ?? process.env.MSG91_TEMPLATE_ID ?? '').trim() },
  };
});

/** DLT registration details, the switch and the limits. Only the Master changes them; every change is audited. */
export const saveCommConfig = onCall(async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper) throw new HttpsError('permission-denied', 'Only the Master account changes DLT and SMS limits.');
  const input = (request.data ?? {}) as Record<string, unknown>;
  const reason = text(input.reason, 300);
  if (reason.length < 5) throw new HttpsError('invalid-argument', 'Give a reason.');
  const next = smsConfigOf({ ...DEFAULT_SMS_CONFIG, ...(input.config as Record<string, unknown> ?? {}) });
  if (next.dltEnforced && (!next.principalEntityId || !next.headers.length || !next.chainBound)) {
    throw new HttpsError('failed-precondition', 'Enter the Principal Entity ID, at least one approved header and confirm the telemarketer chain before switching DLT on.');
  }
  if (next.dltEnforced) {
    const approved = (await db.collection('comm_templates').where('approved', '==', true).get()).docs.map((d) => d.id);
    const missing = SMS_PURPOSES.filter((p) => ['otp', 'booking_approved', 'driver_assigned'].includes(p) && !approved.includes(p));
    if (missing.length) throw new HttpsError('failed-precondition', `Approve the templates for ${missing.join(', ')} first: switching DLT on without them stops those SMS.`);
  }
  await db.runTransaction(async (tx) => {
    const before = smsConfigOf((await tx.get(db.doc(SMS_CONFIG_DOC))).data());
    tx.set(db.doc(SMS_CONFIG_DOC), { ...next, updatedBy: admin.uid, updatedByName: admin.name, updatedAt: FieldValue.serverTimestamp() });
    auditInTx(tx, { action: 'sms_config_saved', entity: 'settings', entityId: 'comm_config/sms', performedBy: admin.uid, performedByName: admin.name, role: 'admin', reason, previous: before as unknown as Record<string, unknown>, next: next as unknown as Record<string, unknown> });
  });
  cached = null;
  return { config: next };
});

/** One purpose's DLT template. Staff with Communication edit save it; marking it approved (it is on the DLT portal) is the Master's. */
export const saveCommTemplate = onCall(async (request) => {
  const admin = await hubStaff(request.auth, 'edit');
  const purpose = String(request.data?.purpose ?? '') as SmsPurpose;
  if (!(SMS_PURPOSES as readonly string[]).includes(purpose)) throw new HttpsError('invalid-argument', 'Unknown message purpose.');
  const t = templateOf(purpose, { ...(request.data?.template ?? {}) });
  if (!t) throw new HttpsError('invalid-argument', 'Template details are missing.');
  if (t.approved && !admin.isSuper) throw new HttpsError('permission-denied', 'Only the Master account marks a template approved.');
  if (t.approved && (!/^\d{10,25}$/.test(t.dltTemplateId) || !t.providerTemplateId || !/^[A-Z0-9]{6}$/.test(t.header))) throw new HttpsError('invalid-argument', 'An approved template needs its DLT template ID (digits), the provider template ID and its 6-character header.');
  const slots = (t.body.match(/\{#var#\}/g) ?? []).length;
  if (slots !== t.variables.length) throw new HttpsError('invalid-argument', `The text has ${slots} {#var#} place(s) but ${t.variables.length} variable name(s) were given.`);
  await db.runTransaction(async (tx) => {
    const ref = db.doc(`comm_templates/${purpose}`);
    const before = (await tx.get(ref)).data() ?? null;
    tx.set(ref, { ...t, category: PURPOSE_CATEGORY[purpose], updatedBy: admin.uid, updatedByName: admin.name, updatedAt: FieldValue.serverTimestamp() });
    auditInTx(tx, { action: 'sms_template_saved', entity: 'settings', entityId: `comm_templates/${purpose}`, performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: before ?? undefined, next: t as unknown as Record<string, unknown> });
  });
  return { ok: true };
});

/**
 * Consent register (COM-02). A signed-in person changes their own number; staff with Communication edit change any number
 * with a reason (a customer who asked by phone). Only the number's key is stored.
 */
export const setMessageConsent = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const marketingOptOut = request.data?.marketingOptOut;
  const noticesOptOut = request.data?.noticesOptOut;
  if (typeof marketingOptOut !== 'boolean' && typeof noticesOptOut !== 'boolean') throw new HttpsError('invalid-argument', 'Nothing to change.');
  let phone = String((request.auth?.token as { phone_number?: string } | undefined)?.phone_number ?? '');
  let by = 'self';
  if (request.data?.phone !== undefined) {
    const admin = await hubStaff(request.auth, 'edit');
    phone = String(request.data.phone ?? '');
    by = admin.uid;
    if (text(request.data?.reason, 300).length < 5) throw new HttpsError('invalid-argument', 'Give a reason.');
  }
  if (phone.replace(/\D/g, '').length < 10) throw new HttpsError('failed-precondition', 'No mobile number to record the choice against.');
  const key = phoneKey(phone);
  await consentRef(key).set({
    ...(typeof marketingOptOut === 'boolean' ? { marketingOptOut } : {}), ...(typeof noticesOptOut === 'boolean' ? { noticesOptOut } : {}),
    history: FieldValue.arrayUnion({ at: Timestamp.now(), by, ...(typeof marketingOptOut === 'boolean' ? { marketingOptOut } : {}), ...(typeof noticesOptOut === 'boolean' ? { noticesOptOut } : {}), reason: text(request.data?.reason, 300) }),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { ok: true };
});
