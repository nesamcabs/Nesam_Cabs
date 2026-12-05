// The office switches of the admin "Updates" folder (settings/updates). Everything is off until the office turns it on.
// Pure. The admin copy is admin/src/domain/updates.ts; the apps read only the parts they apply themselves.
import { AUTO_PUBLISH_TRIP_TYPES, type AutoPublishTripType } from './publishing';

export interface SosRule {
  /** A customer's SOS is sent to the office contacts at once. */
  officeAlert: boolean;
  /** The Driver app offers "Alert NESAM office". */
  driverSos: boolean;
  /** Services the office switched SOS messages off for. */
  skip: AutoPublishTripType[];
}

export interface LowRatingRule {
  on: boolean;
  /** A rating of this many stars or fewer counts. */
  stars: number;
  /** This many of them… */
  count: number;
  /** …within this many days. */
  days: number;
  action: 'alert' | 'suspend';
  skip: AutoPublishTripType[];
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const within = (v: unknown, def: number, min: number, max: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : def);
const skipOf = (v: unknown): AutoPublishTripType[] => AUTO_PUBLISH_TRIP_TYPES.filter((t) => Array.isArray(v) && v.includes(t));

export function sosRuleOf(settings: unknown): SosRule {
  const r = obj(obj(settings).sos);
  return { officeAlert: r.officeAlert === true, driverSos: r.driverSos === true, skip: skipOf(r.skip) };
}

export function lowRatingRuleOf(settings: unknown): LowRatingRule {
  const r = obj(obj(settings).lowRating);
  return {
    on: r.on === true,
    stars: within(r.stars, 2, 1, 3),
    count: within(r.count, 3, 1, 20),
    days: within(r.days, 30, 1, 365),
    action: r.action === 'suspend' ? 'suspend' : 'alert',
    skip: skipOf(r.skip),
  };
}

export interface CountedRating { stars: number; atMs: number; service: AutoPublishTripType }

/** Whether a driver's ratings have reached the rule. `sinceMs`: ratings up to the last action are not counted again. */
export function lowRatingsReached(rule: LowRatingRule, ratings: readonly CountedRating[], nowMs: number, sinceMs = 0): number {
  const from = Math.max(nowMs - rule.days * 86400000, sinceMs);
  const n = ratings.filter((r) => r.stars >= 1 && r.stars <= rule.stars && r.atMs > from && !rule.skip.includes(r.service)).length;
  return rule.on && n >= rule.count ? n : 0;
}

/** Office contacts for SOS messages: valid email addresses and Indian mobile numbers (+91…), at most five of each. */
export function sosContactsOf(raw: unknown): { emails: string[]; phones: string[] } {
  const list = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\n,;]+/) : []).map((x) => String(x).trim()).filter(Boolean);
  const emails = [...new Set(list(obj(raw).emails).map((e) => e.toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)))].slice(0, 5);
  const phones = [...new Set(list(obj(raw).phones).map((p) => p.replace(/[\s-]/g, '').replace(/^(\+?91|0)(?=\d{10}$)/, '')).filter((p) => /^[6-9]\d{9}$/.test(p)).map((p) => `+91${p}`))].slice(0, 5);
  return { emails, phones };
}

// ── Support numbers ──────────────────────────────────────────────────────

/** Each audience has its own support number. The first three are the customer brands (mailer.ts BrandId). */
export const SUPPORT_AUDIENCES = ['nesam', 'people_taxi', 'onewaycarrentals', 'driver', 'vendor'] as const;
export type SupportAudience = (typeof SUPPORT_AUDIENCES)[number];
/** Ten-digit Indian mobile numbers; `whatsapp` falls back to the call number. */
export interface SupportNumber { phone: string; whatsapp: string }

