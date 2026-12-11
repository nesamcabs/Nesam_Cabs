import { partnerRules } from '../utils/partnerRules';
import { fuelFactsOf } from '../utils/fuelRule';
import { callBackend, settleBooking, settlePayout } from './backend';
import { ActionError, callFunction } from './callables';
// Vendor operations: marketplace, bidding, dispatch, fleet, drivers, invites
// and payouts.
//
// The Vendor Web dashboard service (vendor/web/src/services/vendorFirestoreService.ts)
// is NOT a usable reference here — it assigns a fabricated driver on accept,
// swallows rule rejections and fills gaps with mock values (audit VEN-W1).
// These functions are written against firestore.rules, the actual contract:
//   vendorClaimOk / marketplace "vendor accepts" (accept offered rate),
//   bids create + marketplace "Bidding" bookkeeping (counter-bid),
//   vendorAssignDriver callable (assign one of the vendor's own drivers and vehicles),
//   vehicles (docStatus stays Pending on vendor edits), drivers fleet fields,
//   driver_invites (never preApproved), payout_requests (status Pending).
import {
  collection,
  collectionGroup,
  doc,
  increment,
  limit as limitTo,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { db } from '../config/firebase';
import type {
  DriverInviteRecord,
  FleetDriver,
  FleetVehicle,
  DocVerdict,
  DutyTerms,
  LedgerRecord,
  MarketTrip,
  TermValue,
  VendorBid,
  VendorBooking,
  VendorPayoutRequest,
  VehicleStatus,
  WalletDetails,
} from '../types/operations';
import { num, str, toDate } from '../utils/format';
import { normalizePlate } from '../utils/fleet';
import { withTimeout } from '../utils/retry';
import { tripDurationOf } from '../utils/tripDuration';
import { PICKUP_PIN, pickupLabel } from '../components/kit/format';
import { emitWithPickupAreas } from './pickupAreas';
import { mapLedgerEntry, mapWallet } from '../utils/wallet';

/** The smallest payout that can be asked for (the office's setting). */
export const minPayout = () => partnerRules().minPayout;
/** The office can turn payout requests off (Rules & Limits). */
export const withdrawOn = () => partnerRules().withdrawOn === 1;
export const DEFAULT_COMMISSION_RATE = 0.15;
/** A counter-bid may not exceed this multiple of the offered payout. */
export const MAX_COUNTER_MULTIPLE = 3;

export class VendorActionError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface VendorIdentity {
  id: string;
  companyName: string;
  phone: string;
}

// ── Marketplace ────────────────────────────────────────────────────────────

export function mapMarketTrip(id: string, d: DocumentData): MarketTrip {
  const pickup = d.pickup && typeof d.pickup === 'object' ? d.pickup : { address: str(d.pickup) };
  const drop = d.drop && typeof d.drop === 'object' ? d.drop : { address: str(d.drop) };
  const from = pickupLabel(str(pickup.address) || 'Pickup');
  const fromCity = pickupLabel(str(pickup.city));
  return {
    id,
    bookingId: str(d.bookingId) || id,
    // A published route that starts at a bare map pin is written again from the places shown.
    route: (from !== PICKUP_PIN && str(d.route)) || `${fromCity || from} ➔ ${str(drop.city || drop.address)}`,
    pickup: { address: from, city: fromCity, ...(str(pickup.district) ? { district: str(pickup.district) } : {}), time: str(pickup.time), ...(typeof pickup.lat === 'number' && typeof pickup.lng === 'number' ? { lat: pickup.lat, lng: pickup.lng } : {}) },
    drop: { address: str(drop.address) || 'Drop', city: str(drop.city), ...(str(drop.district) ? { district: str(drop.district) } : {}), ...(typeof drop.lat === 'number' && typeof drop.lng === 'number' ? { lat: drop.lat, lng: drop.lng } : {}) },
    localDuty: d.localDuty === true,
    ...(typeof d.rideNow === 'boolean' ? { rideNow: d.rideNow } : {}),
    via: viaOf(d),
    travelDate: str(d.travelDate),
    service: str(d.service),
    tripType: str(d.tripType),
    packageLine: packageLineOf(d.timePackage),
    duration: tripDurationOf(d),
    vehicleCategory: str(d.vehicleCategory || d.categoryName),
    vehicleCategoryId: str(d.vehicleCategoryId),
    carName: str(d.categoryName),
    fuelType: str(d.fuelType),
    startOffer: num(d.startOffer),
    stepPercent: d.escalation?.enabled ? num(d.escalation.stepPercent) : 0,
    intervalMinutes: d.escalation?.enabled ? num(d.escalation.intervalMinutes) : 0,
    addOns: { roofCarrier: d.addOns?.roofCarrier === true, pets: d.addOns?.pets === true },
    distanceKm: num(d.distanceKm),
    offeredPayout: num(d.offeredPayout),
    status: str(d.status) || 'Open',
    bidCount: num(d.bidCount),
    mode: d.mode === 'bid_review' ? 'bid_review' : d.mode === 'accept_offer' ? 'accept_offer' : '',
    publishedMs: toDate(d.publishedAt)?.getTime() ?? 0,
    createdMs: toDate(d.createdAt)?.getTime() ?? 0,
    pickupMs: toDate(d.pickupAt)?.getTime() ?? 0,
    cutoffMs: toDate(d.cutoffAt)?.getTime() ?? 0,
    terms: termsOf(d.terms),
  };
}

const TERM_VALUES: TermValue[] = ['Included', 'At actuals', 'Not applicable'];
/** A duty's published expense terms (functions/src/marketplace.ts dutyTermsOf); an unknown value reads as "At actuals", as the server stores it. */
function termsOf(raw: unknown): DutyTerms | null {
  const items = raw && typeof raw === 'object' ? (raw as { items?: Record<string, unknown> }).items : null;
  if (!items || typeof items !== 'object') return null;
  const v = (k: string): TermValue => (TERM_VALUES.includes(items[k] as TermValue) ? (items[k] as TermValue) : 'At actuals');
  return { driverBata: v('driverBata'), toll: v('toll'), parking: v('parking'), stateTax: v('stateTax'), nightAllowance: v('nightAllowance') };
}

/**
 * The car names the admin panel shows for its categories (vehicle_categories): a category named "Hatchback" has the description
 * "Wagon R or Similar", which is what the vendor should read. Keyed by category id and by category name (lower case), because a duty
 * made from an enquiry carries only the name. Signed-in users may read the categories.
 */
export function subscribeToCategoryNames(cb: (names: { byId: Record<string, string>; byName: Record<string, string> }) => void): () => void {
  return onSnapshot(
    collection(db, 'vehicle_categories'),
    (snap) => {
      const byId: Record<string, string> = {};
      const byName: Record<string, string> = {};
      for (const d of snap.docs) {
        const data = d.data();
        const name = str(data.name);
        const car = str(data.description).trim() || name;
        if (!car) continue;
        byId[d.id] = car;
        if (name && !byName[name.toLowerCase()]) byName[name.toLowerCase()] = car;
      }
      cb({ byId, byName });
    },
    // The names are cosmetic: without them a duty shows its class (e.g. Hatchback).
    () => cb({ byId: {}, byName: {} }),
  );
}

/** The office's "who sees which duty" switches (utils/dutyVisibility.ts); null when none are saved or they cannot be read. */
export function subscribeToDutyVisibility(cb: (settings: unknown) => void): () => void {
  return onSnapshot(
    doc(db, 'settings', 'duty_visibility'),
    (snap) => cb(snap.exists() ? snap.data() : null),
    () => cb(null),
  );
}

/** Whether sign-up asks for a vehicle (settings/vendor_signup, utils/vendorSignup.ts); null when nothing is saved or it cannot be read. */
export function subscribeToSignupSettings(cb: (settings: unknown) => void): () => void {
  return onSnapshot(
    doc(db, 'settings', 'vendor_signup'),
    (snap) => cb(snap.exists() ? snap.data() : null),
    () => cb(null),
  );
}

/** Which Profile switches the office shows partners (utils/vendorCardVisibility.ts); null when none are saved or they cannot be read. */
export function subscribeToCardVisibility(cb: (settings: unknown) => void): () => void {
  return onSnapshot(
    doc(db, 'settings', 'vendor_card_visibility'),
    (snap) => cb(snap.exists() ? snap.data() : null),
    () => cb(null),
  );
}

export function subscribeToMarketplace(cb: (trips: MarketTrip[]) => void, onError?: (e: unknown) => void): () => void {
  // The newest list wins: an area found for an older one is not published over it.
  let turn = 0;
  const stop = onSnapshot(
    // Only duties offered to vendors; the security rules refuse a list that does not say so.
    query(collection(db, 'marketplace_trips'), where('status', 'in', ['Open', 'Bidding']), where('audience', 'in', ['all', 'vendors'])),
    (snap) => {
      const mine = ++turn;
      // A duty past its claim cutoff (pickup + grace, Booking Rules & Penalties) can no longer be taken: it leaves the list now,
      // before the server closes it.
      const now = Date.now();
      const open = snap.docs.filter((d) => !(typeof d.data().claimCutoffAt?.toMillis === 'function' && d.data().claimCutoffAt.toMillis() <= now));
      const trips = open.map((d) => mapMarketTrip(d.id, d.data()));
      trips.sort((a, b) => b.createdMs - a.createdMs);
      emitWithPickupAreas(trips, (t) => t.pickup,
        (t, area) => ({ ...t, route: `${area} ➔ ${t.drop.city || t.drop.address}`, pickup: { ...t.pickup, address: area, city: area } }), cb, () => mine === turn);
    },
    (err) => {
      turn++;
      cb([]);
      onError?.(err);
    },
  );
  return () => {
    turn++;
    stop?.();
  };
}

// ── Priority Dispatch (functions/src/priorityDispatch.ts) ───────────────────

export interface TakenPriorityOffer { id: string; bookingId: string; atMs: number }

/**
 * This vendor's own priority offers (only theirs: firestore.rules). A duty being dispatched is not on the open list: the ones
 * still offered are claimed like any duty; recently taken ones read "Duty already taken".
 */
export function subscribeToMyPriorityOffers(vendorId: string, cb: (offered: MarketTrip[], taken: TakenPriorityOffer[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'dispatch_offers'), where('vendorPartyId', '==', vendorId), orderBy('updatedAt', 'desc'), limitTo(30)),
    (snap) => {
      const offered: MarketTrip[] = [];
      const taken: TakenPriorityOffer[] = [];
      for (const d of snap.docs) {
        const x = d.data();
        const id = str(x.bookingId);
        if (!id || !x.offer || typeof x.offer !== 'object') continue;
        const trip = mapMarketTrip(id, x.offer as DocumentData);
        if (x.status === 'Offered') {
          offered.push({ ...trip, status: 'Open', priority: { stage: x.stage === 2 ? 2 : 1, endsAtMs: toDate(x.firstStageEndsAt)?.getTime() ?? 0, cycle: num(x.cycle) } });
        } else if (x.status === 'Taken') {
          taken.push({ id, bookingId: trip.bookingId, atMs: toDate(x.updatedAt)?.getTime() ?? 0 });
        }
      }
      cb(offered, taken);
    },
    () => cb([], []),
  );
}

