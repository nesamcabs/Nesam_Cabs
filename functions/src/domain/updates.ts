// The office switches of the admin "Updates" folder (settings/updates). Everything is off until the office turns it on.
// Pure. The admin copy is admin/src/domain/updates.ts; the apps read only the parts they apply themselves.
import { depositDueOf } from './securityDeposit';
import { AUTO_PUBLISH_TRIP_TYPES, type AutoPublishTripType } from './publishing';
import { SERVICE_KEYS, type ServiceKey } from './serviceAvailability';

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
  // DVF-14 (11 Dec 2026): SOS is on unless the office switches it off (explicit false). A safety button must not
  // depend on someone remembering to turn it on.
  return { officeAlert: r.officeAlert !== false, driverSos: r.driverSos !== false, skip: skipOf(r.skip) };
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
  return depositDueOf(kind, policy, deposit);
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

// ── Pause new work (Updates → Pause New Work). A copy lives in admin/src/domain/updates.ts: keep them in step ──

export type PauseKey = 'customer' | 'partner';
export interface PauseRule { on: boolean; message: string }
export const PAUSE_MESSAGE_MAX = 160;
export const PAUSE_DEFAULT_MESSAGE: Record<PauseKey, string> = {
  customer: 'New bookings are paused for a short while. Please try again later.',
  partner: 'Taking new duties is paused for a short while. Your running trips are not affected.',
};
/** The functions that START new work; nothing a running trip needs is ever listed. */
export const PAUSED_CALLABLES: Record<string, PauseKey> = {
  createBooking: 'customer',
  claimMarketplaceDuty: 'partner',
  submitMarketplaceBid: 'partner',
  createLocalShift: 'partner',
};

export function pauseRuleOf(settings: unknown, key: PauseKey): PauseRule {
  const r = obj(obj(obj(settings).pause)[key]);
  const text = typeof r.message === 'string' ? r.message.trim().slice(0, PAUSE_MESSAGE_MAX) : '';
  return { on: r.on === true, message: text || PAUSE_DEFAULT_MESSAGE[key] };
}

// ── Expired papers take a driver offline (Updates → Expired Papers). A copy lives in admin/src/domain/updates.ts ──

export function expiryOfflineOn(settings: unknown): boolean {
  return obj(obj(settings).expiryOffline).on === true;
}

// ── Service area: the states customers may book a pickup from (Updates → Service Area). Copy in admin/src/domain/updates.ts ──

/** `closed`: for a state that is open, the services switched OFF for a pickup there (state code → services). */
export interface ServiceArea { on: boolean; states: string[]; message: string; closed: Record<string, ServiceKey[]> }
export const SERVICE_AREA_DEFAULT_MESSAGE = 'We do not serve this pickup place yet. Please choose a pickup inside our service area.';
export function serviceAreaOf(settings: unknown): ServiceArea {
  const r = obj(obj(settings).serviceArea);
  const states = Array.isArray(r.states) ? [...new Set(r.states.filter((s): s is string => typeof s === 'string' && /^\d{2}$/.test(s)))] : [];
  const message = typeof r.message === 'string' ? r.message.trim().slice(0, PAUSE_MESSAGE_MAX) : '';
  const closed: Record<string, ServiceKey[]> = {};
  for (const [code, list] of Object.entries(obj(r.closed))) {
    if (!/^\d{2}$/.test(code) || !Array.isArray(list)) continue;
    const keys = SERVICE_KEYS.filter((k) => list.includes(k));
    if (keys.length) closed[code] = keys;
  }
  return { on: r.on === true, states, message: message || SERVICE_AREA_DEFAULT_MESSAGE, closed };
}
/** Whether a pickup in state `stateCode` has `key` switched off (only while the service area is on and the state is open). Unknown state: never. */
export function serviceClosedInState(rule: ServiceArea, stateCode: string, key: ServiceKey): boolean {
  if (!rule.on || !/^\d{2}$/.test(stateCode) || !rule.states.includes(stateCode)) return false;
  return rule.closed[stateCode]?.includes(key) === true;
}
/** Every service switched off for a pickup in `stateCode` (what the customer sites show as "Coming soon"). */
export function servicesClosedInState(rule: ServiceArea, stateCode: string): ServiceKey[] {
  return SERVICE_KEYS.filter((k) => serviceClosedInState(rule, stateCode, k));
}
/** Whether a pickup in GST state `stateCode` may be booked. A pickup whose state is unknown is never refused. */
export function pickupAllowed(rule: ServiceArea, stateCode: string): boolean {
  if (!rule.on || !rule.states.length || !/^\d{2}$/.test(stateCode)) return true;
  return rule.states.includes(stateCode);
}

// ── Weekly incentive for partners (Updates → Incentive). Copy in admin/src/domain/updates.ts ──

