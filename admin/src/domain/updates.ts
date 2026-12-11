// The switches of the "Updates" folder (settings/updates). A copy of functions/src/domain/updates.ts plus the app update
// part the three apps read (their utils/appUpdate.ts): keep keys and defaults in step. Everything is off until switched on.
import { AUTO_PUBLISH_TRIP_TYPES, type AutoPublishTripType } from "./publishing";
import { SERVICE_KEYS, type ServiceKey } from "./serviceAvailability";

export interface SosRule { officeAlert: boolean; driverSos: boolean; skip: AutoPublishTripType[] }
export interface LowRatingRule { on: boolean; stars: number; count: number; days: number; action: "alert" | "suspend"; skip: AutoPublishTripType[] }
export type AppKey = "driver" | "vendor" | "customer";
export interface AppUpdateRule { on: boolean; minVersion: string; url: string }

export const APP_NAMES: Record<AppKey, string> = { driver: "NESAM Driver app", vendor: "NESAM Partner app", customer: "NESAM customer app" };
export const STORE_URL: Record<AppKey, string> = {
  driver: "https://play.google.com/store/apps/details?id=com.nesamtours.driver",
  vendor: "https://play.google.com/store/apps/details?id=com.nesamtours.vendor",
  customer: "https://play.google.com/store/apps/details?id=com.nesamtours.customer",
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const within = (v: unknown, def: number, min: number, max: number): number => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : def);
const skipOf = (v: unknown): AutoPublishTripType[] => AUTO_PUBLISH_TRIP_TYPES.filter((t) => Array.isArray(v) && v.includes(t));

export function sosRuleOf(settings: unknown): SosRule {
  const r = obj(obj(settings).sos);
  // DVF-14 (11 Dec 2026): on unless switched off, as the server reads it (functions/src/domain/updates.ts).
  return { officeAlert: r.officeAlert !== false, driverSos: r.driverSos !== false, skip: skipOf(r.skip) };
}

export function lowRatingRuleOf(settings: unknown): LowRatingRule {
  const r = obj(obj(settings).lowRating);
  return {
    on: r.on === true, stars: within(r.stars, 2, 1, 3), count: within(r.count, 3, 1, 20), days: within(r.days, 30, 1, 365),
    action: r.action === "suspend" ? "suspend" : "alert", skip: skipOf(r.skip),
  };
}

export function appUpdateRuleOf(settings: unknown, app: AppKey): AppUpdateRule {
  const r = obj(obj(obj(settings).appUpdate)[app]);
  return {
    on: r.on === true,
    minVersion: typeof r.minVersion === "string" ? r.minVersion : "",
    url: typeof r.url === "string" && r.url ? r.url : STORE_URL[app],
  };
}

/** Why an app's rule cannot be saved ('' when it can). */
export function appUpdateProblem(rule: AppUpdateRule): string {
  if (!rule.on) return "";
  if (!/^\d{1,3}(\.\d{1,3}){0,2}$/.test(rule.minVersion.trim())) return "Enter the version like 1.0.1";
  return /^https:\/\/\S+$/.test(rule.url.trim()) ? "" : "The store link must start with https://";
}

// ── Support numbers (copy of functions/src/domain/updates.ts) ────────────

export const SUPPORT_AUDIENCES = ["nesam", "people_taxi", "onewaycarrentals", "driver", "vendor"] as const;
export type SupportAudience = (typeof SUPPORT_AUDIENCES)[number];
export const SUPPORT_NAMES: Record<SupportAudience, string> = {
  nesam: "NESAM Cabs customers", people_taxi: "People Taxi customers", onewaycarrentals: "One Way Car Rentals customers",
  driver: "Nesam Drivers and Fleet Drivers", vendor: "Nesam Partners",
};
export const BUILT_IN_SUPPORT: Record<SupportAudience, string> = {
  nesam: "9025099990", people_taxi: "9025099990", onewaycarrentals: "9025099990", driver: "9025033330", vendor: "9025033330",
};
export interface SupportRow { on: boolean; phone: string; whatsapp: string }

export function supportRowOf(settings: unknown, audience: SupportAudience): SupportRow {
  const r = obj(obj(obj(settings).support)[audience]);
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return { on: r.on === true, phone: str(r.phone), whatsapp: str(r.whatsapp) };
}

/** Why a row cannot be saved ('' when it can). */
export function supportProblem(row: SupportRow): string {
  const ten = /^[6-9]\d{9}$/;
  if (row.on && !ten.test(row.phone)) return "Enter a 10-digit mobile number";
  return !row.whatsapp || ten.test(row.whatsapp) ? "" : "The WhatsApp number needs 10 digits";
}

// ── TDS on partner payouts ───────────────────────────────────────────────

export type TdsRole = "driver" | "vendor";
export const TDS_NAMES: Record<TdsRole, string> = { driver: "Nesam Drivers", vendor: "Nesam Partners" };
export interface TdsRow { on: boolean; percent: number }

