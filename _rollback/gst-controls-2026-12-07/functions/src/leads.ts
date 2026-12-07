// Customer Leads: the three calls a customer website makes. All are optional extras to booking: when the system is off
// they answer { enabled: false } and the site does nothing more. Nothing here takes a fare, a booking, a payment state
// or an identity from the website: the identity is the verified sign-in, and fares and bookings come from leadHooks.ts.
//
//   getLeadClientConfig   what this site may track and show
//   recordLeadActivity    booking-journey steps of one visit
//   requestLeadCallback   "Need help booking?" → call me, with consent
import { randomBytes } from 'crypto';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { PUBLIC_CALLABLE_ORIGINS } from './corsOrigins';
import { resolveAndValidateBrand } from './brandContext';
import { parseIndianMobile } from './phone';
import { requestIp } from './security';
import { rateLimited } from './http/util';
import { text } from './shared';
import {
  CLIENT_EVENTS, CONSENT_TEXT, CONSENT_VERSION, EVENT_CATEGORY, FunnelStep, LEAD_BRAND_NAME, LeadBrand, LeadSettings, Reached,
  maskPhoneNumber, newSteps, platformOfBrand, wentQuiet,
} from './domain/leads';
import {
  KEYS, LEADS, LeadDoc, PREFS, SESSIONS, TripInfo, activity, alertBody, countSteps, dncIds, istDay, keyId, last10, leadCode,
  loadLeadSettings, nextCheck, raiseLeadAlert, sha, tripKey,
} from './leadStore';

const bad = (m: string) => new HttpsError('invalid-argument', m);
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_EVENTS_PER_CALL = 20;
const MAX_STORED_EVENTS = 50;
const MAX_CALLS_PER_SESSION = 200;
const TRIP_TYPES = ['One Way', 'Round Trip', 'Local Rental', 'Airport Taxi', 'Multicity'];

/** Only short place names and the choices of the trip: never an address line, a map position or free text. */
export function cleanTrip(v: unknown): TripInfo {
  const t = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out: TripInfo = {};
  if (TRIP_TYPES.includes(String(t.tripType))) out.tripType = String(t.tripType);
  const pickup = text(t.pickup, 80), drop = text(t.drop, 80);
  if (pickup) out.pickup = pickup;
  if (drop) out.drop = drop;
  const at = typeof t.pickupAt === 'string' ? Date.parse(t.pickupAt) : NaN;
  if (Number.isFinite(at)) out.pickupAt = new Date(at).toISOString();
  const categoryId = text(t.categoryId, 80);
  if (/^[A-Za-z0-9_-]{1,80}$/.test(categoryId)) out.categoryId = categoryId;
  const categoryName = text(t.categoryName, 60);
  if (categoryName) out.categoryName = categoryName;
  return out;
}

const brandAndPlatform = (input: Record<string, unknown>, request: unknown) => {
  const brand = resolveAndValidateBrand(input, request as never) as LeadBrand;
  return { brand, platform: platformOfBrand(brand) };
};

function tracked(s: LeadSettings, platform: ReturnType<typeof platformOfBrand>, signedIn: boolean): boolean {
  const p = s.platforms[platform];
  return s.master.enabled && p.leads && p.tracking && (signedIn ? s.master.signedInTracking : s.master.guestTracking);
}
const callbackOn = (s: LeadSettings, platform: ReturnType<typeof platformOfBrand>) =>
  s.master.enabled && s.master.callbacks && s.tracking.callbackRequest && s.platforms[platform].leads && s.platforms[platform].callback;

/** The public part of the settings for one site. Staff, notification and contact settings are never sent. */
export function clientConfigOf(s: LeadSettings, platform: ReturnType<typeof platformOfBrand>) {
  const p = s.platforms[platform];
  const enabled = s.master.enabled && p.leads;
  const assistance = enabled && p.assistance && s.assistance.show;
  return {
    enabled,
    trackGuest: tracked(s, platform, false),
    trackSignedIn: tracked(s, platform, true),
    sessionMinutes: s.timing.sessionMinutes,
    assistance: assistance
      ? {
          callback: s.assistance.callbackButton && callbackOn(s, platform), afterInactivity: s.assistance.afterInactivity,
          errorThreshold: s.assistance.errorThreshold, delaySeconds: s.assistance.delaySeconds, maxPrompts: s.assistance.maxPrompts,
          cooldownMinutes: s.assistance.promptCooldownMinutes,
          messageEn: p.messageEn || s.assistance.messageEn, messageTa: p.messageTa || s.assistance.messageTa,
        }
      : null,
    consentVersion: CONSENT_VERSION,
  };
}

