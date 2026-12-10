import { DEFAULT_GST_RATE } from './domain/gst';
import { fleetBiddingAllowed } from './fleetBidding';
import { fleetDutiesOn } from './fleetDuties';
import { partnerRulesOf } from './domain/partnerRules';
import { VENDOR_DRIVER_DUTIES_PATH, dutyTypeBlocker } from './domain/vendorDriverDuties';
import { bookingAddOnsOf } from './domain/bookingAddOns';
// Admin fulfilment actions for an approved booking. Approval alone never reaches
// partners; an admin deliberately chooses ONE route:
//   postBookingToMarketplace  publish the approved booking to Open Duties
//   assignVendor              reserve it to an approved Vendor (driver/vehicle follow)
//   assignDriver              (bookingOps.ts) assign an approved Owner Driver + vehicle
// All three decide a partner's payout, so they run on the server (firestore.rules
// deny client writes to payouts, commission and offers).
//
// Plus: award a vendor's counter-bid and the marketplace "assign independent
// driver" shortcut.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Timestamp, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { mapCategory } from './domain/pricing';
import { awaitingFulfilment } from './domain/advanceBooking';
import { PAYOUT_NOT_SET, CommissionPolicy, partnerPayoutFor, resolveCommission } from './domain/finance';
import { formatDateTime12, pickupInstant } from './domain/time';
import { loadCommissionPolicy } from './commission';
import { assertDriverEligible, assertScheduleFree, assertVehicleEligible, bookingDutyClass, driverAccessTo, loadHeldDuties, loadScheduleConfig } from './eligibility';
import { assertPartnerVehicleCategory, loadCategoryFacts } from './categoryGuard';
import { fuelBrandOf, fuelRuleBlocker, fuelRuleOf, fuelServiceOf } from './domain/fuelRule';
import { CLASS_MATRIX, DutyClass, VEHICLE_CLASSES } from './domain/eligibility';
import { releaseConfigOf } from './release';
import { depositOpensAt } from './domain/securityDeposit';
import { unpaidDepositHolders } from './partnerMoneyRules';
import { scheduleDepositWave } from './depositWave';
import { notify, notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { sendCustomerMessage } from './customerComms';
import { AdminAccess } from './permissions';
import { loadPrivatePricing, withPrivatePricing } from './pricingPrivate';
import { approved, requirePermission, text, requireDuty, requireAction } from './shared';
import { rankPendingBids } from './domain/offerSchedule';
import { pendingBidOf } from './bidAllot';
import { assignByFor } from './partnerOps';
import { assertAgentCashCover } from './agentMoney';
import { payNotice, planPayToConfirmInTx } from './dutyPayments';
import { bookingRulesOf, cutoffBlocker, millisOf } from './domain/bookingRules';
import { isPinOnly, partnerPlace } from './domain/placeLabel';
import { IMMEDIATE_IS_FOR_DRIVERS, bookingDutyFacts, immediateLocalModeOf, localDutyProblem, offerDutyFacts, rideNowOf } from './domain/localShift';
import { selfieRulesOf } from './domain/selfieRules';
import { DUTY_KIND_LABEL, DUTY_VISIBILITY_PATH, dutyKindOf, panelOfDriver, panelShows } from './domain/dutyVisibility';
import { openVendorAssignment } from './vendorReliability';
import { bookingWindowFrom } from './domain/advanceBooking';
import { commitmentFields, cutoffFields } from './bookingLifecycle';
import {
  DEFAULT_DUTY_TERMS, OFFER_AUDIENCES, OfferAudience,
  audienceAllows, audienceBlocker, offerAudienceOf,
  DRIVER_GROUPS, DriverGroup, autoTripTypeOf, driverGroupBlocker, driverGroupOf, bidStartOf } from './domain/publishing';
import { DISPATCHING, afterPriorityPublish, bookingPriorityOf, endPriorityDispatch, marketPriorityOf, planPriorityDispatch, priorityStartOf, writePriorityPublish, type PriorityPlan, type PriorityStart } from './priorityDispatch';
import { asOffered, driverReportText } from './domain/driverReporting';
import { districtOf } from './domain/district';
import { ensureBookingDistricts } from './bookingDistricts';

/** Names of the places a tour passes through between pickup and drop (booking.stops), at most ten. */
const viaNames = (b: Record<string, any>): string[] =>
  (Array.isArray(b.stops) ? b.stops : []).map((s: any) => text(s?.name || s?.address)).filter(Boolean).slice(0, 10);

export const docId = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v)) throw new HttpsError('invalid-argument', `Invalid ${what}.`);
  return v;
};
export const money = (v: unknown): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const code = (b: DocumentData, id: string) => text(b.bookingId) || id;

/** Marketplace record status for a booking that exists only as an internal draft. */
export const UNPUBLISHED = 'Unpublished';

// ── Audience ────────────────────────────────────────────────────────────────

/** Refuses the side a published offer is not for (domain/publishing.ts audienceBlocker). */
export function assertAudience(offer: DocumentData | null | undefined, kind: 'driver' | 'vendor', fleet?: boolean): void {
  // For a driver, `fleet` also checks that their kind (owner / vendor driver) is one the offer goes to.
  const no = audienceBlocker(offer, kind) ?? (kind === 'driver' && fleet !== undefined ? driverGroupBlocker(offer, fleet) : null);
  if (no) throw new HttpsError('failed-precondition', no.message, { code: no.code });
}

/** Stamps the audience on open duties published without one (partner apps and security rules read offers by it). */
export async function backfillOfferAudience(): Promise<{ checked: number; updated: number }> {
  const snap = await db.collection('marketplace_trips').where('status', 'in', ['Open', 'Bidding']).get();
  let updated = 0;
  for (const d of snap.docs) {
    if (OFFER_AUDIENCES.includes(d.data().audience)) continue;
    await d.ref.update({ audience: 'all' });
    updated += 1;
  }
  return { checked: snap.size, updated };
}

// ── Payout ────────────────────────────────────────────────────────────────

export interface Payout {
  amount: number;
  source: 'offered' | 'manual' | 'tariff' | 'bid';
  commission: DocumentData | null;
}

/**
 * The partner payout an admin action will agree: the tariff's fixed partner rate, an older commission the booking
 * was created under, or a payout set by hand — which needs finance access and stays within the fare.
 */
export function resolvePayout(b: DocumentData, policy: CommissionPolicy | null, manual: unknown, admin: AdminAccess, purpose: 'direct' | 'offer' = 'direct'): Payout {
  const fareTotal = money(b.fare);
  if (manual != null) {
    if (!admin.permissions.includes('finance')) throw new HttpsError('permission-denied', 'Setting a payout by hand needs finance access. Leave it blank to use the partner payout from the tariff.');
    if (typeof manual !== 'number' || !Number.isSafeInteger(manual) || manual <= 0) throw new HttpsError('invalid-argument', 'Enter the payout in whole rupees.');
    if (manual > fareTotal) throw new HttpsError('failed-precondition', 'The payout must be within the customer fare.');
    return { amount: manual, source: 'manual', commission: null };
  }
  // Confirmed-tariff duties carry a fixed normal partner rate on the booking; the percentage
  // commission is never applied on top of it. Published to the marketplace, the same amount is only
  // the START offer: whatever a partner then accepts (or an awarded bid) replaces it.
  const normal = b.pricing && typeof b.pricing === 'object' && b.pricing.partner && b.pricing.partner.mode === 'NORMAL_RATE' ? b.pricing.partner : null;
  if (normal && Number.isFinite(normal.basePaise) && normal.basePaise > 0) {
    return { amount: Math.round(normal.basePaise) / 100, source: purpose === 'offer' ? 'offered' : 'tariff', commission: null };
  }
  const fb = b.fareBreakdown && typeof b.fareBreakdown === 'object' ? b.fareBreakdown : null;
  const taxableAmount = fb && Number.isFinite(fb.taxableAmount) ? fb.taxableAmount : Math.round((fareTotal / (1 + (typeof fb?.gstRate === 'number' ? fb.gstRate : DEFAULT_GST_RATE))) * 100) / 100;
  const stored = b.commission && typeof b.commission.rate === 'number' ? b.commission : null;
  const commission = stored ?? resolveCommission(policy, { serviceId: text(b.serviceId), categoryId: text(b.vehicleCategoryId), tripType: autoTripTypeOf(b) });
  if (!commission) throw new HttpsError('failed-precondition', PAYOUT_NOT_SET);
  return { amount: partnerPayoutFor({ taxableAmount, total: fareTotal }, commission), source: 'offered', commission: stored ? null : commission };
}

/** Payout already agreed on a booking (a vendor's accepted bid, a manual payout …); 0 when none. */
export const agreedPayoutOf = (b: DocumentData) => money(b.driverPayout) || money(b.vendorPayout);

// ── Vehicle checks ────────────────────────────────────────────────────────

/**
 * A vehicle a trip may be assigned to: exists, owned by `ownerVendorId`
 * ('' for NESAM-owned / independent), documents approved and in service, with
 * enough passenger seats for the booked category and documents that stay valid
 * through the pickup. Schedule overlap is checked by the caller.
 */
export async function assignableVehicle(tx: Transaction, vehicleId: string, ownerVendorId: string, driverId?: string, booking?: DocumentData) {
  const snap = await tx.get(db.doc(`vehicles/${vehicleId}`));
  const v = snap.data();
  const label = text(v?.vehicleNumber) || 'The vehicle';
  if (!snap.exists || !v) throw new HttpsError('failed-precondition', 'The selected vehicle no longer exists.');
  if ((v.vendorId || '') !== ownerVendorId) throw new HttpsError('failed-precondition', 'The selected vehicle does not belong to this partner.');
  if (v.docStatus !== 'Approved') throw new HttpsError('failed-precondition', `${label} is not approved yet.`);
  if (['Inactive', 'Maintenance', 'Accident Hold'].includes(v.status)) throw new HttpsError('failed-precondition', `${label} is not in service.`);
  if (driverId && v.assignedDriverId && v.assignedDriverId !== driverId) throw new HttpsError('failed-precondition', `${label} is paired with another driver.`);
  if (booking) assertVehicleEligible(v, vehicleId, booking, await loadScheduleConfig(tx));
  return { id: snap.id, number: text(v.vehicleNumber, 20), seats: Math.round(money(v.seatingCapacity)), data: v };
}

/** Vehicle classes that may serve a duty class (the inverse of the matrix). Empty = unclassified → no class filter. */
export function eligibleClassesFor(duty: DutyClass | null): string[] {
  return duty ? VEHICLE_CLASSES.filter((v) => CLASS_MATRIX[v].includes(duty)) : [];
}

