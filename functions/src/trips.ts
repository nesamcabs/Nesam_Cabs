import { paymentOutstanding } from './dutyPayments';
import { finalBillOf } from './domain/finalBill';
import { DEFAULT_GST_RATE } from './domain/gst';
import { partnerRulesOf } from './domain/partnerRules';
import { passThroughTax } from './domain/passThrough';
import { gstComponents } from './domain/gst';
// Driver trip workflow, validated on the server:
//   Reached Pickup Location  →  Trip Started  →  Trip Ended
// Only the next step is accepted, every step is stamped and (with permission)
// geo-tagged, a repeated tap is a no-op, and an attempt to skip a step is
// refused and logged as a security event. At the pickup the driver verifies
// the customer's boarding OTP (verifyBoarding); Trip Started also needs the
// trip's vehicle photo verification. Clients cannot write status or stage
// fields directly (firestore.rules).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { timingSafeEqual } from 'crypto';
import { db } from './admin';
import { auditInTx } from './audit';
import { LEGACY_STAGE_FOR, TRIP_SUB_STATUSES, TripSubStatus, tripStageBlocker, tripSubStatusOf } from './domain/bookingFlow';
import { finalizeFare, finalizeLegacyFare, PricingSnapshot } from './domain/tariff';
import { assertDriverEligible, assertVehicleEligible, loadScheduleConfig } from './eligibility';
import { formatDateTime12, pickupInstant } from './domain/time';
import { notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { autoRecordCashOn, derivedPaymentFields, recordTripEndCash, tripPaymentsRef, txnsRef } from './bookingPayments';
import { assertDeviceTrusted, assertDriverAppVersion, effectivePlatform, logSecurityEvent, requestIp, securitySettings } from './security';
import { loadPrivatePricing, withPrivatePricing } from './pricingPrivate';
import { sendCustomerMessage } from './customerComms';
import { approved, inIndia, requirePermission, text, requireAction } from './shared';
import { localModeOf, rentalUsageOf } from './domain/localShift';
import { PICKUP_DROP_TOLERANCE_KM, RENTAL_GRACE_MINUTES, TrackPoint, billedKm, cleanPoints, measureTrack, meterReviewReason, rentalExtraHours } from './domain/tripMeter';
import { pickupWaitFields } from './domain/pickupWaiting';
import { pickupFix } from './noShow';
import { billableReceipts } from './domain/localPricing';
import { refreshShiftSummary } from './localShifts';
import { autoPenaltyInTx } from './bookingLifecycle';
import { bookingRulesOf, endPointOf, lateArrivalChargeOf, reachedBlocker, tripEndBlocker } from './domain/bookingRules';
import { distanceKm } from './domain/verification';
import { KmCheck, kmCheck } from './domain/kmCheck';
import { tripEndCash } from './domain/tripEndCash';
import { HELD_REASON_TEXT, sortTolls, storagePathOf, receiptIsForTrip, tollRulesOf } from './domain/tollEvidence';
import { findUploadedPhoto } from './photoStorage';

// Operational limits. All are staff-configurable in settings/operations; these defaults are the
// working values in the Tariff & Operations spec (pickup radius 3 km, subject to confirmation).
const DEFAULT_PICKUP_RADIUS_KM = 3;
const DEFAULT_FIX_MAX_AGE_S = 120;
const DEFAULT_FIX_MAX_ACCURACY_M = 200;
const DEFAULT_START_WINDOW_MIN = 180;
const MAX_TOTAL_KM = 6000;

interface TripLimits { radiusKm: number; maxAgeMs: number; maxAccuracyM: number; startWindowMs: number }
function limitsOf(settings: Record<string, unknown> | undefined): TripLimits {
  const n = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : d);
  return {
    radiusKm: n(settings?.pickupRadiusKm, DEFAULT_PICKUP_RADIUS_KM, 0.1, 25),
    maxAgeMs: n(settings?.locationMaxAgeSeconds, DEFAULT_FIX_MAX_AGE_S, 10, 900) * 1000,
    maxAccuracyM: n(settings?.locationMaxAccuracyMeters, DEFAULT_FIX_MAX_ACCURACY_M, 10, 2000),
    startWindowMs: n(settings?.tripStartWindowMinutes, DEFAULT_START_WINDOW_MIN, 15, 4320) * 60000,
  };
}
const MAX_TOLLS = 50000;

const docId = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v)) throw new HttpsError('invalid-argument', `Invalid ${what}.`);
  return v;
};

interface Fix { lat: number; lng: number; accuracy: number | null; capturedAt: number | null }

function fixOf(v: unknown): Fix | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!inIndia(o.lat, o.lng)) return null;
  const at = typeof o.capturedAt === 'number' && Number.isFinite(o.capturedAt) ? o.capturedAt : null;
  return { lat: o.lat as number, lng: o.lng as number, accuracy: typeof o.accuracy === 'number' && Number.isFinite(o.accuracy) ? Math.round(o.accuracy) : null, capturedAt: at };
}

async function activeDriver(uid: string | undefined) {
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const d = await db.doc(`drivers/${uid}`).get();
  const p = d.data();
  if (!d.exists || !p || !approved(p.status) || p.fleetStatus === 'Suspended') throw new HttpsError('permission-denied', 'Your driver account is not active.');
  return { uid, name: text(p.name) };
}

interface TollIn { id: string; name: string; amount: number; receiptPhotoUrl: string; uploadedAt: string }

function tollsOf(v: unknown): TollIn[] {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 20) throw new HttpsError('invalid-argument', 'Too many toll receipts.');
  const out = v.map((t: any) => {
    const amount = t?.amount;
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_TOLLS) throw new HttpsError('invalid-argument', 'Each toll amount must be greater than zero.');
    return { id: text(t.id, 60) || `TOLL-${Date.now()}`, name: text(t.name, 80), amount, receiptPhotoUrl: text(t.receiptPhotoUrl, 600), uploadedAt: text(t.uploadedAt, 40) };
  });
  if (out.reduce((s, t) => s + t.amount, 0) > MAX_TOLLS) throw new HttpsError('invalid-argument', `Toll charges cannot exceed ₹${MAX_TOLLS.toLocaleString('en-IN')}.`);
  return out;
}

/**
 * The partner's pay when the trip ends. A tariff payout is worked out afresh from the trip. On a Local ride any other
 * agreed payout (taken from the board, a bid, set by the office) stays, and the partner's share of the extra km and hours
 * is added to it. The wallet then settles as for every trip: the partner keeps this out of the cash and owes the rest, or
 * is paid it when NESAM holds the money.
 */
function partnerPayoutAtEnd(b: DocumentData, pricing: PricingSnapshot, partnerPaise: number | null): Record<string, number> {
  if (partnerPaise === null) return {};
  const field = b.assignedVendorId ? 'vendorPayout' : 'driverPayout';
  if (b.payoutSource === 'tariff') return { [field]: Math.round(partnerPaise) / 100 };
  const quoted = pricing.partner?.basePaise;
  const agreed = b[field];
  if (!localModeOf(b) || typeof quoted !== 'number' || typeof agreed !== 'number') return {};
  const extra = Math.round(partnerPaise - quoted);
  return extra > 0 ? { [field]: Math.round(agreed * 100 + extra) / 100 } : {};
}

/**
 * The fields written when a trip ends: total kilometres, the server-derived final fare, tolls and the Completed status.
 * Shared by the driver's Trip End (advanceTrip) and the office's audited close (officeCloseTrip), so both bill identically.
 */
