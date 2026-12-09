// Customer Leads in the admin. Every call checks the Staff & Access rights on the server:
//   Customer Leads · view   see leads            · edit  notes, status, follow-up, close, Do Not Contact
//   Customer Leads · send   contact customers    · export  download reports
//   separate rights: viewActivity, revealContact, assign, createBooking, manageSettings, viewAudit
// Mobile numbers leave the server only through contactLead, after its checks and its log entry.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Query } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { accessOf, matrixAllows, matrixFlag, type AdminAccess, type ModuleAction } from './permissions';
import { requireAdmin, requireAction, text } from './shared';
import {
  CONSENT_TEXT, ContactChannel, FUNNEL, LEAD_BRANDS, LeadSettings, NUMBER_LIMITS, RETENTION_PROPOSED, SENSITIVE_KEYS, STAGE_LABEL, WORK_STATUSES,
  contactProblem, defaultLeadSettings, isActive, isSearchingLong, leadSettingsOf, maskPhoneNumber, settingChanges, settingsProblem, stageOf,
} from './domain/leads';
import {
  CONFIG, HISTORY, KEYS, LEADS, LeadDoc, PREFS, SESSIONS, STATS, activity, clearLeadSettingsCache, dncIds, istDay, keyId, last10,
  loadLeadSettings, nextCheck,
} from './leadStore';
import { sweepIfStale } from './leadSweep';

const MODULE = 'Customer Leads' as const;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const bad = (m: string) => new HttpsError('invalid-argument', m);
const denied = (m: string) => new HttpsError('permission-denied', m);
const blocked = (m: string) => new HttpsError('failed-precondition', m);

type Flag = 'viewActivity' | 'revealContact' | 'assign' | 'createBooking' | 'manageSettings' | 'viewAudit';
const has = (a: AdminAccess, flag: Flag) => a.isSuper || matrixFlag(a.matrix, 'leads', flag);
const may = (a: AdminAccess, action: ModuleAction) => a.isSuper || matrixAllows(a.matrix, MODULE, action);

async function staff(auth: Parameters<typeof requireAdmin>[0], action: ModuleAction = 'view', ...flags: Flag[]): Promise<AdminAccess> {
  const a = await requireAdmin(auth);
  requireAction(a, MODULE, 'view');
  requireAction(a, MODULE, action);
  const missing = flags.find((f) => !has(a, f));
  if (missing) throw denied('Your Staff ID does not include this Customer Leads right. Ask the Master account.');
  return a;
}

export function rightsOf(a: AdminAccess) {
  return {
    master: a.isSuper, view: may(a, 'view'), edit: may(a, 'edit'), send: may(a, 'send'), export: may(a, 'export'),
    viewActivity: has(a, 'viewActivity'), revealContact: has(a, 'revealContact'), assign: has(a, 'assign'),
    createBooking: has(a, 'createBooking') && (a.isSuper || matrixAllows(a.matrix, 'Bookings', 'create')),
    manageSettings: has(a, 'manageSettings'), viewAudit: has(a, 'viewAudit'),
  };
}

async function leadStaff(): Promise<{ uid: string; name: string }[]> {
  const snap = await db.collection('admins').where('role', '==', 'admin').limit(200).get();
  return snap.docs
    .filter((d) => d.data().status === 'active' && (d.data().accountStatus ?? 'Active') === 'Active')
    .map((d) => ({ uid: d.id, a: accessOf(d.id, d.data()), email: text(d.data().email, 120) }))
    .filter((x) => may(x.a, 'view'))
    .map((x) => ({ uid: x.uid, name: x.a.name || x.email || 'Staff' }));
}

const fareOf = (l: LeadDoc): number | null => {
  const f = l.fare;
  if (!f) return null;
  return (l.trip?.categoryId && f.byCategory?.[l.trip.categoryId]) || f.from || null;
};