/** Offer escalation settings from an admin post: ceiling is required and must exceed the start offer. */
function escalationOf(v: any, start: number, fare: number) {
  if (!v || v.enabled !== true) return null;
  const ceiling = money(v.ceiling);
  if (!(ceiling > start)) throw new HttpsError('invalid-argument', 'Set an escalation ceiling above the starting offer.');
  if (ceiling > fare) throw new HttpsError('invalid-argument', 'The escalation ceiling cannot exceed the customer fare.');
  const stepPercent = typeof v.stepPercent === 'number' && v.stepPercent > 0 && v.stepPercent <= 50 ? v.stepPercent : 5;
  const intervalMinutes = typeof v.intervalMinutes === 'number' && v.intervalMinutes >= 5 && v.intervalMinutes <= 1440 ? Math.round(v.intervalMinutes) : 60;
  return { enabled: true, ceilingPaise: Math.round(ceiling * 100), stepPercent, intervalMinutes, step: 0 };
}

/**
 * Agreed expense & extra-km terms published with a duty (Master Admin "Publish duty"). Frozen on
 * the offer and the booking when published; a partner accepts the duty on these terms.
 * The extra-km rates are never typed here: they are the ones Service & Fare Settings put in the booking's saved tariff
 * (pricing.extraKmRatePaise for the customer, pricing.partner.ratePaise for the partner). A rate sent by an older client is
 * checked and kept; a booking with no saved rate simply has none on its terms.
 */
const TERM_KEYS = ['driverBata', 'toll', 'parking', 'stateTax', 'nightAllowance'] as const;
const TERM_VALUES = ['Included', 'At actuals', 'Not applicable'];
export function dutyTermsOf(v: any, booking?: DocumentData | null): DocumentData | null {
  if (!v || typeof v !== 'object') return null;
  const saved = (paise: unknown) => (typeof paise === 'number' && Number.isFinite(paise) && paise > 0 ? Math.round(paise) / 100 : 0);
  const sent = (n: unknown) => money(n);
  if (sent(v.customerExtraKm) > 1000 || sent(v.partnerExtraKm) > 1000) throw new HttpsError('invalid-argument', 'Extra-km rates look too high. Check the ₹ / km values.');
  const customerExtraKm = sent(v.customerExtraKm) > 0 ? sent(v.customerExtraKm) : saved(booking?.pricing?.extraKmRatePaise);
  const partnerExtraKm = sent(v.partnerExtraKm) > 0 ? sent(v.partnerExtraKm) : saved(booking?.pricing?.partner?.ratePaise);
  const items: Record<string, string> = {};
  for (const k of TERM_KEYS) items[k] = TERM_VALUES.includes(v.items?.[k]) ? v.items[k] : 'At actuals';
  return { ...(customerExtraKm > 0 ? { customerExtraKm } : {}), ...(partnerExtraKm > 0 ? { partnerExtraKm } : {}), items, receiptRequired: v.receiptRequired !== false };
}

// ── Publish to the marketplace ────────────────────────────────────────────

/** The days a round trip was booked for; 0 for any other trip. */
const roundTripDaysOf = (b: DocumentData): number => (b.tripType === 'Round Trip' ? Math.max(0, Math.round(Number(b.billableDays || b.pricing?.days) || 0)) : 0);

/** The hours an hourly rental was booked for; 0 for any other trip. */
const rentalHoursOfBooking = (b: DocumentData): number => (b.tripType === 'Local Rental' ? Math.max(0, Math.round(Number(b.pricing?.rentalHours || b.rentalHours) || 0)) : 0);

/** Gives open duties published without their booked days (round trip) or hours (rental) the booking's own (run by the periodic jobs). */
export async function backfillRoundTripDays(): Promise<{ checked: number; updated: number }> {
  const snap = await db.collection('marketplace_trips').where('status', 'in', ['Open', 'Bidding']).limit(300).get();
  let checked = 0, updated = 0;
  for (const d of snap.docs) {
    const t = d.data();
    const rental = t.tripType === 'Local Rental';
    if (rental ? Number(t.rentalHours) > 0 : t.tripType !== 'Round Trip' || Number(t.tripDays) > 0) continue;
    checked += 1;
    const booking = await db.doc(`bookings/${d.id}`).get();
    const booked = booking.exists ? (rental ? rentalHoursOfBooking : roundTripDaysOf)(booking.data()!) : 0;
    if (!booked) continue;
    await d.ref.update(rental ? { rentalHours: booked } : { tripDays: booked });
    updated += 1;
  }
  return { checked, updated };
}

/** The pickup as partners read it: a dropped map pin shows its area, never "Pinned location". */
const partnerPickup = (b: DocumentData) => partnerPlace(text(b.pickup), text(b.pickupAddress));

/** Gives open duties published with a nameless pickup pin its area (run by the periodic jobs). */
export async function backfillOfferPlaces(): Promise<{ checked: number; updated: number }> {
  const snap = await db.collection('marketplace_trips').where('status', 'in', ['Open', 'Bidding']).limit(300).get();
  let checked = 0, updated = 0;
  for (const d of snap.docs) {
    const t = d.data();
    const from = text(t.pickup?.address);
    if (!isPinOnly(from)) continue;
    checked += 1;
    const booking = await db.doc(`bookings/${d.id}`).get();
    if (!booking.exists) continue;
    const name = partnerPickup(booking.data()!);
    if (name === from) continue;
    await d.ref.update({ 'pickup.address': name, 'pickup.city': name, route: `${name} → ${text(t.drop?.address)}` });
    updated += 1;
  }
  return { checked, updated };
}

/** What partners see of a booking on Open Duties: area-level places, the trip, the vehicle and the payout. */
function marketOfferBase(bookingId: string, b: DocumentData, category: ReturnType<typeof mapCategory> | null, payout: number, pickupAt: Date | null, ops: DocumentData | undefined): Record<string, unknown> {
  const from = partnerPickup(b);
  const rideNow = rideNowOf(b, pickupAt?.getTime() ?? null, bookingWindowFrom(ops).minLeadMinutes);
  return {
    id: bookingId, bookingId: code(b, bookingId), route: `${from} → ${text(b.drop)}`,
    // Area only, approximate coordinates: the exact address is shared once the trip is theirs.
    // Before a duty is theirs, partners read district to district (domain/district.ts).
    pickup: { address: from, city: from, district: text(b.pickupDistrict) || districtOf(text(b.pickupAddress), text(b.pickup)), time: text(b.time), ...(Number.isFinite(b.pickupLat) ? { lat: Math.round(b.pickupLat * 100) / 100, lng: Math.round(b.pickupLng * 100) / 100 } : {}) },
    drop: { address: text(b.drop), city: text(b.drop), district: text(b.dropDistrict) || districtOf(text(b.dropAddress), text(b.drop)), ...(Number.isFinite(b.dropLat) ? { lat: Math.round(b.dropLat * 100) / 100, lng: Math.round(b.dropLng * 100) / 100 } : {}) },
    travelDate: text(b.date), service: text(b.service), tripType: text(b.tripType),
    // Tells the driver app this is a local duty (it rings), whatever the admin called the service.
    ...(b.autoReleaseEligible === true ? { localDuty: true } : {}),
    // Booked as a "Ride now" or scheduled (domain/localShift.ts rideNowOf), so a scheduled booking published late, or close to
    // its pickup, is still a scheduled one.
    ...(rideNow === undefined ? {} : { rideNow }),
    // A time-based round trip: partners see which package it is and when it must end (the 9 AM Morning Return cutoff included).
    ...(b.timePackage && typeof b.timePackage === 'object' ? { timePackage: { label: text(b.timePackage.label), kind: text(b.timePackage.kind), includedKm: money(b.timePackage.includedKm), ...(Number(b.timePackage.hours) > 0 ? { hours: Number(b.timePackage.hours) } : {}), ...(b.timePackage.coverageEndAt ? { coverageEndAt: b.timePackage.coverageEndAt } : {}), ...(b.timePackage.morningCutoffAt ? { morningCutoffAt: b.timePackage.morningCutoffAt } : {}) } } : {}),
    // How many days a round trip was booked for (partners see it on the duty card).
    ...(roundTripDaysOf(b) ? { tripDays: roundTripDaysOf(b) } : {}),
    // How many hours an hourly rental was booked for.
    ...(rentalHoursOfBooking(b) ? { rentalHours: rentalHoursOfBooking(b) } : {}),
    // A Multicity tour (or a round trip) passes through these places, in order; partners see them by name only.
    ...(viaNames(b).length ? { via: viaNames(b) } : {}), ...(text(b.tourType) ? { tourType: text(b.tourType) } : {}),
    vehicleCategory: text(b.vehicleCategory) || text(b.vehicle), vehicleCategoryId: text(b.vehicleCategoryId),
    // The fuel the customer booked: a CNG car, or any petrol / diesel car (the vendor sees it on the duty).
    fuelType: b.fuelType === 'cng' ? 'cng' : 'diesel_petrol',
    // What the partner apps read the fuel rule by (domain/fuelRule.ts).
    brandId: fuelBrandOf(b), ...(fuelServiceOf(b) ? { fuelService: fuelServiceOf(b) } : {}),
    addOns: bookingAddOnsOf(b.addOns ?? b.fareBreakdown?.addOns ?? b.tripExtras),
    // Lower-case aliases an older claim compared a vehicle type against; the vehicle classes are authoritative.
    eligibleVehicleTypes: category?.matchVehicleTypes ?? [],
    dutyClass: bookingDutyClass(b) ?? '', eligibleVehicleClasses: eligibleClassesFor(bookingDutyClass(b)),
    distanceKm: money(b.distanceKm), offeredPayout: payout, ...(pickupAt ? { pickupAt: Timestamp.fromDate(pickupAt) } : {}),
    // The road time from pickup to drop, in minutes, as the route gave it at booking (the driver's request screen shows it).
    ...(money(b.durationMin) > 0 ? { durationMin: Math.round(money(b.durationMin)) } : {}),
  };
}

// ── Automatic release of local bookings ───────────────────────────────────

/** A customer's Local Pickup & Drop or Hourly Rental booking: released to partners without waiting for the office. */
export const LOCAL_INSTANT_MINUTES = 15;
export const LOCAL_RELEASE_MINUTES = 30;

/**
 * Approves (when still pending) and publishes (when not yet open) an unassigned local booking, then tells the drivers who may
 * ring for it (or, with Driver Priority on, offers it to the first group). Used as soon as it is booked (or paid, for "pay online now"); the periodic job, 30 minutes before pickup,
 * catches any still unreleased. Safe to run twice: a booking already assigned, cancelled or released is left alone. Never
 * throws.
 */