/** Declines a priority offer: it is not offered to this vendor again in this publish cycle. */
export async function declinePriorityOffer(trip: Pick<MarketTrip, 'id'>): Promise<void> {
  try {
    await callFunction('declineDispatchOffer', { bookingId: trip.id }, 20000);
  } catch (err) {
    if (err instanceof ActionError) throw new VendorActionError('taken', err.message);
    throw err;
  }
}

/** The first-group countdown ended on this device: the server opens the duty to everyone else if its own clock agrees. */
export const tickPriorityDispatch = (bookingId: string) => callFunction('priorityDispatchTick', { bookingId }, 20000).catch(() => undefined);

/**
 * Accepts a marketplace trip at the offered rate. The claim runs on the server (claimMarketplaceDuty):
 * it picks exactly one winner among vendors, owner-drivers and NESAM's own assignment, and the app
 * writes nothing to the booking or the offer.
 */
export async function acceptOfferedRate(_vendor: VendorIdentity, trip: MarketTrip): Promise<void> {
  try {
    // payToConfirm: this app can show the payment a low wallet owes on a cash duty (components/DutyPay).
    await callFunction('claimMarketplaceDuty', { bookingId: trip.id, payToConfirm: true }, 30000);
  } catch (err) {
    if (err instanceof ActionError) throw new VendorActionError('taken', err.message);
    throw err;
  }
}