export const getLeadClientConfig = onCall({ timeoutSeconds: 20, cors: PUBLIC_CALLABLE_ORIGINS }, async (request) => {
  if (rateLimited(`leadcfg:${requestIp(request as never) || 'unknown'}`, 60)) throw new HttpsError('resource-exhausted', 'Too many requests.');
  const { platform } = brandAndPlatform((request.data ?? {}) as Record<string, unknown>, request);
  return clientConfigOf((await loadLeadSettings()).settings, platform);
});

interface SessionDoc {
  keyHash: string; brand: LeadBrand; platform: string; day: string; customerId?: string; reached: Reached; trip: TripInfo;
  events: { id: string; t: string; at: number }[]; errorCount: number; calls: number; createdMs: number; lastActivityMs: number;
  abandonedMs?: number; leadId?: string;
}

export const recordLeadActivity = onCall({ timeoutSeconds: 30, cors: PUBLIC_CALLABLE_ORIGINS }, async (request) => {
  const input = (request.data ?? {}) as Record<string, any>;
  const uid = request.auth?.uid;
  const { brand, platform } = brandAndPlatform(input, request);
  const { settings: s } = await loadLeadSettings();
  if (!tracked(s, platform, !!uid)) return { enabled: false };
  if (rateLimited(`lead:${uid || requestIp(request as never) || 'unknown'}`, 120)) throw new HttpsError('resource-exhausted', 'Too many requests.');

  const events = (Array.isArray(input.events) ? input.events.slice(0, MAX_EVENTS_PER_CALL) : [])
    .filter((e: any) => e && typeof e.id === 'string' && ID.test(e.id) && (CLIENT_EVENTS as readonly string[]).includes(e.t))
    .map((e: any) => ({ id: e.id as string, t: e.t as string }))
    .filter((e: { t: string }) => { const c = EVENT_CATEGORY[e.t]; return !c || s.tracking[c]; });
  const trip = cleanTrip(input.trip);
  const givenId = text(input.sessionId, 64), givenKey = text(input.sessionKey, 128);

  const now = Date.now();
  const result = await db.runTransaction(async (tx) => {
    // The visit is continued only with its secret, on the same brand, before it expired, and for the same person.
    let ref = ID.test(givenId) && givenKey ? db.doc(`${SESSIONS}/${givenId}`) : null;
    let session = ref ? ((await tx.get(ref)).data() as SessionDoc | undefined) : undefined;
    const usable = !!session && session.keyHash === sha(givenKey) && session.brand === brand
      && now - session.lastActivityMs < s.timing.sessionMinutes * 60000
      && (!session.customerId || session.customerId === uid);
    let newKey = '';
    if (!usable) {
      ref = db.collection(SESSIONS).doc();
      newKey = randomBytes(24).toString('base64url');
      session = { keyHash: sha(newKey), brand, platform, day: istDay(now), reached: {}, trip: {}, events: [], errorCount: 0, calls: 0, createdMs: now, lastActivityMs: now };
    }
    const sv = session as SessionDoc;
    if (sv.calls >= MAX_CALLS_PER_SESSION) return { sessionId: ref!.id, newKey };

    // Everything is read before anything is written.
    const wantsLead = !!uid;
    const keyRef = wantsLead ? db.doc(`${KEYS}/${keyId('customer', brand, uid!)}`) : null;
    const key = keyRef ? (await tx.get(keyRef)).data() : undefined;
    const leadSnap = key?.leadId ? await tx.get(db.doc(`${LEADS}/${key.leadId}`)) : null;
    const customer = wantsLead ? (await tx.get(db.doc(`customers/${uid}`))).data() : undefined;
    const phone10 = last10(customer?.phone);
    const prefs = wantsLead ? await Promise.all(dncIds(uid, phone10).map((id) => tx.get(db.doc(`${PREFS}/${id}`)))) : [];
    const dnc = prefs.some((p) => p.data()?.dnc === true);

    const seen = new Set(sv.events.map((e) => e.id));
    const fresh = events.filter((e: { id: string }) => !seen.has(e.id) && (seen.add(e.id), true));

    const wasQuiet = sv.calls > 0 && wentQuiet(sv.reached, sv.lastActivityMs, now, s);
    if (wasQuiet) sv.abandonedMs = sv.lastActivityMs + s.timing.abandonedMinutes * 60000;

    const added: FunnelStep[] = [];
    sv.trip = { ...sv.trip, ...trip };
    if (uid && !sv.customerId && customer) {
      sv.customerId = uid;
      if (s.tracking.loginCompletion) added.push(...newSteps(sv.reached, 'login_completed', now));
    }
    for (const e of fresh) {
      added.push(...newSteps(sv.reached, e.t, now));
      if (e.t === 'validation_error') sv.errorCount += 1;
    }
    sv.events = [...sv.events, ...fresh.map((e: { id: string; t: string }) => ({ ...e, at: now }))].slice(-MAX_STORED_EVENTS);
    sv.calls += 1;
    sv.lastActivityMs = now;

    // A lead is a signed-in customer who has at least searched for a fare.
    const qualified = !!(wantsLead && customer && (sv.reached.fareSearch || sv.reached.fareShown || sv.reached.vehicle || sv.reached.review));
    let existing = leadSnap?.exists ? (leadSnap.data() as LeadDoc) : null;
    const coolingDown = !!existing && !existing.open && now - (existing.closedMs ?? existing.convertedMs ?? 0) < s.timing.cooldownMinutes * 60000;
    if (existing && !existing.open) existing = null;
    if (existing || (qualified && !coolingDown)) {
      const leadRef = existing ? leadSnap!.ref : db.collection(LEADS).doc();
      const lead: LeadDoc = existing ?? {
        code: leadCode(leadRef.id), brand, platform, open: true, version: 1, customerId: uid, reached: {}, trip: {}, createdMs: now,
        lastActivityMs: now, workStatus: 'New', assistance: false, dnc: false, attempts: 0, lastAttemptMs: 0, errorCount: 0,
      };
      // The fare that arrived before the lead existed (the server's own quote, leadHooks.ts).
      if (key?.pendingFare && now - key.pendingFare.atMs < s.timing.sessionMinutes * 60000) {
        lead.fare = key.pendingFare;
        added.push(...newSteps(sv.reached, 'fare_shown', key.pendingFare.atMs));
      }
      for (const [step, at] of Object.entries(sv.reached) as [FunnelStep, number][]) if (!lead.reached[step]) lead.reached[step] = at;
      if (wasQuiet || (existing && wentQuiet(existing.reached, existing.lastActivityMs, now, s))) lead.abandonedMs = now;
      lead.trip = { ...lead.trip, ...sv.trip };
      lead.sessionId = ref!.id;
      lead.customerName = text(customer?.name, 120) || lead.customerName || '';
      lead.phone = phone10 || lead.phone || '';
      lead.errorCount = Math.max(lead.errorCount, sv.errorCount);
      lead.lastActivityMs = now;
      lead.dnc = dnc;
      lead.nextCheckMs = nextCheck(lead, now, s);
      if (!existing) tx.create(leadRef, { ...lead, createdAt: FieldValue.serverTimestamp() });
      else tx.set(leadRef, lead, { merge: true });
      if (!existing) activity(tx, leadRef.id, { type: 'created', text: 'Lead created from booking activity', atMs: now });
      tx.set(keyRef!, { leadId: leadRef.id, brand, pendingFare: FieldValue.delete() }, { merge: true });
      sv.leadId = leadRef.id;
    }

    if (!usable) tx.create(ref!, { ...sv, createdAt: FieldValue.serverTimestamp() });
    else tx.set(ref!, sv);
    countSteps(tx, sv.day, brand, tripKey(sv.trip), [...new Set(added)]);
    return { sessionId: ref!.id, newKey };
  });
  return { enabled: true, sessionId: result.sessionId, ...(result.newKey ? { sessionKey: result.newKey } : {}) };
});