export async function releaseLocalBooking(bookingId: string, why: 'instant' | 'booked' | 'before_pickup'): Promise<{ released: boolean; reason?: string }> {
  try {
    const ref = db.doc(`bookings/${bookingId}`);
    const market = db.doc(`marketplace_trips/${bookingId}`);
    const stamp = FieldValue.serverTimestamp();
    // Driver Priority: an automatically released duty is a Fixed payout publish like any other, so with priority on for local
    // duties the partners are ranked first (before the transaction, as in publishDuty).
    const [pre, preMarket] = await Promise.all([ref.get(), market.get()]);
    const pb = pre.data(), before = preMarket.data();
    let plan: PriorityPlan | null = null;
    const wanted: OfferAudience = preMarket.exists ? offerAudienceOf(before) : 'all';
    if (pb && !pb.autoReleasedAt && pb.autoReleaseEligible === true && !pb.assignedVendorId && !pb.assignedDriverId && wanted !== 'vendors' && !['Open', 'Bidding', DISPATCHING].includes(String(before?.status))) {
      plan = await planPriorityDispatch(bookingId, pb, { eligibleVehicleClasses: eligibleClassesFor(bookingDutyClass(pb)), excludedPartners: before?.excludedPartners, audience: wanted, driverGroup: driverGroupOf(before) });
    }
    const out = await db.runTransaction(async (tx) => {
      const [snap, prior, policy, privatePricing, ops, prevDispatch] = await Promise.all([tx.get(ref), tx.get(market), loadCommissionPolicy(tx), loadPrivatePricing(tx, bookingId), tx.get(db.doc('settings/operations')), tx.get(db.doc(`priority_dispatch/${bookingId}`))]);
      if (!snap.exists) return { released: false, reason: 'missing' };
      const b = snap.data()!;
      const rules = bookingRulesOf(ops.data());
      if (cutoffBlocker(b, rules, Date.now(), 'publish')) return { released: false, reason: 'past cutoff' };
      if (b.autoReleasedAt) return { released: false, reason: 'already released' };
      // Marked at booking time (commerce.ts), from the road distance.
      if (b.autoReleaseEligible !== true || !['One Way', 'Local Rental'].includes(text(b.tripType)) || b.fareVerified !== true || b.awaitingOnlinePayment === true || b.officeConfirmationRequired === true) return { released: false, reason: 'not eligible' };
      const approving = b.status === 'Pending';
      if (!approving && !awaitingFulfilment(b)) return { released: false, reason: `status ${text(b.status)}` };
      if (b.assignedVendorId || b.assignedDriverId) return { released: false, reason: 'assigned' };
      // Queued: Auto Publish publishes it to its configured audience. Held for review: it stays in To publish for the office.
      if (['queued', 'review'].includes(b.autoPublish?.state)) return { released: false, reason: 'auto publish pending' };
      const pickupAt = pickupInstant(b);
      const priorStatus = prior.exists ? String(prior.data()!.status) : '';
      // Being offered to priority drivers: that dispatch owns it.
      if (priorStatus === DISPATCHING) return { released: false, reason: 'priority dispatch' };
      const open = priorStatus === 'Open' || priorStatus === 'Bidding';
      const label = why === 'instant' ? 'Auto approval · pickup within 15 minutes' : why === 'booked' ? 'Auto release · local booking, when booked' : `Auto release · ${partnerRulesOf(ops.data()).autoReleaseMinutes} minutes before pickup`;
      const booking = { ...b, status: 'Approved' };
      // Read before the first write: a Firestore transaction refuses a read that follows one.
      const categoryDoc = !open && text(b.vehicleCategoryId) ? await tx.get(db.doc(`vehicle_categories/${text(b.vehicleCategoryId)}`)) : null;
      if (approving) {
        tx.update(ref, { status: 'Approved', approvedAt: stamp, approvedBy: 'system', approvedByName: 'Auto approval (local)', approvalNote: label, updatedAt: stamp });
        tx.create(ref.collection('events').doc(), { type: 'approved', actorId: 'system', actorRole: 'system', note: label, at: stamp });
        auditInTx(tx, { action: 'booking_approved', entity: 'booking', entityId: bookingId, performedBy: 'system', performedByName: 'Auto approval (local)', role: 'system', bookingId, previous: { status: b.status }, next: { status: 'Approved' }, reason: label });
      }
      let offer: DocumentData = prior.exists ? prior.data()! : {};
      let start: PriorityStart | null = null;
      let card: Record<string, unknown> | null = null;
      if (!open) {
        const category = categoryDoc?.exists ? mapCategory(categoryDoc.id, categoryDoc.data()!) : null;
        const payout = resolvePayout(withPrivatePricing(b, privatePricing), policy, null, { uid: 'system', name: 'Auto release', permissions: [] } as unknown as AdminAccess, 'offer');
        // A duty restricted to one audience when it was published before stays restricted.
        const audience: OfferAudience = prior.exists ? offerAudienceOf(prior.data()) : 'all';
        const group = driverGroupOf(prior.data());
        const base: Record<string, unknown> = {
          ...marketOfferBase(bookingId, b, category, payout.amount, pickupAt, ops.data()),
          mode: 'accept_offer', startOffer: payout.amount, ...cutoffFields(b, rules), audience, ...(group ? { driverGroup: group } : {}),
        };
        const nowMs = Date.now();
        if (plan && audience === plan.ranking.audience && group === plan.ranking.driverGroup) {
          start = priorityStartOf(prevDispatch, plan, nowMs);
          card = { ...base, publishedAt: Timestamp.fromMillis(nowMs), createdAt: Timestamp.fromMillis(nowMs) };
        }
        offer = {
          ...base,
          ...(start && card ? { priority: marketPriorityOf(start), priorityCard: card } : {}),
          status: start ? DISPATCHING : 'Open', publishedAt: stamp, publishedBy: 'system', autoReleased: why, createdAt: prior.exists ? prior.data()!.createdAt ?? stamp : stamp, updatedAt: stamp,
        };
        tx.set(market, offer);
        if (plan && start && card) {
          writePriorityPublish(tx, { bookingId, bookingCode: text(b.bookingId) || bookingId, plan, start, card, actor: { uid: 'system', name: 'Auto release' }, nowMs });
          tx.update(ref, { priorityDispatch: bookingPriorityOf(start) });
        }
        tx.update(ref, { ...(payout.commission ? { commission: payout.commission } : {}), payoutSource: payout.source, fulfilmentRoute: 'marketplace', marketplacePublishedAt: stamp, marketplacePublishedBy: 'system', ...cutoffFields(b, rules) });
        tx.create(ref.collection('events').doc(), { type: 'posted_to_marketplace', actorId: 'system', actorRole: 'system', auto: true, mode: 'fixed', audience: offerAudienceOf(offer), payout: payout.amount, payoutSource: payout.source, note: label, at: stamp });
        auditInTx(tx, { action: 'booking_published', entity: 'booking', entityId: bookingId, performedBy: 'system', performedByName: 'Auto release', role: 'system', bookingId, previous: { marketplace: priorStatus || 'none' }, next: { marketplace: 'Open', offeredPayout: payout.amount, payoutSource: payout.source }, reason: label });
      }
      tx.update(ref, { autoReleasedAt: stamp, autoRelease: why, updatedAt: stamp });
      return { released: true, approving, booking, offer, start, card };
    });
    if (!out.released || !('booking' in out)) return { released: false, reason: out.reason };
    const b = out.booking as DocumentData;
    if (out.approving && b.customerId) {
      await notify({
        recipientType: 'customer', brand: b.brand, recipientId: b.customerId, category: 'approvals', severity: 'success', sound: 'approval', event: 'booking_approved', title: 'Booking approved',
        message: `Your booking ${code(b, bookingId)} is approved. We are arranging your vehicle and will share driver details before your pickup.`, bookingId, bookingCode: code(b, bookingId), push: true, sentBy: 'system',
      }).catch(() => null);
      const secret = await db.doc(`booking_secrets/${bookingId}`).get().catch(() => null);
      await sendCustomerMessage(bookingId, b, 'booking_approved', { otp: secret?.data()?.otp }).catch((err) => console.warn('customer message failed', err));
    }
    const dispatched = out as { start?: PriorityStart | null; card?: Record<string, unknown> | null };
    if (dispatched.start && dispatched.card) {
      // The first priority group is told, and the switch to everyone else is arranged.
      await afterPriorityPublish(bookingId, b, dispatched.card, dispatched.start).catch((err) => console.warn('local release priority follow-up failed', err));
    } else {
      // The drivers who may take it hear about it (a separate notice from the publish one, so it is not de-duplicated away).
      await announceToPartners(bookingId, b, out.offer as DocumentData, 'drivers', 4.5, `local_release_${why}`).catch((err) => console.warn('local release announce failed', err));
    }
    return { released: true };
  } catch (err) {
    console.warn('local release failed', bookingId, err);
    return { released: false, reason: String((err as Error)?.message ?? err).slice(0, 120) };
  }
}

/**
 * A duty put back on Open Duties (a partner failed, or an owner driver handed it back) is a Fixed payout publish like any
 * other: with Driver Priority on for its service it is dispatched again (the same audience; released partners stay out).
 * Returns true when it was, so the caller does not also tell everyone. Call after the release has committed.
 */
export async function prioritiseRepublished(bookingId: string): Promise<boolean> {
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const [pre, preMarket] = await Promise.all([ref.get(), market.get()]);
  const pb = pre.data(), before = preMarket.data();
  if (!pb || !before || before.status !== 'Open' || before.mode !== 'accept_offer' || offerAudienceOf(before) === 'vendors') return false;
  const plan = await planPriorityDispatch(bookingId, pb, before);
  if (!plan) return false;
  const out = await db.runTransaction(async (tx) => {
    const [snap, m, prev] = await Promise.all([tx.get(ref), tx.get(market), tx.get(db.doc(`priority_dispatch/${bookingId}`))]);
    const b = snap.data(), offer = m.data();
    // Someone may have taken or changed it since: that wins.
    if (!b || !offer || offer.status !== 'Open' || !awaitingFulfilment(b)) return null;
    const nowMs = Date.now();
    const stamp = FieldValue.serverTimestamp();
    const start = priorityStartOf(prev, plan, nowMs);
    const card: Record<string, unknown> = { ...offer, publishedAt: Timestamp.fromMillis(nowMs), createdAt: Timestamp.fromMillis(nowMs) };
    delete card.status;
    delete card.priority;
    delete card.priorityCard;
    tx.update(market, { status: DISPATCHING, priority: marketPriorityOf(start), priorityCard: card, publishedAt: Timestamp.fromMillis(nowMs), updatedAt: stamp });
    writePriorityPublish(tx, { bookingId, bookingCode: text(b.bookingId) || bookingId, plan, start, card, actor: { uid: 'system', name: 'Republish' }, nowMs });
    tx.update(ref, { priorityDispatch: bookingPriorityOf(start), updatedAt: stamp });
    return { b, card, start };
  });
  if (!out) return false;
  await afterPriorityPublish(bookingId, out.b, out.card, out.start).catch((err) => console.warn('republish priority follow-up failed', err));
  return true;
}