export function buildTripEnd(b: DocumentData, privatePricing: DocumentData | null | undefined, input: Record<string, any>, stamp: unknown, geo: unknown,
  // A metered Local ride (domain/tripMeter.ts): the instant it ended and the rental extra hours to bill.
  auto?: { endMs: number; extraHours: number },
  // DVF-02: what decides which toll lines reach the customer's bill (domain/tollEvidence.ts).
  evidence?: TollEvidence): Record<string, unknown> {
  // The driver's input at Trip End is the total trip kilometres. A closing odometer reading is
  // optional and is used only to flag an unusual entry for review.
  const end = input.endOdometer;
  const start = typeof b.startOdometer === 'number' ? b.startOdometer : 0;
  const hasEnd = Number.isFinite(end) && end > 0;
  if (hasEnd && end < start) throw new HttpsError('invalid-argument', `The ending reading must be at least the starting reading (${start} km).`);
  const totalKm = input.totalKm;
  if (!hasEnd && !(typeof totalKm === 'number' && Number.isFinite(totalKm) && totalKm > 0)) {
    throw new HttpsError('invalid-argument', 'Enter the total kilometres driven for the whole trip.', { code: 'total-km-required' });
  }
  const whole = withPrivatePricing(b, privatePricing ?? null);
  const pricing = whole.pricing && typeof whole.pricing === 'object' && whole.pricing.schema === 2 ? (whole.pricing as PricingSnapshot) : null;
  // The driver states the total kilometres; the server derives the fare. A rate or amount from the driver is ignored.
  if (pricing && (typeof totalKm !== 'number' || !Number.isFinite(totalKm) || totalKm <= 0 || totalKm > MAX_TOTAL_KM)) {
    throw new HttpsError('invalid-argument', 'Enter the total kilometres driven for the whole trip.', { code: 'total-km-required' });
  }
  const tolls = input.tolls != null ? tollsOf(input.tolls) : (Array.isArray(b.tolls) ? (b.tolls as TollIn[]) : []);
  // DVF-02: only lines with evidence are billed; the rest are kept as held for the office.
  const sorted = evidence
    ? sortTolls(tolls, { driverId: String(b.assignedDriverId ?? ''), bookingId: evidence.bookingId, reviewAbove: evidence.reviewAbove, approved: Array.isArray(b.tollApprovals) ? b.tollApprovals.map(String) : [], missing: evidence.missing })
    : { billed: tolls, held: [] };
  const driven = start > 0 && hasEnd ? end - start : null;
  const discrepancy = typeof totalKm === 'number' && driven !== null && Math.abs(driven - totalKm) > Math.max(5, totalKm * 0.1);
  let money: Record<string, unknown> = {};
  // What the kilometres beyond the booking come to, before GST.
  let extraKmAmount = 0;
  const endMs = auto?.endMs ?? Date.now();
  let extraTimePaise = 0;
  if (pricing && typeof totalKm === 'number') {
    if (pricing.source === 'tariff_v2' || pricing.gstInclusiveBase) {
      const f = finalizeFare({ pricing, totalKm, endMs, startMs: (b.tripStartedAt as Timestamp | undefined)?.toMillis?.() ?? null, extraHours: auto?.extraHours });
      extraTimePaise = f.extraTimePaise;
      extraKmAmount = f.extraKmPaise / 100;
      money = {
        fare: f.fare.total, fareBreakdown: f.fare,
        finalFare: { schema: 1, totalKm, quotedKm: pricing.quotedKm, includedKm: pricing.includedKm, extraKm: f.extraKm, days: f.days, extraDays: f.extraDays, quotedFare: b.fare, finalFare: f.fare.total, at: Timestamp.now(), ...(f.timeBased ? { timeBased: f.timeBased } : {}) },
        // A time-based package that ran past its coverage is never charged silently: the office reviews the fare.
        ...(f.timeBased?.coverageExceeded ? { fareReview: { required: true, reason: 'Trip ran past the booked package coverage', at: Timestamp.now() } } : {}),
        ...(f.timeBased?.upgraded ? { 'timePackage.upgraded': true, 'timePackage.finalLabel': f.timeBased.label } : {}),
        ...partnerPayoutAtEnd(b, pricing, f.partnerPaise),
      };
    } else {
      const fb = b.fareBreakdown ?? {};
      const f = finalizeLegacyFare({
        total: Number(b.fare) || 0, taxable: Number(fb.taxableAmount) || 0, gstRate: typeof fb.gstRate === 'number' ? fb.gstRate : DEFAULT_GST_RATE, discount: Number(fb.discount) || 0,
        quotedKm: pricing.quotedKm, extraKmRate: pricing.extraKmRatePaise / 100, totalKm,
      });
      extraKmAmount = f.extra;
      const record = { schema: 1, totalKm, quotedKm: pricing.quotedKm, includedKm: pricing.includedKm, extraKm: f.extraKm, days: 1, extraDays: 0, quotedFare: b.fare, at: Timestamp.now() };
      if (f.extra > 0) {
        const next = { ...fb, ...(pricing.gst ? { gstDetails: { ...pricing.gst, ...gstComponents(f.gst, pricing.gst.split) } } : {}), taxableAmount: f.taxable, gst: f.gst, total: f.total, subtotal: (Number(fb.subtotal) || 0) + f.extra, distanceFare: (Number(fb.distanceFare) || 0) + f.extra, distanceKm: f.distanceKm };
        money = { fare: f.total, fareBreakdown: next, finalFare: { ...record, finalFare: f.total } };
      } else {
        money = { finalFare: { ...record, finalFare: b.fare } };
      }
    }
  }
  // An outstation or airport trip keeps its bill line by line, for the driver who collects it.
  const record = money.finalFare as { extraKm: number; includedKm: number; totalKm: number } | undefined;
  if (record && !localModeOf(b)) {
    const bill = finalBillOf(money.fareBreakdown ?? b.fareBreakdown, Number(money.fare ?? b.fare), { km: record.extraKm, amount: extraKmAmount });
    // The kilometres the fare covered, so that "run − covered = extra" reads true.
    const coveredKm = record.extraKm > 0 ? Math.round((record.totalKm - record.extraKm) * 10) / 10 : record.includedKm;
    if (bill) money.finalFare = { ...record, coveredKm, bill };
  }
  // A district local fare says which receipts are billed on top: a toll the fare already includes is never billed twice.
  const local = pricing?.localFare;
  const receiptTotal = local
    ? billableReceipts(sorted.billed, { tollsAtActuals: local.tollsAtActuals, parkingAtActuals: local.parkingAtActuals, prepaidToll: local.tollPaise / 100, prepaidEntry: local.airportPaise / 100 })
    : sorted.billed.reduce((s, t) => s + t.amount, 0);
  // An Hourly Rental keeps a record of the time it used against the package, measured from the server's own start stamp.
  // On a metered ride the extra hours are already inside the fare; otherwise the office bills them at actuals.
  let rentalUsage = rentalUsageOf(b, (b.tripStartedAt as Timestamp | undefined)?.toMillis?.() ?? null, endMs) as unknown as Record<string, unknown> | null;
  if (rentalUsage && auto && (auto.extraHours === 0 || extraTimePaise > 0)) {
    rentalUsage = { ...rentalUsage, extraHours: auto.extraHours, indicativeExtra: Math.round(auto.extraHours * Number(rentalUsage.extraHourRate) * 100) / 100, billed: true };
  }
  return {
    status: 'Completed', tripEndedAt: stamp, completedAt: stamp, tripEndedLocation: geo, ...(hasEnd ? { endOdometer: end } : {}),
    ...(rentalUsage ? { rentalUsage } : {}),
    ...(typeof totalKm === 'number' ? { totalKm, ...(discrepancy ? { distanceDiscrepancy: { odometerKm: driven, enteredKm: totalKm, flaggedAt: Timestamp.now() } } : {}) } : {}),
    ...money, tolls, tollCharges: receiptTotal,
    // DVF-02: lines not billed, with the reason; the office reviews them (FIN-09 correction workflow after completion).
    tollsHeld: sorted.held.map((h) => ({ id: h.id, name: h.name, amount: h.amount, reason: h.reason, reasonText: HELD_REASON_TEXT[h.reason] })),
    ...(sorted.held.length ? { tollReview: { required: true, count: sorted.held.length, amount: Math.round(sorted.held.reduce((s, h) => s + h.amount, 0) * 100) / 100 } } : {}),
  };
}

export interface TollEvidence { bookingId: string; reviewAbove: number; missing: ReadonlySet<string> }

