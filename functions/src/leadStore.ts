// Customer Leads: what the public calls, the booking hooks, the sweep and the admin calls share.
// Every collection here is server-only: firestore.rules has no match for them, so its default deny applies.
//
//   lead_config/current        the office's settings (not under settings/, which any signed-in rider can read)
//   lead_config_history/{v}    every saved change: old and new values, who, when, why
//   lead_config/notify         when each kind of lead notification was last raised
//   lead_sessions/{id}         one browser visit
//   customer_leads/{id}        a signed-in customer's journey, or a callback request; activities/ is its history
//   lead_keys/{hash}           the one open lead of a customer (or callback number) on a brand
//   contact_preferences/{hash} Do Not Contact, kept even if the lead is gone
//   lead_daily_stats/{day_brand} funnel counters
import { createHash } from 'crypto';
import { FieldValue, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { notify } from './notify';
import {
  FunnelStep, LeadBrand, LeadSettings, NotifyKey, Reached, istClock, leadSettingsOf, withinHours,
} from './domain/leads';

export const SESSIONS = 'lead_sessions';
export const LEADS = 'customer_leads';
export const KEYS = 'lead_keys';
export const PREFS = 'contact_preferences';
export const STATS = 'lead_daily_stats';
export const CONFIG = 'lead_config/current';
export const HISTORY = 'lead_config_history';
export const NOTIFY_STATE = 'lead_config/notify';

export const sha = (v: string) => createHash('sha256').update(v).digest('hex');
export const keyId = (kind: 'customer' | 'phone', brand: string, value: string) => sha(`${kind}|${brand}|${value}`).slice(0, 40);
export const dncIds = (customerId?: string, phone10?: string): string[] =>
  [customerId ? sha(`uid|${customerId}`).slice(0, 40) : '', phone10 ? sha(`phone|${phone10}`).slice(0, 40) : ''].filter(Boolean);
export const last10 = (v: unknown): string => { const d = typeof v === 'string' ? v.replace(/\D/g, '') : ''; return d.length >= 10 ? d.slice(-10) : ''; };
/** The India calendar day, "2026-12-06". */
export const istDay = (now: number) => new Date(now + 330 * 60000).toISOString().slice(0, 10);

// ── Settings ───────────────────────────────────────────────────────────────

let cache: { at: number; settings: LeadSettings; version: number } | null = null;
const CACHE_MS = 20000;
export const clearLeadSettingsCache = () => { cache = null; };

/** The saved settings; a change is in force on every server instance within 20 seconds, with no deployment. */
export async function loadLeadSettings(fresh = false): Promise<{ settings: LeadSettings; version: number }> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache;
  const d = (await db.doc(CONFIG).get()).data();
  cache = { at: Date.now(), settings: leadSettingsOf(d?.settings), version: Number(d?.version) || 0 };
  return cache;
}

// ── Records ────────────────────────────────────────────────────────────────

export interface TripInfo { tripType?: string; pickup?: string; drop?: string; pickupAt?: string; categoryId?: string; categoryName?: string }
export interface FareInfo { from: number; byCategory: Record<string, number>; atMs: number }

export interface LeadDoc {
  code: string; brand: LeadBrand; platform: string; open: boolean; version: number;
  customerId?: string; customerName?: string; phone?: string; callbackPhone?: string; sessionId?: string;
  reached: Reached; trip: TripInfo; fare?: FareInfo | null;
  createdMs: number; lastActivityMs: number; nextCheckMs?: number | null;
  workStatus: string; assistance: boolean; dnc: boolean;
  consent?: { callback: boolean; atMs: number; textVersion: number; lang: string; text: string } | null;
  callbackMs?: number; callbackNote?: string;
  assigneeId?: string; assigneeName?: string; nextFollowUpMs?: number | null;
  attempts: number; lastAttemptMs: number; contactedMs?: number;
  abandonedMs?: number; errorCount: number;
  bookingId?: string; bookingCode?: string; convertedMs?: number; recoveredBy?: 'staff' | 'self' | '';
  closedReason?: string; closedMs?: number;
  notified?: Partial<Record<NotifyKey | 'escalated', number>>;
}

export const leadCode = (id: string) => `LD-${id.slice(0, 6).toUpperCase()}`;
export const tripKey = (t?: TripInfo) => (t?.tripType || '').replace(/[^A-Za-z]/g, '') || 'unknown';