/** The periodic job: every customer local booking still without a partner shortly before pickup (30 minutes unless Rules & Limits says otherwise). */
export async function releaseDueLocalBookings(nowMs = Date.now()): Promise<{ checked: number; released: number }> {
  const snap = await db.collection('bookings').where('autoReleaseEligible', '==', true).where('status', 'in', ['Pending', 'Approved']).limit(300).get();
  const releaseMs = partnerRulesOf((await db.doc('settings/operations').get()).data()).autoReleaseMinutes * 60000;
  let released = 0, checked = 0;
  for (const d of snap.docs) {
    const b = d.data();
    const at = pickupInstant(b)?.getTime() ?? 0;
    // Due from the office's lead time (30 minutes unless changed) until 15 minutes after pickup (a late start is still worth a driver).
    if (!at || b.autoReleasedAt || at - nowMs > releaseMs || nowMs - at > 15 * 60000) continue;
    checked++;
    if ((await releaseLocalBooking(d.id, 'before_pickup')).released) released++;
  }
  return { checked, released };
}

/** Tell eligible approved partners a published trip is available. Best effort, de-duplicated. */
export type Audience = 'all' | 'topOwners' | 'otherOwners' | 'vendors' | 'drivers';

/**
 * `tag` makes this a separate notice from an earlier one about the same trip (it would otherwise be de-duplicated). The offer's
 * own audience always applies (a Drivers-only duty never reaches a vendor). A Driver Priority duty is announced by
 * priorityDispatch.ts instead.
 */
export async function announceToPartners(bookingId: string, b: DocumentData, offer: DocumentData, audience: Audience = 'all', topRatedMin = 4.5, tag = ''): Promise<number> {
  return (await announce(bookingId, b, offer, audience, topRatedMin, tag)).sent;
}

/** announceToPartners with the number of partners whose notice could not be stored, so Auto Publish can try those again. */
async function announce(bookingId: string, b: DocumentData, offer: DocumentData, audience: Audience, topRatedMin: number, tag: string): Promise<{ sent: number; failed: number }> {
  const [drivers, vendors, officeDuties, visibility, operations] = await Promise.all([
    db.collection('drivers').where('status', '==', 'Approved').where('presenceStatus', '==', 'Online').limit(300).get(),
    db.collection('vendors').where('status', 'in', ['APPROVED', 'Approved', 'Active']).limit(200).get(),
    db.doc(VENDOR_DRIVER_DUTIES_PATH).get(),
    db.doc(DUTY_VISIBILITY_PATH).get(),
    db.doc('settings/operations').get(),
  ]);
  const fuelRule = fuelRuleOf(operations.data());
  const when = pickupInstant(b);
  const messageFor = (time: string) => `${partnerPickup(b)} → ${text(b.drop)}${time} · ${text(b.vehicleCategory)}${b.fuelType === 'cng' ? ' (CNG)' : ''}`;
  const payoutText = ` · payout ${inr(money(offer.offeredPayout))}`;
  // A driver is told the reporting time; a vendor the pickup time.
  // A vendor driver is not told the partner payout.
  const fleetMessage = messageFor(driverReportText(asOffered(b), bookingRulesOf(operations.data())));
  const driverMessage = fleetMessage + payoutText;
  const fleetDrivers = new Set(drivers.docs.filter((d) => d.data().vendorId).map((d) => d.id));
  const base = {
    category: 'bookings' as const, severity: 'info' as const, sound: 'new_booking' as const, event: 'new_duty' as const, push: true,
    title: 'New trip available',
    message: messageFor(when ? ` · ${formatDateTime12(when)}` : '') + payoutText,
    bookingId, bookingCode: code(b, bookingId), cta: { label: 'View trip', page: 'marketplace', bookingId },
  };
  // An immediate Local / Rental duty is pushed (it rings) only to drivers who are online on a running Local Duty that serves
  // it: the order type, the duty vehicle's category and the service area.
  const nowMs = Date.now();
  const pickupMs = when?.getTime() ?? null;
  const localNow = immediateLocalModeOf(offerDutyFacts(offer), offer.rideNow, millisOf(offer.publishedAt) ?? nowMs, pickupMs, nowMs);
  let onDuty: Set<string> | null = null;
  /** The vehicle each driver on duty is driving. */
  const dutyVehicle = new Map<string, string>();
  if (localNow) {
    const need = { mode: localNow, classes: Array.isArray(offer.eligibleVehicleClasses) ? offer.eligibleVehicleClasses as string[] : [], pickup: { lat: Number(b.pickupLat), lng: Number(b.pickupLng) }, pickupMs };
    const shifts = await db.collection('local_shifts').where('status', '==', 'Active').limit(500).get();
    const selfieRules = selfieRulesOf(operations.data());
    const serving = shifts.docs.filter((x) => !localDutyProblem(x.data(), need, nowMs, selfieRules));
    onDuty = new Set(serving.map((x) => String(x.data().driverId)));
    for (const x of serving) dutyVehicle.set(String(x.data().driverId), String(x.data().vehicleId ?? ''));
  }
  // The category rule decides who hears about it: only a driver who may take it, judged by the vehicle they would drive.
  const vehicleIdOf = (id: string, d: DocumentData) => dutyVehicle.get(id) || text(d.assignedVehicleId);
  const driverVehicleIds = [...new Set(drivers.docs.map((x) => vehicleIdOf(x.id, x.data())).filter(Boolean))];
  const driverVehicles = new Map((driverVehicleIds.length ? await db.getAll(...driverVehicleIds.map((id) => db.doc(`vehicles/${id}`))) : []).map((v) => [v.id, v.data()]));
  const mayTake = (id: string, d: DocumentData) => {
    const linked = driverVehicles.get(vehicleIdOf(id, d));
    // An owner driver whose vehicle is not linked yet is judged by the one on their profile; a vendor driver needs a paired one.
    const own = d.vehicleInfo ? { category: d.vehicleInfo.vehicleType, make: d.vehicleInfo.make, model: d.vehicleInfo.model, fuelType: d.vehicleInfo.fuelType } : d.vehicleType ? { category: d.vehicleType } : null;
    const vehicle = linked ?? (d.vendorId ? null : own);
    return !!vehicle && !fuelRuleBlocker(fuelRule, b, vehicle) && driverAccessTo(d, vehicle, { vehicleCategory: offer.vehicleCategory, dutyClass: offer.dutyClass }, visibility.data()) === 'accept';
  };
  // Rules & Limits → who sees which duty: a panel switched off for this kind is not told.
  const kind = dutyKindOf(offerDutyFacts(offer), b, offer.rideNow, millisOf(offer.publishedAt) ?? nowMs, pickupMs, nowMs);
  // A partner who has switched duties off for their drivers: those drivers are not told.
  const dutiesOff = new Set(vendors.docs.filter((v) => !fleetDutiesOn(v.data())).map((v) => v.id));
  // A partner released from this duty after a failed commitment cannot take it, so is not told about it either.
  const excluded = new Set<string>(Array.isArray(offer.excludedPartners) ? offer.excludedPartners : []);
  const targets: { id: string; type: 'driver' | 'vendor' }[] = [
    ...(audience === 'vendors' || !audienceAllows(offer, 'driver') ? [] : drivers.docs
      .filter((d) => d.data().fleetStatus !== 'Suspended' && !excluded.has(d.id) && !(d.data().vendorId && excluded.has(String(d.data().vendorId))))
      .filter((d) => (!onDuty || onDuty.has(d.id)) && mayTake(d.id, d.data()) && !driverGroupBlocker(offer, !!d.data().vendorId))
      .filter((d) => !dutiesOff.has(String(d.data().vendorId ?? '')))
      // A vendor driver is not told about a duty type the office has switched off for them.
      .filter((d) => !dutyTypeBlocker(officeDuties.data(), d.id, d.data(), b))
      .filter((d) => panelShows(visibility.data(), panelOfDriver(d.data()), kind))
      .filter((d) => {
        const top = typeof d.data().rating === 'number' && d.data().rating >= topRatedMin;
        return audience === 'all' || audience === 'drivers' || (audience === 'topOwners' ? top : !top);
      })
      .map((d) => ({ id: d.id, type: 'driver' as const }))),
    ...(panelShows(visibility.data(), 'partner', kind) && (audience === 'all' || audience === 'vendors') && audienceAllows(offer, 'vendor') ? vendors.docs.filter((v) => !excluded.has(v.id)).map((v) => ({ id: v.id, type: 'vendor' as const })) : []),
  ];
  // Security Deposit → "Paid first": within the office's minutes only the partners who have paid are told; the rest are told
  // by the deposit wave (jobs.ts) when the time is up. The per-partner dedupe key means nobody is told twice.
  const depositPolicy = (await db.doc('settings/security_deposit').get()).data();
  const opensAt = depositOpensAt(depositPolicy, millisOf(offer.publishedAt) ?? nowMs);
  if (opensAt > nowMs) {
    const vendorOf = new Map(drivers.docs.map((d) => [d.id, text(d.data().vendorId)]));
    const holderOf = (t: { id: string; type: 'driver' | 'vendor' }) => (t.type === 'vendor' ? `vendor_${t.id}` : vendorOf.get(t.id) ? `vendor_${vendorOf.get(t.id)}` : `driver_${t.id}`);
    const unpaid = await unpaidDepositHolders(depositPolicy, targets.map(holderOf));
    const now = targets.filter((t) => !unpaid.has(holderOf(t)));
    if (now.length < targets.length) {
      targets.splice(0, targets.length, ...now);
      await scheduleDepositWave(bookingId, { dueAt: opensAt, audience, topRatedMin, tag });
    }
  }
  let sent = 0, failed = 0;
  for (let i = 0; i < targets.length; i += 25) {
    await Promise.all(targets.slice(i, i + 25).map(async (t) => {
      const id = await notify({ ...base, ...(t.type === 'driver' ? { message: fleetDrivers.has(t.id) ? fleetMessage : driverMessage } : {}), recipientId: t.id, recipientType: t.type, dedupeKey: `trip_available_${tag ? `${tag}_` : ''}${bookingId}_${t.id}` }).catch(() => { failed++; return null; });
      if (id) sent++;
    }));
  }
  return { sent, failed };
}

/** The first notice of a newly published duty: the same choice of recipients for a publish and for its retry. */
async function announceFirst(bookingId: string, b: DocumentData, offer: DocumentData): Promise<{ sent: number; failed: number }> {
  const release = releaseConfigOf((await db.doc('settings/operations').get()).data());
  // With release waves enabled only the first wave is told now; the periodic job tells the rest on time. A Drivers-only duty
  // tells all drivers; a Vendors-only one has no owner-driver wave.
  const audience = offerAudienceOf(offer);
  const first: Audience = audience === 'drivers' ? 'drivers' : audience === 'all' && release.enabled ? 'topOwners' : 'all';
  return announce(bookingId, b, offer, first, release.topRatedMin, '');
}

/** Notice runs after which an automatically published duty is left as told (each partner is told at most once anyway). */
const MAX_NOTICE_RUNS = 5;

/**
 * Tells partners about an automatically published duty and records that it was done. A run that could not reach everyone, or a
 * process that stopped after the publish committed, is picked up by the periodic job; the per-partner dedupe key means nobody
 * is told twice.
 */