type ReceiptLookup = (path: string) => Promise<'found' | 'missing' | 'unknown'>;
/** Whether a receipt photo is really in Storage. A Storage error is 'unknown': it never holds a toll back by itself. */
let receiptLookup: ReceiptLookup = async (path) => {
  const r = await findUploadedPhoto(path);
  return r.found ? 'found' : r.problem === 'missing' ? 'missing' : 'unknown';
};
/** Tests only: answers the Storage question without Storage. */
export const setReceiptLookup = (fn: ReceiptLookup) => { receiptLookup = fn; };

/**
 * DVF-02: the facts the toll sorting needs, gathered before the transaction (Storage is not part of it): the office's
 * approval limit and the receipt photos that are not in Storage.
 */
export async function tollEvidenceFor(bookingId: string, driverId: string, tolls: unknown, ops: Record<string, unknown> | undefined): Promise<TollEvidence> {
  const missing = new Set<string>();
  const lines = (Array.isArray(tolls) ? tolls : []).slice(0, 20) as { receiptPhotoUrl?: unknown }[];
  await Promise.all(lines.map(async (l) => {
    if (!receiptIsForTrip(l.receiptPhotoUrl, driverId, bookingId)) return;
    const path = storagePathOf(l.receiptPhotoUrl);
    const seen = await Promise.race([receiptLookup(path).catch(() => 'unknown' as const), new Promise<'unknown'>((r) => setTimeout(() => r('unknown'), 5000))]);
    if (seen === 'missing') missing.add(path);
  }));
  return { bookingId, reviewAbove: tollRulesOf(ops).reviewAbove, missing };
}


// ── The Local ride meter ────────────────────────────────────────────────────

const MAX_POINTS_PER_CALL = 600;
/** The end time of a previewed bill is honoured for this long, so the driver is charged what was shown. */
const PREVIEW_VALID_MS = 10 * 60000;
const trackRef = (bookingId: string) => db.collection(`bookings/${bookingId}/track`);
const batchOf = (raw: unknown): TrackPoint[] => cleanPoints(Array.isArray(raw) ? raw.slice(-MAX_POINTS_PER_CALL) : []);
const trackPointsOf = (docs: { data(): DocumentData }[]): TrackPoint[] => docs.flatMap((d) => (Array.isArray(d.data().points) ? (d.data().points as TrackPoint[]) : []));
const millisOf = (v: unknown): number => (v as Timestamp | undefined)?.toMillis?.() ?? 0;

/** What the meter says about a Local ride ending at `endMs`: the distance to bill, the time used and the extra hours. */
function meterOf(b: DocumentData, privatePricing: DocumentData | null | undefined, points: TrackPoint[], endMs: number, fix: Fix | null) {
  const mode = localModeOf(b);
  const startMs = millisOf(b.tripStartedAt);
  if (!mode || !startMs) return null;
  const pricing = (withPrivatePricing(b, privatePricing ?? null).pricing ?? {}) as Partial<PricingSnapshot>;
  const at = b.tripStartedLocation as { lat?: number; lng?: number; accuracy?: number } | null | undefined;
  // Where the trip was started and ended, as the phone reported them with those two steps, close the ends of the track.
  const anchors = [
    ...(at && typeof at.lat === 'number' && typeof at.lng === 'number' ? [{ t: startMs, lat: at.lat, lng: at.lng, ...(typeof at.accuracy === 'number' ? { acc: at.accuracy } : {}) }] : []),
    ...(fix ? [{ t: endMs, lat: fix.lat, lng: fix.lng, ...(typeof fix.accuracy === 'number' ? { acc: fix.accuracy } : {}) }] : []),
  ];
  const measure = measureTrack(cleanPoints([...points, ...anchors], startMs, endMs), startMs, endMs);
  const billed = billedKm(mode, Number(pricing.quotedKm ?? b.distanceKm) || 0, Number(pricing.includedKm) || 0, measure);
  const usedMinutes = Math.max(0, Math.round((endMs - startMs) / 60000));
  const packageHours = mode === 'rental' ? Number(pricing.rentalHours) || 0 : 0;
  return { measure, km: billed.km, basis: billed.basis, usedMinutes, packageHours, extraHours: rentalExtraHours(usedMinutes, packageHours), review: meterReviewReason(measure) };
}

