// Find a Setting (admin only): one list of every rule, switch and setting the office can change, with the folder it sits in
// and the page to open. Pure data. The Rules & Limits rows come from RULE_GROUPS, so a rule added there appears here too.
import { RULE_GROUPS } from "./partnerRules";
import { NAV_GROUPS } from "../components/shell/navConfig";
import { HUBS, type HubTab } from "../config/hubs";

export interface SettingEntry {
  /** Name shown in the list. */
  title: string;
  /** Folder trail, outermost first: where to click in the menu. */
  path: string[];
  /** What it does, in plain words. Also searched. */
  what: string;
  /** Extra words people may type for it (never shown). */
  words?: string;
  /** Admin page id (the sidebar row). */
  page: string;
  /** Fare Settings opens on this tab. */
  pricingTab?: string;
  /** One more step once the page is open. */
  then?: string;
}

const FARES = "Fare Settings";
const RULES = "Rules & Limits";
const ADMIN = "Administration";
const PRICING = "Pricing & Catalogue";

const ELSE: SettingEntry[] = [
  // ── Fare Settings (the tabs) ──
  { title: "Fares", path: [ADMIN, FARES, "Brand & service fares"], what: "Fare tables for every brand and service, with the Extra charges tile: night allowance, base fare, strike out price and trip add-ons.", words: "price rate km per km night bata allowance base fare starting fare strike out add-on extra charges", page: "pricing", pricingTab: "Brand & service fares" },
  { title: "Booking availability", path: [ADMIN, FARES, "Booking availability"], what: "Switch services on or off, choose the places and cabs that can be booked.", words: "service on off places cabs stop booking", page: "pricing", pricingTab: "Booking availability" },
  { title: "Cab types and vehicle categories", path: [ADMIN, FARES, "Cab types"], what: "Names, seats, photos and CNG of each cab category, and which cab customers see.", words: "vehicle category sedan suv seats photo cng", page: "pricing", pricingTab: "Cab types" },
  { title: "Pricing rules", path: [ADMIN, FARES, "Pricing rules"], what: "Price changes and the global adjustment on all fares.", words: "adjust increase percent surge", page: "pricing", pricingTab: "Pricing rules" },
  { title: "GST calculation", path: [ADMIN, FARES, "GST calculation"], what: "How GST is worked out on fares, per pickup state.", words: "tax gst percent state", page: "pricing", pricingTab: "GST calculation" },
  { title: "Platform fee", path: [ADMIN, FARES, "Platform fee"], what: "The fee NESAM adds on a booking.", words: "convenience fee charge", page: "pricing", pricingTab: "Platform fee" },
  { title: "Payment options", path: [ADMIN, FARES, "Payment options"], what: "Which ways a customer may pay.", words: "advance online cash pay part payment", page: "pricing", pricingTab: "Payment options" },
  { title: "Auto approve, auto cancel and deadlines", path: [ADMIN, FARES, "Rules & penalties"], what: "Auto approve, the 30-minute auto-cancel, republish, deadlines, no-show waits and partner penalties.", words: "cancel cancellation no show late arrival penalty republish deadline approve", page: "pricing", pricingTab: "Rules & penalties" },
  { title: "Fuel rule", path: [ADMIN, FARES, "Rules & penalties"], what: "Fuel rule for duties.", words: "diesel petrol cng fuel", page: "pricing", pricingTab: "Rules & penalties" },
  { title: "Duty removal reasons and penalty", path: [ADMIN, FARES, "Rules & penalties"], what: "The reasons for taking a driver off a duty, and the penalty for each.", words: "unallocation reason remove driver penalty", page: "pricing", pricingTab: "Rules & penalties" },
  { title: "Driver priority", path: [ADMIN, "Master Settings","Dispatch", "Driver priority"], what: "Who gets a duty first: first group, seconds, score weights, preview ranking and release waves.", words: "dispatch order score release wave ranking", page: "dispatch-priority" },
  { title: "Driver verification (selfie)", path: [ADMIN, "Master Settings","Verification", "Driver selfie"], what: "Selfie to go On Duty, and the selfie for each kind of duty: every duty or once a day.", words: "selfie photo on duty verification face", page: "verify-selfie" },

  // ── Rules & Limits (inside Fare Settings) ──
  { title: "Who sees which duty", path: [ADMIN, "Master Settings","Dispatch", "Who sees which duty"], what: "Which kinds of duty and cab categories each panel (Nesam Drivers, Fleet Drivers, Nesam Partners) is offered.", words: "visibility audience duty drivers only partners only", page: "dispatch-visibility" },
  { title: "Dispatch rules", path: [ADMIN, "Master Settings","Dispatch", "Dispatch rules"], what: "How duties are sent to drivers and partners, and the release waves.", words: "dispatch send release wave nearby", page: "dispatch-rules" },
  { title: "Login devices (how many phones one ID may use)", path: [ADMIN, "Master Settings","Verification", "Login devices"], what: "A switch and a number of phones for Driver IDs and for Nesam Partner IDs. The newest sign-in logs out the oldest. One driver can also have his own number on his profile.", words: "phone device login sign in logout one phone two phones limit session", page: "verify-phone" },
  { title: "Services open for booking (Local, Rental, One Way, Round Trip, Multicity, Airport)", path: [ADMIN, "Master Settings","Service area", "Services open"], what: "An on/off switch for each service of each brand. A service that is off takes no new customer bookings or quotes; office phone bookings carry on.", words: "service local rental outstation one way round trip multicity airport off on close stop pause booking brand nesam people taxi", page: "area-services" },
  { title: "Hill station rules", path: [ADMIN, "Master Settings","Service area", "Hill stations"], what: "Hill station switches and the places that count as hill stations.", words: "hill ooty kodaikanal ghat", page: "area-hills" },
  { title: "Fixed rules (for reference)", path: [ADMIN, FARES, RULES], what: "Rules built into the apps and server, shown to read and not to change: one licence one ID, Local trip 40 km, night hours, money limits.", words: "fixed licence local 40 km night hours limit", page: "pricing", pricingTab: RULES, then: "Scroll to “Fixed rules”." },

  // ── Settings, Staff, Security and other single pages ──
  { title: "Company information", path: [ADMIN, "Master Settings","Company & Channels", "Company information"], what: "Company name, GST number, phone, email, website and address.", words: "company address gst gstin name website", page: "settings" },
  { title: "Payment settings (UPI ID)", path: [ADMIN, FARES, "Payment options"], what: "The company UPI ID for manual payments.", words: "upi bank payment", page: "pricing", pricingTab: "Payment options" },
  { title: "Online payments and auto record trip cash", path: [ADMIN, FARES, "Payment options"], what: "Customer online payment on or off, and recording trip cash by itself at Trip End.", words: "razorpay online pay cash record gateway", page: "pricing", pricingTab: "Payment options" },
  { title: "Bidding", path: [ADMIN, FARES, "Rules & penalties", "Bidding"], what: "Bidding start amount, automatic assignment of the winning bid, close to pickup, closing time and payout steps.", words: "bid bidding auction payout rises step close auto assign", page: "pricing", pricingTab: "Rules & penalties" },
  { title: "No-show Share", path: [ADMIN, FARES, "Rules & penalties"], what: "How a no-show payment is shared.", words: "no show share cancel customer", page: "pricing", pricingTab: "Rules & penalties" },
  { title: "Low Rating Action", path: ["Partners & Drivers", "Driver Ratings", "Rating penalty"], what: "What happens to a driver whose rating falls too low.", words: "low rating star action block", page: "driver-ratings", then: "Open the “Rating penalty” tab." },
  { title: "Notification channels", path: [ADMIN, "Master Settings","Company & Channels", "Notification channels"], what: "Switches for SMS, email, WhatsApp and push notifications.", words: "sms email whatsapp push notice", page: "settings" },
  { title: "General settings", path: [ADMIN, "Master Settings","Company & Channels", "General settings"], what: "Currency, time zone and language (shown, not editable).", words: "currency timezone language", page: "settings" },
  { title: "Create a staff login ID and password", path: ["Administration", "Staff & Access"], what: "Create an office Staff ID with a role, branch and one-time password; reset a password; suspend, deactivate or reactivate.", words: "staff user id password reset login role branch hub shift suspend", page: "staff" },
  { title: "Staff roles and module access", path: ["Administration", "Staff & Access"], what: "Which pages and actions (view, create, edit, approve, export) each staff role may use, and number masking.", words: "permission rights access matrix role preset mask", page: "staff" },
  { title: "Quotation design", path: [ADMIN, "Master Settings","Quotation"], what: "Choose the look of the quotation made from Quick Fare, and how many days it stays valid.", words: "quotation quote design layout estimate pdf valid", page: "quotation-design" },
  { title: "Staff letters", path: [ADMIN, "Master Settings","Staff Letters"], what: "Office letters and the pay slip; only the owner approves.", words: "letter pay slip offer relieving", page: "staff-letters" },
  { title: "Security events, shared phones list and audit log", path: ["Administration", "Security & Audit"], what: "Who did what, security events, and phones signed in under more than one ID.", words: "audit log security shared phones history", page: "security" },
  { title: "Terms, privacy and consent text", path: [ADMIN, "Master Settings","Terms & Privacy"], what: "The legal text drivers, partners and customers agree to.", words: "terms privacy consent legal agreement", page: "legal" },
  { title: "Offers and coupons", path: [PRICING, "Offers & Coupons"], what: "Coupon codes and offers for customers.", words: "coupon discount offer promo code", page: "offers" },
  { title: "Locations", path: [PRICING, "Locations"], what: "The states, cities and areas the service knows.", words: "state city area place district", page: "locations" },
  { title: "Security deposit", path: [ADMIN, "Master Settings", "Security Deposit"], what: "Security deposit of Nesam Partners.", words: "deposit wallet hold", page: "security-deposit" },
  { title: "Duty types of a Fleet Driver", path: ["Partners & Drivers", "Fleet", "Fleet Drivers"], what: "Which duty types a fleet driver gets.", words: "vendor driver duty types local rental outstation", page: "vendor-drivers" },
  { title: "Login devices of one driver", path: ["Partners & Drivers", "Nesam Drivers", "Login devices"], what: "See a driver's phones, log one out or all out, block a phone, or set his own number of phones.", words: "phone logout block device session", page: "drivers", then: "Open the driver, then press “Login devices”." },
  { title: "Penalties", path: ["Finance", "Penalties"], what: "Penalties and disputes raised on partners and drivers.", words: "penalty fine dispute waive", page: "penalties" },
];

