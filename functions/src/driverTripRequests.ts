// A Vendor Driver may request (never directly claim) an Outstation Round Trip from the open
// marketplace; the request goes to its own vendor for approval, and approving it assigns the
// driver and their paired vehicle in the same transaction — vendorAssignDriver's own checks
// (eligibility, documents, schedule overlap) applied again at decision time, since the fleet's
// state may have moved on since the request was filed.
//
// driver_trip_requests/{id}: { bookingId, bookingCode, driverId, driverName, vendorId, vehicleId,
// vehicleNumber, status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled', requestedAt, decidedAt?,
// decidedBy?, reason? } + /events (audit-style trail, mirrors partnerLinks.ts).
import { VENDOR_DRIVER_DUTIES_PATH, dutyTypeBlocker } from './domain/vendorDriverDuties';
import { FLEET_DUTIES_OFF, fleetDutiesOn } from './fleetDuties';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { awaitingFulfilment } from './domain/advanceBooking';
import { DUTY_VISIBILITY_PATH, dutyKindOf, visibilityBlocker } from './domain/dutyVisibility';
import { offerDutyFacts } from './domain/localShift';
import { pickupInstant } from './domain/time';
import { assertDriverCategory, assertDriverEligible, assertScheduleFree, loadHeldDuties, loadScheduleConfig } from './eligibility';
import { assertAudience, assignableVehicle, docId, money } from './marketplace';
import { bookingRulesOf, cutoffBlocker } from './domain/bookingRules';
import { commitmentFields } from './bookingLifecycle';
import { assertDutyWallet, assertPenaltiesAcknowledged } from './partnerOps';
import { vendorDocsComplete } from './domain/vendorDocs';
import { VENDORS_ONLY_FOR_FLEET_DRIVER, driverGroupBlocker, fleetDriverMayTake, offerAudienceOf } from './domain/publishing';
import { notifyInTx, pushAfterCommit, NotifyInput } from './notify';
import { approved, requireAction, requireDuty, requirePermission, text } from './shared';

const label = (b: DocumentData, id: string) => text(b.bookingId) || id;

/** The claim rules every other way of taking a duty applies: the claim cutoff, and a partner released from it before. */
function assertStillTakeable(offer: DocumentData, b: DocumentData, ops: DocumentData | undefined, partners: string[]) {
  const late = cutoffBlocker(b, bookingRulesOf(ops), Date.now(), 'accept');
  const cutoff = offer.cutoffAt?.toMillis?.();
  if (late || (cutoff && Date.now() > cutoff)) throw new HttpsError('failed-precondition', late || 'This offer has closed.', { code: 'expired' });
  if (Array.isArray(offer.excludedPartners) && partners.some((p) => offer.excludedPartners.includes(p))) {
    throw new HttpsError('failed-precondition', 'This trip was released from you and is offered to other partners.', { code: 'taken' });
  }
}