export async function sendAutoPublishNotice(bookingId: string): Promise<number> {
  const ref = db.doc(`bookings/${bookingId}`);
  const [snap, m] = await Promise.all([ref.get(), db.doc(`marketplace_trips/${bookingId}`).get()]);
  const b = snap.data(), offer = m.data();
  if (!b || b.autoPublish?.notified !== false) return 0;
  if (b.autoPublish.state !== 'published' || !awaitingFulfilment(b) || !offer || !isOpenStatus(offer.status)) {
    await ref.update({ 'autoPublish.notified': true });
    return 0;
  }
  const r = await announceFirst(bookingId, b, offer).catch((err) => { console.warn('announce failed', bookingId, err); return { sent: 0, failed: 1 }; });
  const runs = (Number(b.autoPublish.noticeRuns) || 0) + 1;
  await ref.update(r.failed === 0 || runs >= MAX_NOTICE_RUNS ? { 'autoPublish.notified': true, 'autoPublish.noticeRuns': runs } : { 'autoPublish.noticeRuns': runs });
  return r.sent;
}

/** Who is publishing: an office user, or Auto Publish for a booking queued at approval (autoPublish.ts). */
export type PublishActor = { kind: 'admin'; admin: AdminAccess } | { kind: 'auto' };
export interface PublishRequest {
  mode: 'accept_offer' | 'bid_review';
  /** Not sent: a new duty is for everyone; a published one keeps its audience. */
  audience?: OfferAudience;
  /** Sent with `audience`: one kind of driver only ('' or not sent: owner and vendor drivers). */
  driverGroup?: DriverGroup;
  /** A payout set by the office (finance access); null / undefined uses the tariff's partner payout. */
  manual?: unknown;
  /** Re-publishing an open duty at the payout it has now. */
  keepPayout?: boolean;
  escalation?: unknown;
  cutoffMinutes?: number;
  terms?: unknown;
  note?: string;
  /** Refuse if the duty is already published (the office's first Publish must not overwrite one that landed meanwhile). */
  onlyNew?: boolean;
}
export type PublishOutcome =
  | {
    published: true; bookingId: string; offeredPayout: number; partnersNotified: number; audience: OfferAudience;
    /** Set when this publish started a Driver Priority Dispatch cycle. */
    priority?: { cycle: number; groupSize: number; firstStageEndsAtMs: number; firstStageSeconds: number };
    /** The duty was already being offered to priority drivers: nothing was changed. */
    duplicate?: boolean;
  }
  | { published: false; skipped: string };

const SYSTEM_ACCESS = { uid: 'system', name: 'Auto publish', permissions: [] } as unknown as AdminAccess;
/** A reason that keeps an automatically published booking in To publish for the office. */
const held = (review: string, message: string) => new HttpsError('failed-precondition', message, { review });
const isOpenStatus = (s: unknown) => s === 'Open' || s === 'Bidding';

/**
 * The one way a booking is published to Open Duties, for the office's Publish duty and for Auto Publish alike: the same
 * checks, the same payout rule and the same offer. The booking is re-read inside the transaction, so of two publications that
 * race, one wins. The customer fare, GST and checkout amounts are only read, never written.
 */
export async function publishDuty(bookingId: string, actor: PublishActor, req: PublishRequest): Promise<PublishOutcome> {
  const auto = actor.kind === 'auto';
  const mode = req.mode;
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const modeKey = mode === 'bid_review' ? 'bid' : 'fixed';
  // The district comes from the map point, before the offer is written.
  await ensureBookingDistricts(bookingId);

  // Priority Dispatch (Service & Fare Settings → Driver priority): a Fixed payout duty for Drivers only or All eligible
  // partners, for a service with priority on. The partners are ranked before the transaction; every accept re-checks its own.
  let plan: PriorityPlan | null = null;
  if (mode === 'accept_offer') {
    const [pre, preMarket] = await Promise.all([ref.get(), market.get()]);
    const before = preMarket.data();
    const wanted = req.audience ?? (isOpenStatus(before?.status) ? offerAudienceOf(before) : 'all');
    const wantedGroup = req.audience ? driverGroupOf(req) : isOpenStatus(before?.status) ? driverGroupOf(before) : '';
    if (wanted !== 'vendors' && pre.exists && before?.status !== DISPATCHING && (!auto || pre.data()!.autoPublish?.state === 'queued')) {
      const pb = pre.data()!;
      plan = await planPriorityDispatch(bookingId, pb, { eligibleVehicleClasses: eligibleClassesFor(bookingDutyClass(pb)), excludedPartners: before?.excludedPartners, audience: wanted, driverGroup: wantedGroup });
    }
  }

  const result = await db.runTransaction(async (tx) => {
    const [snap, prior, policy, privatePricing, ops, prevDispatch] = await Promise.all([
      tx.get(ref), tx.get(market), loadCommissionPolicy(tx), loadPrivatePricing(tx, bookingId), tx.get(db.doc('settings/operations')),
      tx.get(db.doc(`priority_dispatch/${bookingId}`)),
    ]);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const b = snap.data()!;
    const rules = bookingRulesOf(ops.data());
    const priorStatus = prior.exists ? String(prior.data()!.status) : '';
    const open = isOpenStatus(priorStatus);
    const stamp = FieldValue.serverTimestamp();
    if (auto) {
      const skip = (state: string, why: string) => { tx.update(ref, { 'autoPublish.state': state, updatedAt: stamp }); return { skipped: why }; };
      if (b.autoPublish?.state !== 'queued') return { skipped: 'Not queued for automatic publishing.' };
      if (!rules.autoPublish.enabled) return skip('off', 'Auto Publish is off.');
      if (open || priorStatus === DISPATCHING) return skip('published', 'Already published.');
      if (!awaitingFulfilment(b)) return skip('skipped', 'No longer waiting to be published.');
      if (b.awaitingOnlinePayment === true) throw held('Payment pending', 'The customer has not completed the online payment.');
      if (b.officeConfirmationRequired === true) throw held('Office confirmation required', 'This booking needs office confirmation before partners see it.');
      if (!pickupInstant(b)) throw held('Pickup time required', 'This booking has no valid pickup time.');
    }
    if (b.status === 'Pending') throw new HttpsError('failed-precondition', 'Approve the booking before publishing it.');
    // At or after the claim cutoff (pickup + grace) a booking can no longer be published, even before the cancel job has run.
    const late = cutoffBlocker(b, rules, Date.now(), 'publish');
    if (late) throw new HttpsError('failed-precondition', late, { code: 'expired' });
    if (!awaitingFulfilment(b)) throw new HttpsError('failed-precondition', 'Only an approved booking that has no vendor or driver yet can be published.');
    if (prior.exists && priorStatus === 'Assigned') throw new HttpsError('failed-precondition', 'This marketplace trip is already in progress.');
    // A duty already being offered to priority drivers is not published again: the same group, timer and notifications stay.
    if (priorStatus === DISPATCHING) {
      const offered = money(prior.data()!.offeredPayout);
      if (req.manual != null && Number(req.manual) !== offered) throw new HttpsError('failed-precondition', 'This duty is being offered to priority drivers. Its payout can be changed once that ends (withdraw it, or wait for the result).', { code: 'dispatching' });
      tx.create(db.collection(`priority_dispatch/${bookingId}/events`).doc(), { type: 'duplicate_publish', cycle: prevDispatch.data()?.cycle ?? 0, at: Timestamp.now(), actorId: actor.kind === 'admin' ? actor.admin.uid : 'system', actorName: actor.kind === 'admin' ? actor.admin.name : 'Auto publish' });
      return { offeredPayout: offered, booking: b, offer: prior.data()!, republished: true, duplicate: true, audience: offerAudienceOf(prior.data()), start: null as PriorityStart | null, card: null as Record<string, unknown> | null };
    }
    if (open && req.onlyNew) throw new HttpsError('failed-precondition', 'This booking is already published. Open View dispatch to change it.', { code: 'already-published' });
    // Re-posting an open duty changes its payout or mode.
    if (open && actor.kind === 'admin') requireDuty(actor.admin, 'payout');
    if (b.fareVerified !== true) throw new HttpsError('failed-precondition', 'Verify the fare first (Booking Details → Verify / set fare).');
    const categoryDoc = text(b.vehicleCategoryId) ? await tx.get(db.doc(`vehicle_categories/${text(b.vehicleCategoryId)}`)) : null;
    const category = categoryDoc?.exists ? mapCategory(categoryDoc.id, categoryDoc.data()!) : null;
    const priced = withPrivatePricing(b, privatePricing);
    const audience: OfferAudience = req.audience ?? (open ? offerAudienceOf(prior.data()) : 'all');
    const driverGroup: DriverGroup = req.audience ? driverGroupOf(req) : open ? driverGroupOf(prior.data()) : '';
    // A Vendors-only publish of a kind the Nesam Partners are not shown (immediate Local / Rental, unless the office switched
    // it on) would reach nobody.
    const dueAt = pickupInstant(b)?.getTime() ?? null;
    const kind = dutyKindOf(bookingDutyFacts(b), b, rideNowOf(b, dueAt, bookingWindowFrom(ops.data()).minLeadMinutes), Date.now(), dueAt, Date.now());
    if (audience === 'vendors' && !panelShows((await tx.get(db.doc(DUTY_VISIBILITY_PATH))).data(), 'partner', kind)) {
      const immediate = kind === 'local_now' || kind === 'rental_now';
      const why = immediate ? IMMEDIATE_IS_FOR_DRIVERS : `Nesam Partners are switched off for ${DUTY_KIND_LABEL[kind!]} duties (Master Settings → Dispatch).`;
      if (auto) throw held('Audience review required', why);
      throw new HttpsError('failed-precondition', `${why} Publish it to Drivers or to All eligible partners.`, { code: immediate ? 'drivers-only-now' : 'duty-type-off' });
    }

    const current = open ? money(prior.data()!.offeredPayout) : 0;
    let payout: Payout;
    if (req.keepPayout && current > 0) {
      payout = { amount: current, source: (text(b.payoutSource) || 'offered') as Payout['source'], commission: null };
    } else {
      try {
        payout = resolvePayout(priced, policy, auto ? null : req.manual ?? null, actor.kind === 'admin' ? actor.admin : SYSTEM_ACCESS, 'offer');
      } catch (err) {
        if (auto && err instanceof HttpsError) throw held('Payout review required', err.message);
        throw err;
      }
    }
    if (auto && (!(payout.amount > 0) || payout.amount > money(b.fare))) throw held('Payout review required', 'The saved partner payout is missing or higher than the customer fare.');
    // Bidding: the driver payout is the most it can reach, and the offer starts a set percent below it (Rules & penalties),
    // unless the office typed the starting amount itself.
    const driverPayout = payout.amount;
    if (mode === 'bid_review' && !(req.keepPayout && current > 0) && (auto || req.manual == null)) payout = { ...payout, amount: bidStartOf(driverPayout, rules.bidStartBelowPercent) };

    const pickupAt = pickupInstant(b);
    let esc = req.escalation && typeof req.escalation === 'object' ? (req.escalation as Record<string, unknown>) : null;
    let cutoffMinutes = req.cutoffMinutes ?? 0;
    let termsInput: unknown = req.terms;
    if (auto) {
      // The terms and bidding values the Publish duty drawer starts from.
      const saved = (b.dutyTerms ?? {}) as { items?: Record<string, string>; receiptRequired?: boolean };
      termsInput = { items: { ...DEFAULT_DUTY_TERMS, ...saved.items }, receiptRequired: saved.receiptRequired !== false };
      if (mode === 'bid_review') {
        const terms = partnerRulesOf(ops.data());
        const ceiling = Math.min(driverPayout, Math.floor(money(b.fare)));
        if (!(ceiling > payout.amount)) throw held('Bidding setup required', 'There is no room for a maximum payout between the starting payout and the customer fare.');
        const lead = terms.bidCloseMinutes % 60 ? `${terms.bidCloseMinutes} minutes` : `${terms.bidCloseMinutes / 60} ${terms.bidCloseMinutes === 60 ? 'hour' : 'hours'}`;
        if (pickupAt!.getTime() - terms.bidCloseMinutes * 60000 <= Date.now()) throw held('Bidding setup required', `Bidding closes ${lead} before pickup, and that time has passed.`);
        esc = { enabled: true, ceiling, stepPercent: terms.bidStepPercent, intervalMinutes: terms.bidStepMinutes };
        cutoffMinutes = terms.bidCloseMinutes;
      }
    }
    const terms = dutyTermsOf(termsInput, priced);
    const escalation = escalationOf(esc, payout.amount, money(b.fare));

    const by = actor.kind === 'admin' ? { id: actor.admin.uid, name: actor.admin.name, role: 'admin' as const } : { id: 'system', name: 'Auto publish', role: 'system' as const };
    const nowMs = Date.now();
    // The ranking must be for the audience being published (an unchanged audience read inside the transaction).
    const start = plan && mode === 'accept_offer' && audience === plan.ranking.audience && driverGroup === plan.ranking.driverGroup ? priorityStartOf(prevDispatch, plan, nowMs) : null;
    const base: Record<string, unknown> = {
      ...marketOfferBase(bookingId, b, category, payout.amount, pickupAt, ops.data()),
      mode, ...(escalation ? { escalation } : {}),
      ...(esc && money(esc.ceiling) > 0 ? { ceiling: money(esc.ceiling) } : {}), startOffer: payout.amount,
      ...(cutoffMinutes && pickupAt ? { cutoffAt: Timestamp.fromMillis(pickupAt.getTime() - cutoffMinutes * 60000) } : {}),
      ...(terms ? { terms } : {}),
      // The claim cutoff partners are shown is frozen now; a later change to the grace period does not move it.
      ...cutoffFields(b, rules),
      audience,
      ...(driverGroup ? { driverGroup } : {}),
    };
    // What each offered driver sees on the duty card (the same fields as an Open duty).
    const card: Record<string, unknown> | null = start ? { ...base, publishedAt: Timestamp.fromMillis(nowMs), createdAt: Timestamp.fromMillis(nowMs) } : null;
    const offer: DocumentData = {
      ...base,
      ...(start && card ? { priority: marketPriorityOf(start), priorityCard: card } : {}),
      status: start ? DISPATCHING : 'Open', publishedAt: stamp, publishedBy: by.id, createdAt: prior.exists ? prior.data()!.createdAt ?? stamp : stamp, updatedAt: stamp,
    };
    const note = req.note ?? '';
    tx.set(market, offer);
    if (plan && start && card) writePriorityPublish(tx, { bookingId, bookingCode: text(b.bookingId) || bookingId, plan, start, card, actor: { uid: by.id, name: by.name }, nowMs });
    tx.update(ref, {
      ...(payout.commission ? { commission: payout.commission } : {}), payoutSource: payout.source,
      fulfilmentRoute: 'marketplace', marketplacePublishedAt: stamp, marketplacePublishedBy: by.id, updatedAt: stamp,
      ...cutoffFields(b, rules), needsAttention: FieldValue.delete(), publishAudience: audience,
      publishDriverGroup: driverGroup || FieldValue.delete(),
      priorityDispatch: start ? bookingPriorityOf(start) : FieldValue.delete(),
      ...(terms ? { dutyTerms: terms } : {}), ...(note ? { publicationNote: note } : {}),
      // Settles the Auto Publish stamp, whoever published: it is never published automatically again.
      ...(b.autoPublish ? { 'autoPublish.state': auto ? 'published' : 'manual' } : {}),
      // Cleared once the partners have been told (a priority dispatch keeps its own record of that).
      ...(auto && !start ? { 'autoPublish.notified': false } : {}),
    });
    tx.create(ref.collection('events').doc(), {
      type: 'posted_to_marketplace', actorId: by.id, actorRole: by.role, auto, mode: modeKey, audience, ...(driverGroup ? { driverGroup } : {}), payout: payout.amount, payoutSource: payout.source,
      ...(start ? { priorityCycle: start.cycle, priorityGroupSize: start.groupIds.length, priorityFirstStageSeconds: start.firstStageSeconds } : {}), ...(note ? { note } : {}), at: stamp,
    });
    auditInTx(tx, {
      action: 'booking_published', entity: 'booking', entityId: bookingId, performedBy: by.id, performedByName: by.name, role: by.role, bookingId,
      previous: { marketplace: priorStatus || 'none' }, next: { marketplace: start ? DISPATCHING : 'Open', offeredPayout: payout.amount, payoutSource: payout.source, auto, mode: modeKey, audience, ...(driverGroup ? { driverGroup } : {}), ...(start ? { priorityCycle: start.cycle, firstGroup: start.groupIds } : {}) },
    });
    return { offeredPayout: payout.amount, booking: b, offer, republished: open, duplicate: false, audience, start, card };
  });

  if ('skipped' in result) return { published: false, skipped: String(result.skipped) };
  let partnersNotified = 0;
  if (result.start && result.card) {
    // The first group is told, and the switch to the second stage is arranged.
    partnersNotified = await afterPriorityPublish(bookingId, result.booking, result.card, result.start).catch((err) => { console.warn('priority publish follow-up failed', err); return 0; });
  } else if (auto && !result.duplicate) {
    partnersNotified = await sendAutoPublishNotice(bookingId).catch((err) => { console.warn('announce failed', err); return 0; });
  } else if (!result.republished) {
    partnersNotified = await announceFirst(bookingId, result.booking, result.offer).then((r) => r.sent)
      .catch((err) => { console.warn('announce failed', err); return 0; });
  }
  return {
    published: true, bookingId, offeredPayout: result.offeredPayout, partnersNotified, audience: result.audience,
    ...(result.start ? { priority: { cycle: result.start.cycle, groupSize: result.start.groupIds.length, firstStageEndsAtMs: result.start.endsAtMs, firstStageSeconds: result.start.firstStageSeconds } } : {}),
    ...(result.duplicate ? { duplicate: true } : {}),
  };
}