/** Rule groups shown somewhere other than Rules & Limits (9 Dec). */
const RULE_PLACES: Record<string, Pick<SettingEntry, "path" | "page" | "pricingTab">> = {
  "Local duty and ringing": { path: [ADMIN, "Master Settings", "Dispatch"], page: "dispatch-rules" },
  Money: { path: [ADMIN, "Master Settings", "Partner money"], page: "money-rules" },
  Documents: { path: [ADMIN, "Master Settings", "Verification"], page: "verify-phone" },
  "Automatic publishing: bidding terms": { path: [ADMIN, FARES, "Rules & penalties", "Bidding"], page: "pricing", pricingTab: "Rules & penalties" },
};

/** What each switch page does, for the finder (the name comes from the sidebar). */
const PAGE_WORDS: Record<string, [string, string]> = {
  "updates-sos": ["Who is told when SOS is pressed.", "emergency alarm contact safety"],
  "updates-app": ["App update notice for the driver and partner apps.", "version build play store update"],
  "updates-rating": ["What happens to a driver whose rating falls too low.", "low rating star action block"],
  "updates-support": ["Support phone numbers shown in the apps.", "help number call contact"],
  "updates-tds": ["TDS rule on driver earnings.", "tax tds percent"],
  "updates-deposit": ["Rule for the driver deposit.", "deposit hold recharge"],
  "updates-share": ["How a no-show payment is shared.", "no show share cancel customer"],
  "updates-photos": ["Old trip photos.", "photo delete storage old keep"],
  "updates-agent": ["Switch and rules for agents who book for customers.", "agent booking commission"],
  "updates-pay": ["Pay to Confirm: a partner pays before a cash duty is confirmed.", "pay confirm cash wallet"],
  "updates-ledger": ["Show the ledger in the apps.", "ledger wallet statement"],
  "updates-pause": ["Pause new work for chosen states, with your words.", "pause stop holiday new work"],
  "updates-expiry": ["What happens when a paper expires.", "expired documents licence insurance permit fc"],
  "updates-area": ["Customers can book only from the states you tick.", "service area state pickup"],
  "updates-commission": ["Percentage NESAM keeps on a duty that has no partner rate.", "commission percent partner rate"],
  "updates-phones": ["Shared phones: how many IDs one phone may serve, for NESAM Driver, Fleet Driver and NESAM Partner separately, and what to do when it is passed.", "one phone many ids shared phone refuse alert"],
  "updates-bulk": ["Add or remove money in many wallets at once.", "bulk wallet credit debit"],
  "updates-incentive": ["Bonuses for trips, stars, on-time arrival, no cancellation and the monthly score.", "incentive bonus trips week star score"],
  "updates-inbox": ["Settings of the customer inbox.", "inbox chat whatsapp"],
  "updates-ownfleet": ["The company's own salaried drivers.", "own fleet salaried employee driver"],
  "updates-ownpay": ["Payroll of the company's own drivers.", "salary payroll pay"],
  "updates-ownatt": ["Attendance of the company's own drivers.", "attendance leave present"],
  "updates-owncash": ["Cash handed over to the office.", "cash handover collection"],
  "updates-owncost": ["Running cost of the company's own vehicles.", "vehicle cost fuel service expense"],
};

