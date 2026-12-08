/**
 * The driver and vendor rules shown on the "Rules & Limits" page.
 * Editable ones are saved in settings/operations.partnerRules. The server enforces them (functions/src/domain/partnerRules.ts)
 * and the partner apps read the ones they show (driver and vendor src/utils/partnerRules.ts): keys, defaults and limits must
 * match all four. FIXED_RULES are written into the apps; they are listed here so the office can see every rule in one place.
 * Pure.
 */
export interface EditableRule {
  key: string;
  label: string;
  /** What changes when the number changes. */
  help: string;
  unit: string;
  def: number;
  min: number;
  max: number;
  /** false: a decimal is allowed. */
  whole?: false;
  /** The rule is applied by a partner app, so it reaches partners only once they run an app version that reads it. */
  app?: "Driver app" | "Nesam Partner app" | "Driver + Partner apps";
  /** An on/off switch (1 or 0), shown on the row of the rule with this key. */
  beside?: string;
  /** An on/off switch (1 or 0) with a row of its own and no number to type. */
  onOff?: true;
}

export interface RuleGroup { title: string; rules: EditableRule[] }

export const RULE_GROUPS: RuleGroup[] = [
  {
    title: "Local duty and ringing",
    rules: [
      { key: "dutyRadiusKm", label: "On Duty area", help: "How far around the driver a new On Duty takes Local and Rental orders. A duty already running keeps its area.", unit: "km", def: 15, min: 3, max: 60 },
      { key: "ringNearKm", label: "Rings at once within", help: "In the app, a request with its pickup this close rings immediately. The push notification is not delayed.", unit: "km", def: 5, min: 1, max: 30, whole: false, app: "Driver app" },
      { key: "ringOthersAfterSeconds", label: "Rings for farther drivers after", help: "Drivers farther away hear the same request after this wait.", unit: "seconds", def: 120, min: 0, max: 600, app: "Driver app" },
      { key: "requestScreenSeconds", label: "Request stays on screen", help: "How long a ringing request can be accepted before it leaves the screen.", unit: "seconds", def: 30, min: 15, max: 90, app: "Driver app" },
      { key: "autoReleaseMinutes", label: "Release waiting Local bookings", help: "A customer's Local or Rental booking still without a partner is released this long before pickup.", unit: "minutes before pickup", def: 30, min: 15, max: 180 },
      { key: "maxHeldOrders", label: "Orders a driver may hold", help: "2 means the current order and one next order. 1 means one at a time.", unit: "orders", def: 2, min: 1, max: 2 },
      { key: "maxHandBacks", label: "Hand-backs allowed in one duty", help: "How many orders a driver may give back before reaching the pickup. 0 stops hand-backs. The office can always take an order back.", unit: "orders", def: 3, min: 0, max: 10 },
      { key: "shiftMaxHours", label: "Longest local duty", help: "A duty cannot run longer than this. 16 hours is the most that can be allowed.", unit: "hours", def: 16, min: 4, max: 16 },
    ],
  },
  {
    title: "Customer website",
    rules: [
      { key: "showNearbyDrivers", label: "Show nearby drivers", help: "The “drivers nearby” card and the cars on the Local and Rental map of the customer websites. Off hides both. Bookings and who gets a duty are not affected.", unit: "", def: 1, min: 0, max: 1, onOff: true },
      { key: "stopsPerDayOneWay", label: "One Way stops", help: "Stops a customer may add on a One Way trip. 0 hides “Add stop”. A trip with stops is priced on the road through them, never on a fixed route fare. Office bookings are not limited by this.", unit: "stops a day", def: 3, min: 0, max: 8 },
      { key: "stopsPerDayRoundTrip", label: "Round Trip stops", help: "Stops a customer may add for each day of a Round Trip: with 3, a 2-day trip takes 6. One booking never takes more than 8. 0 hides “Add stop”. Office bookings are not limited by this.", unit: "stops a day", def: 3, min: 0, max: 8 },
      { key: "stopsPerDayMulticity", label: "Multicity stops", help: "Cities a customer may add between pickup and drop of a Multicity tour (booked for one date). At least 1. Office bookings are not limited by this.", unit: "stops a day", def: 3, min: 1, max: 8 },
    ],
  },
  {
    title: "Documents",
    rules: [
      { key: "expiryWarningDays", label: "Show “Expiring soon”", help: "A vehicle or licence is marked this many days before its document ends.", unit: "days before expiry", def: 30, min: 7, max: 90, app: "Driver + Partner apps" },
    ],
  },
  {
    title: "Money",
    rules: [
      { key: "minPayout", label: "Smallest payout", help: "The least a driver or Nesam partner may ask to withdraw. With Withdraw off, nobody can ask for a payout; requests already made are not affected.", unit: "₹", def: 500, min: 100, max: 10000 },
      { key: "withdrawOn", label: "Withdraw", help: "Turns payout requests on or off.", unit: "", def: 1, min: 0, max: 1, beside: "minPayout" },
      { key: "withdrawHoldHours", label: "Withdraw wait after a trip", help: "A trip's money shows in the wallet at once but can be withdrawn only after this many hours. 0 means at once.", unit: "hours", def: 5, min: 0, max: 72 },
      { key: "minDutyWallet", label: "Wallet needed to take a duty", help: "A driver or Nesam partner whose wallet is below this cannot accept, bid on or request a new duty. A fleet driver needs it in the Nesam partner's wallet. Duties already taken and the office's own assignments are not affected. 0 means no limit.", unit: "₹", def: 0, min: 0, max: 10000 },
      { key: "topupMin", label: "Smallest recharge or deposit payment", help: "For one online payment.", unit: "₹", def: 100, min: 1, max: 10000 },
      { key: "topupMax", label: "Largest recharge or deposit payment", help: "For one online payment. The total deposit limit is not changed.", unit: "₹", def: 100000, min: 10000, max: 100000 },
    ],
  },
  {
    title: "Automatic publishing: bidding terms",
    rules: [
      { key: "bidCloseMinutes", label: "Bidding closes", help: "Used when a duty is published automatically. When you publish by hand you set this on the publish form.", unit: "minutes before pickup", def: 120, min: 30, max: 1440 },
      { key: "bidStepPercent", label: "Payout rises by", help: "Each step while bidding is open.", unit: "percent", def: 5, min: 1, max: 25 },
      { key: "bidStepMinutes", label: "A step every", help: "The time between two rises.", unit: "minutes", def: 60, min: 10, max: 720 },
    ],
  },
  {
    title: "Safety and quality",
    rules: [
      { key: "phoneRevealHours", label: "Customer number opens to the driver", help: "How long before pickup the assigned driver may see the customer's number.", unit: "hours before pickup", def: 8, min: 1, max: 48 },
      { key: "boardingAttempts", label: "Wrong boarding OTPs allowed", help: "After this many wrong codes the OTP locks.", unit: "tries", def: 5, min: 3, max: 10 },
      { key: "boardingLockMinutes", label: "Boarding OTP stays locked", help: "How long the lock lasts.", unit: "minutes", def: 10, min: 1, max: 60 },
      { key: "reliabilityDays", label: "Nesam Partner reliability looks back", help: "Duties in this period make up a Nesam partner's reliability.", unit: "days", def: 30, min: 7, max: 180 },
      { key: "reliabilityMinRecords", label: "Records needed for a rate", help: "With fewer records the app shows “Not enough data”.", unit: "records", def: 5, min: 1, max: 20 },
      { key: "reliabilityStartScore", label: "Ranking score until then", help: "The score the priority ranking uses while there is not enough data.", unit: "out of 100", def: 75, min: 0, max: 100 },
    ],
  },
  {
    title: "Registration",
    rules: [
      { key: "inviteHoldDays", label: "Driver invitation holds the licence", help: "A licence number entered on an invitation can be registered only from that mobile number for this long. A change applies to invitations saved afterwards.", unit: "days", def: 14, min: 1, max: 60 },
    ],
  },
];