/**
 * Explicitly publishes an approved, unassigned booking to Open Duties (publishDuty). Publishing a booking that is already open
 * changes the offer (`republish: false` refuses that). The offer comes from the tariff's partner payout; a finance admin may
 * set a specific payout instead.
 */
export const postBookingToMarketplace = onCall({ timeoutSeconds: 120 }, async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireDuty(admin, 'publish');
  requireAction(admin, 'Bookings', 'approve');
  const value = text(request.data?.booking, 128);
  if (!value) throw new HttpsError('invalid-argument', 'Enter the booking code or ID.');
  // One explicit posting mode per duty: partners either ACCEPT the current offer, or submit bids
  // that Admin reviews. The two paths never compete on the same post.
  const mode = request.data?.mode === 'bid_review' ? 'bid_review' as const : 'accept_offer' as const;
  const audience = request.data?.audience;
  if (audience !== undefined && !OFFER_AUDIENCES.includes(audience)) throw new HttpsError('invalid-argument', 'Choose who to publish to: Drivers, Vendors or both.');
  const driverGroup = request.data?.driverGroup;
  if (driverGroup !== undefined && !DRIVER_GROUPS.includes(driverGroup)) throw new HttpsError('invalid-argument', 'Choose who to publish to: Vendors, Vendor drivers, Owner drivers.');
  const cutoffMinutes = typeof request.data?.cutoffMinutes === 'number' && request.data.cutoffMinutes >= 0 && request.data.cutoffMinutes <= 10080 ? Math.round(request.data.cutoffMinutes) : 0;
  const byCode = await db.collection('bookings').where('bookingId', '==', value).get();
  if (byCode.size > 1) throw new HttpsError('failed-precondition', 'Duplicate booking code. Use the document ID.');
  const bookingId = byCode.empty ? docId(value, 'booking') : byCode.docs[0].id;
  const out = await publishDuty(bookingId, { kind: 'admin', admin }, {
    mode, audience, driverGroup, manual: request.data?.payout ?? null, keepPayout: request.data?.keepPayout === true,
    escalation: request.data?.escalation, cutoffMinutes, terms: request.data?.terms, note: text(request.data?.note, 300), onlyNew: request.data?.republish === false,
  });
  if (!out.published) throw new HttpsError('failed-precondition', out.skipped);
  const { published: _published, ...response } = out;
  return response;
});

// ── Direct Vendor assignment ──────────────────────────────────────────────

/**
 * Reserves an approved booking to a chosen approved Vendor, with the agreed payout
 * recorded. The vendor then assigns its own driver and vehicle. No marketplace
 * record is needed; if the booking had been published, its offer is closed in the
 * same transaction so no stale claim or bid can win.
 */