function build(): SettingEntry[] {
  const list: SettingEntry[] = [...ELSE];
  // Every page that is a tab of a hub, with the section and the hub it sits in. The switch pages (the old Updates pages) get their notes here.
  for (const h of HUBS) {
    // A page that shares a tab with others is listed under that tab's name.
    const pages = h.tabs.flatMap((tab): { t: HubTab; trail: string[] }[] => (tab.parts ? tab.parts.map((p) => ({ t: p, trail: [tab.label, p.label] })) : [{ t: tab, trail: [tab.label] }]));
    for (const { t, trail } of pages) {
      if (!t.id.startsWith("updates-")) continue;
      const w = PAGE_WORDS[t.id];
      list.push({ title: t.label, path: [h.section, h.label, ...trail], what: w?.[0] ?? `${t.label} settings.`, words: w?.[1] ?? "", page: t.id });
    }
  }
  // Switch pages that are ordinary rows of their section.
  for (const g of NAV_GROUPS) {
    for (const i of g.items) {
      if (!i.id.startsWith("updates-") || i.hidden) continue;
      const w = PAGE_WORDS[i.id];
      list.push({ title: i.label, path: [g.label, i.label], what: w?.[0] ?? `${i.label} settings.`, words: w?.[1] ?? "", page: i.id });
    }
  }
  // Each number or switch of the driver and partner limits, taken from the rule list itself.
  for (const g of RULE_GROUPS) {
    const at = RULE_PLACES[g.title] ?? { path: [ADMIN, FARES, RULES, g.title], page: "pricing", pricingTab: RULES };
    for (const r of g.rules) {
      list.push({ title: r.label, what: `${r.help}${r.unit ? ` (${r.unit})` : ""}`, words: `${g.title} ${r.key}`, ...at });
    }
  }
  return list;
}

