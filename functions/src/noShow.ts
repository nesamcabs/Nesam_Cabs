// A Local (Pickup & Drop) ride also uses driverCustomerNoShow ("Cancel ride"): 5 minutes after arrival, with the Local
// no-show charge. Rental has neither. The two pickup buttons, for every other service (Admin → Rules & penalties):
//   Driver app    "Customer not here"   after "Reached pickup" and the configured wait: closes the trip as the customer's
//                                       no-show and records the charge for the booked vehicle category.
//   Customer app  "Driver is not here"  from the pickup time: tells the office and the partner, and stops the trip being
//                                       closed against the customer until the office has checked.
// Time is the server's own. The driver's position is recorded with its distance from the pickup, for the office to read; it
// does not block anything.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { maxRefund, summarizePayments, tripSubStatusOf } from './domain/bookingFlow';
import { bookingRulesOf, customerNoShowChargeOf, customerWaitEndsMs, driverMissingReported, isLocalRide, localChargeOf, pickupButtonsApply, pickupMsOf } from './domain/bookingRules';
import { formatDateTime12 } from './domain/time';
import { distanceKm } from './domain/verification';
import { txnsRef } from './bookingPayments';
import { notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { assertDeviceTrusted } from './security';
import { sendCustomerMessage } from './customerComms';
import { reconcileBooking } from './reconcile';
import { endPriorityDispatch } from './priorityDispatch';
import { inIndia, text } from './shared';
import { creditNoShowShare } from './partnerMoneyRules';

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const bookingIdOf = (v: unknown): string => {
  if (typeof v !== 'string' || !ID.test(v)) throw new HttpsError('invalid-argument', 'Invalid booking.');
  return v;
};
const failed = (m: string, details?: unknown) => new HttpsError('failed-precondition', m, details);
const codeOf = (b: DocumentData, id: string) => text(b.bookingId, 60) || id;
const money = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

type Pushes = { id: string; input: NotifyInput }[];

/** The driver's position as sent, and how far it is from the pickup. Null when the app had no usable fix. */
export function pickupFix(b: DocumentData, raw: unknown): { lat: number; lng: number; accuracy: number; distanceKm: number | null } | null {
  const v = raw as { lat?: unknown; lng?: unknown; accuracy?: unknown } | null | undefined;
  const lat = Number(v?.lat), lng = Number(v?.lng);
  if (!v || !Number.isFinite(lat) || !Number.isFinite(lng) || !inIndia(lat, lng)) return null;
  const accuracy = Number.isFinite(Number(v.accuracy)) ? Math.round(Number(v.accuracy)) : 0;
  const pLat = Number(b.pickupLat ?? b.pickupLatitude), pLng = Number(b.pickupLng ?? b.pickupLongitude);
  const km = Number.isFinite(pLat) && Number.isFinite(pLng) && (pLat || pLng) ? Math.round(distanceKm({ lat, lng }, { lat: pLat, lng: pLng }) * 100) / 100 : null;
  return { lat, lng, accuracy, distanceKm: km };
}

export const driverCustomerNoShow = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to continue.');
  const input = request.data ?? {};
  const bookingId = bookingIdOf(input.bookingId);
  const platform = text(input.platform, 12) || 'android';
  await assertDeviceTrusted(uid, platform, request.rawRequest);

  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: Pushes = [];
  const result = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, m, all, ops] = await Promise.all([tx.get(ref), tx.get(market), tx.get(txnsRef(bookingId)), tx.get(db.doc('settings/operations'))]);
    const b = snap.data();
    if (!snap.exists || !b) throw new HttpsError('not-found', 'This trip no longer exists.');
    if (b.assignedDriverId !== uid) throw new HttpsError('permission-denied', 'This trip is not assigned to you.');
    // A repeated tap after it closed changes nothing.
    if (b.status === 'Cancelled' && b.cancellation?.outcome === 'Customer No-Show') return { ok: true, duplicate: true, charge: money(b.cancellation.charge), booking: null };
    if (!['Assigned', 'Confirmed', 'Ongoing'].includes(b.status)) throw failed('This trip can no longer be closed.');
    const local = isLocalRide(b);
    if (!local && !pickupButtonsApply(b)) throw failed('Rental trips are not closed from the app.');
    if (tripSubStatusOf(b) !== 'Reached Pickup') throw failed('Mark that you have reached the pickup first.');
    if (b.boardingVerifiedAt) throw failed("The customer's boarding OTP is verified, so the customer is with you.");
    if (driverMissingReported(b)) throw failed('The customer says you are not at the pickup. The NESAM office will call you and decide.', { code: 'driver-reported-missing' });
    const rules = bookingRulesOf(ops.data());
    const ends = customerWaitEndsMs(b, rules);
    if (ends === null) throw failed('Ask the NESAM office to close this trip.', { code: 'wait-not-configured' });
    const nowMs = Date.now();
    if (nowMs < ends) throw failed(`Wait for the customer until ${formatDateTime12(new Date(ends))}.`, { code: 'too-early', endsAtMs: ends });

    const charge = local ? localChargeOf(rules.localCancellation, 'noShow', b.vehicleCategoryId) : customerNoShowChargeOf(b, rules);
    const paid = summarizePayments(money(b.fare), all.docs.map((d) => ({ amount: d.data().amount, method: d.data().method, status: d.data().status, kind: d.data().kind, collectorType: d.data().collectorType }))).totalPaid;
    const refundable = maxRefund(paid, charge);
    const fix = pickupFix(b, input.location);
    const stamp = FieldValue.serverTimestamp();
    const label = codeOf(b, bookingId);
    const driverName = text(b.assignedDriverName ?? b.driverName, 80) || 'Driver';
    const reason = 'Customer No-Show: the driver reached the pickup and waited the configured time.';
    tx.update(ref, {
      status: 'Cancelled', cancelledAt: stamp, cancelReason: 'Customer did not board within the waiting time.', cancelledBy: 'driver', cancellationFee: charge, needsAttention: FieldValue.delete(),
      cancellation: { cancelledBy: { type: 'driver', id: uid, name: driverName }, reason, outcome: 'Customer No-Show', fault: 'customer', charge, at: stamp, amountPaid: paid },
      customerNoShow: { driverId: uid, at: Timestamp.fromMillis(nowMs), location: fix, calledCustomer: input.calledCustomer === true, charge, vehicleCategoryId: text(b.vehicleCategoryId, 128) },
      refund: refundable > 0
        ? { status: 'Pending', eligible: true, amount: refundable, method: '', reference: '', requestedAt: stamp, note: 'Customer no-show: review before refunding.', history: [] }
        : { status: 'Not Applicable', eligible: false, amount: 0, method: '', reference: '', history: [] },
      updatedAt: stamp,
    });
    if (m.exists) tx.update(market, { status: 'Closed', closedReason: 'customer_no_show', closedAt: stamp, updatedAt: stamp });
    tx.create(ref.collection('events').doc(), { type: 'customer_no_show', actorId: uid, actorRole: 'driver', location: fix, charge, at: stamp });
    auditInTx(tx, { action: 'booking_customer_no_show', entity: 'booking', entityId: bookingId, performedBy: uid, performedByName: driverName, role: 'driver', bookingId, previous: { status: b.status }, next: { status: 'Cancelled', fault: 'customer', charge, paid, refund: refundable, distanceKm: fix?.distanceKm ?? null } });

    const far = fix?.distanceKm !== null && fix?.distanceKm !== undefined ? ` Driver was ${fix.distanceKm} km from the pickup.` : ' Driver location not received.';
    const notes: NotifyInput[] = [
      { recipientType: 'driver', recipientId: uid, category: 'trips', severity: 'info', sound: 'general', event: 'cancelled', title: 'Closed as customer no-show', message: `Booking ${label} was closed. No penalty applies to you.`, bookingId, bookingCode: label, push: true },
      { recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'warning', sound: 'general', push: true, title: `Customer no-show · ${label}`, message: `Closed by ${driverName}.${far}${charge > 0 ? ` Charge ${inr(charge)}.` : ' No charge.'}${refundable > 0 ? ` Refund to review: ${inr(refundable)}.` : ''}`, bookingId, bookingCode: label, cta: { label: 'Open booking', page: 'booking-detail', bookingId } },
    ];
    if (b.assignedVendorId) notes.push({ recipientType: 'vendor', recipientId: String(b.assignedVendorId), category: 'trips', severity: 'info', sound: 'general', event: 'cancelled', title: 'Closed as customer no-show', message: `Booking ${label} was closed: the customer did not board. No penalty applies to you.`, bookingId, bookingCode: label, push: true });
    if (b.customerId) notes.push({ recipientType: 'customer', brand: b.brand, recipientId: b.customerId, category: 'bookings', severity: 'warning', sound: 'general', event: 'cancelled', title: 'Booking cancelled', message: `Booking ${label} was cancelled: the driver waited at the pickup and could not find you.${charge > 0 ? ` A no-show charge of ${inr(charge)} applies.` : ''}`, bookingId, bookingCode: label, push: true });
    for (const n of notes) pushes.push({ id: notifyInTx(tx, n), input: n });
    return { ok: true, duplicate: false, charge, booking: b };
  });
  await pushAfterCommit(pushes);
  if (result.booking) {
    await endPriorityDispatch(bookingId, {}).catch((err) => console.warn('priority close failed', err));
    await sendCustomerMessage(bookingId, result.booking, 'booking_cancelled', { reason: 'Customer did not board within the waiting time.' }).catch((err) => console.warn('customer message failed', err));
    await reconcileBooking(bookingId).catch((err) => console.warn('no-show reconcile failed', err));
    await creditNoShowShare(bookingId).catch((err) => console.warn('no-show share failed', err));
  }
  return { ok: true, duplicate: result.duplicate, charge: result.charge };
});