export const requestLeadCallback = onCall({ timeoutSeconds: 30, cors: PUBLIC_CALLABLE_ORIGINS }, async (request) => {
  const input = (request.data ?? {}) as Record<string, any>;
  const thanks = { ok: true, message: 'We have your request. Our team will call you.' };
  // Honeypot: real people never see this field.
  if (text(input.website, 200)) return thanks;
  const uid = request.auth?.uid;
  const { brand, platform } = brandAndPlatform(input, request);
  const { settings: s } = await loadLeadSettings();
  if (!callbackOn(s, platform)) throw new HttpsError('failed-precondition', 'Callback requests are not available right now. Please call us.');
  if (rateLimited(`leadcb:${uid || requestIp(request as never) || 'unknown'}`, 5, 10 * 60000)) throw new HttpsError('resource-exhausted', 'Too many requests. Please wait a few minutes or call us.');
  if (input.consent !== true) throw bad('Please tick the box so that we may call you.');
  const phone10 = parseIndianMobile(input.phone);
  if (!phone10) throw bad('Enter a valid 10-digit mobile number.');
  const lang = input.lang === 'ta' ? 'ta' : 'en';
  const name = text(input.name, 80);
  const note = text(input.note, 300);
  const trip = cleanTrip(input.trip);
  const sessionId = text(input.sessionId, 64), sessionKey = text(input.sessionKey, 128);
  const now = Date.now();

  const saved = await db.runTransaction(async (tx) => {
    // A number typed by a visitor never links to anyone's account: only a verified sign-in does.
    const keyRef = db.doc(`${KEYS}/${uid ? keyId('customer', brand, uid) : keyId('phone', brand, phone10)}`);
    const key = (await tx.get(keyRef)).data();
    const leadSnap = key?.leadId ? await tx.get(db.doc(`${LEADS}/${key.leadId}`)) : null;
    const existing = leadSnap?.exists && leadSnap.data()!.open ? (leadSnap.data() as LeadDoc) : null;
    const customer = uid ? (await tx.get(db.doc(`customers/${uid}`))).data() : undefined;
    const session = ID.test(sessionId) && sessionKey ? ((await tx.get(db.doc(`${SESSIONS}/${sessionId}`))).data() as SessionDoc | undefined) : undefined;
    const ownSession = !!session && session.keyHash === sha(sessionKey) && session.brand === brand && (!session.customerId || session.customerId === uid);
    const prefs = await Promise.all(dncIds(uid, phone10).map((id) => tx.get(db.doc(`${PREFS}/${id}`))));
    const dnc = prefs.some((p) => p.data()?.dnc === true);

    // The same request again inside the cooldown is the same request.
    if (existing?.callbackMs && now - existing.callbackMs < s.timing.cooldownMinutes * 60000 && existing.callbackPhone === phone10) return null;

    const leadRef = existing ? leadSnap!.ref : db.collection(LEADS).doc();
    const lead: LeadDoc = existing ?? {
      code: leadCode(leadRef.id), brand, platform, open: true, version: 1, ...(uid ? { customerId: uid } : {}), reached: {}, trip: {}, createdMs: now,
      lastActivityMs: now, workStatus: 'New', assistance: false, dnc: false, attempts: 0, lastAttemptMs: 0, errorCount: 0,
    };
    if (ownSession) {
      lead.reached = { ...session!.reached, ...lead.reached };
      lead.trip = { ...lead.trip, ...session!.trip };
      lead.sessionId = sessionId;
    }
    lead.trip = { ...lead.trip, ...trip };
    lead.customerName = text(customer?.name, 120) || name || lead.customerName || '';
    lead.phone = last10(customer?.phone) || phone10;
    lead.callbackPhone = phone10;
    lead.callbackMs = now;
    lead.callbackNote = note;
    lead.assistance = true;
    lead.dnc = dnc;
    lead.consent = { callback: true, atMs: now, textVersion: CONSENT_VERSION, lang, text: CONSENT_TEXT[lang].replace('{brand}', LEAD_BRAND_NAME[brand]) };
    lead.lastActivityMs = now;
    // A fresh request is a new piece of work with its own contact attempts.
    lead.attempts = 0;
    lead.lastAttemptMs = 0;
    if (['New', 'Contacted', 'Not Interested', 'Closed'].includes(lead.workStatus)) lead.workStatus = 'Follow-up Pending';
    lead.nextFollowUpMs = now;
    lead.notified = { ...(lead.notified ?? {}), callback: 0 };
    lead.nextCheckMs = nextCheck(lead, now, s);
    if (!existing) tx.create(leadRef, { ...lead, createdAt: FieldValue.serverTimestamp() });
    else tx.set(leadRef, lead, { merge: true });
    tx.set(keyRef, { leadId: leadRef.id, brand }, { merge: true });
    activity(tx, leadRef.id, { type: 'callback', text: `Customer asked for a callback (${maskPhoneNumber(phone10)}) and agreed to be contacted${note ? `: ${note}` : ''}`, atMs: now });
    return { id: leadRef.id, lead };
  });

  if (saved) {
    const sent = await raiseLeadAlert('callback', saved.id, alertBody(saved.lead, now), s, now, { bucket: String(now) });
    // Held back (after hours or cooldown): the sweep sends it, as notified.callback stays 0.
    if (sent) await db.doc(`${LEADS}/${saved.id}`).set({ notified: { callback: now } }, { merge: true });
  }
  return thanks;
});