export function validateCounterRate(rate: number, offered: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return 'Enter your counter rate.';
  if (!Number.isInteger(rate)) return 'Enter a whole-rupee amount.';
  if (offered > 0 && rate === offered) return 'That is the offered rate — use “Accept offered rate” instead.';
  if (offered > 0 && rate > offered * MAX_COUNTER_MULTIPLE) return `Counter rate looks too high (max ₹${Math.round(offered * MAX_COUNTER_MULTIPLE)}).`;
  return '';
}

/** Submits a counter-bid for NESAM's review (submitMarketplaceBid). One bid per vendor per trip: a newer one replaces it. */
export async function submitCounterBid(_vendor: VendorIdentity, trip: MarketTrip, rate: number, note: string, autoAcceptConsent = true): Promise<void> {
  const invalid = validateCounterRate(rate, trip.offeredPayout);
  if (invalid) throw new VendorActionError('invalid-rate', invalid);
  try {
    await callFunction('submitMarketplaceBid', { tripId: trip.id, rate, note: note.trim().slice(0, 300), autoAcceptConsent, payToConfirm: true }, 30000);
  } catch (err) {
    if (err instanceof ActionError) throw new VendorActionError('closed', err.message);
    throw err;
  }
}

export function mapBid(id: string, d: DocumentData): VendorBid {
  return {
    id,
    tripId: str(d.tripId),
    bookingId: str(d.bookingId) || str(d.tripId),
    offeredPayout: num(d.offeredPayout),
    vendorCounterRate: num(d.vendorCounterRate),
    biddingNote: str(d.biddingNote),
    status: str(d.status) || 'Pending Review',
    submittedAt: toDate(d.submittedAt),
    autoAcceptConsent: d.autoAcceptConsent === true,
  };
}

export function subscribeToMyBids(vendorId: string, cb: (bids: VendorBid[]) => void, onError?: (e: unknown) => void): () => void {
  return onSnapshot(
    query(collectionGroup(db, 'bids'), where('vendorId', '==', vendorId)),
    (snap) => {
      const bids = snap.docs.map((d) => mapBid(d.id, d.data()));
      bids.sort((a, b) => (b.submittedAt?.getTime() ?? 0) - (a.submittedAt?.getTime() ?? 0));
      cb(bids);
    },
    (err) => {
      cb([]);
      onError?.(err);
    },
  );
}

/** Withdraws a bid still under review (withdrawMarketplaceBid). */
export async function withdrawBid(bid: VendorBid): Promise<void> {
  if (bid.status !== 'Pending Review') throw new VendorActionError('locked', 'Only bids under review can be withdrawn.');
  try {
    await callFunction('withdrawMarketplaceBid', { tripId: bid.tripId, bidId: bid.id }, 30000);
  } catch (err) {
    if (err instanceof ActionError) throw new VendorActionError('locked', err.message);
    throw err;
  }
}

// ── Awarded trips & dispatch ───────────────────────────────────────────────

/** The assignment-missed penalty frozen on the booking when this vendor committed to it; null on a duty without that record. */
function committedPenaltyOf(d: DocumentData): { amount: number; automatic: boolean } | null {
  const c = d.partnerCommitment;
  if (!c || c.party !== 'vendor' || !c.terms) return null;
  const amount = typeof c.terms.assignmentMissedPenalty === 'number' ? c.terms.assignmentMissedPenalty : 0;
  return { amount, automatic: amount > 0 && c.terms.vendorDeadlineConfigured === true };
}

/** The No-Show terms frozen on the booking when this vendor committed to it; null on a duty without that record. */
function committedNoShowOf(d: DocumentData): { amount: number; waitMinutes: number } | null {
  const c = d.partnerCommitment;
  if (!c || c.party !== 'vendor' || !c.terms) return null;
  const amount = typeof c.terms.noShowPenalty === 'number' ? c.terms.noShowPenalty : 0;
  const waitMinutes = typeof c.terms.driverNoShowWaitMinutes === 'number' ? c.terms.driverNoShowWaitMinutes : 0;
  return { amount: waitMinutes > 0 ? amount : 0, waitMinutes };
}

/** A booking's own record of how long a round trip (days) or an hourly rental (hours) was booked for; '' for any other trip. */
function bookedDurationOf(d: DocumentData): string {
  const round = d.tripType === 'Round Trip';
  const rental = d.tripType === 'Local Rental';
  if (!round && !rental) return '';
  return tripDurationOf({
    tripDays: round ? num(d.billableDays) || num(d.pricing?.days) : 0,
    rentalHours: rental ? num(d.pricing?.rentalHours) || num(d.rentalHours) : 0,
    timePackage: round ? d.timePackage : undefined,
    pickupAt: d.pickupAt ?? d.scheduledAt,
  });
}