export const requestRoundTripDuty = onCall({ timeoutSeconds: 60 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const bookingId = docId(request.data?.bookingId, 'booking');
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [driverSnap, snap, m, scheduleCfg, ops, officeDuties, visibility] = await Promise.all([
      tx.get(db.doc(`drivers/${uid}`)), tx.get(ref), tx.get(market), loadScheduleConfig(tx), tx.get(db.doc('settings/operations')), tx.get(db.doc(VENDOR_DRIVER_DUTIES_PATH)), tx.get(db.doc(DUTY_VISIBILITY_PATH)),
    ]);
    if (!driverSnap.exists) throw new HttpsError('permission-denied', 'Only an approved driver can request a trip.');
    const driver = driverSnap.data()!;
    const vendorId = text(driver.vendorId);
    if (!vendorId) throw new HttpsError('permission-denied', 'Independent drivers take trips from the marketplace directly.', { code: 'not-fleet' });
    if (!approved(driver.status)) throw new HttpsError('permission-denied', 'Your driver account is not approved yet.');
    if (driver.fleetStatus === 'Suspended') throw new HttpsError('permission-denied', 'Your account is suspended.');
    if (!snap.exists || !m.exists) throw new HttpsError('failed-precondition', 'This trip is no longer available.', { code: 'taken' });
    const b = snap.data()!, offer = m.data()!;
    if (offer.status !== 'Open' || !awaitingFulfilment(b)) throw new HttpsError('failed-precondition', 'This trip is no longer available. Another partner has taken it or it was withdrawn.', { code: 'taken' });
    // The request goes to the driver's vendor, so a Drivers-only duty is closed to it; a Vendors-only one is the vendor's
    // alone, who assigns it without being asked.
    assertAudience(offer, 'vendor');
    if (!fleetDutiesOn((await tx.get(db.doc(`vendors/${vendorId}`))).data())) throw new HttpsError('failed-precondition', FLEET_DUTIES_OFF, { code: 'fleet-duties-off' });
    const switchedOff = dutyTypeBlocker(officeDuties.data(), uid, driver, b);
    if (switchedOff) throw new HttpsError('failed-precondition', switchedOff, { code: 'duty-type-off' });
    const hidden = visibilityBlocker(visibility.data(), 'fleet', dutyKindOf(offerDutyFacts(offer), b, offer.rideNow, offer.publishedAt?.toMillis?.() ?? null, pickupInstant(b)?.getTime() ?? null, Date.now()));
    if (hidden) throw new HttpsError('failed-precondition', hidden, { code: 'duty-type-off' });
    if (!fleetDriverMayTake(offerAudienceOf(offer))) throw new HttpsError('failed-precondition', VENDORS_ONLY_FOR_FLEET_DRIVER.message, { code: VENDORS_ONLY_FOR_FLEET_DRIVER.code });
    assertAudience(offer, 'driver', true);
    if (b.service !== 'Outstation' || b.tripType !== 'Round Trip') throw new HttpsError('failed-precondition', 'Only an Outstation Round Trip can be requested directly; other trips are assigned by your fleet.');
    if (b.fareVerified !== true) throw new HttpsError('failed-precondition', 'This trip is not ready to be taken yet.');
    assertStillTakeable(offer, b, ops.data(), [uid, vendorId]);
    await assertDutyWallet(tx, ops.data(), 'vendor', vendorId, 'fleet');
    const vehicleId = text(driver.assignedVehicleId);
    if (!vehicleId) throw new HttpsError('failed-precondition', 'Your fleet has not paired a vehicle with you yet.', { code: 'no-vehicle' });

    const existing = await tx.get(db.collection('driver_trip_requests').where('bookingId', '==', bookingId).where('status', '==', 'Pending'));
    if (!existing.empty) throw new HttpsError('failed-precondition', 'Another driver has already requested this trip. Wait for your fleet to decide, or pick a different one.', { code: 'taken' });

    const [driverHeld, vehicleHeld] = await Promise.all([loadHeldDuties(tx, 'assignedDriverId', uid), loadHeldDuties(tx, 'assignedVehicleId', vehicleId)]);
    assertDriverEligible(driver, b, scheduleCfg);
    const vehicle = await assignableVehicle(tx, vehicleId, vendorId, uid, b);
    assertDriverCategory(driver, vehicle.data, b, visibility.data());
    assertScheduleFree(driverHeld, 'You', b, bookingId, scheduleCfg);
    assertScheduleFree(vehicleHeld, `Vehicle ${vehicle.number}`, b, bookingId, scheduleCfg);

    const stamp = FieldValue.serverTimestamp();
    const mine = label(b, bookingId);
    const reqRef = db.collection('driver_trip_requests').doc();
    tx.create(reqRef, {
      bookingId, bookingCode: mine, driverId: uid, driverName: text(driver.name), vendorId,
      vehicleId: vehicle.id, vehicleNumber: vehicle.number, status: 'Pending', requestedAt: stamp, updatedAt: stamp,
    });
    tx.create(reqRef.collection('events').doc(), { type: 'requested', actorId: uid, actorRole: 'driver', at: stamp });
    const toVendor: NotifyInput = {
      recipientType: 'vendor', recipientId: vendorId, category: 'approvals', severity: 'info', sound: 'general', event: 'driver_request',
      title: 'Driver requests a round trip', message: `${text(driver.name)} wants to take ${mine} in ${vehicle.number}.`,
      bookingId, bookingCode: mine, cta: { label: 'Review', page: 'driver-trip-requests' }, push: true, sentBy: uid,
    };
    pushes.push({ id: notifyInTx(tx, toVendor), input: toVendor });
    return { requestId: reqRef.id };
  });
  await pushAfterCommit(pushes);
  return { ok: true, requestId: out.requestId };
});