/** The driver of a running Local trip, for the two meter calls. */
async function meteredTrip(auth: { uid: string } | undefined, input: Record<string, any>, raw?: { headers?: Record<string, unknown>; ip?: string }) {
  const driver = await activeDriver(auth?.uid);
  const bookingId = docId(input.bookingId, 'booking');
  await assertDeviceTrusted(driver.uid, text(input.platform, 12) || 'android', raw);
  const snap = await db.doc(`bookings/${bookingId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'This trip no longer exists.');
  const b = snap.data()!;
  if (b.assignedDriverId !== driver.uid) throw new HttpsError('permission-denied', 'This trip is not assigned to you.');
  if (b.status !== 'Ongoing' || tripSubStatusOf(b) !== 'Trip Started') throw new HttpsError('failed-precondition', 'This trip is not in progress.');
  if (!localModeOf(b)) throw new HttpsError('failed-precondition', 'The trip meter is for Local and Rental trips.');
  return { bookingId, b };
}

/** GPS readings of a running Local trip, sent by the Driver app about once a minute. */
export const recordTripTrack = onCall(async (request) => {
  const input = request.data ?? {};
  const { bookingId, b } = await meteredTrip(request.auth, input, request.rawRequest);
  const points = cleanPoints(Array.isArray(input.points) ? input.points.slice(-MAX_POINTS_PER_CALL) : [], millisOf(b.tripStartedAt), Date.now());
  // Keyed by the first reading's time: the same batch sent again replaces itself.
  if (points.length) await trackRef(bookingId).doc(String(points[0]!.t)).set({ points, at: Timestamp.now() });
  return { ok: true, saved: points.length };
});

/** The typed kilometres of a One Way, Round Trip, Multicity or Airport trip, compared with what was booked. */
function typedKmCheck(b: DocumentData, privatePricing: DocumentData | null | undefined, totalKm: number): KmCheck {
  const pricing = (withPrivatePricing(b, privatePricing ?? null).pricing ?? {}) as Partial<PricingSnapshot>;
  return kmCheck(totalKm, Number(pricing.quotedKm ?? b.distanceKm) || 0, Number(pricing.includedKm) || 0);
}
const kmReviewReason = (totalKm: number, c: KmCheck) => `Driver entered ${totalKm} km against ${c.bookedKm} km booked`;
const kmBlockedText = (c: KmCheck) => `That is far more than the ${c.bookedKm} km booked. Check the kilometres, or call the NESAM office.`;

/** The bill of a typed-kilometre trip as it would be if closed now. Nothing is changed. */
async function previewTypedEnd(auth: { uid: string } | undefined, input: Record<string, any>, raw?: { headers?: Record<string, unknown>; ip?: string }) {
  const driver = await activeDriver(auth?.uid);
  const bookingId = docId(input.bookingId, 'booking');
  await assertDeviceTrusted(driver.uid, text(input.platform, 12) || 'android', raw);
  const snap = await db.doc(`bookings/${bookingId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'This trip no longer exists.');
  const b = snap.data()!;
  if (b.assignedDriverId !== driver.uid) throw new HttpsError('permission-denied', 'This trip is not assigned to you.');
  if (b.status !== 'Ongoing' || tripSubStatusOf(b) !== 'Trip Started') throw new HttpsError('failed-precondition', 'This trip is not in progress.');
  if (localModeOf(b)) throw new HttpsError('failed-precondition', 'A Local or Rental ride is billed by the trip meter.');
  const [privatePricing, payments, cashSwitch] = await Promise.all([db.runTransaction((tx) => loadPrivatePricing(tx, bookingId)), txnsRef(bookingId).get(), tripPaymentsRef().get()]);
  const totalKm = Number(input.totalKm);
  const evidence = await tollEvidenceFor(bookingId, driver.uid, input.tolls ?? b.tolls, (await db.doc('settings/operations').get()).data());
  const update = buildTripEnd(b, privatePricing, { totalKm, ...(input.tolls != null ? { tolls: input.tolls } : {}) }, Timestamp.now(), null, undefined, evidence);
  const check = typedKmCheck(b, privatePricing, totalKm);
  if (check.level === 'block') throw new HttpsError('invalid-argument', kmBlockedText(check), { code: 'km-blocked', bookedKm: check.bookedKm });
  const after: DocumentData = { ...b, ...update, ...(check.level === 'confirm' ? { fareReview: { required: true } } : {}) };
  const txns = payments.docs.map((d) => ({ ...d.data(), id: d.id }) as DocumentData);
  const { summary } = derivedPaymentFields(after, txns);
  const record = tripEndCash(after, txns.map((t) => ({ amount: Number(t.amount) || 0, method: String(t.method ?? ''), kind: t.kind, collectorType: t.collectorType, status: t.status, paymentDate: null })), true, autoRecordCashOn(cashSwitch.data()));
  // The driver collects against the customer's own bill: kilometres, extra kilometres, each charge and GST.
  const final = after.finalFare as { bill?: unknown; coveredKm?: number; extraKm?: number } | undefined;
  return {
    ...(final?.bill ? { bill: final.bill, coveredKm: final.coveredKm, extraKm: final.extraKm, paid: summary.totalPaid } : {}),
    ok: true, km: totalKm, bookedKm: check.bookedKm, kmCheck: check.level, fare: Number(after.fare) || 0,
    tolls: Number(after.tollCharges) || 0, toCollect: summary.balanceDue, autoRecord: record.amount > 0,
    // DVF-02: receipts that will not be billed, with the reason, so the driver can fix them before ending the trip.
    heldTolls: after.tollsHeld ?? [],
    companyPays: record.skip === 'company-pays', method: b.paymentMethod === 'UPI' ? 'UPI' : 'Cash',
  };
}

/** The bill of a Local trip as it would be if it ended now. Nothing is changed except saving the readings sent with it. */
export const previewTripEnd = onCall({ timeoutSeconds: 60 }, async (request) => {
  const input = request.data ?? {};
  if (typeof input.totalKm === 'number') return previewTypedEnd(request.auth, input, request.rawRequest);
  const { bookingId, b } = await meteredTrip(request.auth, input, request.rawRequest);
  const tail = batchOf(input.points);
  if (tail.length) await trackRef(bookingId).doc(String(tail[0]!.t)).set({ points: tail, at: Timestamp.now() });
  const endMs = Date.now();
  const [track, privatePricing, payments] = await Promise.all([
    trackRef(bookingId).get(),
    db.runTransaction((tx) => loadPrivatePricing(tx, bookingId)),
    txnsRef(bookingId).get(),
  ]);
  const meter = meterOf(b, privatePricing, trackPointsOf(track.docs), endMs, fixOf(input.location))!;
  const evidence = await tollEvidenceFor(bookingId, String(b.assignedDriverId ?? ''), input.tolls ?? b.tolls, (await db.doc('settings/operations').get()).data());
  const update = buildTripEnd(b, privatePricing, { totalKm: meter.km, ...(input.tolls != null ? { tolls: input.tolls } : {}) }, Timestamp.now(), null, { endMs, extraHours: meter.extraHours }, evidence);
  const after: DocumentData = { ...b, ...update };
  const { summary } = derivedPaymentFields(after, payments.docs.map((d) => ({ ...d.data(), id: d.id })));
  // The driver is told the totals only: how the fare is built up is for the customer.
  return {
    ok: true, endAtMs: endMs, km: meter.km, usedMinutes: meter.usedMinutes, packageHours: meter.packageHours, extraHours: meter.extraHours,
    fare: Number(after.fare) || 0, toCollect: summary.balanceDue, review: !!meter.review, heldTolls: after.tollsHeld ?? [],
  };
});

export const advanceTrip = onCall({ timeoutSeconds: 60 }, async (request) => {
  const input = request.data ?? {};
  const driver = await activeDriver(request.auth?.uid);
  const bookingId = docId(input.bookingId, 'booking');
  const to = input.to as TripSubStatus;
  if (!(TRIP_SUB_STATUSES as readonly string[]).includes(to) || to === 'Not Started') throw new HttpsError('invalid-argument', 'Choose Reached Pickup, Trip Started or Trip Ended.');
  const platform = text(input.platform, 12) || 'android';
  const requestId = text(input.requestId, 100);
  const fix = fixOf(input.location);
  await assertDeviceTrusted(driver.uid, platform, request.rawRequest);
  // DVF-05: the office's minimum app version holds on the server too, so an old or modified app cannot step round it.
  await assertDriverAppVersion(input.appVersion, effectivePlatform(platform, request.rawRequest));
  // DVF-05: whether the office has allowed the older trip-closing screen for a while (off by default).
  const legacyClose = to === 'Trip Ended' ? (await securitySettings()).legacyTripClose : false;
  // DVF-02: the toll evidence (Storage lookups happen outside the transaction).
  let evidence: TollEvidence | undefined;
  if (to === 'Trip Ended') {
    const [pre, ops] = await Promise.all([db.doc(`bookings/${bookingId}`).get(), db.doc('settings/operations').get()]);
    evidence = await tollEvidenceFor(bookingId, driver.uid, input.tolls ?? pre.data()?.tolls, ops.data());
  }

  const ref = db.doc(`bookings/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  let violation = '';
  const result = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    violation = '';
    const metered = to === 'Trip Ended' && !!input.meter && typeof input.meter === 'object';
    const [snap, verification, settingsSnap, myOngoing, driverDoc, privatePricing, payments, track, cashSwitch] = await Promise.all([
      tx.get(ref), to === 'Reached Pickup' || to === 'Trip Started' ? tx.get(db.doc(`vehicle_verifications/${bookingId}`)) : Promise.resolve(null),
      tx.get(db.doc('settings/operations')),
      to === 'Reached Pickup' || to === 'Trip Started' ? tx.get(db.collection('bookings').where('assignedDriverId', '==', driver.uid).where('status', '==', 'Ongoing')) : Promise.resolve(null),
      to === 'Reached Pickup' || to === 'Trip Ended' ? tx.get(db.doc(`drivers/${driver.uid}`)) : Promise.resolve(null),
      // The partner side of the pricing snapshot is private: it is read here only to work out the partner's final payout.
      to === 'Trip Ended' ? loadPrivatePricing(tx, bookingId) : Promise.resolve(null),
      to === 'Trip Ended' ? tx.get(txnsRef(bookingId)) : Promise.resolve(null),
      metered ? tx.get(trackRef(bookingId)) : Promise.resolve(null),
      to === 'Trip Ended' ? tx.get(tripPaymentsRef()) : Promise.resolve(null),
    ]);
    const limits = limitsOf(settingsSnap.data());
    if (!snap.exists) throw new HttpsError('not-found', 'This trip no longer exists.');
    const b = snap.data()!;
    if (b.assignedDriverId !== driver.uid) throw new HttpsError('permission-denied', 'This trip is not assigned to you.');
    if (['Cancelled', 'Rejected', 'Completed'].includes(b.status)) throw new HttpsError('failed-precondition', `This trip is ${String(b.status).toLowerCase()}.`);
    if (paymentOutstanding(b)) throw new HttpsError('failed-precondition', b.payToConfirm.party === 'vendor' ? 'Your fleet partner has not paid for this duty yet. Ask them to pay it, then try again.' : 'Pay for this duty first. It is not confirmed until the payment is made.', { code: 'payment-pending' });
    const current = tripSubStatusOf(b);
    // A repeated tap or retry of the same request changes nothing.
    if (current === to && requestId && b.lastTripRequestId === requestId) return { ok: true, duplicate: true, stage: to };
    const blocker = tripStageBlocker(current, to);
    if (blocker) { violation = blocker; throw new HttpsError('failed-precondition', blocker); }

    const stamp = FieldValue.serverTimestamp();
    const geo = fix ? { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, at: Timestamp.now() } : null;
    const base = { tripSubStatus: to, tripStage: LEGACY_STAGE_FOR[to], lastTripRequestId: requestId, updatedAt: stamp };
    let update: Record<string, unknown>;
    let adminMsg = '';
    const label = text(b.bookingId) || bookingId;

    if (to === 'Reached Pickup') {
      // 'Ongoing' only for a trip begun under the earlier order (driver still on the way).
      if (!['Assigned', 'Confirmed', 'Ongoing'].includes(b.status)) throw new HttpsError('failed-precondition', 'This trip cannot be updated in its current state.');
      // The upcoming duty cannot start while the same driver is still executing another trip.
      const other = myOngoing?.docs.find((d) => d.id !== bookingId);
      if (other) throw new HttpsError('failed-precondition', `Finish your current trip ${text(other.data().bookingId) || other.id} before starting this one.`, { code: 'trip-in-progress', bookingId: other.id });
      // The same car cannot be on two trips: another driver's running trip in this vehicle blocks the start.
      if (b.assignedVehicleId) {
        const sameVehicle = await tx.get(db.collection('bookings').where('assignedVehicleId', '==', b.assignedVehicleId).where('status', '==', 'Ongoing'));
        const busy = sameVehicle.docs.find((d) => d.id !== bookingId);
        if (busy) throw new HttpsError('failed-precondition', `This vehicle is still on trip ${text(busy.data().bookingId) || busy.id}. It must finish before this one can start.`, { code: 'vehicle-in-use', bookingId: busy.id });
      }
      // Start check: it is this driver's trip, the licence and vehicle are valid, and it is not too early. A Local or Rental
      // ride has no start window: it can be run as soon as it is accepted.
      const at = pickupInstant(b);
      if (at && !localModeOf(b) && at.getTime() - Date.now() > limits.startWindowMs) {
        throw new HttpsError('failed-precondition', `This trip can be started from ${formatDateTime12(new Date(at.getTime() - limits.startWindowMs))}.`, { code: 'too-early' });
      }
      const scheduleCfg = await loadScheduleConfig(tx);
      if (driverDoc?.data()) assertDriverEligible(driverDoc.data()!, b, scheduleCfg);
      if (b.assignedVehicleId) {
        const vs = await tx.get(db.doc(`vehicles/${b.assignedVehicleId}`));
        const v = vs.data();
        if (!vs.exists || !v || v.docStatus !== 'Approved' || ['Inactive', 'Maintenance', 'Accident Hold'].includes(v.status)) {
          throw new HttpsError('failed-precondition', 'The assigned vehicle is not approved or not in service. Contact NESAM support.', { code: 'vehicle-blocked' });
        }
        assertVehicleEligible(v, vs.id, b, scheduleCfg, { atStart: true });
      }
      // Reached pickup distance (Booking Rules): for a service switched on, the driver has to be near the pickup.
      const rules = bookingRulesOf(settingsSnap.data());
      const near = pickupFix(b, input.location);
      const tooFar = reachedBlocker(b, near, rules, limits.maxAccuracyM);
      if (tooFar) throw new HttpsError('failed-precondition', tooFar, { code: near ? 'too-far' : 'location-required' });
      // An old position proves nothing about where the driver is now.
      if (reachedBlocker(b, null, rules, limits.maxAccuracyM) && fix?.capturedAt && Date.now() - fix.capturedAt > limits.maxAgeMs) {
        throw new HttpsError('failed-precondition', 'Your location is old. Wait for a fresh GPS signal and try again.', { code: 'location-stale' });
      }
      // Late Arrival (Booking Rules & Penalties): counted from this first, server-stamped arrival, once for each commitment. An
      // office override of "Reached pickup" is not the driver's real arrival time, so it never charges.
      const arrivedMs = Date.now();
      const late = lateArrivalChargeOf(b, arrivedMs);
      const latePenaltyRef = late ? db.doc(`penalties/auto_${late.commitment.id}_late_arrival`.slice(0, 1400)) : null;
      // The last read comes before the penalty is written.
      const latePenalty = latePenaltyRef ? await tx.get(latePenaltyRef) : null;
      const charged = late && latePenalty ? autoPenaltyInTx(tx, latePenalty, {
        bookingId, bookingCode: label, failure: 'late_arrival', commitment: late.commitment, amount: late.amount, nowMs: arrivedMs, dutyDriverId: String(b.assignedDriverId ?? ''),
        detail: `Reporting time was ${formatDateTime12(new Date(late.reportingMs))}. The driver marked Reached pickup ${late.lateMinutes} min after it.`,
      }, pushes) : null;
      // The position and its distance are recorded for the office to read.
      update = { ...base, reachedPickupAt: stamp, reachedPickupLocation: near, reachedPickupDistanceKm: near?.distanceKm ?? FieldValue.delete(), reachedPickupVerification: 'driver-confirmed', ...(charged ?? {}) };
      adminMsg = `${driver.name} reached the pickup for ${label}.`;
      if (late && charged) adminMsg += ` ${late.lateMinutes} min after the reporting time: ${inr(late.amount)} penalty applied.`;
    } else if (to === 'Trip Started') {
      if (!['Assigned', 'Confirmed', 'Ongoing'].includes(b.status)) throw new HttpsError('failed-precondition', 'This trip cannot be started in its current state.');
      if (myOngoing?.docs.some((d) => d.id !== bookingId)) throw new HttpsError('failed-precondition', 'Finish your current trip before starting this one.', { code: 'trip-in-progress' });
      if (b.assignedVehicleId) {
        const sameVehicle = await tx.get(db.collection('bookings').where('assignedVehicleId', '==', b.assignedVehicleId).where('status', '==', 'Ongoing'));
        if (sameVehicle.docs.some((d) => d.id !== bookingId)) throw new HttpsError('failed-precondition', 'This vehicle is still on another trip. It must finish before this one can start.', { code: 'vehicle-in-use' });
      }
      if (!b.boardingVerifiedAt) throw new HttpsError('failed-precondition', "Verify the customer's boarding OTP before starting the trip.", { boardingRequired: true });
      const v = verification!.data();
      if (!verification!.exists || !v || v.driverId !== driver.uid || v.status !== 'Submitted') {
        throw new HttpsError('failed-precondition', 'Complete the vehicle photo verification before starting the trip.', { verificationRequired: true });
      }
      update = {
        ...base, status: 'Ongoing', tripStartedAt: stamp, startedAt: stamp, tripStartedLocation: geo,
        startOdometer: v.odometerReading ?? FieldValue.delete(),
        vehicleVerification: { status: 'Submitted', riskLevel: v.riskLevel ?? 'low', flagged: v.flagged === true, submittedAt: v.submittedAt ?? null },
        // How long the driver waited at the pickup, measured here from the server's own clock (see domain/pickupWaiting.ts).
        ...pickupWaitFields(b, Date.now(), stamp),
      };
      adminMsg = `Trip ${label} started by ${driver.name}.`;
    } else {
      if (b.status !== 'Ongoing') throw new HttpsError('failed-precondition', 'This trip is not in progress.');
      // Trip end distance (Booking Rules): for a service switched on, the bill is closed only near where the trip ends.
      const end = endPointOf(b);
      const where = pickupFix(b, input.location);
      const atEnd = where && end ? { ...where, distanceKm: Math.round(distanceKm(where, end) * 100) / 100 } : null;
      const endRules = bookingRulesOf(settingsSnap.data());
      const notThere = tripEndBlocker(b, atEnd, endRules, limits.maxAccuracyM);
      if (notThere) throw new HttpsError('failed-precondition', notThere, { code: where ? 'too-far' : 'location-required' });
      if (tripEndBlocker(b, null, endRules, limits.maxAccuracyM) && fix?.capturedAt && Date.now() - fix.capturedAt > limits.maxAgeMs) {
        throw new HttpsError('failed-precondition', 'Your location is old. Wait for a fresh GPS signal and try again.', { code: 'location-stale' });
      }
      // A Local or Rental ride sent by the metered app: the kilometres and hours are worked out here, nothing is typed.
      const asked = Number((input.meter as { endAtMs?: unknown } | undefined)?.endAtMs);
      const nowMs = Date.now();
      const endMs = Number.isFinite(asked) && asked <= nowMs && asked >= nowMs - PREVIEW_VALID_MS && asked > millisOf(b.tripStartedAt) ? asked : nowMs;
      const tail = metered ? batchOf(input.points) : [];
      const meter = metered ? meterOf(b, privatePricing, [...trackPointsOf(track?.docs ?? []), ...tail], endMs, fix) : null;
      // The newer closing screen (flow 2) of a typed-kilometre trip: the ending odometer photo and the kilometre check. An
      // older app sends no flow and closes as before.
      let kmFlag: KmCheck | null = null;
      // DVF-05: a typed-kilometre trip is closed only through the closing screen that takes the end odometer photo and
      // checks the kilometres, whatever app sends it. The office may allow the older way for a while (legacyTripClose).
      if (!meter && !localModeOf(b) && input.flow !== 2 && !legacyClose) {
        throw new HttpsError('failed-precondition', 'Update the NESAM Driver app to close this trip: it needs the end odometer photo and the kilometre check. Tap Check bill, take the photo, then end the trip. If you cannot, call the NESAM office to close it.', { code: 'closing-check-required' });
      }
      if (input.flow === 2 && !meter && !localModeOf(b)) {
        if (driverDoc?.data()?.photoCheckTest !== true && !String(b.endOdometerPhoto ?? '').startsWith(`drivers/${driver.uid}/`)) {
          throw new HttpsError('failed-precondition', 'Take the ending odometer photo first.', { code: 'end-photo-required' });
        }
        const check = typeof input.totalKm === 'number' ? typedKmCheck(b, privatePricing, input.totalKm) : null;
        if (check?.level === 'block') throw new HttpsError('invalid-argument', kmBlockedText(check), { code: 'km-blocked', bookedKm: check.bookedKm });
        if (check?.level === 'confirm') {
          if (input.kmConfirmed !== true) throw new HttpsError('failed-precondition', `Booked about ${check.bookedKm} km, you entered ${input.totalKm} km. Check and confirm.`, { code: 'km-confirm', bookedKm: check.bookedKm });
          kmFlag = check;
        }
      }
      update = meter
        ? {
          ...base, ...buildTripEnd(b, privatePricing, { ...input, endOdometer: undefined, totalKm: meter.km }, stamp, geo, { endMs, extraHours: meter.extraHours }, evidence),
          tripMeter: {
            schema: 1, billedKm: meter.km, basis: meter.basis, gpsKm: meter.measure.km, gapKm: meter.measure.gapKm, quality: meter.measure.quality,
            coverage: meter.measure.coverage, points: meter.measure.points, mocked: meter.measure.mocked, usedMinutes: meter.usedMinutes,
            extraHours: meter.extraHours, graceMinutes: RENTAL_GRACE_MINUTES, toleranceKm: PICKUP_DROP_TOLERANCE_KM, at: Timestamp.now(),
          },
          ...(meter.review && !b.fareReview ? { fareReview: { required: true, reason: meter.review, at: Timestamp.now() } } : {}),
        }
        : { ...base, ...buildTripEnd(b, privatePricing, input, stamp, geo, undefined, evidence) };
      // Confirmed although it differs from the booking: the fare is flagged for the office to check.
      if (kmFlag && !update.fareReview) update = { ...update, fareReview: { required: true, reason: kmReviewReason(Number(input.totalKm), kmFlag), at: Timestamp.now() } };
      if (meter && tail.length) tx.set(trackRef(bookingId).doc(String(tail[0]!.t)), { points: tail, at: Timestamp.now() });
      adminMsg = `Trip ${label} completed by ${driver.name}.`;
      if (meter?.review) adminMsg += ` Check the meter: ${meter.review}.`;
      if (kmFlag) adminMsg += ` Check the kilometres: ${kmReviewReason(Number(input.totalKm), kmFlag)}.`;
      // A cash trip is paid to the driver at the drop: that cash is recorded now (unless the office switched this off), so every app shows the trip as Paid. The
      // newer closing screen also says how it was received, so a UPI payment to the driver is recorded the same way.
      // A Local or Rental ride closes without that question: the app tells the driver to collect the bill at the drop, so a
      // UPI booking is recorded too, as UPI received by the driver.
      const said = input.flow === 2 && (input.collectedBy === 'Cash' || input.collectedBy === 'UPI') ? input.collectedBy : undefined;
      const received: 'Cash' | 'UPI' | undefined = said ?? (localModeOf(b) && b.paymentMethod === 'UPI' ? 'UPI' : undefined);
      const cash = recordTripEndCash(tx, bookingId, { ...b, ...update }, payments!.docs.map((d) => ({ ...d.data(), id: d.id })), driver, received, autoRecordCashOn(cashSwitch?.data()));
      if (cash) {
        update = { ...update, ...cash.fields };
        adminMsg += ` ${inr(cash.amount)} ${received ?? 'Cash'} recorded as collected.`;
        // The driver is told what to take from the customer, on any version of the Driver app.
        const n: NotifyInput = {
          recipientType: 'driver', recipientId: driver.uid, category: 'payments', severity: 'info', sound: 'general', push: true, sentBy: 'system',
          title: received === 'UPI' ? `${inr(cash.amount)} received by UPI` : `Collect ${inr(cash.amount)} cash`,
          message: `Trip ${label} ended. ${inr(cash.amount)} is recorded as ${received === 'UPI' ? 'UPI' : 'cash'} received from the customer. If the customer did not pay, tell the NESAM office.`,
          bookingId, bookingCode: label,
        };
        pushes.push({ id: notifyInTx(tx, n), input: n });
      }
    }
    tx.update(ref, update);
    tx.create(ref.collection('events').doc(), { type: `trip_${to.toLowerCase().replace(/\s+/g, '_')}`, actorId: driver.uid, actorRole: 'driver', location: geo, at: stamp });
    auditInTx(tx, {
      action: 'trip_status_changed', entity: 'booking', entityId: bookingId, performedBy: driver.uid, performedByName: driver.name, role: 'driver', bookingId,
      previous: { tripSubStatus: current, status: b.status }, next: { tripSubStatus: to, status: (update.status as string) ?? b.status }, meta: { located: !!geo, platform },
    });
    const admin: NotifyInput = {
      recipientType: 'admin', recipientId: 'admin', category: 'trips', severity: to === 'Trip Ended' ? 'success' : 'info', sound: 'general',
      title: to === 'Reached Pickup' ? 'Driver at pickup' : to === 'Trip Started' ? 'Trip started' : 'Trip completed', message: `${adminMsg} ${formatDateTime12(new Date())}`,
      bookingId, bookingCode: label, cta: { label: 'Open trip', page: 'booking-detail', bookingId }, push: to === 'Trip Ended', sentBy: driver.uid,
    };
    pushes.push({ id: notifyInTx(tx, admin), input: admin });
    // The vendor whose driver runs this duty follows it live in the Partner app (Bookings → On Trip).
    if (b.assignedVendorId) {
      const v: NotifyInput = {
        recipientType: 'vendor', recipientId: String(b.assignedVendorId), category: 'trips', severity: to === 'Trip Ended' ? 'success' : 'info', sound: 'general',
        title: to === 'Reached Pickup' ? 'Driver at pickup' : to === 'Trip Started' ? 'Trip started' : 'Trip completed', message: `${adminMsg} ${formatDateTime12(new Date())}`,
        bookingId, bookingCode: label, cta: { label: 'Open booking', page: 'trips', bookingId }, push: to !== 'Reached Pickup', sentBy: driver.uid,
      };
      pushes.push({ id: notifyInTx(tx, v), input: v });
    }
    if (b.customerId) {
      const c: NotifyInput = {
        recipientType: 'customer', brand: b.brand, recipientId: b.customerId, category: 'trips', severity: 'info', sound: 'general', push: true, sentBy: driver.uid,
        // "Your driver has arrived" has no setting of its own and keeps its sound.
        ...(to === 'Trip Started' ? { event: 'trip_started' as const } : to === 'Trip Ended' ? { event: 'trip_completed' as const } : {}),
        title: to === 'Reached Pickup' ? 'Your driver has arrived' : to === 'Trip Started' ? 'Your trip has started' : 'Trip completed',
        message: to === 'Reached Pickup'
          ? `${driver.name} is at your pickup point. Share the 4-digit boarding OTP from your NESAM app to start the trip.`
          : to === 'Trip Started'
            ? `Your trip ${label} has started. Have a safe journey.`
            : `Thank you for travelling with NESAM (${label}).`,
        bookingId, bookingCode: label,
      };
      pushes.push({ id: notifyInTx(tx, c), input: c });
    }
    return { ok: true, duplicate: false, stage: to, ...(text(b.localShiftId) ? { shiftId: text(b.localShiftId) } : {}) };
  }).catch(async (err) => {
    if (violation) {
      await logSecurityEvent({ type: 'trip_state_violation', severity: 'medium', userId: driver.uid, role: 'driver', bookingId, platform, source: 'server', details: { attempted: to, reason: violation }, ip: requestIp(request) }).catch(() => null);
    }
    throw err;
  });
  await pushAfterCommit(pushes);
  // An order on a local duty: the duty's totals follow every step (and a duty that is ending closes after its last order).
  const shiftId = (result as { shiftId?: string; duplicate?: boolean } | undefined)?.duplicate === false ? (result as { shiftId?: string }).shiftId : undefined;
  if (shiftId) await refreshShiftSummary(shiftId).catch((err) => console.warn('local duty summary failed', err));
  // The trip just ended (not a repeated tap): send the customer their trip summary — every channel, as before.
  if (to === 'Trip Ended' && result && (result as { duplicate?: boolean }).duplicate === false) {
    try {
      const snap = await db.doc(`bookings/${bookingId}`).get();
      if (snap.exists) await sendCustomerMessage(bookingId, snap.data()!, 'trip_completed');
    } catch (err) {
      console.warn('trip completed message failed', err);
    }
  }
  return result;
});

const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The customer reads a 4-digit code to the driver at pickup. Too many wrong tries lock the check (five, for ten minutes, unless Rules & Limits says otherwise). */
export const verifyBoarding = onCall(async (request) => {
  const driver = await activeDriver(request.auth?.uid);
  const bookingId = docId(request.data?.bookingId, 'booking');
  const otp = text(request.data?.otp, 8);
  if (!/^\d{4}$/.test(otp)) throw new HttpsError('invalid-argument', "Enter the 4-digit OTP from the customer's app or message.");
  const ref = db.doc(`bookings/${bookingId}`);
  let locked = false;
  let lockMinutes = 0;
  const out = await db.runTransaction(async (tx) => {
    locked = false;
    const [snap, secret, opsSnap] = await Promise.all([tx.get(ref), tx.get(db.doc(`booking_secrets/${bookingId}`)), tx.get(db.doc('settings/operations'))]);
    const { boardingAttempts: maxAttempts, boardingLockMinutes } = partnerRulesOf(opsSnap.data());
    lockMinutes = boardingLockMinutes;
    if (!snap.exists) throw new HttpsError('not-found', 'This trip no longer exists.');
    const b = snap.data()!;
    if (b.assignedDriverId !== driver.uid) throw new HttpsError('permission-denied', 'This trip is not assigned to you.');
    if (!['Assigned', 'Confirmed', 'Ongoing'].includes(b.status) || tripSubStatusOf(b) !== 'Reached Pickup') throw new HttpsError('failed-precondition', 'Mark that you have reached the pickup first.');
    if (b.boardingVerifiedAt) return { ok: true, already: true };
    const attempts = b.boardingAttempts ?? { count: 0 };
    const lockedUntil = (attempts.lockedUntil as Timestamp | undefined)?.toMillis?.() ?? 0;
    if (lockedUntil > Date.now()) throw new HttpsError('resource-exhausted', `Too many wrong codes. Try again in ${Math.ceil((lockedUntil - Date.now()) / 60000)} minutes, or ask the customer to check the code.`);
    const expected = String(secret.data()?.otp ?? '');
    if (!expected) throw new HttpsError('failed-precondition', 'This booking has no boarding OTP. Contact NESAM support.');
    if (safeEqual(otp, expected)) {
      tx.update(ref, { boardingVerifiedAt: FieldValue.serverTimestamp(), boardingAttempts: { count: 0 }, updatedAt: FieldValue.serverTimestamp() });
      tx.create(ref.collection('events').doc(), { type: 'boarding_verified', actorId: driver.uid, actorRole: 'driver', at: FieldValue.serverTimestamp() });
      return { ok: true, already: false };
    }
    const count = (attempts.count ?? 0) + 1;
    locked = count >= maxAttempts;
    tx.update(ref, { boardingAttempts: { count: locked ? 0 : count, ...(locked ? { lockedUntil: Timestamp.fromMillis(Date.now() + boardingLockMinutes * 60000) } : {}) } });
    return { ok: false, remaining: Math.max(0, maxAttempts - count), locked };
  });
  if (locked) {
    await logSecurityEvent({ type: 'otp_attempts_exceeded', severity: 'medium', userId: driver.uid, role: 'driver', bookingId, source: 'server', details: { purpose: 'boarding' }, ip: requestIp(request) }).catch(() => null);
  }
  if (!out.ok) {
    throw new HttpsError('failed-precondition', locked ? `Too many wrong codes. The check is locked for ${lockMinutes} ${lockMinutes === 1 ? 'minute' : 'minutes'}.` : `That code is not correct. ${out.remaining} attempt${out.remaining === 1 ? '' : 's'} left.`);
  }
  return out;
});

/**
 * Staff can also mark a trip "Reached Pickup" on the driver's behalf.
 * This distinct path requires a reason and keeps an audit record.
 */
export const overrideReachedPickup = onCall({ timeoutSeconds: 60 }, async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireAction(admin, 'Bookings', 'edit');
  const bookingId = docId(request.data?.bookingId, 'booking');
  const reason = text(request.data?.reason, 300);
  if (reason.length < 10) throw new HttpsError('invalid-argument', 'Give the reason (at least 10 characters). It is kept on the trip record.');
  const ref = db.doc(`bookings/${bookingId}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const b = snap.data()!;
    if (!['Assigned', 'Ongoing'].includes(b.status) || !b.assignedDriverId) throw new HttpsError('failed-precondition', 'Only an assigned trip can be marked as reached.');
    if (tripSubStatusOf(b) !== 'Not Started') throw new HttpsError('failed-precondition', 'This trip has already moved past the pickup stage.');
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, {
      tripSubStatus: 'Reached Pickup', tripStage: LEGACY_STAGE_FOR['Reached Pickup'], reachedPickupAt: stamp, updatedAt: stamp,
      reachedPickupOverride: { by: admin.uid, byName: admin.name, reason, at: Timestamp.now() },
    });
    tx.create(ref.collection('events').doc(), { type: 'trip_reached_pickup_override', actorId: admin.uid, actorRole: 'admin', reason, at: stamp });
    auditInTx(tx, {
      action: 'reached_pickup_override', entity: 'booking', entityId: bookingId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId,
      previous: { tripSubStatus: 'Not Started' }, next: { tripSubStatus: 'Reached Pickup' }, reason,
    });
  });
  return { ok: true };
});