export function mapVendorBooking(id: string, d: DocumentData): VendorBooking {
  return {
    id,
    bookingId: str(d.bookingId) || id,
    customerName: str(d.customer || d.customerName) || 'Passenger',
    // Vendors never receive the customer's number: the booking carries a masked value only.
    customerPhone: '',
    customerPhoneMasked: str(d.phoneMasked),
    // The pickup's saved name stands in when its address is only a map pin.
    pickupAddress: pickupLabel(str(d.pickupAddress || d.pickup) || 'Pickup', str(d.pickup)),
    dropAddress: str(d.dropAddress || d.drop) || 'Destination',
    missedPenalty: committedPenaltyOf(d),
    noShow: committedNoShowOf(d),
    via: viaOf(d),
    date: str(d.date),
    time: str(d.time),
    vehicleCategory: str(d.vehicleCategory || d.vehicle),
    fuel: fuelFactsOf(d),
    status: str(d.status),
    tripStage: str(d.tripStage),
    driverId: str(d.assignedDriverId),
    driverName: str(d.assignedDriverName || d.driver),
    driverPhone: str(d.driverPhone),
    vehicleId: str(d.assignedVehicleId),
    vehicleNumber: str(d.assignedVehicleNumber),
    fare: num(d.fare),
    ...(d.fareBreakdown?.addOns ? { addOns: {
      roofCarrier: d.fareBreakdown.addOns.roofCarrier === true, pets: d.fareBreakdown.addOns.pets === true,
      carrierCharge: num(d.fareBreakdown.addOns.carrierCharge), petCharge: num(d.fareBreakdown.addOns.petCharge),
    } } : {}),
    // The server records the payout; the app never estimates one. Once finance has
    // finalized the trip, its snapshot (bookings/{id}.finance) is the amount that counts.
    ...vendorPayoutOf(d),
    tollCharges: num(d.tollCharges),
    paymentMethod: str(d.paymentMethod),
    // Only the current holder's payment: an earlier partner's is not this one's.
    payToConfirm: d.payToConfirm && d.payToConfirm.party === 'vendor' && d.payToConfirm.partyId === d.assignedVendorId
      ? { status: str(d.payToConfirm.status), amount: num(d.payToConfirm.amount), share: num(d.payToConfirm.share), penalty: num(d.payToConfirm.penalty), payByMs: toDate(d.payToConfirm.payBy)?.getTime() ?? 0 }
      : undefined,
    confirmedAt: toDate(d.confirmedAt),
    completedAt: toDate(d.completedAt),
    pickupAt: toDate(d.pickupAt) ?? toDate(d.scheduledAt),
    tripType: tripTypeOf(d),
    packageLine: packageLineOf(d.timePackage),
    includedKm: Math.round(num(d.pricing?.includedKm) || num(d.pricing?.quotedKm) || num(d.distanceKm)),
    duration: bookedDurationOf(d),
    tripSubStatus: str(d.tripSubStatus),
    paymentStatus: str(d.paymentSummary?.status),
    acceptedAt: toDate(d.assignedVendorAt) ?? toDate(d.acceptedAt) ?? toDate(d.confirmedAt),
    assignBy: toDate(d.assignBy),
    driverResponse: d.driverResponse && d.driverResponse.driverId && d.driverResponse.driverId === d.assignedDriverId
      ? { viewedAt: toDate(d.driverResponse.viewedAt), acknowledgedAt: toDate(d.driverResponse.acknowledgedAt) }
      : null,
    cancellationRequest: d.cancellationRequest && d.cancellationRequest.partyType === 'vendor'
      ? { requestId: str(d.cancellationRequest.requestId), status: str(d.cancellationRequest.status), quotedPenalty: num(d.cancellationRequest.quotedPenalty) }
      : null,
    trip: {
      assignedAt: toDate(d.assignedAt),
      reachedPickupAt: toDate(d.reachedPickupAt),
      boardingVerifiedAt: toDate(d.boardingVerifiedAt),
      startedAt: toDate(d.tripStartedAt) ?? toDate(d.startedAt),
      endedAt: toDate(d.tripEndedAt) ?? (str(d.status) === 'Completed' ? toDate(d.completedAt) : null),
      startOdometer: num(d.startOdometer),
      endOdometer: num(d.endOdometer),
      totalKm: num(d.totalKm) || num(d.finalFare?.totalKm),
      extraKm: num(d.finalFare?.extraKm),
      tolls: Array.isArray(d.tolls) ? (d.tolls as DocumentData[]).map((t) => ({ name: str(t?.name) || 'Toll', amount: num(t?.amount) })).filter((t) => t.amount > 0) : [],
      finalFare: num(d.finalFare?.finalFare),
      distanceFlagged: !!d.distanceDiscrepancy,
      vehicleCheck: str(d.vehicleVerification?.status),
    },
    payment: d.paymentSummary && typeof d.paymentSummary === 'object'
      ? {
          amountDue: num(d.paymentSummary.amountDue),
          partnerCashHeld: num(d.paymentSummary.partnerCashHeld),
          companyCollected: num(d.paymentSummary.companyCollected),
          balanceDue: num(d.paymentSummary.balanceDue),
          status: str(d.paymentSummary.status),
        }
      : null,
    localShiftId: str(d.localShiftId),
    rentalHours: num(d.pricing?.rentalHours),
    rentalUsage: d.rentalUsage && typeof d.rentalUsage === 'object'
      ? { usedMinutes: num(d.rentalUsage.usedMinutes), overtimeMinutes: num(d.rentalUsage.overtimeMinutes), extraHours: num(d.rentalUsage.extraHours), extraHourRate: num(d.rentalUsage.extraHourRate), indicativeExtra: num(d.rentalUsage.indicativeExtra) }
      : null,
  };
}

/** The places a tour passes through between pickup and drop: names on a published duty, stop objects on a booking. */
export function viaOf(d: DocumentData): string[] {
  const list: unknown[] = Array.isArray(d.via) ? d.via : Array.isArray(d.stops) ? d.stops : [];
  return list.map((x) => (typeof x === 'string' ? x : str((x as { name?: string; address?: string } | null)?.name || (x as { address?: string } | null)?.address))).map((x) => x.trim()).filter(Boolean).slice(0, 10);
}

/** "One Way", "Round Trip", "Hourly Rental", "Pickup & Drop", "Multicity", "Airport" from what the booking stored. */
/** One line describing a time-based round trip package, or '' for any other trip. */
export function packageLineOf(raw: unknown): string {
  if (!raw || typeof raw !== 'object') return '';
  const r = raw as Record<string, unknown>;
  const label = str(r.label);
  if (!label) return '';
  const when = (v: unknown) => { const t = toDate(v); return t ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(t) : ''; };
  const km = num(r.includedKm);
  const upgraded = r.upgraded === true;
  const end = r.kind === 'morning' && !upgraded && r.morningCutoffAt ? `must finish by ${when(r.morningCutoffAt)} or it upgrades` : r.coverageEndAt ? `ends ${when(r.coverageEndAt)}` : '';
  return [upgraded ? `${label} (upgraded)` : label, km > 0 ? `${km} km included` : '', end].filter(Boolean).join(' · ');
}