export const assignVendor = onCall({ timeoutSeconds: 60 }, async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireDuty(admin, 'assign');
  requireAction(admin, 'Bookings', 'edit');
  const bookingId = docId(request.data?.bookingId, 'booking');
  const vendorId = docId(request.data?.vendorId, 'vendor');
  const reason = text(request.data?.reason, 300);
  const manual = request.data?.payout ?? null;
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, m, v, policy, bids, privatePricing, ops] = await Promise.all([
      tx.get(ref), tx.get(market), tx.get(db.doc(`vendors/${vendorId}`)), loadCommissionPolicy(tx), tx.get(market.collection('bids')), loadPrivatePricing(tx, bookingId), tx.get(db.doc('settings/operations')),
    ]);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const b = snap.data()!;
    if (b.status === 'Pending') throw new HttpsError('failed-precondition', 'Approve the booking before assigning a vendor.');
    if (!awaitingFulfilment(b)) throw new HttpsError('failed-precondition', 'This booking is no longer awaiting fulfilment. Remove the current assignment first.');
    if (b.fareVerified !== true) throw new HttpsError('failed-precondition', 'Verify the fare first (Booking Details → Verify / set fare).');
    const late = cutoffBlocker(b, bookingRulesOf(ops.data()), Date.now(), 'assign');
    if (late) throw new HttpsError('failed-precondition', late);
    const vendor = v.data();
    if (!v.exists || !vendor || !approved(vendor.status)) throw new HttpsError('failed-precondition', 'Choose an approved vendor.');
    const vendorName = text(vendor.companyName || vendor.name);
    // A partner who bid for this duty is paid what they bid, unless the office types another payout.
    const asked = manual == null && m.exists ? await pendingBidOf(tx, market, m.data(), [`vendor_${vendorId}`], money(b.fare)) : 0;
    const payout: Payout = asked ? { amount: asked, source: 'bid', commission: null } : resolvePayout(withPrivatePricing(b, privatePricing), policy, manual, admin);
    await assertAgentCashCover(tx, b, payout.amount, 'vendor', vendorId, 'office');
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, {
      status: 'Confirmed', assignedVendorId: vendorId, assignedVendorName: vendorName, vendorPayout: payout.amount, payoutSource: payout.source,
      ...(payout.commission ? { commission: payout.commission } : {}),
      fulfilmentRoute: 'vendor', confirmedAt: stamp, assignedVendorAt: stamp,
      // Driver + vehicle must be confirmed by this time, as for a duty the vendor accepted itself (Partner app "Assign by").
      assignBy: Timestamp.fromMillis(assignByFor(Date.now(), pickupInstant(b)?.getTime() ?? null, ops.data(), b)),
      ...openVendorAssignment(vendorId, assignByFor(Date.now(), pickupInstant(b)?.getTime() ?? null, ops.data(), b), 'office'),
      ...commitmentFields(ops.data(), 'vendor', vendorId, vendorName, 'office', b),
      lastAssignment: { action: 'assign_vendor', by: admin.uid, byName: admin.name, reason, at: Timestamp.now() }, assignmentChanges: FieldValue.increment(1), updatedAt: stamp,
    });
    // Close any published offer so partners cannot still claim or bid on it.
    if (m.exists && ['Open', 'Bidding', DISPATCHING].includes(String(m.data()!.status))) {
      tx.update(market, { status: 'Assigned', assignedVendorId: vendorId, assignedVendorName: vendorName, updatedAt: stamp });
      for (const bid of bids.docs) if (bid.data().status === 'Pending Review') tx.update(bid.ref, { status: 'Rejected', reviewedAt: stamp });
    }
    tx.create(ref.collection('assignments').doc(), { action: 'assign_vendor', oldDriver: null, newDriver: null, vendor: { id: vendorId, name: vendorName }, payout: payout.amount, payoutSource: payout.source, changedBy: admin.uid, changedByName: admin.name, reason, at: stamp });
    tx.create(ref.collection('events').doc(), { type: 'vendor_assigned', actorId: admin.uid, actorRole: 'admin', vendorId, payout: payout.amount, payoutSource: payout.source, reason, at: stamp });
    auditInTx(tx, { action: 'vendor_assigned', entity: 'booking', entityId: bookingId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId, previous: { status: b.status }, next: { status: 'Confirmed', vendorId, payout: payout.amount }, reason });
    const label = code(b, bookingId);
    const when = pickupInstant(b);
    const toVendor: NotifyInput = {
      recipientType: 'vendor', recipientId: vendorId, category: 'bookings', severity: 'info', sound: 'new_booking', event: 'new_duty',
      title: 'Trip assigned to your fleet', message: `${text(b.pickup)} → ${text(b.drop)}${when ? ` · ${formatDateTime12(when)}` : ''} · ${text(b.vehicleCategory)}${b.fuelType === 'cng' ? ' (CNG)' : ''} · payout ${inr(payout.amount)}. Assign a driver and vehicle.`,
      bookingId, bookingCode: label, cta: { label: 'Open trip', page: 'trip', bookingId }, push: true, sentBy: admin.uid,
    };
    pushes.push({ id: notifyInTx(tx, toVendor), input: toVendor });
    // The customer is told what is true: a partner has the booking, driver details are still to come.
    if (text(b.customerId)) {
      const toCustomer: NotifyInput = {
        recipientType: 'customer', brand: b.brand, recipientId: text(b.customerId), category: 'trips', severity: 'info', sound: 'approval', event: 'driver_assigned',
        title: 'Your booking is with a NESAM partner', message: `Booking ${label} is confirmed with a partner. Driver and vehicle details will follow before your pickup.`,
        bookingId, bookingCode: label, cta: { label: 'Open trip', page: 'trips', bookingId }, push: true, sentBy: admin.uid,
      };
      pushes.push({ id: notifyInTx(tx, toCustomer), input: toCustomer });
    }
    return { booking: { ...b, assignedVendorName: vendorName }, payout: payout.amount, vendorName };
  });
  await pushAfterCommit(pushes);
  // A duty that was being offered to priority drivers ends here (its offers are withdrawn; the history records the office's choice).
  await endPriorityDispatch(bookingId, { actor: { uid: admin.uid, name: admin.name } }).catch((err) => console.warn('priority close failed', err));
  await sendCustomerMessage(bookingId, out.booking, 'vendor_assigned').catch((err) => console.warn('customer message failed', err));
  return { ok: true, vendorName: out.vendorName, payout: out.payout };
});

// ── Bids and the marketplace shortcut ─────────────────────────────────────

// Only an approved booking can be awarded or assigned from the marketplace.
const unassigned = (b: DocumentData) => awaitingFulfilment(b);

export const awardMarketplaceBid = onCall({ timeoutSeconds: 60 }, async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireDuty(admin, 'payout');
  requireDuty(admin, 'assign');
  const tripId = docId(request.data?.tripId, 'trip');
  const bidId = docId(request.data?.bidId, 'bid');
  return awardBid(tripId, bidId, { uid: admin.uid, name: admin.name, role: 'admin' }, request.data?.requireLowest === true);
});

