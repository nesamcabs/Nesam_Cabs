// Publishing an approved booking to partners, as pure rules: the audience of an offer, Auto Publish (which trip types, which
// mode), and the standard bidding and duty terms. Driver Priority is separate: domain/priorityScore.ts and priorityDispatch.ts.

export type PostingModeKey = 'fixed' | 'bid';
export type OfferAudience = 'all' | 'drivers' | 'vendors';
export const OFFER_AUDIENCES: readonly OfferAudience[] = ['all', 'drivers', 'vendors'];

type Doc = Record<string, any>;

/** Who a published offer is for. An offer without the field (published earlier) is for everyone, as before. */
export const offerAudienceOf = (offer: Doc | null | undefined): OfferAudience =>
  offer?.audience === 'drivers' || offer?.audience === 'vendors' ? offer.audience : 'all';

/**
 * Narrows the drivers' side of an offer to one kind: owner drivers, or vendor (fleet) drivers. '' is both. With `audience`
 * this gives every choice of Vendors, Vendor drivers and Owner drivers.
 */
export type DriverGroup = '' | 'owner' | 'fleet';
export const DRIVER_GROUPS: readonly DriverGroup[] = ['', 'owner', 'fleet'];
export const driverGroupOf = (offer: Doc | null | undefined): DriverGroup =>
  offerAudienceOf(offer) !== 'vendors' && (offer?.driverGroup === 'owner' || offer?.driverGroup === 'fleet') ? offer.driverGroup : '';

/** Why this driver's kind is left out of an offer that goes to drivers, or null. `fleet`: a vendor driver. */
export function driverGroupBlocker(offer: Doc | null | undefined, fleet: boolean): { message: string; code: 'owner-drivers-only' | 'vendor-drivers-only' } | null {
  const group = driverGroupOf(offer);
  if (!group || group === (fleet ? 'fleet' : 'owner')) return null;
  return fleet
    ? { message: 'This duty is not offered to vendor drivers. It reaches you when your vendor assigns it.', code: 'owner-drivers-only' }
    : { message: 'This duty is not offered to owner drivers.', code: 'vendor-drivers-only' };
}

/** Whether an owner-driver ('driver') or a vendor may take part in this offer. */
export function audienceAllows(offer: Doc | null | undefined, kind: 'driver' | 'vendor'): boolean {
  const a = offerAudienceOf(offer);
  return a === 'all' || a === (kind === 'driver' ? 'drivers' : 'vendors');
}

/**
 * Whether a vendor (fleet) driver may see or take something with this audience on their own (the Local Duty board, a take, a
 * Round Trip request). A Vendors-only duty is the vendor's alone: it reaches their driver only once the vendor assigns it.
 */
export const fleetDriverMayTake = (audience: unknown, group?: unknown): boolean => audience !== 'vendors' && group !== 'owner';
export const VENDORS_ONLY_FOR_FLEET_DRIVER = { message: 'This duty is offered to vendors only. It reaches you when your vendor assigns it.', code: 'vendors-only' as const };

/**
 * Why this side may not see or take the offer, or null. A driver accepting in the Driver app is the 'driver' side (an
 * owner-driver, or a vendor driver on a Drivers-only duty); a vendor, and a fleet driver acting in the vendor's name (a
 * duty for everyone on local duty or by round-trip request), are the 'vendor' side. The one rule for lists, accepts, bids,
 * awards and notifications.
 */
export function audienceBlocker(offer: Doc | null | undefined, kind: 'driver' | 'vendor'): { message: string; code: 'drivers-only' | 'vendors-only' } | null {
  if (audienceAllows(offer, kind)) return null;
  return kind === 'vendor'
    ? { message: 'This duty is offered to drivers only.', code: 'drivers-only' }
    : { message: 'This duty is offered to vendors only.', code: 'vendors-only' };
}

// ── Auto Publish ────────────────────────────────────────────────────────────

/** The Bookings trip-type tabs, as Auto Publish "Apply to" options. */
export const AUTO_PUBLISH_TRIP_TYPES = ['local', 'rental', 'one_way', 'round_trip', 'multicity', 'airport'] as const;
export type AutoPublishTripType = (typeof AUTO_PUBLISH_TRIP_TYPES)[number];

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
  /** 'all', or the trip types switched on (derived from services). */
  tripTypes: ('all' | AutoPublishTripType)[];
  /** The method and recipients of the first type switched on (older screens read these). */
  mode: PostingModeKey;
  audience: OfferAudience;
  driverGroup: DriverGroup;
}

const sendRuleOf = (r: Record<string, unknown>): Omit<AutoServiceRule, 'enabled'> => ({
  mode: r.mode === 'bid' ? 'bid' : 'fixed',
  audience: r.audience === 'vendors' || r.audience === 'all' ? r.audience : 'drivers',
  driverGroup: driverGroupOf(r),
});

/** Reads a saved rule. One saved before each type had its own switch applies its single choice to the types it named. */
export function autoPublishRuleOf(raw: unknown): AutoPublishRule {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const picked = Array.isArray(r.tripTypes) ? r.tripTypes.filter((t: unknown) => t === 'all' || (AUTO_PUBLISH_TRIP_TYPES as readonly unknown[]).includes(t)) : null;
  const common = sendRuleOf(r);
  const saved = r.services && typeof r.services === 'object' ? (r.services as Record<string, unknown>) : null;
  const named = (t: AutoPublishTripType) => picked === null || picked.includes('all') || picked.includes(t);
  const services = Object.fromEntries(AUTO_PUBLISH_TRIP_TYPES.map((t) => {
    const own = saved?.[t];
    if (own && typeof own === 'object') return [t, { enabled: (own as { enabled?: unknown }).enabled === true, ...sendRuleOf(own as Record<string, unknown>) }];
    return [t, { enabled: saved ? false : named(t), ...common }];
  })) as Record<AutoPublishTripType, AutoServiceRule>;
  const on = AUTO_PUBLISH_TRIP_TYPES.filter((t) => services[t].enabled);
  const first = on.length ? services[on[0]!] : common;
  return {
    enabled: r.enabled === true,
    services,
    tripTypes: on.length === AUTO_PUBLISH_TRIP_TYPES.length ? ['all'] : [...on],
    mode: first.mode,
    audience: first.audience,
    driverGroup: first.driverGroup,
  };
}

const has = (re: RegExp, v: unknown[]) => v.some((x) => typeof x === 'string' && re.test(x));

/** The trip type of a booking, read the same way as the admin Bookings tabs (admin officeStage.ts tripTabOf). */
export function autoTripTypeOf(b: Doc): AutoPublishTripType {
  const s = [b.tripType, b.serviceType, b.service, b.tourType];
  if (has(/airport/i, s)) return 'airport';
  if (has(/multi/i, s)) return 'multicity';
  if (has(/round/i, s)) return 'round_trip';
  if (has(/rental|hour/i, s)) return 'rental';
  if (has(/pickup\s*&|local/i, s)) return 'local';
  return 'one_way';
}

export const autoPublishApplies = (rule: AutoPublishRule, b: Doc): boolean => rule.enabled && rule.services[autoTripTypeOf(b)].enabled;

// ── Standard bidding and duty terms (the Publish duty drawer starts from the same values) ───────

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

export const DEFAULT_DUTY_TERMS: Record<string, string> = {
  driverBata: 'Included', toll: 'At actuals', parking: 'At actuals', stateTax: 'At actuals', nightAllowance: 'At actuals',
};