export const EDITABLE_RULES: EditableRule[] = RULE_GROUPS.flatMap((g) => g.rules);

export interface FixedRule { title: string; value: string; why: string }

export const FIXED_RULES: FixedRule[] = [
  { title: "Drivers: one driving licence, one Driver ID", value: "However the number is typed, a second Driver ID for it is refused when the registration is submitted. This covers drivers who sign up, fleet drivers and drivers the office adds.", why: "Identity protection. Locked." },
  { title: "Vehicles: one registration number, one Car ID", value: "A second vehicle record for the same number is refused. A vehicle keeps its Car ID when its papers are renewed or it moves to another Nesam partner.", why: "Identity protection. Locked." },
  { title: "Who may change a licence or vehicle number", value: "A driver may correct their own number only while the application is not yet approved. A Nesam partner never changes a vehicle number. After approval only the office changes a number, with a reason that is recorded.", why: "A checked identity cannot be swapped without the office. Locked." },
  { title: "Pre-approved driver invitations", value: "An account starts approved only when the office approved the invitation with the same licence number. Otherwise it waits for document review.", why: "An invitation never skips the document check. Locked." },
  { title: "Fleet Drivers and audiences", value: "A fleet driver never takes a Nesam Partners-only duty.", why: "Your core rule. Which kinds and cab categories each panel gets is switched under Master Settings → Dispatch." },
  { title: "What counts as a Local trip", value: "A One Way trip of up to 40 km inside a city.", why: "The server, both partner apps and bookings all sort trips by it, so changing it needs all of them updated together." },
  { title: "When a scheduled Pickup & Drop starts ringing", value: "15 minutes before pickup. A booking made within 40 minutes of pickup counts as Ride now.", why: "Used by the server and both partner apps together." },
  { title: "Documents that are required", value: "Cars and autos: RC, insurance, permit; FC when a Nesam partner applies. Bikes: RC, insurance, front and back photo. Drivers: selfie and driving licence.", why: "Each document has its own upload step in the apps, so adding or removing one needs new app screens." },
  { title: "Trip-start photos", value: "Selfie and vehicle front. A local duty asks for the selfie only (set under Master Settings → Verification).", why: "The camera steps in the driver app are built for these photos." },
  { title: "Safety limits on money", value: "One penalty or one wallet adjustment: at most ₹1,00,000. Total security deposit: at most ₹10,00,000.", why: "A guard against typing mistakes." },
  { title: "Night hours", value: "Night Bata (night allowance): 11 PM to 6 AM. Local night fare: 10 PM to 5 AM. The amounts are editable in Fare Settings.", why: "Two separate business rules. Their hours are part of the fares customers pay, so they are not changed here." },
  { title: "Nesam Driver's own switches", value: "A Nesam driver chooses their duty types and Go-To places in their app, except the types the office has switched off for them.", why: "Their own choices are saved only on their phone, so the office cannot see them. The office switches a type off in the driver's profile under Fleet → Nesam Drivers." },
];