/** A lead as staff see it in lists: never a full mobile number. */
export function leadRow(id: string, l: LeadDoc, now: number, s: LeadSettings) {
  const journey = { reached: l.reached ?? {}, signedIn: !!l.customerId, lastActivityMs: l.lastActivityMs, bookingId: l.bookingId };
  const stage = stageOf(journey, now, s);
  return {
    id, code: l.code, name: l.customerName || 'Visitor', customerId: l.customerId ?? '', phoneMasked: maskPhoneNumber(l.callbackPhone || l.phone),
    brand: l.brand, platform: l.platform, tripType: l.trip?.tripType ?? '', pickup: l.trip?.pickup ?? '', drop: l.trip?.drop ?? '',
    pickupAt: l.trip?.pickupAt ?? '', vehicle: l.trip?.categoryName ?? '', fare: fareOf(l),
    stage, stageLabel: STAGE_LABEL[stage], searchingLong: isSearchingLong(journey, now, s), active: !l.bookingId && isActive(l.lastActivityMs, now, s),
    lastActivityMs: l.lastActivityMs, createdMs: l.createdMs, workStatus: l.workStatus, open: l.open, signedIn: !!l.customerId,
    nextFollowUpMs: l.nextFollowUpMs ?? null, overdue: !!l.nextFollowUpMs && l.nextFollowUpMs < now,
    assigneeId: l.assigneeId ?? '', assigneeName: l.assigneeName ?? '', assistance: !!l.assistance, callbackMs: l.callbackMs ?? null,
    consent: !!l.consent?.callback, dnc: !!l.dnc, attempts: l.attempts ?? 0, abandoned: !!l.abandonedMs,
    bookingId: l.bookingId ?? '', bookingCode: l.bookingCode ?? '', convertedMs: l.convertedMs ?? null, recoveredBy: l.recoveredBy ?? '', version: l.version,
  };
}
export type LeadRow = ReturnType<typeof leadRow>;

interface Filters { brand: string; trip: string; stage: string; workStatus: string; assigneeId: string; consent: string; customer: string; from: number; to: number }
function filtersOf(v: Record<string, unknown>): Filters {
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
  const brand = text(v.brand, 30);
  return {
    brand: (LEAD_BRANDS as readonly string[]).includes(brand) ? brand : '', trip: text(v.trip, 30), stage: text(v.stage, 30),
    workStatus: text(v.workStatus, 30), assigneeId: text(v.assigneeId, 128), consent: text(v.consent, 5), customer: text(v.customer, 10),
    from: n(v.from), to: n(v.to),
  };
}
const matches = (r: LeadRow, f: Filters) =>
  (!f.brand || r.brand === f.brand) && (!f.trip || r.tripType === f.trip) && (!f.stage || r.stage === f.stage) && (!f.workStatus || r.workStatus === f.workStatus)
  && (!f.assigneeId || (f.assigneeId === 'none' ? !r.assigneeId : r.assigneeId === f.assigneeId))
  && (!f.consent || (f.consent === 'yes') === (r.consent && !r.dnc)) && (!f.customer || (f.customer === 'signed') === r.signedIn);

async function leadsOf(open: boolean, f: Filters, limit: number) {
  let q: Query = db.collection(LEADS).where('open', '==', open);
  if (f.from) q = q.where('lastActivityMs', '>=', f.from);
  if (f.to) q = q.where('lastActivityMs', '<=', f.to);
  const snap = await q.orderBy('lastActivityMs', 'desc').limit(limit).get();
  return snap.docs.map((d) => ({ id: d.id, l: d.data() as LeadDoc }));
}

async function statsBetween(fromMs: number, toMs: number, brand: string, trip: string) {
  const now = Date.now();
  const from = istDay(fromMs || now - 29 * 86400000), to = istDay(toMs || now);
  const snap = await db.collection(STATS).where('day', '>=', from).where('day', '<=', to).limit(1000).get();
  const key = trip.replace(/[^A-Za-z]/g, '');
  const total = Object.fromEntries(FUNNEL.map((s) => [s, 0])) as Record<(typeof FUNNEL)[number], number>;
  const byBrand: Record<string, Record<string, number>> = {};
  const byTrip: Record<string, Record<string, number>> = {};
  for (const d of snap.docs) {
    const row = d.data();
    if (brand && row.brand !== brand) continue;
    const counts = key ? row.t?.[key] ?? {} : row.f ?? {};
    const b = (byBrand[row.brand] ??= {});
    for (const s of FUNNEL) { const n = Number(counts[s]) || 0; total[s] += n; b[s] = (b[s] ?? 0) + n; }
    for (const [t, c] of Object.entries((row.t ?? {}) as Record<string, Record<string, number>>)) {
      if (key && t !== key) continue;
      const into = (byTrip[t] ??= {});
      for (const s of FUNNEL) into[s] = (into[s] ?? 0) + (Number(c[s]) || 0);
    }
  }
  return { total, byBrand, byTrip, from, to };
}