export function tripTypeOf(d: DocumentData): string {
  const raw = `${str(d.tripType)} ${str(d.service)} ${str(d.bookingType)} ${str(d.tourType)}`.toLowerCase();
  // A Multicity tour is stored as a Round Trip through its cities, so it is recognised first.
  if (/multi/.test(raw)) return 'Multicity';
  if (/round/.test(raw)) return 'Round Trip';
  if (/rental|hour/.test(raw)) return 'Rental';
  if (/multi/.test(raw)) return 'Multicity';
  if (/airport/.test(raw)) return 'Airport';
  // A pickup and drop inside one city is stored as a One Way trip named "Local".
  if (/local|pickup\s*&/.test(raw)) return 'Local';
  if (/one|drop|outstation/.test(raw)) return 'One Way';
  return str(d.tripType) || str(d.service);
}

export function subscribeToVendorBookings(vendorId: string, cb: (b: VendorBooking[]) => void, onError?: (e: unknown) => void): () => void {
  let turn = 0;
  const stop = onSnapshot(
    query(collection(db, 'bookings'), where('assignedVendorId', '==', vendorId)),
    (snap) => {
      const mine = ++turn;
      // The booking's own pickup position, for naming a pickup that is only a map pin.
      const points = new Map(snap.docs.map((d) => [d.id, { lat: d.data().pickupLat as unknown, lng: d.data().pickupLng as unknown }]));
      emitWithPickupAreas(snap.docs.map((d) => mapVendorBooking(d.id, d.data())), (b) => ({ address: b.pickupAddress, ...points.get(b.id) }),
        (b, area) => ({ ...b, pickupAddress: area }), cb, () => mine === turn);
    },
    (err) => onError?.(err),
  );
  return () => {
    turn++;
    stop?.();
  };
}

export const isActiveBooking = (b: VendorBooking) => b.status === 'Confirmed' || b.status === 'Assigned' || b.status === 'Ongoing';
function vendorPayoutOf(d: DocumentData): { vendorPayout: number; payoutRecorded: boolean; payoutFinalized: boolean } {
  const fin = d.finance && typeof d.finance === 'object' && d.finance.schema === 1 ? d.finance : null;
  if (fin && fin.partnerType === 'vendor' && typeof fin.partnerPayout === 'number' && Number.isFinite(fin.partnerPayout)) {
    return { vendorPayout: fin.partnerPayout, payoutRecorded: true, payoutFinalized: true };
  }
  const recorded = typeof d.vendorPayout === 'number' && Number.isFinite(d.vendorPayout);
  return { vendorPayout: recorded ? d.vendorPayout : 0, payoutRecorded: recorded, payoutFinalized: false };
}

/** Driver progress in words (steps: Reached Pickup → Trip Started → Trip Ended; tripStage mirrors them). */
export function tripStageLabel(b: Pick<VendorBooking, 'status' | 'tripStage'>): string {
  if (b.status === 'Completed') return 'Completed';
  if (b.status === 'Ongoing' || b.tripStage === 'In Progress' || b.tripStage === 'Arrived Destination') return 'On trip';
  if (b.tripStage === 'Reached Pickup') return 'Driver at pickup';
  if (b.tripStage === 'En Route Pickup') return 'Driver on the way';
  return b.status === 'Assigned' ? 'Driver assigned' : b.status;
}

export const canDispatch = (b: VendorBooking) => b.status === 'Confirmed' || (b.status === 'Assigned' && (!b.tripStage || b.tripStage === 'Assigned'));

/** A fleet vehicle eligible for dispatch: approved by NESAM, in active service, with valid ID and number. */
export function isEligibleVehicle(v: FleetVehicle): boolean {
  return (
    v.docStatus === 'Approved' &&
    v.status === 'Active' &&
    Boolean(v.id && v.id.trim()) &&
    Boolean(v.vehicleNumber && v.vehicleNumber.trim())
  );
}

/**
 * Resolves an assigned vehicle reference against the loaded fleet.
 * Safe resolution rules:
 * 1. If an ID is provided, it must match an eligible fleet record.
 *    If a registration number is also provided, it must match that record's plate.
 * 2. If only a registration number is provided (legacy booking without ID),
 *    normalize and match against eligible records. Proceed only when exactly ONE record matches.
 * 3. Returns null if missing, ambiguous, stale or ineligible.
 */
export function resolveAssignedVehicle(
  ref: { vehicleId?: string; vehicleNumber?: string } | null | undefined,
  fleetVehicles: FleetVehicle[],
): FleetVehicle | null {
  if (!ref) return null;
  const eligible = fleetVehicles.filter(isEligibleVehicle);
  const vehicleId = (ref.vehicleId || '').trim();
  const rawNumber = (ref.vehicleNumber || '').trim();

  // 1. Resolve by vehicleId if present
  if (vehicleId) {
    const match = eligible.find((v) => v.id === vehicleId);
    if (match) {
      if (rawNumber && normalizePlate(rawNumber) !== normalizePlate(match.vehicleNumber)) {
        return null; // Mismatched ID and registration number
      }
      return match;
    }
    // Stale or ineligible vehicle ID: do NOT silently fall back to registration number
    return null;
  }

  // 2. Legacy fallback: when booking contains ONLY a registration number (no vehicleId)
  if (rawNumber) {
    const target = normalizePlate(rawNumber);
    if (!target) return null;
    const matches = eligible.filter((v) => normalizePlate(v.vehicleNumber) === target);
    if (matches.length === 1) {
      return matches[0]!;
    }
    // 0 or >1 matches: require explicit selection
    return null;
  }

  return null;
}

/** Resolves an eligible vehicle assigned to a driver. */
export function defaultVehicleForDriver(
  driver: FleetDriver | null,
  fleetVehicles: FleetVehicle[],
): FleetVehicle | null {
  if (!driver) return null;
  return resolveAssignedVehicle(
    { vehicleId: driver.assignedVehicleId, vehicleNumber: driver.assignedVehicleNumber || driver.ownVehicleNumber },
    fleetVehicles,
  );
}

