// Partner rules the office sets on the admin "Rules & Limits" page (settings/operations.partnerRules). Each one was a fixed
// number in the code; that number is still the default, and a missing, out-of-range or wrong value falls back to it.
//
// The admin page (admin/src/domain/partnerRules.ts) and the partner apps (driver and vendor src/utils/partnerRules.ts) read
// the same keys; change them together.

interface Limit { def: number; min: number; max: number; whole?: boolean }

export const PARTNER_RULE_LIMITS = {
  /** How far around the driver an On Duty (automatic) local duty takes orders, km. */
  dutyRadiusKm: { def: 15, min: 3, max: 60, whole: true },
  /** In the driver app, a request whose pickup is this close rings at once, km. */
  ringNearKm: { def: 5, min: 1, max: 30 },
  /** Everyone farther away hears it after this many seconds. */
  ringOthersAfterSeconds: { def: 120, min: 0, max: 600, whole: true },
  /** How long a ringing request stays on the screen, seconds. */
  requestScreenSeconds: { def: 30, min: 15, max: 90, whole: true },
  /** A customer's Local or Rental booking still waiting is released to partners this long before pickup, minutes. */
  autoReleaseMinutes: { def: 30, min: 15, max: 180, whole: true },
  /** Orders one driver may hold on a duty: the current one and, with 2, one next order. */
  maxHeldOrders: { def: 2, min: 1, max: 2, whole: true },
  /** Orders a driver may hand back in one duty. */
  maxHandBacks: { def: 3, min: 0, max: 10, whole: true },
  /** The longest one local duty may run, hours. */
  shiftMaxHours: { def: 16, min: 4, max: 16, whole: true },
  /** A document is "Expiring soon" this many days ahead. */
  expiryWarningDays: { def: 30, min: 7, max: 90, whole: true },
  /** The smallest payout a driver or vendor may ask for, rupees. */
  minPayout: { def: 500, min: 100, max: 10000, whole: true },
  /** 1: drivers and vendors may ask for a payout. 0: withdrawals are turned off. */
  withdrawOn: { def: 1, min: 0, max: 1, whole: true },
  /** A trip's money can be withdrawn this many hours after the trip. 0: at once. */
  withdrawHoldHours: { def: 5, min: 0, max: 72, whole: true },
  /** The wallet balance a partner needs to take a new duty, rupees. 0: no limit. */
  minDutyWallet: { def: 0, min: 0, max: 10000, whole: true },
  /** The smallest and largest single recharge or deposit top-up, rupees. */
  topupMin: { def: 100, min: 1, max: 10000, whole: true },
  topupMax: { def: 100000, min: 10000, max: 100000, whole: true },
  /** Automatic publishing: bidding closes this long before pickup, minutes. */
  bidCloseMinutes: { def: 120, min: 30, max: 1440, whole: true },
  /** Automatic publishing: the payout rises by this percent… */
  bidStepPercent: { def: 5, min: 1, max: 25, whole: true },
  /** …every this many minutes… */
  bidStepMinutes: { def: 60, min: 10, max: 720, whole: true },
  /** The customer's number opens to the assigned driver this long before pickup, hours. */
  phoneRevealHours: { def: 8, min: 1, max: 48, whole: true },
  /** Wrong boarding OTPs before it locks, and for how long. */
  boardingAttempts: { def: 5, min: 3, max: 10, whole: true },
  boardingLockMinutes: { def: 10, min: 1, max: 60, whole: true },
  /** Vendor reliability: the days looked back, the records a rate needs, and the score used until then. */
  reliabilityDays: { def: 30, min: 7, max: 180, whole: true },
  reliabilityMinRecords: { def: 5, min: 1, max: 20, whole: true },
  reliabilityStartScore: { def: 75, min: 0, max: 100, whole: true },
  /** A licence number entered on a driver invitation is held for that mobile number this many days. */
  inviteHoldDays: { def: 14, min: 1, max: 60, whole: true },
  /** 1: the customer websites show the drivers near a pickup (the card and the cars on the map). 0: neither is shown. */
  showNearbyDrivers: { def: 1, min: 0, max: 1, whole: true },
  /** Stops a customer may add for one day of travel (domain/stopLimits.ts). 0: that trip takes no stops. */
  stopsPerDayOneWay: { def: 3, min: 0, max: 8, whole: true },
  stopsPerDayRoundTrip: { def: 3, min: 0, max: 8, whole: true },
  /** A Multicity tour needs at least one city on the way. */
  stopsPerDayMulticity: { def: 3, min: 1, max: 8, whole: true },
} as const satisfies Record<string, Limit>;

export type PartnerRuleKey = keyof typeof PARTNER_RULE_LIMITS;
export type PartnerRules = Record<PartnerRuleKey, number>;

/** The rules in force, from the settings/operations document (or none). */
export function partnerRulesOf(ops: unknown): PartnerRules {
  const saved = ((ops as { partnerRules?: unknown } | null | undefined)?.partnerRules ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(PARTNER_RULE_LIMITS as Record<string, Limit>).map(([key, limit]) => {
    const v = saved[key];
    const ok = typeof v === 'number' && Number.isFinite(v) && v >= limit.min && v <= limit.max && (!limit.whole || Number.isInteger(v));
    return [key, ok ? (v as number) : limit.def];
  })) as PartnerRules;
}