const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

async function paymentRows(f: Filters, now: number) {
  const snap = await db.collection('bookings').where('awaitingOnlinePayment', '==', true).limit(100).get();
  const rows = await Promise.all(snap.docs.map(async (d) => {
    const b = d.data();
    if (b.status === 'Cancelled' || b.status === 'Rejected') return null;
    const brand = String(b.brand ?? b.bookingSource ?? 'nesam');
    if (f.brand && brand !== f.brand) return null;
    const orders = await d.ref.collection('gateway_orders').limit(10).get();
    const latest = orders.docs.map((o) => o.data()).sort((x, y) => (y.createdAt?.toMillis?.() ?? 0) - (x.createdAt?.toMillis?.() ?? 0))[0];
    // A failed attempt is shown as failed only when the payment provider said so; anything else is still being verified.
    const state = !latest ? 'not_started' : latest.status === 'attempt_failed' ? 'failed' : 'pending';
    const createdMs = b.createdAt?.toMillis?.() ?? now;
    return {
      bookingId: d.id, bookingCode: String(b.bookingId ?? d.id), name: String(b.customer ?? ''), phoneMasked: String(b.phoneMasked ?? ''),
      brand, tripType: String(b.tripType ?? ''), pickup: String(b.pickup ?? ''), drop: String(b.drop ?? ''), amount: Number(b.fare) || 0, state, sinceMs: createdMs,
    };
  }));
  return rows.filter((r): r is NonNullable<typeof r> => !!r).sort((a, b) => b.sinceMs - a.sinceMs);
}