export const mobileOf = (v: unknown): string => {
  const d = String(v ?? '').replace(/[\s-]/g, '').replace(/^(\+?91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(d) ? d : '';
};

/** Only the audiences the office switched on with a valid number; the rest keep the built-in one. */
export function supportNumbersOf(settings: unknown): Partial<Record<SupportAudience, SupportNumber>> {
  const all = obj(obj(settings).support);
  const out: Partial<Record<SupportAudience, SupportNumber>> = {};
  for (const a of SUPPORT_AUDIENCES) {
    const r = obj(all[a]);
    const phone = r.on === true ? mobileOf(r.phone) : '';
    if (phone) out[a] = { phone, whatsapp: mobileOf(r.whatsapp) || phone };
  }
  return out;
}

// ── TDS on partner payouts ───────────────────────────────────────────────

export interface TdsFields { tdsPercent: number; tdsAmount: number; payableAmount: number }

/**
 * What to record on a payout of `amount` rupees. The wallet is debited the whole amount; the office transfers
 * `payableAmount` and the rest is the TDS it deposits. Nothing unless the office switched it on for that partner.
 */
export function tdsFields(settings: unknown, role: 'driver' | 'vendor', amount: number): TdsFields | Record<string, never> {
  const r = obj(obj(obj(settings).tds)[role]);
  const percent = typeof r.percent === 'number' && r.percent > 0 && r.percent <= 30 ? Math.round(r.percent * 100) / 100 : 0;
  if (r.on !== true || !percent || !(amount > 0)) return {};
  const tdsAmount = Math.round((amount * percent) / 100);
  return { tdsPercent: percent, tdsAmount, payableAmount: Math.round((amount - tdsAmount) * 100) / 100 };
}

// ── Security deposit before a new duty ───────────────────────────────────

/** How much of the mandatory deposit is still to pay when it stops a new duty; 0 when nothing stops it. */
export function depositShortfall(settings: unknown, kind: 'driver' | 'vendor', policy: unknown, deposit: unknown): number {
  if (obj(obj(settings).depositGate)[kind] !== true) return 0;
  const p = obj(policy);
  // The same fields the Security Deposit page saves.
  const amount = p[`${kind}Amount`];
  const required = p[`${kind}Required`] === true && typeof amount === 'number' ? Math.max(0, amount) : 0;
  if (!required) return 0;
  const d = obj(deposit);
  const held = d.status === 'Active' && typeof d.amount === 'number' ? d.amount : 0;
  return Math.max(0, required - held);
}

// ── The partner's share of a customer no-show charge ─────────────────────

export interface NoShowShareRule {
  on: boolean;
  mode: 'percent' | 'amount';
  driver: number;
  vendor: number;
  skip: AutoPublishTripType[];
}

export function noShowShareOf(settings: unknown): NoShowShareRule {
  const r = obj(obj(settings).noShowShare);
  const mode = r.mode === 'amount' ? 'amount' : 'percent';
  const value = (v: unknown): number => (typeof v === 'number' && v > 0 && v <= (mode === 'percent' ? 100 : 100000) ? v : 0);
  return { on: r.on === true, mode, driver: value(r.driver), vendor: value(r.vendor), skip: skipOf(r.skip) };
}

/** Rupees to credit. Only money the customer actually paid is shared, and never more than the charge. */
export function noShowShareAmount(rule: NoShowShareRule, role: 'driver' | 'vendor', charge: number, paid: number, service: AutoPublishTripType): number {
  const collected = Math.max(0, Math.min(charge || 0, paid || 0));
  const value = rule[role];
  if (!rule.on || !value || !collected || rule.skip.includes(service)) return 0;
  return Math.floor(rule.mode === 'percent' ? (collected * value) / 100 : Math.min(value, collected));
}

// ── Deleting old photos by hand ──────────────────────────────────────────

/** The office may delete only photos at least this old. */
export const CLEANUP_MIN_DAYS = 90;
export type CleanupKind = 'trip' | 'duty';

/**
 * What a stored file is, or null when it must never be deleted here. Only the camera-session photos of a trip or a duty
 * match: licences, vehicle papers, KYC files and toll receipts are not under a "verification" folder of these two.
 */
export function cleanupPhotoOf(path: string): { kind: CleanupKind; refId: string } | null {
  const m = /^drivers\/[^/]+\/(trips|shifts)\/([^/]+)\/verification\/[^/]+\/[^/]+\.jpg$/.exec(path);
  return m ? { kind: m[1] === 'trips' ? 'trip' : 'duty', refId: m[2]! } : null;
}
