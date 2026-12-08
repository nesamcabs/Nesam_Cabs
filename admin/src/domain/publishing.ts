/**
 * Publishing an approved booking: the Auto Publish setting, the standard bidding and duty terms, the reason a booking was left
 * in To publish, and how approvals and publications read in the booking history. The settings part is the admin copy of
 * functions/src/domain/publishing.ts (the server is authoritative); keep the two in step.
 */
import type { Booking } from "../types";

export const AUTO_PUBLISH_TRIP_TYPES = ["local", "rental", "one_way", "round_trip", "multicity", "airport"] as const;
export type AutoPublishTripType = (typeof AUTO_PUBLISH_TRIP_TYPES)[number];
export const AUTO_PUBLISH_TRIP_LABEL: Record<"all" | AutoPublishTripType, string> = {
  all: "All trips", local: "Local", rental: "Rental", one_way: "One Way", round_trip: "Round Trip", multicity: "Multicity", airport: "Airport",
};

export type PostingModeKey = "fixed" | "bid";
export const MODE_LABEL: Record<PostingModeKey, string> = { fixed: "Fixed payout", bid: "Bidding" };
export type OfferAudience = "all" | "drivers" | "vendors";
/** One kind of driver only, or "" for owner and vendor drivers. */
export type DriverGroup = "" | "owner" | "fleet";
export const driverGroupOf = (offer: { audience?: unknown; driverGroup?: unknown } | null | undefined): DriverGroup =>
  offer?.audience !== "vendors" && (offer?.driverGroup === "owner" || offer?.driverGroup === "fleet") ? offer.driverGroup : "";

// ── Send to: any of Vendors, Vendor drivers and Owner drivers ───────────────

export type Recipient = "vendor" | "fleet" | "owner";
export const RECIPIENTS: readonly (readonly [Recipient, string])[] = [["vendor", "Nesam Partners"], ["fleet", "Fleet Drivers"], ["owner", "Nesam Drivers"]];
export interface SendTo { audience: OfferAudience; driverGroup: DriverGroup }

export function recipientsOf({ audience, driverGroup }: SendTo): Recipient[] {
  const drivers: Recipient[] = audience === "vendors" ? [] : driverGroup ? [driverGroup] : ["fleet", "owner"];
  return audience === "drivers" ? drivers : ["vendor", ...drivers];
}

/** What the server stores for a choice of recipients; null when none is chosen. */
export function sendToOf(picked: readonly Recipient[]): SendTo | null {
  const fleet = picked.includes("fleet"), owner = picked.includes("owner"), vendor = picked.includes("vendor");
  if (!fleet && !owner) return vendor ? { audience: "vendors", driverGroup: "" } : null;
  return { audience: vendor ? "all" : "drivers", driverGroup: fleet && owner ? "" : fleet ? "fleet" : "owner" };
}

/** A chip pressed: added or removed. The last one chosen stays, so a duty always goes to someone. */
export function toggleRecipient<T extends SendTo>(current: T, picked: Recipient): T {
  const now = recipientsOf(current);
  const next = sendToOf(now.includes(picked) ? now.filter((r) => r !== picked) : [...now, picked]);
  return next ? { ...current, ...next } : current;
}

export function sendToLabel(audience: OfferAudience, driverGroup: DriverGroup = ""): string {
  const names = recipientsOf({ audience, driverGroup }).map((r) => RECIPIENTS.find(([k]) => k === r)![1]);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
}

/** Who sees the duty with this choice, and who does not. */
export function sendToHelp(to: SendTo): string {
  const picked = recipientsOf(to);
  const has = (r: Recipient) => picked.includes(r);
  const drivers = has("fleet") && has("owner") ? "Nesam drivers and fleet drivers see it in the Driver app." : has("owner") ? "Nesam Drivers see it in the Driver app; fleet drivers cannot accept it on their own." : has("fleet") ? "Fleet Drivers see it in the Driver app; Nesam drivers cannot accept it." : "";
  const vendors = !has("vendor") ? "Nesam Partners do not see it." : drivers ? "Nesam Partners see it in the Nesam Partner app. Immediate Local and Rental trips never go to Nesam partners." : "Only Nesam partners see it, in the Nesam Partner app. A fleet driver gets it when their Nesam partner assigns it.";
  return [drivers, vendors].filter(Boolean).join(" ");
}