export const decideDriverTripRequest = onCall({ timeoutSeconds: 60 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const requestId = docId(request.data?.requestId, 'request');
  const decision = request.data?.decision === 'reject' ? 'reject' as const : request.data?.decision === 'approve' ? 'approve' as const : null;
  if (!decision) throw new HttpsError('invalid-argument', 'Choose approve or reject.');
  const reason = text(request.data?.reason, 300);
  // The vendor decides; the NESAM office can decide for them (vendor not answering). The same checks apply either way.
  const asVendor = (await db.doc(`vendors/${uid}`).get()).exists;
  let officeName = '';
  if (!asVendor) {
    const admin = await requirePermission(request.auth, 'operations');
    requireAction(admin, 'Bookings', 'edit');
    if (decision === 'approve') requireDuty(admin, 'assign');
    if (reason.length < 5) throw new HttpsError('invalid-argument', 'Give the reason (at least 5 characters). It is kept on the request.');
    officeName = admin.name;
  }
  const role = asVendor ? 'vendor' : 'admin';
  const reqRef = db.doc(`driver_trip_requests/${requestId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const reqSnap = await tx.get(reqRef);
    if (!reqSnap.exists) throw new HttpsError('not-found', 'Request not found.');
    const r = reqSnap.data()!;
    const vendorId = asVendor ? uid : text(r.vendorId);
    const vendorSnap = await tx.get(db.doc(`vendors/${vendorId}`));
    if (!vendorSnap.exists || !approved(vendorSnap.data()!.status)) throw new HttpsError('permission-denied', asVendor ? 'Only an approved vendor can decide this.' : 'This fleet partner’s account is not active.');
    if (asVendor && r.vendorId !== uid) throw new HttpsError('permission-denied', 'This request is not for your fleet.');
    if (r.status !== 'Pending') throw new HttpsError('failed-precondition', `This request was already ${String(r.status).toLowerCase()}.`);
    const bookingId = text(r.bookingId);
    const driverId = text(r.driverId);
    const ref = db.doc(`bookings/${bookingId}`);
    const market = db.doc(`marketplace_trips/${bookingId}`);
    const stamp = FieldValue.serverTimestamp();
    const vendorName = text(vendorSnap.data()!.companyName || vendorSnap.data()!.name);
    const actorName = asVendor ? vendorName : officeName;
    // After an office decision the vendor is told, as it is their driver and their payout.
    const tellVendor = (title: string, message: string) => {
      if (asVendor) return;
      const v: NotifyInput = { recipientType: 'vendor', recipientId: vendorId, category: 'bookings', severity: 'info', sound: 'general', title, message, bookingId, bookingCode: text(r.bookingCode), push: true, sentBy: uid };
      pushes.push({ id: notifyInTx(tx, v), input: v });
    };

    if (decision === 'reject') {
      tx.update(reqRef, { status: 'Rejected', decidedAt: stamp, decidedBy: uid, reason, updatedAt: stamp });
      tx.create(reqRef.collection('events').doc(), { type: 'rejected', actorId: uid, actorRole: role, reason, at: stamp });
      const toDriver: NotifyInput = {
        recipientType: 'driver', recipientId: driverId, category: 'approvals', severity: 'warning', sound: 'general',
        title: 'Round trip request declined', message: reason || `${vendorName} did not approve this request.`,
        bookingId, bookingCode: text(r.bookingCode), push: true, sentBy: uid,
      };
      pushes.push({ id: notifyInTx(tx, toDriver), input: toDriver });
      tellVendor('Round trip request declined', `The NESAM office declined ${text(r.driverName) || 'your driver'}’s round trip request ${text(r.bookingCode)}: ${reason}`);
      return { status: 'Rejected' as const, bookingId: text(r.bookingId) };
    }

    // Approve: re-validate everything vendorAssignDriver validates — the booking may have moved on
    // (taken by another driver, cancelled) since the request was filed, and so may the fleet's own state.
    const [snap, m, driverSnap, verification, driverHeld, vehicleHeld, scheduleCfg, ops] = await Promise.all([
      tx.get(ref), tx.get(market), tx.get(db.doc(`drivers/${driverId}`)), tx.get(db.doc(`vehicle_verifications/${bookingId}`)),
      loadHeldDuties(tx, 'assignedDriverId', driverId), loadHeldDuties(tx, 'assignedVehicleId', text(r.vehicleId)), loadScheduleConfig(tx),
      tx.get(db.doc('settings/operations')),
    ]);
    if (!snap.exists) throw new HttpsError('not-found', 'Booking not found.');
    const b = snap.data()!;
    if (!m.exists || m.data()!.status !== 'Open' || !awaitingFulfilment(b)) {
      tx.update(reqRef, { status: 'Cancelled', decidedAt: stamp, decidedBy: uid, reason: 'Taken by another partner before this was approved.', updatedAt: stamp });
      throw new HttpsError('failed-precondition', 'This trip was taken by another partner before you approved it.', { code: 'taken' });
    }
    // The audience may have changed since the request was filed.
    assertAudience(m.data(), 'vendor');
    const leftOut = driverGroupBlocker(m.data(), true);
    if (leftOut) throw new HttpsError('failed-precondition', leftOut.message, { code: leftOut.code });
    assertStillTakeable(m.data()!, b, ops.data(), [driverId, vendorId]);
    // Rules & Limits → who sees which duty: approving takes the duty for the partner.
    const o = m.data()!;
    const hidden = visibilityBlocker((await tx.get(db.doc(DUTY_VISIBILITY_PATH))).data(), 'partner', dutyKindOf(offerDutyFacts(o), b, o.rideNow, o.publishedAt?.toMillis?.() ?? null, pickupInstant(b)?.getTime() ?? null, Date.now()));
    if (hidden) throw new HttpsError('failed-precondition', hidden, { code: 'duty-type-off' });
    // Approving is the vendor accepting the duty: the same account rules, and the same payout, as taking it themselves.
    if (!vendorDocsComplete(vendorSnap.data()!)) throw new HttpsError('failed-precondition', 'Upload your identity and vehicle documents in the Partner app. Duties unlock once NESAM verifies them.', { code: 'documents-required' });
    await assertPenaltiesAcknowledged(tx, 'vendor', vendorId);
    await assertDutyWallet(tx, ops.data(), 'vendor', vendorId, asVendor ? 'self' : 'office');
    const payout = money(m.data()!.offeredPayout);
    if (!(payout > 0)) throw new HttpsError('failed-precondition', 'This trip has no valid offer.');
    const driver = driverSnap.data();
    if (!driverSnap.exists || !driver || (driver.vendorId || '') !== vendorId) throw new HttpsError('failed-precondition', 'This driver is no longer in your fleet.');
    if (!approved(driver.status)) throw new HttpsError('failed-precondition', `${text(driver.name) || 'This driver'} is not approved by NESAM yet.`);
    if (driver.fleetStatus === 'Suspended') throw new HttpsError('failed-precondition', `${text(driver.name) || 'This driver'} is suspended in your fleet.`);
    assertDriverEligible(driver, b, scheduleCfg);
    const vehicle = await assignableVehicle(tx, text(r.vehicleId), vendorId, driverId, b);
    assertScheduleFree(driverHeld, text(driver.name) || 'This driver', b, bookingId, scheduleCfg);
    assertScheduleFree(vehicleHeld, vehicle.number ? `Vehicle ${vehicle.number}` : 'This vehicle', b, bookingId, scheduleCfg);

    const mine = label(b, bookingId);
    const assignReason = asVendor ? 'Driver-requested round trip, approved' : `Driver-requested round trip, approved by the office: ${reason}`;
    const newDriver = { id: driverId, name: text(driver.name), vehicleId: vehicle.id, vehicleNumber: vehicle.number, vendorId };
    tx.update(ref, {
      status: 'Assigned', tripStage: 'Assigned', tripSubStatus: 'Not Started',
      assignedDriverId: driverId, assignedDriverName: text(driver.name), driver: text(driver.name), driverPhone: text(driver.phone),
      assignedVehicleId: vehicle.id, assignedVehicleNumber: vehicle.number, assignedVendorId: vendorId, assignedVendorName: vendorName,
      fulfilmentRoute: 'driver', assignedAt: stamp,
      // The vendor is the payee (once, when the trip completes) and the responsible partner.
      vendorPayout: payout, driverPayout: FieldValue.delete(), payoutSource: 'offered', confirmedAt: stamp, acceptedAt: stamp, assignedVendorAt: stamp,
      ...commitmentFields(ops.data(), 'vendor', vendorId, vendorName, asVendor ? 'accepted' : 'office', b),
      lastAssignment: { action: 'assign', by: uid, byName: actorName, reason: assignReason, at: stamp },
      assignmentChanges: FieldValue.increment(1), updatedAt: stamp,
    });
    tx.update(market, { status: 'Assigned', assignedDriverId: driverId, assignedDriverName: text(driver.name), assignedVendorId: vendorId, assignedVendorName: vendorName, acceptedAt: stamp, updatedAt: stamp });
    if (verification.exists && verification.data()!.driverId !== driverId) tx.update(verification.ref, { status: 'Superseded', supersededAt: stamp });
    tx.create(ref.collection('assignments').doc(), { action: 'assign', oldDriver: null, newDriver, changedBy: uid, changedByName: actorName, reason: assignReason, at: stamp });
    tx.create(ref.collection('events').doc(), { type: 'driver_assigned', actorId: uid, actorRole: role, driverId, at: stamp });
    auditInTx(tx, { action: 'driver_assigned', entity: 'booking', entityId: bookingId, performedBy: uid, performedByName: actorName, role, bookingId, previous: null, next: newDriver, reason: assignReason });
    tx.update(reqRef, { status: 'Approved', decidedAt: stamp, decidedBy: uid, updatedAt: stamp });
    tx.create(reqRef.collection('events').doc(), { type: 'approved', actorId: uid, actorRole: role, at: stamp });
    tellVendor('Round trip request approved', `The NESAM office approved ${mine} for ${text(driver.name)} (${vehicle.number}): ${reason}`);

    const toDriver: NotifyInput = {
      recipientType: 'driver', recipientId: driverId, category: 'bookings', severity: 'success', sound: 'new_booking', event: 'new_duty',
      title: 'Round trip request approved', message: `${mine} is yours — ${vehicle.number}. Take the vehicle photos before you head to the pickup.`,
      bookingId, bookingCode: mine, cta: { label: 'Open trip', page: 'trip', bookingId }, push: true, sentBy: uid,
    };
    pushes.push({ id: notifyInTx(tx, toDriver), input: toDriver });
    return { status: 'Approved' as const, bookingId, driverId, driverName: text(driver.name) };
  });
  await pushAfterCommit(pushes);
  // The booking id lets the HTTP API settle the booking straight after the decision.
  return { ok: true, status: out.status, bookingId: out.bookingId };
});