/** Gives a bidding duty to one bid. The caller has checked who may choose: the office, or the agent whose booking it is. */
export async function awardBid(tripId: string, bidId: string, by: { uid: string; name: string; role: 'admin' | 'system' }, requireLowest = false, auto = false): Promise<{ ok: true }> {
  const market = db.doc(`marketplace_trips/${tripId}`);
  const booking = db.doc(`bookings/${tripId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [m, b, winner, bids, ops] = await Promise.all([tx.get(market), tx.get(booking), tx.get(market.collection('bids').doc(bidId)), tx.get(market.collection('bids')), tx.get(db.doc('settings/operations'))]);
    if (!m.exists || !b.exists || !['Open', 'Bidding'].includes(m.data()!.status) || !unassigned(b.data()!)) throw new HttpsError('failed-precondition', 'This trip has already been assigned or withdrawn.');
    const late = cutoffBlocker(b.data()!, bookingRulesOf(ops.data()), Date.now(), 'assign');
    if (late) throw new HttpsError('failed-precondition', late, { code: 'expired' });
    if (m.data()!.mode === 'accept_offer') throw new HttpsError('failed-precondition', 'This trip is posted for acceptance of the current offer, not for reviewed bids.');
    if (!winner.exists || winner.data()!.status !== 'Pending Review') throw new HttpsError('failed-precondition', 'This bid is no longer pending.');
    // "Assign lowest bid": the chosen bid must still be the lowest one under review (ties: placed first, then lower id), so a lower bid that arrived meanwhile is never skipped.
    if (requireLowest) {
      const ranked = rankPendingBids(bids.docs.map((x) => ({ id: x.id, status: x.data().status, amount: Number(x.data().vendorCounterRate), submittedAtMs: (x.data().submittedAt as Timestamp | undefined)?.toMillis?.() ?? 0 })));
      if (!ranked.length || ranked[0].id !== bidId) throw new HttpsError('failed-precondition', 'A lower bid is now available. Review the list again before assigning.', { code: 'not-lowest' });
    }
    const bid = winner.data()!;
    const fleetVendorId = bid.bidderType === 'driver' ? text(bid.fleetVendorId) : '';
    assertAudience(m.data(), bid.bidderType === 'driver' ? 'driver' : 'vendor', !!fleetVendorId);
    const bk = b.data()!;
    const payout = Number(bid.vendorCounterRate);
    // Assigned by itself only while the offer still reaches the bid (the office may have re-published it lower).
    if (auto && payout > money(m.data()!.offeredPayout)) throw new HttpsError('failed-precondition', 'The offer no longer reaches this bid.');
    if (!Number.isFinite(payout) || payout <= 0 || payout > money(bk.fare)) throw new HttpsError('failed-precondition', 'The counter payout must be positive and within the customer fare. Reprice the booking first if needed.');
    const holder = bid.bidderType === 'driver' && !fleetVendorId ? 'driver' : 'vendor';
    const holderId = String(bid.bidderType === 'driver' ? fleetVendorId || bid.driverId : bid.vendorId);
    const pay = await planPayToConfirmInTx(tx, { bookingId: tripId, booking: bk, payout, party: holder, partyId: holderId, partyName: text(fleetVendorId ? bid.fleetVendorName : bid.vendorName), supported: bid.payToConfirm === true, immediate: false, limit: false });
    if (!pay) await assertAgentCashCover(tx, bk, payout, holder, holderId, 'office');
    const stamp = FieldValue.serverTimestamp();
    const label2 = code(bk, tripId);
    if (bid.bidderType === 'driver') {
      // A driver's bid is awarded with the same eligibility as a direct claim.
      const d = await tx.get(db.doc(`drivers/${bid.driverId}`));
      const driver = d.data();
      if (!d.exists || !driver || !approved(driver.status) || text(driver.vendorId) !== fleetVendorId) throw new HttpsError('failed-precondition', fleetVendorId ? 'The bidding driver is no longer an approved driver of that Nesam partner.' : 'The bidding driver is no longer an approved owner-driver.');
      // A fleet driver's trip is the vendor's revenue and responsibility, as when they accept a duty themselves.
      let vendorName = '';
      if (fleetVendorId) {
        const fleet = (await tx.get(db.doc(`vendors/${fleetVendorId}`))).data();
        if (!fleet || !approved(fleet.status)) throw new HttpsError('failed-precondition', 'The driver’s Nesam partner is not active.');
        // Switched off since the bid was placed: the partner no longer takes it on.
        if (!fleetDutiesOn(fleet)) throw new HttpsError('failed-precondition', 'The driver’s Nesam partner has switched off duties for their drivers, so this bid cannot be accepted.', { code: 'fleet-duties-off' });
        if (!fleetBiddingAllowed(fleet, (await tx.get(db.doc('settings/vendor_card_visibility'))).data(), fleetVendorId)) throw new HttpsError('failed-precondition', 'The driver’s Nesam partner has switched off driver bidding, so this bid cannot be accepted.', { code: 'fleet-bidding-off' });
        vendorName = text(fleet.companyName || fleet.name);
      }
      const cfg = await loadScheduleConfig(tx);
      assertDriverEligible(driver, bk, cfg);
      if (!driver.assignedVehicleId) throw new HttpsError('failed-precondition', 'The driver has no approved vehicle attached.');
      const vehicle = await assignableVehicle(tx, driver.assignedVehicleId, fleetVendorId, bid.driverId, bk);
      // DVF-34: the vehicle may have changed since the bid was placed; the booked category is checked again.
      assertPartnerVehicleCategory(vehicle.data, vehicle.id, bk, await loadCategoryFacts(tx, bk), fleetVendorId ? 'vendor_driver' : 'owner');
      const [driverHeld, vehicleHeld] = await Promise.all([loadHeldDuties(tx, 'assignedDriverId', bid.driverId), loadHeldDuties(tx, 'assignedVehicleId', vehicle.id)]);
      assertScheduleFree(driverHeld, text(driver.name) || 'The driver', bk, tripId, cfg);
      assertScheduleFree(vehicleHeld, `Vehicle ${vehicle.number}`, bk, tripId, cfg);
      tx.update(booking, {
        status: 'Assigned', tripStage: 'Assigned', tripSubStatus: 'Not Started', assignedDriverId: bid.driverId, assignedDriverName: text(driver.name), driver: text(driver.name), driverPhone: text(driver.phone),
        assignedVehicleId: vehicle.id, assignedVehicleNumber: vehicle.number, payoutSource: 'bid', fulfilmentRoute: 'marketplace', assignedAt: stamp, updatedAt: stamp,
        ...(fleetVendorId
          ? { assignedVendorId: fleetVendorId, assignedVendorName: vendorName, vendorPayout: payout, confirmedAt: stamp, acceptedAt: stamp, assignedVendorAt: stamp }
          : { driverPayout: payout }),
        ...commitmentFields(ops.data(), fleetVendorId ? 'vendor' : 'driver', fleetVendorId || bid.driverId, fleetVendorId ? vendorName : text(driver.name), 'bid', bk),
      });
      tx.update(market, { status: 'Assigned', assignedDriverId: bid.driverId, assignedDriverName: text(driver.name), ...(fleetVendorId ? { assignedVendorId: fleetVendorId, assignedVendorName: vendorName } : {}), acceptedBidId: bidId, updatedAt: stamp });
    } else {
      const vendor = await tx.get(db.doc(`vendors/${bid.vendorId}`));
      if (!vendor.exists || !approved(vendor.data()!.status)) throw new HttpsError('failed-precondition', 'Vendor is not approved.');
      tx.update(booking, {
        status: 'Confirmed', assignedVendorId: bid.vendorId, assignedVendorName: text(bid.vendorName), vendorPayout: payout, payoutSource: 'bid', fulfilmentRoute: 'marketplace',
        confirmedAt: stamp, acceptedAt: stamp, assignedVendorAt: stamp, updatedAt: stamp,
        // The vendor consented to this when bidding: confirm driver + vehicle by this time (Partner app "Assign by").
        assignBy: Timestamp.fromMillis(assignByFor(Date.now(), pickupInstant(bk)?.getTime() ?? null, ops.data(), bk)),
        ...openVendorAssignment(bid.vendorId, assignByFor(Date.now(), pickupInstant(bk)?.getTime() ?? null, ops.data(), bk), 'bid'),
        ...commitmentFields(ops.data(), 'vendor', bid.vendorId, text(bid.vendorName), 'bid', bk),
      });
      tx.update(market, { status: 'Assigned', assignedVendorId: bid.vendorId, assignedVendorName: text(bid.vendorName), acceptedBidId: bidId, updatedAt: stamp });
    }
    if (pay) {
      tx.update(booking, pay.fields);
      if (pay.pending) {
        const toPay = payNotice(pay, holder, holderId, tripId, label2);
        pushes.push({ id: notifyInTx(tx, toPay), input: toPay });
      }
    }
    for (const other of bids.docs) tx.update(other.ref, { status: other.id === bidId ? 'Accepted' : 'Rejected', reviewedAt: stamp });
    tx.create(booking.collection('events').doc(), { type: 'bid_awarded', actorId: by.uid, actorRole: by.role, bidId, bidderType: bid.bidderType ?? 'vendor', payout, at: stamp });
    auditInTx(tx, { action: 'bid_awarded', entity: 'booking', entityId: tripId, performedBy: by.uid, performedByName: by.name, role: by.role, bookingId: tripId, next: { bidId, payout, bidder: bid.bidderId ?? bid.vendorId } });
    const to: NotifyInput = {
      recipientType: bid.bidderType === 'driver' ? 'driver' : 'vendor', recipientId: String(bid.bidderId ?? bid.vendorId), category: 'bookings', severity: 'success', sound: 'approval', event: 'bid_selected', push: true,
      title: 'Your bid was accepted', message: bid.bidderType === 'driver' && fleetVendorId ? label2 : `${label2} · ${inr(payout)}`, bookingId: tripId, bookingCode: label2, cta: { label: 'Open trip', page: 'trip', bookingId: tripId }, sentBy: by.uid,
    };
    pushes.push({ id: notifyInTx(tx, to), input: to });
    // The vendor is told: the trip, its amount and its responsibility are theirs.
    if (fleetVendorId) {
      const v: NotifyInput = {
        recipientType: 'vendor', recipientId: fleetVendorId, category: 'bookings', severity: 'info', sound: 'general', push: true, sentBy: by.uid,
        title: 'Your driver’s bid was accepted', message: `${text(bid.vendorName) || 'Your driver'} · ${label2} · ${inr(payout)}`, bookingId: tripId, bookingCode: label2, cta: { label: 'Open booking', page: 'trips', bookingId: tripId },
      };
      pushes.push({ id: notifyInTx(tx, v), input: v });
    }
    return { booking: { ...bk }, kind: bid.bidderType === 'driver' ? 'driver_assigned' : 'vendor_assigned', waitsForPayment: !!pay?.pending };
  });
  await pushAfterCommit(pushes);
  if (!out.waitsForPayment) await sendCustomerMessage(tripId, out.booking, out.kind as 'driver_assigned' | 'vendor_assigned').catch((err) => console.warn('customer message failed', err));
  return { ok: true };
}

/** Admin declines a bid. Server-side so every bid decision is audited. */
export const rejectMarketplaceBid = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireDuty(admin, 'payout');
  const tripId = docId(request.data?.tripId, 'trip');
  const bidId = docId(request.data?.bidId, 'bid');
  const market = db.doc(`marketplace_trips/${tripId}`);
  const ref = market.collection('bids').doc(bidId);
  await db.runTransaction(async (tx) => {
    const [bid, m, bids] = await Promise.all([tx.get(ref), tx.get(market), tx.get(market.collection('bids'))]);
    if (!bid.exists || bid.data()!.status !== 'Pending Review') throw new HttpsError('failed-precondition', 'This bid has already been reviewed.');
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, { status: 'Rejected', reviewedAt: stamp, reviewedBy: admin.uid });
    const remaining = bids.docs.filter((x) => x.id !== bidId && x.data().status === 'Pending Review').length;
    if (m.exists && m.data()!.status === 'Bidding' && remaining === 0) tx.update(market, { status: 'Open', updatedAt: stamp });
    auditInTx(tx, { action: 'bid_rejected', entity: 'booking', entityId: tripId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId: tripId, next: { bidId } });
  });
  return { ok: true };
});

export const assignIndependentDriver = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireDuty(admin, 'assign');
  requireAction(admin, 'Bookings', 'edit');
  const tripId = docId(request.data?.tripId, 'trip');
  const driverId = docId(request.data?.driverId, 'driver');
  const booking = db.doc(`bookings/${tripId}`);
  const market = db.doc(`marketplace_trips/${tripId}`);
  await db.runTransaction(async (tx) => {
    const [b, m, d, ops] = await Promise.all([tx.get(booking), tx.get(market), tx.get(db.doc(`drivers/${driverId}`)), tx.get(db.doc('settings/operations'))]);
    if (!b.exists || !m.exists || !unassigned(b.data()!) || !['Open', 'Bidding', DISPATCHING].includes(m.data()!.status)) throw new HttpsError('failed-precondition', 'Trip no longer available.');
    const late = cutoffBlocker(b.data()!, bookingRulesOf(ops.data()), Date.now(), 'assign');
    if (late) throw new HttpsError('failed-precondition', late, { code: 'expired' });
    const driver = d.data();
    if (!d.exists || !driver || driver.status !== 'Approved' || driver.vendorId || driver.presenceStatus !== 'Online' || driver.fleetStatus === 'Suspended') {
      throw new HttpsError('failed-precondition', 'Choose an available approved independent driver.');
    }
    assertAudience(m.data(), 'driver', false);
    // A driver who bid for this duty is paid what they bid.
    const asked = await pendingBidOf(tx, market, m.data(), [`driver_${driverId}`], money(b.data()!.fare));
    const payout = asked || Number(m.data()!.offeredPayout);
    if (!Number.isFinite(payout) || payout <= 0) throw new HttpsError('failed-precondition', 'This trip has no valid offer. Re-post it first.');
    await assertAgentCashCover(tx, b.data()!, payout, 'driver', driverId, 'office');
    // The driver's registered vehicle record, when there is one.
    const cfg = await loadScheduleConfig(tx);
    assertDriverEligible(driver, b.data()!, cfg);
    const vehicle = driver.assignedVehicleId ? await assignableVehicle(tx, driver.assignedVehicleId, '', driverId, b.data()) : null;
    const [driverHeld, vehicleHeld] = await Promise.all([loadHeldDuties(tx, 'assignedDriverId', driverId), vehicle ? loadHeldDuties(tx, 'assignedVehicleId', vehicle.id) : Promise.resolve([])]);
    assertScheduleFree(driverHeld, text(driver.name) || 'The driver', b.data()!, tripId, cfg);
    if (vehicle) assertScheduleFree(vehicleHeld, `Vehicle ${vehicle.number}`, b.data()!, tripId, cfg);
    const stamp = FieldValue.serverTimestamp();
    tx.update(booking, {
      status: 'Assigned', tripStage: 'Assigned', assignedDriverId: driverId, assignedDriverName: text(driver.name), driver: text(driver.name),
      driverPhone: text(driver.phone), assignedVehicleId: vehicle?.id ?? '', assignedVehicleNumber: vehicle?.number ?? text(driver.assignedVehicleNumber || driver.vehicleNumber, 20),
      driverPayout: payout, payoutSource: asked ? 'bid' : 'offered', fulfilmentRoute: 'marketplace', assignedAt: stamp, updatedAt: stamp,
      ...commitmentFields(ops.data(), 'driver', driverId, text(driver.name), 'office', b.data()!),
    });
    tx.update(market, { status: 'Assigned', assignedDriverId: driverId, assignedDriverName: text(driver.name), updatedAt: stamp });
    tx.create(booking.collection('events').doc(), { type: 'driver_assigned', actorId: admin.uid, actorRole: 'admin', driverId, at: stamp });
  });
  await endPriorityDispatch(tripId, { actor: { uid: admin.uid, name: admin.name } }).catch((err) => console.warn('priority close failed', err));
  return { ok: true };
});