export const SETTINGS_INDEX: SettingEntry[] = build();

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9₹%\s]/g, " ").replace(/\s+/g, " ").trim();

/** Entries that contain every typed word (in the name, the folder trail, the description or the extra words), best first. */
export function findSettings(entries: SettingEntry[], typed: string): SettingEntry[] {
  const terms = norm(typed).split(" ").filter(Boolean);
  if (!terms.length) return entries;
  const scored: { e: SettingEntry; score: number }[] = [];
  for (const e of entries) {
    const title = norm(e.title);
    const rest = norm(`${e.path.join(" ")} ${e.what} ${e.words ?? ""}`);
    let score = 0;
    let all = true;
    for (const t of terms) {
      if (title.includes(t)) score += title.startsWith(t) ? 5 : 3;
      else if (rest.includes(t)) score += 1;
      else { all = false; break; }
    }
    if (all) scored.push({ e, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.e);
}

/** The entries grouped by their first folder, in sidebar order, for the list shown before anything is typed. */
export function byFolder(entries: SettingEntry[]): { folder: string; items: SettingEntry[] }[] {
  const order = NAV_GROUPS.map((g) => g.label).filter(Boolean);
  const map = new Map<string, SettingEntry[]>();
  for (const e of entries) map.set(e.path[0]!, [...(map.get(e.path[0]!) ?? []), e]);
  const known = order.filter((f) => map.has(f));
  const rest = [...map.keys()].filter((f) => !known.includes(f));
  return [...known, ...rest].map((folder) => ({ folder, items: map.get(folder)! }));
}