export function tdsRowOf(settings: unknown, role: TdsRole): TdsRow {
  const r = obj(obj(obj(settings).tds)[role]);
  return { on: r.on === true, percent: typeof r.percent === "number" && r.percent > 0 && r.percent <= 30 ? r.percent : 0 };
}

/** The TDS on a payout of `amount` rupees, as the server records it; null when none applies. */
export function tdsOn(settings: unknown, role: TdsRole, amount: number): { percent: number; tds: number; payable: number } | null {
  const row = tdsRowOf(settings, role);
  if (!row.on || !row.percent || !(amount > 0)) return null;
  const percent = Math.round(row.percent * 100) / 100;
  const tds = Math.round((amount * percent) / 100);
  return { percent, tds, payable: Math.round((amount - tds) * 100) / 100 };
}

// ── Deposit before a new duty, and the no-show share (copy of functions/src/domain/updates.ts) ──

export interface DepositGate { driver: boolean; vendor: boolean }
export function depositGateOf(settings: unknown): DepositGate {
  const r = obj(obj(settings).depositGate);
  return { driver: r.driver === true, vendor: r.vendor === true };
}

export interface NoShowShareRule { on: boolean; mode: "percent" | "amount"; driver: number; vendor: number; skip: AutoPublishTripType[] }
export function noShowShareOf(settings: unknown): NoShowShareRule {
  const r = obj(obj(settings).noShowShare);
  const mode = r.mode === "amount" ? "amount" : "percent";
  const value = (v: unknown): number => (typeof v === "number" && v > 0 && v <= (mode === "percent" ? 100 : 100000) ? v : 0);
  return { on: r.on === true, mode, driver: value(r.driver), vendor: value(r.vendor), skip: skipOf(r.skip) };
}

/** The server's own minimum age for deleting photos. */
export const CLEANUP_MIN_DAYS = 90;

// ── Pay to confirm a cash duty (copy of functions/src/domain/payToConfirm.ts) ──

export interface PayToConfirmRule { on: boolean; minutes: number; penalty: number; maxOpen: number; skip: AutoPublishTripType[] }
export const PAY_MINUTES = { def: 30, min: 5, max: 720 } as const;
export const PAY_PENALTY_MAX = 100000;
/** Duties a partner may hold unpaid at once; 0 = no limit. */
export const PAY_MAX_OPEN = 50;
export function payToConfirmOf(settings: unknown): PayToConfirmRule {
  const r = obj(obj(settings).payToConfirm);
  const whole = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : def);
  return { on: r.on === true, minutes: whole(r.minutes, PAY_MINUTES.def, PAY_MINUTES.min, PAY_MINUTES.max), penalty: whole(r.penalty, 0, 0, PAY_PENALTY_MAX), maxOpen: whole(r.maxOpen, 0, 0, PAY_MAX_OPEN), skip: skipOf(r.skip) };
}

// ── Full ledger download in the partner apps (read by the server and the apps) ──

export interface LedgerAccess { driver: boolean; vendor: boolean }
export function ledgerAccessOf(settings: unknown): LedgerAccess {
  const r = obj(obj(settings).ledgerAccess);
  return { driver: r.driver === true, vendor: r.vendor === true };
}

// ── Pause new work (copy of functions/src/domain/updates.ts) ─────────────

export type PauseKey = "customer" | "partner";
export interface PauseRule { on: boolean; message: string }
export const PAUSE_MESSAGE_MAX = 160;
export const PAUSE_DEFAULT_MESSAGE: Record<PauseKey, string> = {
  customer: "New bookings are paused for a short while. Please try again later.",
  partner: "Taking new duties is paused for a short while. Your running trips are not affected.",
};
export function pauseRuleOf(settings: unknown, key: PauseKey): PauseRule {
  const r = obj(obj(obj(settings).pause)[key]);
  return { on: r.on === true, message: typeof r.message === "string" ? r.message.trim().slice(0, PAUSE_MESSAGE_MAX) : "" };
}

// ── Expired papers take a driver offline (copy of functions/src/domain/updates.ts) ──

export function expiryOfflineOn(settings: unknown): boolean {
  return obj(obj(settings).expiryOffline).on === true;
}

// ── Service area and incentive (copies of functions/src/domain/updates.ts) ──