export type DispatchVehicleRef = { id: string; vehicleNumber: string };

/**
 * Payload for the vendorAssignDriver callable. The server derives the registration number
 * from the vehicle record, so the stable vehicle ID is what identifies the vehicle; the
 * registration number is validated here so a record without one is never dispatched.
 */
export function buildDispatchRequest(booking: { id: string }, driver: FleetDriver, vehicle: DispatchVehicleRef) {
  const vehicleId = (vehicle?.id || '').trim();
  const vehicleNumber = (vehicle?.vehicleNumber || '').trim().toUpperCase();
  if (!vehicleId) throw new VendorActionError('invalid-vehicle', 'Vehicle ID is required for dispatch.');
  if (!vehicleNumber) throw new VendorActionError('invalid-vehicle', 'Vehicle registration number is required for dispatch.');
  return { bookingId: booking.id, driverId: driver.id, vehicleId };
}

/** Why a driver can't take this trip right now ('' when they can). */
/**
 * Why a driver can never be dispatched (not approved / suspended). Other duties do not block here: the server
 * (vendorAssignDriver → assertScheduleFree) refuses only duties whose times overlap, so one driver can hold several
 * duties on different days. dispatchNote says which duties the driver already holds.
 */
export function dispatchBlocker(driver: FleetDriver, _bookings: VendorBooking[], _forBookingId: string): string {
  if (driver.approvalStatus !== 'Approved') return `${driver.name} is not approved by NESAM yet.`;
  if (driver.fleetStatus === 'Suspended') return `${driver.name} is suspended in your fleet.`;
  return '';
}

/** The other duties a driver already holds (informational; the server checks the times). */
export function dispatchNote(driver: FleetDriver, bookings: VendorBooking[], forBookingId: string): string {
  const held = bookings.filter((b) => b.id !== forBookingId && b.driverId === driver.id && (b.status === 'Assigned' || b.status === 'Ongoing'));
  if (!held.length) return '';
  const running = held.find((b) => b.status === 'Ongoing');
  if (running) return `On trip ${running.bookingId} now${held.length > 1 ? ` · ${held.length - 1} more duty` : ''}`;
  return `Also assigned to ${held.map((b) => b.bookingId).slice(0, 2).join(', ')}${held.length > 2 ? ` +${held.length - 2}` : ''}`;
}

export async function dispatchDriver(
  booking: VendorBooking,
  driver: FleetDriver,
  vehicle: FleetVehicle | DispatchVehicleRef,
  allBookings: VendorBooking[],
): Promise<void> {
  if (!canDispatch(booking)) throw new VendorActionError('locked', 'This trip has already started — the driver can no longer be changed.');
  const blocker = dispatchBlocker(driver, allBookings, booking.id);
  if (blocker) throw new VendorActionError('driver-busy', blocker);
  if (!vehicle || !vehicle.id?.trim() || !vehicle.vehicleNumber?.trim()) {
    throw new VendorActionError('no-vehicle', 'Choose an eligible vehicle for this trip.');
  }
  if ('docStatus' in vehicle && 'status' in vehicle && !isEligibleVehicle(vehicle as FleetVehicle)) {
    throw new VendorActionError('ineligible-vehicle', 'The selected vehicle is not active and approved for dispatch.');
  }
  const request = buildDispatchRequest(booking, driver, vehicle);
  try {
    // Server-side: the booking must be this vendor's, the driver and vehicle its own and approved,
    // the vehicle large enough with valid documents, and neither already committed around the pickup.
    await callFunction('vendorAssignDriver', request, 30000);
  } catch (err) {
    if (err instanceof ActionError) throw new VendorActionError('dispatch-rejected', err.message);
    throw err;
  }
  settleBooking(booking.id);
}

// ── Fleet vehicles ─────────────────────────────────────────────────────────

const VEHICLE_STATUSES: VehicleStatus[] = ['Active', 'Maintenance', 'Inactive'];

/** The office saves its decision on each file with the review; a later review of the same file replaces an earlier one. */
function verdictsOf(history: unknown): Record<string, DocVerdict> {
  const out: Record<string, DocVerdict> = {};
  for (const entry of Array.isArray(history) ? history : []) {
    for (const x of Array.isArray(entry?.documents) ? entry.documents : []) {
      if (str(x?.url)) out[str(x.url)] = { ok: x.ok === true, why: str(x.why), expiry: str(x.expiry) };
    }
  }
  return out;
}

export function mapVehicle(id: string, d: DocumentData): FleetVehicle {
  const docStatus = str(d.docStatus);
  return {
    id,
    vehicleNumber: str(d.vehicleNumber || d.number),
    category: str(d.category) || 'Sedan',
    make: str(d.make),
    model: str(d.model || d.name),
    year: str(d.year),
    color: str(d.color || d.colour),
    seatingCapacity: num(d.seatingCapacity || d.seats, 4),
    fuelType: str(d.fuelType || d.fuel),
    status: VEHICLE_STATUSES.includes(d.status) ? d.status : 'Active',
    // Older records carry a suspension only in `status`; the admin app reads those the same way.
    accountStatus: str(d.accountStatus) || (/suspend/i.test(str(d.status)) ? 'Suspended' : ''),
    disputeStatus: str(d.disputeStatus),
    docStatus: docStatus === 'Approved' || docStatus === 'Rejected' ? docStatus : 'Pending',
    rejectionReason: str(d.rejectionReason),
    docVerdicts: verdictsOf(d.approvalHistory),
    assignedDriverId: str(d.assignedDriverId),
    assignedDriverName: str(d.assignedDriverName),
    rcNumber: str(d.rcNumber),
    rcDocUrl: str(d.rcDocUrl),
    rcBackDocUrl: str(d.rcBackDocUrl),
    insuranceExpiry: str(d.insuranceExpiry),
    insuranceDocUrl: str(d.insuranceDocUrl),
    fitnessExpiry: str(d.fitnessExpiry),
    fitnessDocUrl: str(d.fitnessDocUrl),
    permitExpiry: str(d.permitExpiry),
    statePermitDocUrl: str(d.statePermitDocUrl),
    photoUrl: str(d.photoUrl),
    backPhotoUrl: str(d.backPhotoUrl),
    roofCarrier: d.roofCarrier === true,
    roofCarrierPhotoUrl: str(d.roofCarrierPhotoUrl),
  };
}