/** One trip type's own switch: whether it is published automatically, how, and to whom. */
export interface AutoServiceRule {
  enabled: boolean;
  mode: PostingModeKey;
  audience: OfferAudience;
  driverGroup: DriverGroup;
}

export interface AutoPublishRule {
  /** The main switch. */
  enabled: boolean;
  /** Every trip type's own rule: what is actually published. */
  services: Record<AutoPublishTripType, AutoServiceRule>;
  /** "all", or the trip types switched on (derived from services). */
  tripTypes: ("all" | AutoPublishTripType)[];
  /** The method and recipients of the first type switched on (older screens read these). */
  mode: PostingModeKey;
  audience: OfferAudience;
  driverGroup: DriverGroup;
}

const sendRuleOf = (r: Record<string, unknown>): Omit<AutoServiceRule, "enabled"> => ({
  mode: r.mode === "bid" ? "bid" : "fixed",
  audience: r.audience === "vendors" || r.audience === "all" ? r.audience : "drivers",
  driverGroup: driverGroupOf(r),
});

/** Reads a saved rule. One saved before each type had its own switch applies its single choice to the types it named. */
export function autoPublishRuleOf(raw: unknown): AutoPublishRule {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const picked = Array.isArray(r.tripTypes) ? r.tripTypes.filter((t: unknown) => t === "all" || (AUTO_PUBLISH_TRIP_TYPES as readonly unknown[]).includes(t)) : null;
  const common = sendRuleOf(r);
  const saved = r.services && typeof r.services === "object" ? (r.services as Record<string, unknown>) : null;
  const named = (t: AutoPublishTripType) => picked === null || picked.includes("all") || picked.includes(t);
  const services = Object.fromEntries(AUTO_PUBLISH_TRIP_TYPES.map((t) => {
    const own = saved?.[t];
    if (own && typeof own === "object") return [t, { enabled: (own as { enabled?: unknown }).enabled === true, ...sendRuleOf(own as Record<string, unknown>) }];
    return [t, { enabled: saved ? false : named(t), ...common }];
  })) as Record<AutoPublishTripType, AutoServiceRule>;
  const on = AUTO_PUBLISH_TRIP_TYPES.filter((t) => services[t].enabled);
  const first = on.length ? services[on[0]!] : common;
  return {
    enabled: r.enabled === true,
    services,
    tripTypes: on.length === AUTO_PUBLISH_TRIP_TYPES.length ? ["all"] : [...on],
    mode: first.mode,
    audience: first.audience,
    driverGroup: first.driverGroup,
  };
}

const has = (re: RegExp, v: unknown[]) => v.some((x) => typeof x === "string" && re.test(x));

/** The service of a booking, read exactly as the server reads it (functions/src/domain/publishing.ts). */
export function autoTripTypeOf(b: Record<string, unknown>): AutoPublishTripType {
  const s = [b.tripType, b.serviceType, b.service, b.tourType];
  if (has(/airport/i, s)) return "airport";
  if (has(/multi/i, s)) return "multicity";
  if (has(/round/i, s)) return "round_trip";
  if (has(/rental|hour/i, s)) return "rental";
  if (has(/pickup\s*&|local/i, s)) return "local";
  return "one_way";
}

/** The trip-type chips: "All trips" stands alone; choosing every single type is the same as All trips. */

export function toggleTripType(current: AutoPublishRule["tripTypes"], picked: "all" | AutoPublishTripType): AutoPublishRule["tripTypes"] {
  if (picked === "all") return current.includes("all") ? [] : ["all"];
  const rest = current.filter((t): t is AutoPublishTripType => t !== "all");
  const next = rest.includes(picked) ? rest.filter((t) => t !== picked) : [...rest, picked];
  return next.length === AUTO_PUBLISH_TRIP_TYPES.length ? ["all"] : AUTO_PUBLISH_TRIP_TYPES.filter((t) => next.includes(t));
}