export const reportDriverMissing = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to continue.');
  const bookingId = bookingIdOf(request.data?.bookingId);
  const ref = db.doc(`bookings/${bookingId}`);
  const pushes: Pushes = [];
  const result = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const snap = await tx.get(ref);
    const b = snap.data();
    if (!snap.exists || !b || b.customerId !== uid) throw new HttpsError('not-found', 'Booking not found.');
    if (driverMissingReported(b)) return { ok: true, already: true };
    if (!['Assigned', 'Confirmed'].includes(b.status) || !b.assignedDriverId) throw failed('You can report this only while a driver is assigned and the trip has not started.');
    if (!pickupButtonsApply(b)) throw failed('For a Local or Rental ride, call the driver or support.');
    const step = tripSubStatusOf(b);
    if (step === 'Trip Started' || step === 'Trip Ended' || b.boardingVerifiedAt) throw failed('This trip has already begun.');
    const pickup = pickupMsOf(b);
    if (pickup !== null && Date.now() < pickup) throw failed(`You can report this from the pickup time, ${formatDateTime12(new Date(pickup))}.`, { code: 'too-early' });
    const stamp = FieldValue.serverTimestamp();
    const label = codeOf(b, bookingId);
    tx.update(ref, {
      driverMissingReport: { status: 'Open', driverId: b.assignedDriverId, at: Timestamp.now(), stage: step },
      needsAttention: { reason: 'driver_missing_report', since: Timestamp.now() },
      updatedAt: stamp,
    });
    tx.create(ref.collection('events').doc(), { type: 'driver_missing_report', actorId: uid, actorRole: 'customer', at: stamp });
    auditInTx(tx, { action: 'driver_missing_reported', entity: 'booking', entityId: bookingId, performedBy: uid, performedByName: text(b.customer, 80), role: 'customer', bookingId, next: { driverId: b.assignedDriverId, stage: step } });
    const notes: NotifyInput[] = [
      { recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'critical', sound: 'general', push: true, title: `Driver not at pickup · ${label}`, message: `The customer says the driver is not there${step === 'Reached Pickup' ? ', but the driver marked Reached pickup' : ''}. Call both now.`, bookingId, bookingCode: label, cta: { label: 'Open booking', page: 'booking-detail', bookingId } },
      { recipientType: 'driver', recipientId: String(b.assignedDriverId), category: 'trips', severity: 'critical', sound: 'general', push: true, title: 'Customer cannot find you', message: `Booking ${label}: go to the pickup point and call the customer now.`, bookingId, bookingCode: label },
    ];
    if (b.assignedVendorId) notes.push({ recipientType: 'vendor', recipientId: String(b.assignedVendorId), category: 'trips', severity: 'critical', sound: 'general', push: true, title: 'Customer cannot find your driver', message: `Booking ${label}: check with your driver now.`, bookingId, bookingCode: label });
    for (const n of notes) pushes.push({ id: notifyInTx(tx, n), input: n });
    return { ok: true, already: false };
  });
  await pushAfterCommit(pushes);
  return result;
});