// ── Office close ────────────────────────────────────────────────────────────

/** The extra charges the office can add when it closes a trip. They are recorded as named lines in the trip's toll / actuals list, so they are counted once. */
const CLOSE_CHARGES = [['toll', 'Toll'], ['parking', 'Parking / entry'], ['permit', 'State permit / extra bata']] as const;

const r2c = (n: number) => Math.round(n * 100) / 100;

/** What the office sees for a closed (or about to be closed) trip. Read from the saved fields, never from client input. */
export function closeSummaryOf(b: DocumentData, f: Record<string, unknown>) {
  const ff = (f.finalFare ?? b.finalFare ?? null) as { totalKm?: number; quotedKm?: number; includedKm?: number; extraKm?: number; quotedFare?: unknown; finalFare?: number } | null;
  const fb = (f.fareBreakdown ?? b.fareBreakdown ?? null) as { gst?: number; taxableAmount?: number } | null;
  const fare = Number(f.fare ?? b.fare) || 0;
  const tollCharges = Number(f.tollCharges ?? b.tollCharges) || 0;
  const rate = typeof b.pricing?.extraKmRatePaise === 'number' ? b.pricing.extraKmRatePaise / 100 : null;
  const extraKm = ff?.extraKm ?? 0;
  return {
    quotedFare: Number(ff?.quotedFare ?? b.fare) || 0,
    fare, gst: fb && Number.isFinite(fb.gst) ? Number(fb.gst) : null, taxable: fb && Number.isFinite(fb.taxableAmount) ? Number(fb.taxableAmount) : null,
    totalKm: ff?.totalKm ?? (typeof f.totalKm === 'number' ? f.totalKm : null), quotedKm: ff?.quotedKm ?? null, includedKm: ff?.includedKm ?? null,
    extraKm, extraKmRate: rate, extraKmAmount: rate !== null ? r2c(extraKm * rate) : null,
    tollCharges, tolls: ((f.tolls ?? b.tolls ?? []) as TollIn[]).map((t) => ({ name: t.name, amount: t.amount })),
    amountDue: r2c(fare + tollCharges + passThroughTax({ ...b, ...f }).added), fareReview: Boolean(f.fareReview ?? b.fareReview),
  };
}

