// The switches of the "Updates" folder (settings/updates). A copy of functions/src/domain/updates.ts plus the app update
// part the three apps read (their utils/appUpdate.ts): keep keys and defaults in step. Everything is off until switched on.
import { AUTO_PUBLISH_TRIP_TYPES, type AutoPublishTripType } from "./publishing";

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
  return { officeAlert: r.officeAlert === true, driverSos: r.driverSos === true, skip: skipOf(r.skip) };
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

export interface PayToConfirmRule { on: boolean; minutes: number; penalty: number }
export const PAY_MINUTES = { def: 30, min: 5, max: 720 } as const;
export const PAY_PENALTY_MAX = 100000;
export function payToConfirmOf(settings: unknown): PayToConfirmRule {
  const r = obj(obj(settings).payToConfirm);
  const whole = (v: unknown, def: number, min: number, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : def);
  return { on: r.on === true, minutes: whole(r.minutes, PAY_MINUTES.def, PAY_MINUTES.min, PAY_MINUTES.max), penalty: whole(r.penalty, 0, 0, PAY_PENALTY_MAX) };
}

// ── Full ledger download in the partner apps (read by the server and the apps) ──

export interface LedgerAccess { driver: boolean; vendor: boolean }
export function ledgerAccessOf(settings: unknown): LedgerAccess {
  const r = obj(obj(settings).ledgerAccess);
  return { driver: r.driver === true, vendor: r.vendor === true };
}