export const getLeadBoard = onCall({ timeoutSeconds: 60 }, async (request) => {
  const actor = await staff(request.auth);
  const input = (request.data ?? {}) as Record<string, unknown>;
  const view = text(input.view, 20) || 'overview';
  const f = filtersOf(input);
  await sweepIfStale().catch(() => undefined);
  const { settings: s } = await loadLeadSettings();
  const now = Date.now();
  const rights = rightsOf(actor);
  const base = {
    view, now, rights, enabled: s.master.enabled, activeMinutes: s.timing.activeMinutes,
    staff: await leadStaff(),
  };

  if (view === 'live') {
    if (!rights.viewActivity) throw denied('Your Staff ID does not include viewing customer activity.');
    const snap = await db.collection(SESSIONS).where('lastActivityMs', '>=', now - s.timing.activeMinutes * 60000).orderBy('lastActivityMs', 'desc').limit(200).get();
    const sessions = snap.docs.map((d) => {
      const v = d.data();
      const journey = { reached: v.reached ?? {}, signedIn: !!v.customerId, lastActivityMs: v.lastActivityMs };
      const stage = stageOf(journey, now, s);
      return {
        id: d.id, code: `V-${d.id.slice(0, 5).toUpperCase()}`, brand: v.brand, platform: v.platform, signedIn: !!v.customerId, leadId: v.leadId ?? '',
        tripType: v.trip?.tripType ?? '', pickup: v.trip?.pickup ?? '', drop: v.trip?.drop ?? '', stage, stageLabel: STAGE_LABEL[stage],
        searchingLong: isSearchingLong(journey, now, s), lastActivityMs: v.lastActivityMs,
      };
    }).filter((r) => (!f.brand || r.brand === f.brand) && (!f.trip || r.tripType === f.trip) && (!f.customer || (f.customer === 'signed') === r.signedIn));
    return { ...base, sessions };
  }

  if (view === 'payments') return { ...base, payments: s.tracking.paymentAssistance ? await paymentRows(f, now) : [] };

  const converted = view === 'converted';
  const raw = await leadsOf(!converted, f, 300);
  let rows = raw.map((x) => leadRow(x.id, x.l, now, s)).filter((r) => matches(r, f));
  if (view === 'fare') rows = rows.filter((r) => r.fare !== null || r.stage === 'fare_enquiry');
  if (view === 'incomplete') rows = rows.filter((r) => ['vehicle_selected', 'review', 'incomplete', 'abandoned'].includes(r.stage));
  if (view === 'callbacks') rows = rows.filter((r) => r.assistance);
  if (view === 'converted') rows = rows.filter((r) => r.bookingId);
  if (view === 'followups') {
    rows = rows.filter((r) => r.nextFollowUpMs || r.workStatus === 'Follow-up Pending');
    const first = (r: LeadRow) => (s.followup.priority === 'callback_first' ? r.assistance : s.followup.priority === 'abandoned_first' ? r.abandoned : false) ? 0 : 1;
    rows.sort((a, b) => first(a) - first(b) || (a.nextFollowUpMs ?? Infinity) - (b.nextFollowUpMs ?? Infinity));
  }
  const out: Record<string, unknown> = { ...base, rows, more: raw.length === 300 };

  // Existing records that belong beside these views, read where they already live (never copied).
  if (view === 'callbacks' && (actor.isSuper || matrixAllows(actor.matrix, 'Support', 'view'))) {
    const tickets = await db.collection('support_tickets').where('category', '==', 'AI assistant lead').limit(50).get();
    out.aiTickets = tickets.docs.map((d) => ({ id: d.id, ...d.data() })).filter((t: any) => t.status === 'Open')
      .map((t: any) => ({ id: t.id, name: String(t.customerName ?? 'Visitor'), phoneMasked: maskPhoneNumber(t.customerPhone), brand: String(t.brand ?? 'nesam'), question: String(t.description ?? '').slice(0, 140), atMs: t.createdAt?.toMillis?.() ?? 0 }))
      .sort((a, b) => b.atMs - a.atMs);
  }
  if (view === 'followups' && (actor.isSuper || matrixAllows(actor.matrix, 'Bookings', 'view'))) {
    const enquiries = await db.collection('enquiries').where('status', 'in', ['New', 'Call back', 'No response']).limit(200).get();
    out.enquiries = enquiries.docs.map((d) => ({ id: d.id, ...d.data() })).filter((e: any) => e.followUpAt?.toMillis)
      .map((e: any) => ({ id: e.id, name: String(e.customerName ?? ''), pickup: String(e.pickup ?? ''), drop: String(e.drop ?? ''), dueMs: e.followUpAt.toMillis(), status: String(e.status) }))
      .sort((a, b) => a.dueMs - b.dueMs);
  }

  if (view === 'overview') {
    const [stats, active] = await Promise.all([
      statsBetween(f.from, f.to, f.brand, f.trip),
      db.collection(SESSIONS).where('lastActivityMs', '>=', now - s.timing.activeMinutes * 60000).limit(500).get(),
    ]);
    const live = active.docs.map((d) => d.data()).filter((v) => !f.brand || v.brand === f.brand);
    const all = raw.map((x) => leadRow(x.id, x.l, now, s)).filter((r) => matches(r, f));
    out.metrics = {
      active: live.length, activeGuests: live.filter((v) => !v.customerId).length,
      guests: Math.max(0, stats.total.visit - stats.total.login), signedIn: stats.total.login, fareEnquiries: stats.total.fareShown,
      incomplete: all.filter((r) => r.stage === 'incomplete').length, abandoned: all.filter((r) => r.stage === 'abandoned').length,
      callbacks: all.filter((r) => r.assistance).length, followups: all.filter((r) => r.nextFollowUpMs).length,
      converted: stats.total.booking, conversionRate: percent(stats.total.booking, stats.total.visit), statsFrom: stats.from, statsTo: stats.to,
    };
  }
  return out;
});

const contactFacts = (l: LeadDoc, dnc: boolean) => ({
  dnc, hasPhone: !!last10(l.callbackPhone || l.phone), callbackConsent: !!l.consent?.callback, signedIn: !!l.customerId, hasBooking: !!l.bookingId,
  attempts: l.attempts ?? 0, lastAttemptMs: l.lastAttemptMs ?? 0,
});

const dncRefs = (l: LeadDoc) => [...new Set([...dncIds(l.customerId, last10(l.phone)), ...dncIds(undefined, last10(l.callbackPhone))])].map((id) => db.doc(`${PREFS}/${id}`));