export const tripTypesText = (types: AutoPublishRule["tripTypes"]): string =>
  types.includes("all") ? "all trips" : types.map((t) => AUTO_PUBLISH_TRIP_LABEL[t]).join(", ");

/** One line shown before the booking rules are saved: what the two switches will do, for which trips, how and to whom. */
export function automationSummary(autoApprove: boolean, rule: AutoPublishRule, approveOff: readonly AutoPublishTripType[] = []): string {
  const approved = AUTO_PUBLISH_TRIP_TYPES.filter((t) => !approveOff.includes(t));
  const line = summaryLine(autoApprove && approved.length > 0, rule);
  return autoApprove && approved.length && approveOff.length ? `${line} Auto Approve covers ${tripTypesText(approved)} only; the office approves the rest.` : line;
}

function summaryLine(autoApprove: boolean, rule: AutoPublishRule): string {
  const on = AUTO_PUBLISH_TRIP_TYPES.filter((t) => rule.services[t].enabled);
  if (!rule.enabled) {
    return autoApprove
      ? "System approves eligible new bookings; they wait in To publish for the office to publish."
      : "No automation: the office approves each booking and publishes it from To publish.";
  }
  if (!on.length) return "Auto Publish: choose at least one trip type.";
  const who = autoApprove ? "System approves eligible new bookings and publishes" : "After the office approves, the system publishes";
  // Types published the same way, to the same people, are said together.
  const groups = new Map<string, AutoPublishTripType[]>();
  for (const t of on) {
    const s = rule.services[t];
    const key = [s.mode, s.audience, s.driverGroup].join("|");
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  // Several different choices: said by method only, so the line stays short (the switches show who gets what).
  if (groups.size > 1) {
    const byMode = (["fixed", "bid"] as const).map((mode) => [mode, on.filter((t) => rule.services[t].mode === mode)] as const).filter(([, types]) => types.length);
    return `${who} ${byMode.map(([mode, types]) => `${tripTypesText(types)} as ${MODE_LABEL[mode]}`).join("; ")}. Bookings already in To publish are not touched.`;
  }
  const parts = [...groups.values()].map((types) => {
    const s = rule.services[types[0]!];
    return `${tripTypesText(types.length === AUTO_PUBLISH_TRIP_TYPES.length ? ["all"] : types)} as ${MODE_LABEL[s.mode]} to ${sendToLabel(s.audience, s.driverGroup)}`;
  });
  return `${who} ${parts.join("; ")}. Bookings already in To publish are not touched.`;
}

/** How an automatically published bidding duty behaves, with the terms in force (Rules & penalties and Rules & Limits). */
export function biddingTermsText(terms: Record<string, number>, belowPercent: number): string {
  const closes = terms.bidCloseMinutes % 60 ? `${terms.bidCloseMinutes} minutes` : `${terms.bidCloseMinutes / 60} ${terms.bidCloseMinutes === 60 ? "hour" : "hours"}`;
  return `Bidding starts ${belowPercent}% below the driver payout and can rise up to the driver payout. Bidding closes ${closes} before pickup. Select the winning bid from View dispatch or Nesam Partner bids.`;
}

// ── Standard bidding and duty terms: what the publish-by-hand form starts with (Auto Publish uses Rules & Limits) ───────

/** Bidding by default: the maximum is the driver payout itself, and the offer starts this percent below it. */
export const DEFAULT_BID_START_BELOW_PERCENT = 10;
export const MAX_BID_START_BELOW_PERCENT = 50;
export const bidStartOf = (payout: number, belowPercent: number): number => Math.round((payout * (100 - belowPercent)) / 100);
export const DEFAULT_BID_WAIT_MINUTES = 10;
export const MAX_BID_WAIT_MINUTES = 180;
/** Bidding, both off until the office switches them on: assign the winning bid by itself, and send a duty close to pickup as Fixed payout. */
export interface BidRule { autoAssign: boolean; waitMinutes: number; urgentFixed: boolean }
export function bidRuleOf(v: unknown): BidRule {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const wait = r.waitMinutes;
  return {
    autoAssign: r.autoAssign === true,
    waitMinutes: typeof wait === 'number' && Number.isInteger(wait) && wait >= 0 && wait <= MAX_BID_WAIT_MINUTES ? wait : DEFAULT_BID_WAIT_MINUTES,
    urgentFixed: r.urgentFixed === true,
  };
}
export const BID_CLOSE_BEFORE_PICKUP_MINUTES = 120;
export const BID_STEP_PERCENT = 5;
export const BID_INTERVAL_MINUTES = 60;

export const DUTY_TERM_ITEMS = [
  ["driverBata", "Driver bata"],
  ["toll", "Toll"],
  ["parking", "Parking"],
  ["stateTax", "State tax"],
  ["nightAllowance", "Night allowance"],
] as const;
export type DutyTermKey = (typeof DUTY_TERM_ITEMS)[number][0];
export const DUTY_TERM_CHOICES = ["Included", "At actuals", "Not applicable"] as const;
export const DEFAULT_DUTY_TERMS: Record<DutyTermKey, string> = {
  driverBata: "Included", toll: "At actuals", parking: "At actuals", stateTax: "At actuals", nightAllowance: "At actuals",
};

/** The one line on the closed "Included / Extra terms" section. */
export function dutyTermsSummary(items: Record<DutyTermKey, string>, receiptRequired: boolean): string {
  const names = (value: string) => DUTY_TERM_ITEMS.filter(([k]) => items[k] === value).map(([, label]) => label).join(", ");
  const parts = [
    names("Included") && `Included: ${names("Included")}`,
    names("At actuals") && `Extra at actuals: ${names("At actuals")}`,
    names("Not applicable") && `Not applicable: ${names("Not applicable")}`,
    receiptRequired ? "Receipt required" : "Receipt not required",
  ];
  return parts.filter(Boolean).join(" · ");
}

// ── Payout ──────────────────────────────────────────────────────────────────

/** Two amounts in rupees are the same payout when they agree to the paisa. */
export const samePayout = (a: number, b: number): boolean => Math.round(a * 100) === Math.round(b * 100);

/** The text a payout input starts with: the stored amount, never rounded to whole rupees. */
export const payoutText = (n: number): string => (n > 0 ? (Number.isInteger(Math.round(n * 100) / 100) ? String(Math.round(n * 100) / 100) : n.toFixed(2)) : "");

export type PayoutRequest =
  /** Send nothing: the server uses the tariff's saved partner payout. */
  | { kind: "tariff" }
  /** Re-publishing at the amount the duty has now. */
  | { kind: "keep" }
  | { kind: "manual"; amount: number }
  | { kind: "error"; message: string };

/**
 * What the Publish duty drawer asks the server to pay. An unchanged amount is never sent back, so it cannot lose its paise; a
 * changed one is an office override, which the server accepts in whole rupees from finance access only.
 */
export function payoutRequestOf(input: { typed: string; start: number; edit: boolean; canSetPayout: boolean }): PayoutRequest {
  const unchanged: PayoutRequest = input.edit ? { kind: "keep" } : { kind: "tariff" };
  if (!input.canSetPayout) return unchanged;
  const typed = input.typed.trim();
  // Nothing known to start from (no saved tariff rate on this screen): the server works it out, or says why it cannot.
  if (!typed) return input.start > 0 ? { kind: "error", message: "Enter the publish payout." } : unchanged;
  const amount = Number(typed);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) return { kind: "error", message: "Enter a valid publish payout." };
  if (input.start > 0 && samePayout(amount, input.start)) return unchanged;
  if (!Number.isInteger(amount)) return { kind: "error", message: "A changed payout is entered in whole rupees. Keep the suggested amount to publish it with its paise." };
  return { kind: "manual", amount };
}

