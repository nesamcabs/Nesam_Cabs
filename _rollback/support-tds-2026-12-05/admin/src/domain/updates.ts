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