/**
 * The office closes a trip that is on the road when the driver cannot (a phone that died, no signal). The same server rules as the
 * driver's Trip End decide the fare from the total kilometres; the office adds only actual charges. Needs finance access, a written
 * reason, and is idempotent: a retry with the same requestId changes and posts nothing. `dryRun` returns the figures without saving.
 */
export const officeCloseTrip = onCall({ timeoutSeconds: 60 }, async (request) => {
  const admin = await requirePermission(request.auth, 'operations', 'finance');
  requireAction(admin, 'Bookings', 'edit');
  const bookingId = docId(request.data?.bookingId, 'booking');
  const dryRun = request.data?.dryRun === true;
  const reason = text(request.data?.reason, 300);
  const requestId = text(request.data?.requestId, 100);
  if (!dryRun && reason.length < 5) throw new HttpsError('invalid-argument', 'Give the reason the office is closing this trip (at least 5 characters). It is kept on the trip record.');
  if (!dryRun && !/^[A-Za-z0-9_-]{8,100}$/.test(requestId)) throw new HttpsError('invalid-argument', 'A request id is required so a retry cannot close the trip twice.');
  const totalKm = request.data?.totalKm;
  if (typeof totalKm !== 'number' || !Number.isFinite(totalKm) || totalKm <= 0 || totalKm > MAX_TOTAL_KM) throw new HttpsError('invalid-argument', 'Enter the total kilometres driven for the whole trip.', { code: 'total-km-required' });
  const charges = (request.data?.charges ?? {}) as Record<string, unknown>;
  const lines: TollIn[] = [];
  for (const [key, name] of CLOSE_CHARGES) {
    const v = charges[key];
    if (v == null || v === 0) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) throw new HttpsError('invalid-argument', `Enter ${name.toLowerCase()} as an amount in rupees.`);
    if (v > 0) lines.push({ id: `OFFICE-${key.toUpperCase()}`, name, amount: v, receiptPhotoUrl: '', uploadedAt: new Date().toISOString() });
  }
  const ref = db.doc(`bookings/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  // DVF-02: the driver's toll lines are sorted the same way; the office's own lines (OFFICE-…) are its decision.
  const [preClose, opsClose] = await Promise.all([ref.get(), db.doc('settings/operations').get()]);
  const evidence = await tollEvidenceFor(bookingId, String(preClose.data()?.assignedDriverId ?? ''), preClose.data()?.tolls, opsClose.data());
  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, privatePricing] = await Promise.all([tx.get(ref), loadPrivatePricing(tx, bookingId)]);
    if (!snap.exists) throw new HttpsError('not-found', 'This trip no longer exists.');
    const b = snap.data()!;
    if (b.status === 'Completed') {
      if (!dryRun && b.officeCloseRequestId === requestId) return { duplicate: true, summary: closeSummaryOf(b, {}) };
      throw new HttpsError('failed-precondition', 'This trip is already completed. Nothing was changed.', { code: 'already-completed' });
    }
    if (b.status !== 'Ongoing') throw new HttpsError('failed-precondition', 'Only a trip that is on the road can be closed here. Assigned trips start in the driver app.', { code: 'not-ongoing' });
    const stamp = FieldValue.serverTimestamp();
    const existing = Array.isArray(b.tolls) ? (b.tolls as TollIn[]) : [];
    const fields = buildTripEnd(b, privatePricing, { totalKm, tolls: [...existing, ...lines] }, stamp, null, undefined, evidence);
    const summary = closeSummaryOf(b, fields);
    if (dryRun) return { duplicate: false, summary };
    const label = text(b.bookingId) || bookingId;
    tx.update(ref, {
      ...fields, tripSubStatus: 'Trip Ended', tripStage: LEGACY_STAGE_FOR['Trip Ended'], lastTripRequestId: requestId, officeCloseRequestId: requestId,
      closedByOffice: { by: admin.uid, byName: admin.name, reason, at: Timestamp.now() }, updatedAt: stamp,
    });
    tx.create(ref.collection('events').doc(), { type: 'trip_ended_by_office', actorId: admin.uid, actorRole: 'admin', reason, totalKm, at: stamp });
    auditInTx(tx, {
      action: 'trip_closed_by_office', entity: 'booking', entityId: bookingId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', bookingId,
      previous: { status: b.status, fare: b.fare }, next: { status: 'Completed', fare: fields.fare ?? b.fare, totalKm, tollCharges: fields.tollCharges }, reason,
    });
    const when = formatDateTime12(new Date());
    if (b.assignedVendorId) {
      const v: NotifyInput = {
        recipientType: 'vendor', recipientId: String(b.assignedVendorId), category: 'trips', severity: 'success', sound: 'general',
        title: 'Trip completed', message: `Trip ${label} was closed by the NESAM office. ${when}`, bookingId, bookingCode: label, cta: { label: 'Open booking', page: 'trips', bookingId }, push: true, sentBy: admin.uid,
      };
      pushes.push({ id: notifyInTx(tx, v), input: v });
    }
    if (b.customerId) {
      const c: NotifyInput = {
        recipientType: 'customer', brand: b.brand, recipientId: b.customerId, category: 'trips', severity: 'info', sound: 'general', event: 'trip_completed', push: true, sentBy: admin.uid,
        title: 'Trip completed', message: `Thank you for travelling with NESAM (${label}).`, bookingId, bookingCode: label,
      };
      pushes.push({ id: notifyInTx(tx, c), input: c });
    }
    return { duplicate: false, summary };
  });
  if (dryRun) return { ok: true, dryRun: true, duplicate: false, summary: out.summary };
  await pushAfterCommit(pushes);
  const saved = await db.doc(`bookings/${bookingId}`).get();
  if (!out.duplicate && saved.exists) {
    await sendCustomerMessage(bookingId, saved.data()!, 'trip_completed').catch((err) => console.warn('trip completed message failed', err));
    const shiftId = text(saved.data()!.localShiftId);
    if (shiftId) await refreshShiftSummary(shiftId).catch((err) => console.warn('local duty summary failed', err));
  }
  return { ok: true, dryRun: false, duplicate: out.duplicate, summary: saved.exists ? closeSummaryOf(saved.data()!, {}) : out.summary };
});