export function subscribeToFleetVehicles(vendorId: string, cb: (v: FleetVehicle[]) => void, onError?: (e: unknown) => void): () => void {
  return onSnapshot(
    query(collection(db, 'vehicles'), where('vendorId', '==', vendorId)),
    (snap) => cb(snap.docs.map((d) => mapVehicle(d.id, d.data())).sort((a, b) => a.vehicleNumber.localeCompare(b.vehicleNumber))),
    (err) => {
      cb([]);
      onError?.(err);
    },
  );
}

export type VehicleInput = Omit<FleetVehicle, 'id' | 'accountStatus' | 'disputeStatus' | 'docStatus' | 'rejectionReason' | 'docVerdicts' | 'assignedDriverId' | 'assignedDriverName'>;

export function newVehicleId(): string {
  return doc(collection(db, 'vehicles')).id;
}

/**
 * A Car ID and a driver invitation are made only by the server: one driving licence has one Driver ID and one
 * registration number has one Car ID. The server's reason (for example "already registered") is shown as it is.
 */
async function numberCall(name: 'registerVehicle' | 'createDriverInvite' | 'revokeDriverInvite', data: Record<string, unknown>): Promise<void> {
  try {
    await callFunction(name, data);
  } catch (err) {
    if (err instanceof ActionError) throw new VendorActionError('failed-precondition', err.message);
    throw err;
  }
}

/** What a new vehicle sends. Its fleet, review status and pairing are the server's, so none of them is sent. */
export function vehicleRegistration(v: VehicleInput) {
  return { ...v, vehicleNumber: v.vehicleNumber.trim().toUpperCase(), rcNumber: v.rcNumber.trim().toUpperCase() };
}

export async function addVehicle(_vendor: VendorIdentity, id: string, v: VehicleInput, existing: FleetVehicle[]): Promise<void> {
  const reg = v.vehicleNumber.trim().toUpperCase().replace(/[\s-]/g, '');
  if (existing.some((x) => x.vehicleNumber.toUpperCase().replace(/[\s-]/g, '') === reg)) {
    throw new VendorActionError('duplicate', 'This vehicle is already in your fleet.');
  }
  await numberCall('registerVehicle', { vehicleId: id, vehicle: vehicleRegistration(v) });
}

/** What a document update writes. The registration number is never part of it: only the NESAM office changes one. */
export function vehicleDocumentPatch(patch: Partial<VehicleInput>): Partial<VehicleInput> {
  const { vehicleNumber: _number, ...rest } = patch;
  return rest;
}

/** Document changes send the vehicle back to NESAM review. */
export async function updateVehicleDocuments(id: string, patch: Partial<VehicleInput>): Promise<void> {
  await withTimeout(updateDoc(doc(db, 'vehicles', id), { ...vehicleDocumentPatch(patch), docStatus: 'Pending', updatedAt: serverTimestamp() }), 15000);
}

// ── Fleet drivers ──────────────────────────────────────────────────────────

export function mapFleetDriver(id: string, d: DocumentData): FleetDriver {
  const li = d.licenseInfo || {};
  const vi = d.vehicleInfo || {};
  return {
    id,
    name: str(d.name) || 'Driver',
    phone: str(d.phone),
    photoUrl: str(d.photoUrl),
    approvalStatus: str(d.status) || 'Pending',
    presenceStatus: str(d.presenceStatus) || 'Offline',
    fleetStatus: d.fleetStatus === 'Suspended' ? 'Suspended' : 'Active',
    licenseNumber: str(li.number || d.licenseNumber),
    licenseExpiry: str(li.expiryDate || d.licenseExpiry),
    vehicleType: str(vi.vehicleType || d.vehicleType),
    ownVehicleNumber: str(vi.vehicleNumber || d.vehicleNumber),
    assignedVehicleId: str(d.assignedVehicleId),
    assignedVehicleNumber: str(d.assignedVehicleNumber),
    // Only a rating backed by customer reviews is shown; 0 hides it.
    rating: num(d.ratingCount, 0) > 0 ? num(d.rating, 0) : 0,
    docStatus: str(d.docStatus) || 'Pending',
  };
}

export function subscribeToFleetDrivers(vendorId: string, cb: (d: FleetDriver[]) => void, onError?: (e: unknown) => void): () => void {
  return onSnapshot(
    query(collection(db, 'drivers'), where('vendorId', '==', vendorId)),
    (snap) => cb(snap.docs.map((d) => mapFleetDriver(d.id, d.data())).sort((a, b) => a.name.localeCompare(b.name))),
    (err) => {
      cb([]);
      onError?.(err);
    },
  );
}

/**
 * Links a vehicle to a driver (or unlinks with vehicle = null). Writes only
 * the fleet fields the rules allow on drivers/{id} and keeps the vehicle's
 * assignedDriver fields in step, releasing any previous pairing.
 */
export async function assignVehicle(driver: FleetDriver, vehicle: FleetVehicle | null, vehicles: FleetVehicle[]): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'drivers', driver.id), {
    assignedVehicleId: vehicle?.id ?? '',
    assignedVehicleNumber: vehicle?.vehicleNumber ?? '',
    updatedAt: serverTimestamp(),
  });
  // Release whatever this driver or this vehicle was paired with before.
  for (const v of vehicles) {
    const wasDriversVehicle = v.assignedDriverId === driver.id && v.id !== vehicle?.id;
    if (wasDriversVehicle) batch.update(doc(db, 'vehicles', v.id), { assignedDriverId: '', assignedDriverName: '', updatedAt: serverTimestamp() });
  }
  if (vehicle) {
    batch.update(doc(db, 'vehicles', vehicle.id), { assignedDriverId: driver.id, assignedDriverName: driver.name, updatedAt: serverTimestamp() });
    if (vehicle.assignedDriverId && vehicle.assignedDriverId !== driver.id) {
      batch.update(doc(db, 'drivers', vehicle.assignedDriverId), { assignedVehicleId: '', assignedVehicleNumber: '', updatedAt: serverTimestamp() });
    }
  }
  await withTimeout(batch.commit(), 15000);
}