/** `closed`: for a state that is open, the services switched OFF for a pickup there (state code → services). */
export interface ServiceArea { on: boolean; states: string[]; message: string; closed: Record<string, ServiceKey[]> }
export const SERVICE_AREA_DEFAULT_MESSAGE = "We do not serve this pickup place yet. Please choose a pickup inside our service area.";
export function serviceAreaOf(settings: unknown): ServiceArea {
  const r = obj(obj(settings).serviceArea);
  const states = Array.isArray(r.states) ? [...new Set(r.states.filter((s): s is string => typeof s === "string" && /^\d{2}$/.test(s)))] : [];
  const closed: Record<string, ServiceKey[]> = {};
  for (const [code, list] of Object.entries(obj(r.closed))) {
    if (!/^\d{2}$/.test(code) || !Array.isArray(list)) continue;
    const keys = SERVICE_KEYS.filter((k) => list.includes(k));
    if (keys.length) closed[code] = keys;
  }
  return { on: r.on === true, states, message: typeof r.message === "string" ? r.message.trim().slice(0, PAUSE_MESSAGE_MAX) : "", closed };
}

export interface IncentiveRule { on: boolean; trips: number; bonus: number; drivers: boolean; vendors: boolean; who: "all" | "selected"; driverIds: string[] }
export const INCENTIVE_CHOSEN_MAX = 500;
export const INCENTIVE_LIMITS = { trips: { min: 1, max: 500 }, bonus: { min: 1, max: 100000 } } as const;
export function incentiveOf(settings: unknown): IncentiveRule {
  const r = obj(obj(settings).incentive);
  const whole = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : def);
  return {
    on: r.on === true, trips: whole(r.trips, 10, INCENTIVE_LIMITS.trips.min, INCENTIVE_LIMITS.trips.max), bonus: whole(r.bonus, 500, INCENTIVE_LIMITS.bonus.min, INCENTIVE_LIMITS.bonus.max),
    drivers: r.drivers !== false, vendors: r.vendors === true,
    who: r.who === "selected" ? "selected" : "all",
    driverIds: Array.isArray(r.driverIds) ? [...new Set(r.driverIds.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(x)))].slice(0, INCENTIVE_CHOSEN_MAX) : [],
  };
}
/** Drivers the office blocked from the incentive of one week (settings/updates.incentiveBlocks[week]). */
export function incentiveBlocksOf(settings: unknown, week: string): string[] {
  const list = obj(obj(settings).incentiveBlocks)[week];
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
}

/** The Monday-to-Sunday week (India time) running now: key is the Monday as 2026-12-07, with its bounds in ms (copy of functions). */
export function thisWeekIST(nowMs: number): { key: string; startMs: number; endMs: number } {
  const IST = 19800000;
  const local = new Date(nowMs + IST);
  const day = (local.getUTCDay() + 6) % 7; // Monday = 0
  const startMs = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - day) - IST;
  const s = new Date(startMs + IST);
  const key = `${s.getUTCFullYear()}-${String(s.getUTCMonth() + 1).padStart(2, "0")}-${String(s.getUTCDate()).padStart(2, "0")}`;
  return { key, startMs, endMs: startMs + 7 * 86400000 };
}

// ── One phone, many IDs (copy of functions/src/domain/updates.ts) ──

export interface SharedPhoneRule { on: boolean; maxIds: number; action: "alert" | "block" }
export const SHARED_PHONE_LIMITS = { min: 1, max: 10 } as const;
/** Who a phone rule is for: a NESAM Driver (owner driver), a Fleet Driver (a partner driver) or a NESAM Partner. */
export type SharedPhoneWho = "driver" | "fleet" | "vendor";
export const SHARED_PHONE_WHO: readonly SharedPhoneWho[] = ["driver", "fleet", "vendor"];
export const sharedPhoneWhoOf = (role: "driver" | "vendor", vendorId: unknown): SharedPhoneWho => (role === "vendor" ? "vendor" : typeof vendorId === "string" && vendorId ? "fleet" : "driver");
function oneSharedPhoneRule(r: Record<string, unknown>): SharedPhoneRule {
  const n = typeof r.maxIds === "number" && Number.isInteger(r.maxIds) && r.maxIds >= SHARED_PHONE_LIMITS.min && r.maxIds <= SHARED_PHONE_LIMITS.max ? r.maxIds : 2;
  return { on: r.on === true, maxIds: n, action: r.action === "block" ? "block" : "alert" };
}
/** One rule for each kind of ID. A rule saved before the split (on / maxIds / action at the top) applies to all three until saved again. */
export function sharedPhoneRuleOf(settings: unknown, who: SharedPhoneWho = "driver"): SharedPhoneRule {
  const r = obj(obj(settings).sharedPhones);
  const own = obj(r[who]);
  return oneSharedPhoneRule(Object.keys(own).length ? own : r);
}

// ── Commission for duties with no partner rate (copy of functions/src/domain/updates.ts) ──

export const COMMISSION_MAX = 50;
export interface CommissionRow { on: boolean; percent: number }
export const validCommissionPercent = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= COMMISSION_MAX && Math.abs(v * 10 - Math.round(v * 10)) < 1e-9;
export function commissionRowOf(settings: unknown, type: AutoPublishTripType): CommissionRow {
  const r = obj(obj(obj(settings).commission)[type]);
  return { on: r.on === true, percent: typeof r.percent === "number" ? r.percent : 0 };
}