// ── Auto Publish result on a booking ───────────────────────────────────────

export interface AutoPublishState {
  state?: string;
  reason?: string;
  detail?: string;
  mode?: string;
  audience?: string;
  driverGroup?: string;
  attempts?: number;
}

export const autoPublishOf = (b: Booking): AutoPublishState | null => (b as Booking & { autoPublish?: AutoPublishState }).autoPublish ?? null;

/** Why an approved booking that Auto Publish should have published is still in To publish; null otherwise. */
export function autoPublishNotice(b: Booking): { title: string; detail: string; tone: "red" | "amber" } | null {
  const a = autoPublishOf(b);
  if (!a || b.status !== "Approved" || b.assignedDriverId || b.assignedVendorId) return null;
  if (a.state === "review") return { title: a.reason || "Publish review required", detail: a.detail || "Publish it yourself.", tone: "red" };
  if (a.state === "queued") {
    return {
      title: a.attempts ? "Auto publish retrying" : "Auto publish pending",
      detail: a.attempts ? `Attempt ${a.attempts} did not finish. It is tried again automatically; you can also publish it now.` : "It is being published automatically.",
      tone: "amber",
    };
  }
  return null;
}

/** What the office is told after pressing Approve. */
export function approvalOutcome(r: { published?: boolean; autoPublish?: { state: string; reason?: string } | null }): { text: string; stage: "To publish" | "Published" } {
  if (r.published) return { text: "Booking approved and published automatically.", stage: "Published" };
  if (r.autoPublish?.state === "review") return { text: `Booking approved. Not published automatically: ${r.autoPublish.reason || "publish review required"}.`, stage: "To publish" };
  if (r.autoPublish?.state === "queued") return { text: "Booking approved. Automatic publishing will be tried again shortly.", stage: "To publish" };
  return { text: "Booking approved. Set fixed payout or bidding, then publish.", stage: "To publish" };
}