/** Adds one to each funnel step a visit reached for the first time. Reports by trip type start once a trip type is known. */
export function countSteps(tx: Transaction, day: string, brand: string, trip: string, steps: FunnelStep[]): void {
  if (!steps.length) return;
  const f: Record<string, unknown> = {};
  const t: Record<string, unknown> = {};
  for (const s of steps) { f[s] = FieldValue.increment(1); t[s] = FieldValue.increment(1); }
  tx.set(db.doc(`${STATS}/${day}_${brand}`), { day, brand, f, t: { [trip]: t } }, { merge: true });
}

export function activity(tx: Transaction, leadId: string, row: { type: string; text: string; byUid?: string; byName?: string; atMs: number }): void {
  tx.create(db.collection(`${LEADS}/${leadId}/activities`).doc(), { ...row, at: FieldValue.serverTimestamp() });
}

/** The next moment something time-based can happen to an open lead, so the sweep reads only the leads that are due. */
export function nextCheck(l: LeadDoc, now: number, s: LeadSettings): number | null {
  if (!l.open) return null;
  const t = s.timing;
  const times = [t.fareIdleMinutes, t.loggedInMinutes, t.incompleteMinutes, t.abandonedMinutes].map((m) => l.lastActivityMs + m * 60000);
  times.push(l.lastActivityMs + s.followup.closeAfterDays * 86400000);
  if (l.nextFollowUpMs) times.push(l.nextFollowUpMs, l.nextFollowUpMs > now ? l.nextFollowUpMs : now + s.followup.reminderMinutes * 60000);
  const future = times.filter((x) => x > now);
  return future.length ? Math.min(...future) : now + 3600000;
}

// ── Staff notifications ────────────────────────────────────────────────────

const TITLE: Record<NotifyKey, string> = {
  callback: 'Callback requested', payment: 'Payment needs help', overdue: 'Follow-up overdue', loggedIn: 'Signed in, not booked',
  fareEnquiry: 'Fare enquiry', incomplete: 'Booking incomplete', abandoned: 'Booking abandoned',
};

/**
 * Raises one in-app alert for the office, following the notification controls. Returns false when it must be tried again
 * later (outside office hours with "hold", or inside the cooldown), true when it was sent or is switched off.
 * The shared admin inbox is read by every staff member, so no mobile number is ever written into it.
 */
export async function raiseLeadAlert(event: NotifyKey, ref: string, body: string, s: LeadSettings, now: number, opts: { bucket?: string; critical?: boolean } = {}): Promise<boolean> {
  if (!s.master.enabled || !s.master.notifications || !s.notify.events[event]) return true;
  const inHours = withinHours(now, s.notify.officeStart, s.notify.officeEnd);
  if (!inHours && s.notify.afterHours === 'hold') return false;
  const state = db.doc(NOTIFY_STATE);
  const free = await db.runTransaction(async (tx) => {
    const last = Number((await tx.get(state)).data()?.last?.[event]) || 0;
    if (now - last < s.notify.cooldownMinutes * 60000) return false;
    tx.set(state, { last: { [event]: now } }, { merge: true });
    return true;
  });
  if (!free) return false;
  await notify({
    recipientType: 'admin', recipientId: 'admin', category: 'general', sound: 'general',
    severity: opts.critical ? 'critical' : s.notify.high[event] ? 'warning' : 'info',
    // push is what makes the open admin pop up and sound; without it the alert only waits in the list.
    push: s.notify.sound && inHours,
    title: TITLE[event], message: body, cta: { label: 'Open Customer Leads', page: 'customer-leads' },
    dedupeKey: `lead_${event}_${ref}_${opts.bucket ?? ''}`,
    meta: { leadEvent: event, leadBadge: s.notify.badge },
  }).catch((err) => console.warn('lead notification failed', err));
  return true;
}

export const alertBody = (l: Pick<LeadDoc, 'code' | 'customerName' | 'trip'>, now: number) =>
  [l.code, l.customerName || 'Visitor', l.trip?.pickup && l.trip?.drop ? `${l.trip.pickup} → ${l.trip.drop}` : l.trip?.pickup || '', istClock(now)].filter(Boolean).join(' · ');