export interface IncentiveRule { on: boolean; trips: number; bonus: number; drivers: boolean; vendors: boolean; who: 'all' | 'selected'; driverIds: string[] }
export const INCENTIVE_CHOSEN_MAX = 500;
export const INCENTIVE_LIMITS = { trips: { min: 1, max: 500 }, bonus: { min: 1, max: 100000 } } as const;
export function incentiveOf(settings: unknown): IncentiveRule {
  const r = obj(obj(settings).incentive);
  const whole = (v: unknown, def: number, min: number, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : def);
  return {
    on: r.on === true, trips: whole(r.trips, 10, INCENTIVE_LIMITS.trips.min, INCENTIVE_LIMITS.trips.max), bonus: whole(r.bonus, 500, INCENTIVE_LIMITS.bonus.min, INCENTIVE_LIMITS.bonus.max),
    drivers: r.drivers !== false, vendors: r.vendors === true,
    who: r.who === 'selected' ? 'selected' : 'all',
    driverIds: Array.isArray(r.driverIds) ? [...new Set(r.driverIds.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(x)))].slice(0, INCENTIVE_CHOSEN_MAX) : [],
  };
}
/** Drivers the office blocked from the incentive of one week (settings/updates.incentiveBlocks[week]). */
export function incentiveBlocksOf(settings: unknown, week: string): string[] {
  const list = obj(obj(settings).incentiveBlocks)[week];
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
}
/** The Monday-to-Sunday week (India time) that ended last, as '2026-W49' style key plus its bounds in ms. */
export function lastWeekIST(nowMs: number): { key: string; startMs: number; endMs: number } {
  const IST = 19800000;
  const local = new Date(nowMs + IST);
  const day = (local.getUTCDay() + 6) % 7; // Monday = 0
  const thisMonday = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - day) - IST;
  const startMs = thisMonday - 7 * 86400000;
  const s = new Date(startMs + IST);
  const key = `${s.getUTCFullYear()}-${String(s.getUTCMonth() + 1).padStart(2, '0')}-${String(s.getUTCDate()).padStart(2, '0')}`;
  return { key, startMs, endMs: thisMonday };
}
/** The Monday-to-Sunday week (India time) that is running now: same key format as lastWeekIST. */
export function thisWeekIST(nowMs: number): { key: string; startMs: number; endMs: number } {
  return lastWeekIST(nowMs + 7 * 86400000);
}
// ── One phone, many IDs (Updates → Shared Phones). Copy in admin/src/domain/updates.ts ──

export interface SharedPhoneRule { on: boolean; maxIds: number; action: 'alert' | 'block' }
export const SHARED_PHONE_LIMITS = { min: 1, max: 10 } as const;
/** Who a phone rule is for: a NESAM Driver (owner driver), a Fleet Driver (a partner driver) or a NESAM Partner. */
export type SharedPhoneWho = 'driver' | 'fleet' | 'vendor';
export const SHARED_PHONE_WHO: readonly SharedPhoneWho[] = ['driver', 'fleet', 'vendor'];
export const sharedPhoneWhoOf = (role: 'driver' | 'vendor', vendorId: unknown): SharedPhoneWho => (role === 'vendor' ? 'vendor' : typeof vendorId === 'string' && vendorId ? 'fleet' : 'driver');
function oneSharedPhoneRule(r: Record<string, unknown>): SharedPhoneRule {
  const n = typeof r.maxIds === 'number' && Number.isInteger(r.maxIds) && r.maxIds >= SHARED_PHONE_LIMITS.min && r.maxIds <= SHARED_PHONE_LIMITS.max ? r.maxIds : 2;
  return { on: r.on === true, maxIds: n, action: r.action === 'block' ? 'block' : 'alert' };
}
/** One rule for each kind of ID. A rule saved before the split (on / maxIds / action at the top) applies to all three until saved again. */
export function sharedPhoneRuleOf(settings: unknown, who: SharedPhoneWho = 'driver'): SharedPhoneRule {
  const r = obj(obj(settings).sharedPhones);
  const own = obj(r[who]);
  return oneSharedPhoneRule(Object.keys(own).length ? own : r);
}
/** `others` = how many other IDs already use this phone. True when adding one more passes the limit. */
export function sharedPhoneOver(rule: SharedPhoneRule, others: number): boolean {
  return rule.on && others + 1 > rule.maxIds;
}

// ── Commission for duties with no partner rate (Updates → Commission). Copy in admin/src/domain/updates.ts ──

export const COMMISSION_MAX = 50;
export interface CommissionRow { on: boolean; percent: number }
export const validCommissionPercent = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= COMMISSION_MAX && Math.abs(v * 10 - Math.round(v * 10)) < 1e-9;
export function commissionRowOf(settings: unknown, type: AutoPublishTripType): CommissionRow {
  const r = obj(obj(obj(settings).commission)[type]);
  return { on: r.on === true && validCommissionPercent(r.percent), percent: validCommissionPercent(r.percent) ? r.percent : 0 };
}
/** The trip types whose duties, when they have no partner rate, are paid fare (without GST) minus this percentage. */
export function commissionFallbackOf(settings: unknown): Record<string, { rate: number }> {
  const out: Record<string, { rate: number }> = {};
  for (const t of AUTO_PUBLISH_TRIP_TYPES) {
    const row = commissionRowOf(settings, t);
    if (row.on) out[t] = { rate: row.percent };
  }
  return out;
}