// ── Booking history ─────────────────────────────────────────────────────────

export interface BookingEvent {
  id: string;
  type: string;
  actorRole?: string;
  at?: unknown;
  reason?: string;
  note?: string;
  auto?: boolean;
  mode?: string;
  audience?: string;
  driverGroup?: string;
  payout?: number;
  payoutSource?: string;
  priorityGroupSize?: number;
}

const modeText = (m?: string) => (m === "bid" || m === "bid_review" ? MODE_LABEL.bid : m === "fixed" || m === "accept_offer" ? MODE_LABEL.fixed : "");
const audienceText = (a?: string, group?: string) => (a === "drivers" || a === "vendors" || a === "all" ? sendToLabel(a, driverGroupOf({ audience: a, driverGroup: group })) : "");

/** A history row: approvals and publications say whether they were manual or automatic, how, to whom and why one failed. */
export function describeEvent(e: BookingEvent, money: (n: number) => string): { title: string; detail: string } {
  const how = e.auto === true || e.actorRole === "system" ? "automatic" : "manual";
  const plain = e.type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" · ");
  if (e.type === "approved") return { title: `Approved · ${how}`, detail: e.note || e.reason || "" };
  if (e.type === "posted_to_marketplace") {
    return {
      title: `Published · ${how}`,
      detail: join(
        modeText(e.mode), audienceText(e.audience) && `To ${audienceText(e.audience, e.driverGroup)}`,
        typeof e.payout === "number" && `Payout ${money(e.payout)}${e.payoutSource === "manual" ? " (set by office)" : ""}`,
        !!e.priorityGroupSize && `Priority group of ${e.priorityGroupSize}`, e.note,
      ),
    };
  }
  if (e.type === "auto_publish_failed") {
    return { title: "Not published · automatic", detail: join(e.reason, modeText(e.mode), audienceText(e.audience) && `To ${audienceText(e.audience, e.driverGroup)}`, e.note !== e.reason && e.note) };
  }
  return { title: plain, detail: join(e.actorRole, e.reason || e.note) };
}