// ── Driver invites ─────────────────────────────────────────────────────────

export function subscribeToInvites(vendorId: string, cb: (i: DriverInviteRecord[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'driver_invites'), where('vendorId', '==', vendorId)),
    (snap) =>
      cb(
        snap.docs
          .map((d) => {
            const x = d.data();
            return {
              phone: d.id,
              name: str(x.name),
              vehicleAssignment: str(x.vehicleAssignment),
              createdAt: toDate(x.createdAt),
              // With the whole set of papers the partner answers for the driver, who goes straight in (the server decides the
              // same way). The office can still reject, and a driver it rejected before waits for it again.
              approval: x.approvalStatus === 'Rejected' && x.preApproved !== true ? ('Rejected' as const)
                : x.preApproved === true || (x.officeReview !== true && !!str(x.licenseNumber) && !!str(x.selfieUrl) && !!str(x.licenseDocUrl) && !!str(x.licenseBackDocUrl) && str(x.licenseExpiry) >= new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }))
                  ? ('Approved' as const) : ('Pending' as const),
              rejectionReason: str(x.rejectionReason),
              licenseNumber: str(x.licenseNumber),
            };
          })
          .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0)),
      ),
    () => cb([]),
  );
}

/** Pre-registers a driver by phone (doc id = +91XXXXXXXXXX). Never pre-approved. */
export async function inviteDriver(vendor: VendorIdentity, mobile10: string, vehicleNumber: string, name = '', licence?: { number: string; expiry: string; photoUrl: string; backPhotoUrl: string; selfieUrl: string }, ids?: { aadhaarNumber: string; aadhaarFrontUrl: string; aadhaarBackUrl: string; panNumber: string; panPhotoUrl: string }): Promise<void> {
  if (!/^[6-9]\d{9}$/.test(mobile10)) throw new VendorActionError('invalid-phone', 'Enter a valid 10-digit mobile number.');
  const phone = `+91${mobile10}`;
  await numberCall('createDriverInvite', {
    phone,
    name: name.trim().slice(0, 80),
    ...(licence ? { licenseNumber: licence.number.toUpperCase().replace(/[\s-]/g, ''), licenseExpiry: licence.expiry, licenseDocUrl: licence.photoUrl, licenseBackDocUrl: licence.backPhotoUrl, selfieUrl: licence.selfieUrl } : {}),
    vehicleAssignment: vehicleNumber.trim().toUpperCase() || null,
    // Optional. The server keeps these apart from the invitation.
    ...(ids ?? {}),
  });
}

export async function revokeInvite(phone: string): Promise<void> {
  await numberCall('revokeDriverInvite', { phone });
}

// ── Payouts ────────────────────────────────────────────────────────────────

/** The server-computed wallet (wallets/vendor_{uid}); a missing document is an empty wallet. */
export function subscribeToVendorWallet(vendorId: string, cb: (w: WalletDetails) => void, onError?: (e: unknown) => void): () => void {
  return onSnapshot(
    doc(db, 'wallets', `vendor_${vendorId}`),
    (snap) => cb(mapWallet(snap.exists() ? snap.data() : undefined)),
    (err) => onError?.(err),
  );
}

/** This vendor's ledger entries (schema 2), newest first. */
export function subscribeToVendorLedger(vendorId: string, cb: (entries: LedgerRecord[]) => void, onError?: (e: unknown) => void): () => void {
  return onSnapshot(
    query(collection(db, 'wallet_ledger'), where('vendorId', '==', vendorId)),
    (snap) => {
      const rows = snap.docs.map((d) => mapLedgerEntry(d.id, d.data())).filter((e): e is LedgerRecord => e !== null);
      rows.sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
      cb(rows);
    },
    (err) => {
      cb([]);
      onError?.(err);
    },
  );
}

export function subscribeToVendorPayouts(vendorId: string, cb: (p: VendorPayoutRequest[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'payout_requests'), where('vendorId', '==', vendorId)),
    (snap) => {
      const rows = snap.docs.map((d) => {
        const x = d.data();
        const created = toDate(x.createdAt);
        return {
          id: d.id,
          amount: num(x.amount),
          method: (x.method === 'Bank Transfer' || x.payoutMethod === 'Bank Transfer' ? 'Bank Transfer' : 'UPI') as VendorPayoutRequest['method'],
          details: str(x.details || x.targetDetails),
          status: str(x.status) || 'Pending',
          requestedAt: str(x.requestedAt) || (created ? created.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : ''),
          utr: str(x.utr || x.transactionRef || x.referenceId),
          processedAt: str(x.processedAt),
          ...(num(x.tdsAmount) > 0 ? { tdsAmount: num(x.tdsAmount) } : {}),
          createdMs: created?.getTime() ?? 0,
        };
      });
      rows.sort((a, b) => b.createdMs - a.createdMs);
      cb(rows);
    },
    () => cb([]),
  );
}

export function validateVendorPayout(amount: number, available: number): string {
  if (!withdrawOn()) return 'Withdrawals are turned off by NESAM right now.';
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter an amount.';
  if (!Number.isInteger(amount)) return 'Enter a whole-rupee amount.';
  if (amount < minPayout()) return `Minimum payout is ₹${minPayout()}.`;
  if (amount > available) return 'Amount exceeds your available balance.';
  return '';
}

/** The server re-checks the ledger balance, reserves the amount and pays to the account in the vendor's KYC. */
export async function requestVendorPayout(amount: number, available: number, method: 'UPI' | 'Bank Transfer'): Promise<void> {
  const invalid = validateVendorPayout(amount, available);
  if (invalid) throw new VendorActionError('invalid-amount', invalid);
  const ref = doc(collection(db, 'payout_requests'));
  await callBackend('requestPartnerPayout', { requestId: ref.id, role: 'vendor', amount, method });
  settlePayout(ref.id);
}