/** Where the other driver and vendor rules are already set. */
export const SET_ELSEWHERE: { what: string; page: string; tab?: string; where: string }[] = [
  { what: "Cancellation, no-show, late arrival, auto approve, auto cancel, deadlines", page: "pricing", tab: "Rules & penalties", where: "Fare Settings → Rules & penalties" },
  { what: "Who gets a duty first: priority and release waves", page: "dispatch-priority", where: "Master Settings → Dispatch" },
  { what: "Selfie to go On Duty", page: "verify-selfie", where: "Master Settings → Verification" },
  { what: "Who sees which duty, and local duty ringing", page: "dispatch-visibility", where: "Master Settings → Dispatch" },
  { what: "Payouts, withdraw, wallet limits and payment sizes", page: "money-rules", where: "Master Settings → Partner money" },
  { what: "Bidding: start, steps, closing time and auto assign", page: "pricing", tab: "Rules & penalties", where: "Fare Settings → Rules & penalties" },
  { what: "Phone checks, login devices and expiring documents", page: "verify-phone", where: "Master Settings → Verification" },
  { what: "Hill stations", page: "area-hills", where: "Master Settings → Service area" },
  { what: "Nesam Partner security deposit", page: "security-deposit", where: "Security Deposit" },
  { what: "Duty types a fleet driver gets", page: "vendor-drivers", where: "Fleet → Fleet Drivers → Duty types" },
];

type Stored = { partnerRules?: Record<string, unknown> } | null | undefined;

const usable = (rule: EditableRule, v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= rule.min && v <= rule.max && (rule.whole === false || Number.isInteger(v));

/** The value in force for each rule: the saved one, else the default (as the server decides it). */
export const rulesInForce = (stored: Stored): Record<string, number> =>
  Object.fromEntries(EDITABLE_RULES.map((r) => {
    const v = stored?.partnerRules?.[r.key];
    return [r.key, usable(r, v) ? v : r.def];
  }));

/** Why what was typed for a rule cannot be saved ('' when it can). */
export function ruleProblem(rule: EditableRule, typed: string): string {
  if (!typed.trim()) return "Enter a number";
  const v = Number(typed);
  if (!Number.isFinite(v)) return "Enter a number";
  if (rule.whole !== false && !Number.isInteger(v)) return "Enter a whole number";
  return v < rule.min || v > rule.max ? `From ${rule.min} to ${rule.max}` : "";
}