async function leadById(id: unknown) {
  const leadId = text(id, 128);
  if (!ID.test(leadId)) throw bad('Invalid lead.');
  const snap = await db.doc(`${LEADS}/${leadId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'The lead no longer exists.');
  return { leadId, ref: snap.ref, lead: snap.data() as LeadDoc };
}

export const getLeadDetail = onCall({ timeoutSeconds: 30 }, async (request) => {
  const actor = await staff(request.auth);
  const { leadId, ref, lead } = await leadById((request.data as any)?.leadId);
  const { settings: s } = await loadLeadSettings();
  const now = Date.now();
  const rights = rightsOf(actor);
  const prefs = await Promise.all(dncRefs(lead).map((r) => r.get()));
  const dnc = prefs.some((p) => p.data()?.dnc === true);
  const history = await ref.collection('activities').orderBy('atMs', 'desc').limit(100).get();
  const session = rights.viewActivity && lead.sessionId ? (await db.doc(`${SESSIONS}/${lead.sessionId}`).get()).data() : undefined;
  let bookings: unknown[] = [];
  if (lead.customerId && (actor.isSuper || matrixAllows(actor.matrix, 'Bookings', 'view'))) {
    const snap = await db.collection('bookings').where('customerId', '==', lead.customerId).limit(50).get();
    bookings = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a: any, b: any) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)).slice(0, 5)
      .map((b: any) => ({ id: b.id, code: String(b.bookingId ?? b.id), status: String(b.status ?? ''), pickup: String(b.pickup ?? ''), drop: String(b.drop ?? ''), awaitingPayment: b.awaitingOnlinePayment === true }));
  }
  const facts = contactFacts(lead, dnc);
  // The customer's own number (NSM-123456); a customer not numbered yet keeps the older look.
  const stored = lead.customerId ? (await db.doc(`customers/${lead.customerId}`).get()).data()?.customerCode : '';
  const customerCode = lead.customerId ? (typeof stored === 'string' && stored ? stored : `NSM-CU-${lead.customerId.slice(0, 6).toUpperCase()}`) : '';
  return {
    lead: { ...leadRow(leadId, { ...lead, dnc }, now, s), customerCode,
      callbackNote: lead.callbackNote ?? '', consentAtMs: lead.consent?.atMs ?? null, consentText: lead.consent?.text ?? '', closedReason: lead.closedReason ?? '', errorCount: lead.errorCount ?? 0, reached: lead.reached ?? {} },
    activities: history.docs.map((d) => { const a = d.data(); return { id: d.id, type: String(a.type), text: String(a.text), byName: String(a.byName ?? ''), atMs: Number(a.atMs) || 0 }; }),
    events: (session?.events ?? []).map((e: any) => ({ t: String(e.t), at: Number(e.at) })),
    bookings,
    contact: { call: contactProblem(facts, 'call', now, s), whatsapp: contactProblem(facts, 'whatsapp', now, s) },
    rights, staff: rights.assign ? await leadStaff() : [],
  };
});

export const updateLead = onCall({ timeoutSeconds: 30 }, async (request) => {
  const input = (request.data ?? {}) as Record<string, any>;
  const action = text(input.action, 20);
  if (!['note', 'status', 'schedule', 'close', 'dnc', 'assign'].includes(action)) throw bad('Unknown action.');
  const actor = action === 'assign' ? await staff(request.auth, 'view', 'assign') : await staff(request.auth, 'edit');
  const { leadId, ref, lead: before } = await leadById(input.leadId);
  const { settings: s } = await loadLeadSettings();
  const now = Date.now();
  const note = text(input.note, 500);
  const assignee = action === 'assign' && input.staffUid ? (await leadStaff()).find((x) => x.uid === text(input.staffUid, 128)) : undefined;
  if (action === 'assign' && input.staffUid && !assignee) throw bad('That staff member cannot open Customer Leads.');
  if (action === 'dnc' && input.on === false && !actor.isSuper) throw denied('Only the Master account can remove Do Not Contact.');
  if ((action === 'note' || action === 'close' || action === 'dnc') && note.length < 3) throw bad('Write a short note or reason.');

  await db.runTransaction(async (tx) => {
    const l = (await tx.get(ref)).data() as LeadDoc;
    const patch: Record<string, unknown> = { version: (l.version ?? 1) + 1 };
    let line = '';
    if (action === 'note') line = note;
    if (action === 'status') {
      const status = text(input.status, 30);
      if (!['Contacted', 'Interested', 'Not Interested', 'Follow-up Pending'].includes(status) || !(WORK_STATUSES as readonly string[]).includes(status)) throw bad('Choose a status.');
      if (!l.open) throw blocked('This lead is already closed or converted.');
      patch.workStatus = status;
      if (status !== 'Follow-up Pending') { patch.contactedMs = now; patch.nextFollowUpMs = null; }
      line = `Marked ${status}${note ? `: ${note}` : ''}`;
    }
    if (action === 'schedule') {
      const at = Number(input.atMs);
      if (!l.open) throw blocked('This lead is already closed or converted.');
      if (l.dnc) throw blocked('This customer is marked Do Not Contact.');
      if (!(at > now && at < now + 90 * 86400000)) throw bad('Choose a follow-up time within the next 90 days.');
      patch.workStatus = 'Follow-up Scheduled';
      patch.nextFollowUpMs = at;
      line = `Follow-up scheduled for ${new Date(at + 330 * 60000).toISOString().slice(0, 16).replace('T', ' ')}${note ? `: ${note}` : ''}`;
    }
    if (action === 'close') {
      if (!l.open) throw blocked('This lead is already closed or converted.');
      Object.assign(patch, { open: false, workStatus: 'Closed', closedReason: note, closedMs: now, nextFollowUpMs: null });
      line = `Closed: ${note}`;
      const owner = l.customerId ? keyId('customer', l.brand, l.customerId) : keyId('phone', l.brand, last10(l.callbackPhone));
      tx.set(db.doc(`${KEYS}/${owner}`), { closedMs: now }, { merge: true });
    }
    if (action === 'dnc') {
      const on = input.on !== false;
      patch.dnc = on;
      if (on) patch.nextFollowUpMs = null;
      for (const r of dncRefs(l)) tx.set(r, { dnc: on, reason: note, atMs: now, byUid: actor.uid, byName: actor.name });
      line = `${on ? 'Do Not Contact' : 'Do Not Contact removed'}: ${note}`;
    }
    if (action === 'assign') {
      patch.assigneeId = assignee?.uid ?? '';
      patch.assigneeName = assignee?.name ?? '';
      line = assignee ? `Assigned to ${assignee.name}` : 'Assignment removed';
    }
    patch.nextCheckMs = nextCheck({ ...l, ...(patch as Partial<LeadDoc>) } as LeadDoc, now, s);
    tx.update(ref, patch);
    activity(tx, leadId, { type: action, text: line, byUid: actor.uid, byName: actor.name, atMs: now });
    auditInTx(tx, { action: `lead_${action}`, entity: 'customer_lead', entityId: leadId, performedBy: actor.uid, performedByName: actor.name, role: 'admin', previous: { workStatus: before.workStatus, assigneeName: before.assigneeName ?? '' }, next: { line } });
  });
  return { ok: true };
});

export const contactLead = onCall({ timeoutSeconds: 30 }, async (request) => {
  const actor = await staff(request.auth, 'send', 'revealContact');
  const input = (request.data ?? {}) as Record<string, any>;
  const channel: ContactChannel = input.channel === 'whatsapp' ? 'whatsapp' : 'call';
  const { leadId, ref } = await leadById(input.leadId);
  const { settings: s } = await loadLeadSettings(true);
  if (!s.master.enabled) throw blocked('Customer Leads is switched off.');
  const now = Date.now();
  const phone = await db.runTransaction(async (tx) => {
    const l = (await tx.get(ref)).data() as LeadDoc;
    const prefs = await Promise.all(dncRefs(l).map((r) => tx.get(r)));
    const problem = contactProblem(contactFacts(l, prefs.some((p) => p.data()?.dnc === true)), channel, now, s);
    if (problem) throw blocked(problem);
    const number = last10(l.callbackPhone || l.phone);
    // The log entry is written in the same transaction: no entry, no number.
    tx.create(db.collection('customer_number_views').doc(), {
      kind: 'reveal', outcome: 'granted', customerId: l.customerId ?? '', customerCode: l.code, customerName: l.customerName ?? '',
      category: channel === 'call' ? 'Customer lead call' : 'Customer lead WhatsApp', note: `Customer lead ${l.code}`, platform: 'admin',
      actorId: actor.uid, actorName: actor.name, actorRole: actor.isSuper ? 'Master Admin' : 'Staff', at: FieldValue.serverTimestamp(),
    });
    tx.update(ref, { attempts: (l.attempts ?? 0) + 1, lastAttemptMs: now, contactedMs: now, version: (l.version ?? 1) + 1 });
    activity(tx, leadId, { type: 'contact', text: `${channel === 'call' ? 'Call' : 'WhatsApp'} attempt ${(l.attempts ?? 0) + 1} of ${s.followup.maxAttempts}`, byUid: actor.uid, byName: actor.name, atMs: now });
    return number;
  });
  return { phone: `+91${phone}` };
});

export const getLeadAnalytics = onCall({ timeoutSeconds: 60 }, async (request) => {
  await staff(request.auth);
  const f = filtersOf((request.data ?? {}) as Record<string, unknown>);
  const now = Date.now();
  const from = f.from || now - 29 * 86400000, to = f.to || now;
  const [stats, snap] = await Promise.all([
    statsBetween(from, to, f.brand, f.trip),
    db.collection(LEADS).where('createdMs', '>=', from).where('createdMs', '<=', to).orderBy('createdMs', 'desc').limit(2000).get(),
  ]);
  const leads = snap.docs.map((d) => d.data() as LeadDoc).filter((l) => (!f.brand || l.brand === f.brand) && (!f.trip || l.trip?.tripType === f.trip));
  const abandoned = leads.filter((l) => l.abandonedMs);
  const recovered = leads.filter((l) => l.recoveredBy === 'staff' && l.bookingId);
  const callbacks = leads.filter((l) => l.callbackMs);
  // Revenue is counted only from recovered bookings whose trip was completed; open leads are "potential", kept apart.
  let recoveredRevenue = 0;
  for (let i = 0; i < recovered.length; i += 100) {
    const docs = await db.getAll(...recovered.slice(i, i + 100).map((l) => db.doc(`bookings/${l.bookingId}`)));
    for (const d of docs) if (d.data()?.status === 'Completed') recoveredRevenue += Number(d.data()!.fare) || 0;
  }
  const people: Record<string, { name: string; assigned: number; contacted: number; converted: number; overdue: number }> = {};
  for (const l of leads) {
    if (!l.assigneeId) continue;
    const p = (people[l.assigneeId] ??= { name: l.assigneeName ?? 'Staff', assigned: 0, contacted: 0, converted: 0, overdue: 0 });
    p.assigned++;
    if (l.contactedMs) p.contacted++;
    if (l.bookingId) p.converted++;
    if (l.open && l.nextFollowUpMs && l.nextFollowUpMs < now) p.overdue++;
  }
  return {
    from, to, funnel: stats.total, byBrand: stats.byBrand, byTrip: stats.byTrip,
    conversionRate: percent(stats.total.booking, stats.total.visit),
    abandoned: abandoned.length, recoveredCount: recovered.length, selfReturned: leads.filter((l) => l.recoveredBy === 'self').length,
    recoveryRate: percent(recovered.filter((l) => l.abandonedMs).length, abandoned.length),
    callbacks: callbacks.length, callbackConversion: percent(callbacks.filter((l) => l.bookingId).length, callbacks.length),
    recoveredRevenue, potentialRevenue: leads.filter((l) => l.open).reduce((sum, l) => sum + (fareOf(l) ?? 0), 0),
    staff: Object.values(people).sort((a, b) => b.assigned - a.assigned),
    capped: snap.size === 2000,
  };
});

export const exportLeadReport = onCall({ timeoutSeconds: 120 }, async (request) => {
  const actor = await staff(request.auth, 'export');
  const f = filtersOf((request.data ?? {}) as Record<string, unknown>);
  const { settings: s } = await loadLeadSettings();
  const now = Date.now();
  const rows = [...await leadsOf(true, f, 1000), ...await leadsOf(false, f, 1000)].map((x) => leadRow(x.id, x.l, now, s)).filter((r) => matches(r, f));
  await db.runTransaction(async (tx) => {
    auditInTx(tx, { action: 'lead_report_exported', entity: 'customer_lead', entityId: 'report', performedBy: actor.uid, performedByName: actor.name, role: 'admin', next: { rows: rows.length } });
  });
  return { rows };
});

// ── Settings ───────────────────────────────────────────────────────────────

export const getLeadSettings = onCall({ timeoutSeconds: 30 }, async (request) => {
  const actor = await staff(request.auth);
  const d = (await db.doc(CONFIG).get()).data();
  return {
    settings: leadSettingsOf(d?.settings), defaults: defaultLeadSettings(), version: Number(d?.version) || 0,
    updatedByName: String(d?.updatedByName ?? ''), updatedAtMs: Number(d?.updatedAtMs) || null,
    limits: NUMBER_LIMITS, sensitive: SENSITIVE_KEYS, retention: RETENTION_PROPOSED, consent: CONSENT_TEXT,
    staff: await leadStaff(), rights: rightsOf(actor),
  };
});

async function writeSettings(actor: AdminAccess, next: LeadSettings, expectedVersion: number | null, reason: string) {
  const ref = db.doc(CONFIG);
  const now = Date.now();
  const version = await db.runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data();
    const current = Number(d?.version) || 0;
    if (expectedVersion !== null && expectedVersion !== current) throw blocked('The settings were changed by someone else. Reload and review them before saving.');
    const before = leadSettingsOf(d?.settings);
    const changes = settingChanges(before, next);
    if (!changes.length) throw blocked('Nothing was changed.');
    if (!actor.isSuper && changes.some((c) => (SENSITIVE_KEYS as readonly string[]).includes(c.key))) {
      throw denied('Only the Master account can change the system, tracking or contact permission switches.');
    }
    const v = current + 1;
    tx.set(ref, { settings: next, version: v, updatedByName: actor.name, updatedAtMs: now });
    tx.create(db.doc(`${HISTORY}/${v}`), { version: v, settings: next, previous: before, changes, reason, byUid: actor.uid, byName: actor.name, atMs: now, at: FieldValue.serverTimestamp() });
    auditInTx(tx, {
      action: 'lead_settings_saved', entity: 'settings', entityId: 'customer_leads', performedBy: actor.uid, performedByName: actor.name, role: 'admin',
      previous: Object.fromEntries(changes.map((c) => [c.key, c.from])), next: Object.fromEntries(changes.map((c) => [c.key, c.to])), reason,
    });
    return v;
  });
  clearLeadSettingsCache();
  return { version };
}

const reasonOf = (v: unknown) => {
  const reason = text(v, 300);
  if (reason.length < 5) throw bad('Write the reason for this change (at least 5 characters).');
  return reason;
};

export const saveLeadSettings = onCall({ timeoutSeconds: 30 }, async (request) => {
  const actor = await staff(request.auth, 'view', 'manageSettings');
  const input = (request.data ?? {}) as Record<string, unknown>;
  const problem = settingsProblem(input.settings);
  if (problem) throw bad(problem);
  return writeSettings(actor, leadSettingsOf(input.settings), typeof input.expectedVersion === 'number' ? input.expectedVersion : null, reasonOf(input.reason));
});

export const getLeadSettingsHistory = onCall({ timeoutSeconds: 30 }, async (request) => {
  await staff(request.auth, 'view', 'viewAudit');
  const snap = await db.collection(HISTORY).orderBy('version', 'desc').limit(50).get();
  return { rows: snap.docs.map((d) => { const h = d.data(); return { version: Number(h.version), changes: h.changes ?? [], reason: String(h.reason ?? ''), byName: String(h.byName ?? ''), atMs: Number(h.atMs) || 0 }; }) };
});

export const restoreLeadSettings = onCall({ timeoutSeconds: 30 }, async (request) => {
  const actor = await staff(request.auth, 'view', 'manageSettings', 'viewAudit');
  const input = (request.data ?? {}) as Record<string, unknown>;
  const version = Number(input.version);
  if (!Number.isInteger(version) || version < 1) throw bad('Choose a saved version.');
  const old = (await db.doc(`${HISTORY}/${version}`).get()).data();
  if (!old) throw new HttpsError('not-found', 'That version no longer exists.');
  return writeSettings(actor, leadSettingsOf(old.settings), null, `Restored version ${version}: ${reasonOf(input.reason)}`);
});
