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
