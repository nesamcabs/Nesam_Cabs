// Marketplace participation, all server-side:
//   claimMarketplaceDuty    accept the current offer (posting mode "accept_offer", or a bidding duty at its current payout)
//   submitMarketplaceBid    counter-offer for Admin review (posting mode "bid_review")
//   withdrawMarketplaceBid  withdraw a pending bid
//   runOfferEscalation      hourly offer step-ups, driven by the publication timestamp
//
// Firestore rules deny every client write that would assign a duty, so the same eligibility
// (account approval, vendor ownership, vehicle class and seats, documents valid through the
// trip, driver/vehicle schedule, single winner) is applied to every claimant.
import { VENDOR_DRIVER_DUTIES_PATH, dutyTypeBlocker } from './domain/vendorDriverDuties';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { assertNotPaused } from './maintenance';
import { DocumentData, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { awaitingFulfilment } from './domain/advanceBooking';
import { classAllows, dutyClassOf, vehicleClassOf } from './domain/eligibility';
import { formatDateTime12, pickupInstant } from './domain/time';
import { sendCustomerMessage } from './customerComms';
import { assertDriverCategory, assertDriverEligible, assertScheduleFree, bookingDutyClass, loadHeldDuties, loadScheduleConfig } from './eligibility';
import { fuelRuleBlocker, fuelRuleOf } from './domain/fuelRule';
import { assertAudience, assignableVehicle, docId, money } from './marketplace';
import { offerAudienceOf } from './domain/publishing';
import { releaseBlocker, releaseConfigOf } from './release';
import { notify, notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { approved, text } from './shared';
import { assertAgentCashCover } from './agentMoney';
import { assertPayLimitInTx, payNotice, planPayToConfirmInTx } from './dutyPayments';
import { cashShareOf, payToConfirmApplies, payToConfirmOf } from './domain/payToConfirm';
import { assertDutyWallet, assertPenaltiesAcknowledged, assignByFor } from './partnerOps';
import { assertDepositPriority } from './partnerMoneyRules';
import { scheduledOffer } from './domain/offerSchedule';
import { runBidAllot } from './bidAllot';
import { bookingRulesOf, cutoffBlocker } from './domain/bookingRules';
import { commitmentFields } from './bookingLifecycle';
import { vendorDocsComplete } from './domain/vendorDocs';
import { DISPATCHING, afterPriorityClaim, priorityClaimGate, priorityClaimWrites } from './priorityDispatch';
import { IMMEDIATE_IS_FOR_DRIVERS, immediateLocalModeOf, offerDutyFacts } from './domain/localShift';
import { DUTY_VISIBILITY_PATH, dutyKindOf, panelOfDriver, visibilityBlocker } from './domain/dutyVisibility';
import { localDutyForAccept, refreshShiftSummary } from './localShifts';
import { openVendorAssignment } from './vendorReliability';
import { FLEET_BIDDING_OFF, fleetBiddingAllowed } from './fleetBidding';
import { FLEET_DUTIES_OFF, fleetDutiesOn } from './fleetDuties';

export const POSTING_MODES = ['accept_offer', 'bid_review'] as const;
export type PostingMode = (typeof POSTING_MODES)[number];
const label = (b: DocumentData, id: string) => text(b.bookingId) || id;

type Caller = { kind: 'driver'; uid: string; data: DocumentData } | { kind: 'vendor'; uid: string; data: DocumentData };

async function partyOf(uid: string | undefined): Promise<Caller> {
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const [d, v] = await Promise.all([db.doc(`drivers/${uid}`).get(), db.doc(`vendors/${uid}`).get()]);
  if (v.exists && approved(v.data()!.status)) {
    if (!vendorDocsComplete(v.data()!)) {
      throw new HttpsError('failed-precondition', 'Upload your identity and vehicle documents in the Partner app. Duties unlock once NESAM verifies them.', { code: 'documents-required' });
    }
    return { kind: 'vendor', uid, data: v.data()! };
  }
  if (d.exists) {
    const p = d.data()!;
    // A vendor (fleet) driver may accept any duty but a Vendors-only one (claimMarketplaceDuty); their vendor is the payee.
    if (!approved(p.status)) throw new HttpsError('permission-denied', 'Your driver account is not approved yet.');
    if (p.fleetStatus === 'Suspended') throw new HttpsError('permission-denied', 'Your account is suspended.');
    return { kind: 'driver', uid, data: p };
  }
  throw new HttpsError('permission-denied', 'Only approved owner-drivers and vendors can take part in the marketplace.');
}


/** A driver's attached, approved vehicle must be eligible for the duty (class + seats + documents); a vendor driver's belongs to their vendor. */
async function driverVehicle(tx: FirebaseFirestore.Transaction, uid: string, driver: DocumentData, booking: DocumentData) {
  const vehicleId = text(driver.assignedVehicleId);
  if (!vehicleId) throw new HttpsError('failed-precondition', 'Attach an approved vehicle to your profile before taking duties.', { code: 'no-vehicle' });
  return assignableVehicle(tx, vehicleId, text(driver.vendorId), uid, booking);
}

export const claimMarketplaceDuty = onCall({ timeoutSeconds: 60 }, async (request) => {
  if (request.auth?.uid) await assertNotPaused('claimMarketplaceDuty', request.auth.uid);
  const party = await partyOf(request.auth?.uid);
  const bookingId = docId(request.data?.bookingId, 'booking');
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  const fleetVendorId = party.kind === 'driver' ? text(party.data.vendorId) : '';
  // The Local Duty an immediate order joined, so its totals are refreshed after the commit.
  let dutyShiftId = '';

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    dutyShiftId = '';
    const [snap, m, settings, bids, officeDuties, visibility] = await Promise.all([tx.get(ref), tx.get(market), tx.get(db.doc('settings/operations')), tx.get(market.collection('bids')), tx.get(db.doc(VENDOR_DRIVER_DUTIES_PATH)), tx.get(db.doc(DUTY_VISIBILITY_PATH))]);
    if (!snap.exists || !m.exists) throw new HttpsError('failed-precondition', 'This trip is no longer available.', { code: 'taken' });
    const b = snap.data()!, offer = m.data()!;
    // The same partner asking again (a retry, a double tap, a refreshed app) gets the same answer: the duty is theirs.
    const alreadyMine = party.kind === 'driver'
      ? b.assignedDriverId === party.uid && offer.assignedDriverId === party.uid && ['Assigned', 'Ongoing'].includes(String(b.status))
      : offerAudienceOf(offer) !== 'drivers' && b.assignedVendorId === party.uid && offer.assignedVendorId === party.uid && ['Confirmed', 'Assigned', 'Ongoing'].includes(String(b.status));
    if (alreadyMine) return { booking: b, payout: money(party.kind === 'driver' && !fleetVendorId ? b.driverPayout : b.vendorPayout), kind: party.kind, when: pickupInstant(b), already: true, priorityCycle: 0 };
    const priority = offer.status === DISPATCHING;
    if (!['Open', 'Bidding', DISPATCHING].includes(String(offer.status)) || !awaitingFulfilment(b)) {
      throw new HttpsError('failed-precondition', priority || offer.priority ? 'Duty already taken.' : 'This trip is no longer available. Another partner has taken it or it was withdrawn.', { code: 'taken' });
    }
    // A duty published to one audience is never given to the other, whatever app or old notification asks. A vendor (fleet)
    // driver accepts on the drivers' side, so a Drivers-only or All-partners duty is open to them and a Vendors-only one is not.
    assertAudience(offer, party.kind, !!fleetVendorId);
    // The office may have switched this duty type off for the vendor driver.
    const switchedOff = party.kind === 'driver' ? dutyTypeBlocker(officeDuties.data(), party.uid, party.data, b) : '';
    if (switchedOff) throw new HttpsError('failed-precondition', switchedOff, { code: 'duty-type-off' });
    // Rules & Limits → who sees which duty. Unless the office switches it on, immediate Local / Rental work is taken by
    // drivers on duty only, never from the vendor's Open Duties.
    const kind = dutyKindOf(offerDutyFacts(offer), b, offer.rideNow, (offer.publishedAt as Timestamp | undefined)?.toMillis?.() ?? null, pickupInstant(b)?.getTime() ?? null, Date.now());
    const hidden = visibilityBlocker(visibility.data(), party.kind === 'vendor' ? 'partner' : panelOfDriver(party.data), kind);
    if (hidden) {
      const immediate = party.kind === 'vendor' && (kind === 'local_now' || kind === 'rental_now');
      throw new HttpsError('failed-precondition', immediate ? IMMEDIATE_IS_FOR_DRIVERS : hidden, { code: immediate ? 'drivers-only-now' : 'duty-type-off' });
    }
    if (b.fareVerified !== true) throw new HttpsError('failed-precondition', 'This trip is not ready to be taken yet.');
    // Driver Priority Dispatch: the stage, the first group, a decline and being online are checked by the server clock.
    const gate = priority ? await priorityClaimGate(tx, bookingId, party.uid, party.kind, party.data, b, Date.now()) : null;
    await assertPenaltiesAcknowledged(tx, party.kind, party.uid);
    // On a duty open to vendors too, a vendor with an unread penalty notice cannot take it through its driver either.
    if (fleetVendorId && offerAudienceOf(offer) === 'all') await assertPenaltiesAcknowledged(tx, 'vendor', fleetVendorId, 'fleet');
    // A cash duty the wallet does not cover may still be taken and paid for after (Updates → Pay to Confirm). Not an
    // immediate ride, which starts now, and only from an app that can show the payment.
    const holder = fleetVendorId ? 'vendor' : party.kind;
    const holderId = fleetVendorId || party.uid;
    const holderName = fleetVendorId ? text((await tx.get(db.doc(`vendors/${fleetVendorId}`))).data()?.companyName) : text(party.data.companyName || party.data.name);
    const rideNow = party.kind === 'driver' && !!immediateLocalModeOf(offerDutyFacts(offer), offer.rideNow, (offer.publishedAt as Timestamp | undefined)?.toMillis?.() ?? null, pickupInstant(b)?.getTime() ?? null, Date.now());
    const pay = await planPayToConfirmInTx(tx, { bookingId, booking: b, payout: money(offer.offeredPayout), party: holder, partyId: holderId, partyName: holderName, supported: request.data?.payToConfirm === true, immediate: rideNow });
    await assertDutyWallet(tx, settings.data(), holder, holderId, fleetVendorId ? 'fleet' : 'self', !!pay);
    // Priority Dispatch chooses its own order.
    if (!priority) await assertDepositPriority(tx, holder, holderId, (offer.publishedAt as Timestamp | undefined)?.toMillis?.() ?? 0, Date.now(), fleetVendorId ? 'fleet' : 'self');
    const mode = POSTING_MODES.includes(offer.mode) ? (offer.mode as PostingMode) : null;
    // A bidding duty can also be taken outright at its current payout (the same as a bid equal to it); the lowest amount a
    // vendor will accept is still entered as a bid.
    // Legacy posts carried both paths; an owner-driver could only ever accept an Open offer.
    if (!mode && party.kind === 'driver' && offer.status !== 'Open') throw new HttpsError('failed-precondition', 'This trip is no longer available.', { code: 'taken' });
    const at = pickupInstant(b);
    // Open until the claim cutoff (pickup + grace, frozen at publication); refused at or after it even if the cancel job has not run.
    const late = cutoffBlocker(b, bookingRulesOf(settings.data()), Date.now(), 'accept');
    if (late) throw new HttpsError('failed-precondition', late, { code: 'expired' });
    // A partner whose commitment on this duty failed cannot take it again after it was republished.
    if (Array.isArray(offer.excludedPartners) && offer.excludedPartners.includes(party.uid)) throw new HttpsError('failed-precondition', 'This trip was released from you and is offered to other partners.', { code: 'taken' });
    const cutoff = (offer.cutoffAt as Timestamp | undefined)?.toMillis?.();
    if (cutoff && Date.now() > cutoff) throw new HttpsError('failed-precondition', 'This offer has closed.', { code: 'expired' });
    const publishedMs = (offer.publishedAt as Timestamp | undefined)?.toMillis?.() ?? 0;
    const rating = typeof party.data.rating === 'number' ? party.data.rating : null;
    // Release waves (rating-based) apply to ordinary posts; a priority duty has its own first group.
    // A Vendors-only duty has no owner-driver wave to wait for.
    const wave = gate || offerAudienceOf(offer) === 'vendors' ? '' : releaseBlocker(releaseConfigOf(settings.data()), party.kind, rating, publishedMs, Date.now());
    if (wave) throw new HttpsError('failed-precondition', wave, { code: 'not-released' });
    const payout = money(offer.offeredPayout);
    if (!(payout > 0)) throw new HttpsError('failed-precondition', 'This trip has no valid offer.');
    if (!pay) await assertAgentCashCover(tx, b, payout, fleetVendorId ? 'vendor' : party.kind, fleetVendorId || party.uid, fleetVendorId ? 'fleet' : 'self');
    const stamp = FieldValue.serverTimestamp();
    const cfg = await loadScheduleConfig(tx);
    const partnerName = text(party.data.companyName || party.data.name);
    const mine = label(b, bookingId);

    // Who answers for the duty (penalties follow it): an owner driver, or a vendor driver's vendor.
    let responsibleName = '';
    if (party.kind === 'driver') {
      // A vendor driver's vendor must be approved with verified documents (as for local duty orders taken for a fleet).
      let vendorName = '';
      if (fleetVendorId) {
        const fleet = (await tx.get(db.doc(`vendors/${fleetVendorId}`))).data();
        if (!fleet || !approved(fleet.status)) throw new HttpsError('failed-precondition', 'Your fleet partner account is not active.', { code: 'vendor-inactive' });
        if (!vendorDocsComplete(fleet)) throw new HttpsError('failed-precondition', 'Your fleet partner’s documents are not verified yet, so NESAM duties cannot be taken.', { code: 'documents-required' });
        if (!fleetDutiesOn(fleet)) throw new HttpsError('failed-precondition', FLEET_DUTIES_OFF, { code: 'fleet-duties-off' });
        vendorName = text(fleet.companyName || fleet.name);
      }
      responsibleName = fleetVendorId ? vendorName : text(party.data.name);
      const classes: string[] = Array.isArray(offer.eligibleVehicleClasses) ? offer.eligibleVehicleClasses : [];
      // An immediate Local / Rental duty (it rings): only for a driver who is online on a running Local Duty that serves it,
      // exactly as when it is taken from the Local Duty screen, which the order then joins.
      const nowMs = Date.now();
      const localNow = immediateLocalModeOf(offerDutyFacts(offer), offer.rideNow, publishedMs || null, at ? at.getTime() : null, nowMs);
      const duty = localNow ? await localDutyForAccept(tx, { id: party.uid, presenceStatus: party.data.presenceStatus }, b, bookingId, { mode: localNow, classes }, nowMs) : null;
      assertDriverEligible(party.data, b, cfg);
      const vehicle = duty ? await assignableVehicle(tx, duty.vehicleId, fleetVendorId, party.uid, b) : await driverVehicle(tx, party.uid, party.data, b);
      const vClass = vehicleClassOf({ vehicleClass: vehicle.data.vehicleClass, category: vehicle.data.category, make: vehicle.data.make, model: vehicle.data.model, name: vehicle.data.name, seatingCapacity: vehicle.data.seatingCapacity });
      if (classes.length && vClass && !classes.includes(vClass)) throw new HttpsError('failed-precondition', 'Your vehicle category cannot serve this duty.', { code: 'vehicle-not-eligible' });
      assertDriverCategory(party.data, vehicle.data, b, visibility.data());
      const [driverHeld, vehicleHeld] = await Promise.all([loadHeldDuties(tx, 'assignedDriverId', party.uid), loadHeldDuties(tx, 'assignedVehicleId', vehicle.id)]);
      assertScheduleFree(duty ? duty.outside(driverHeld) : driverHeld, 'You', b, bookingId, cfg);
      assertScheduleFree(duty ? duty.outside(vehicleHeld) : vehicleHeld, `Vehicle ${vehicle.number}`, b, bookingId, cfg);
      tx.update(ref, {
        status: 'Assigned', tripStage: 'Assigned', tripSubStatus: 'Not Started',
        assignedDriverId: party.uid, assignedDriverName: text(party.data.name), driver: text(party.data.name), driverPhone: text(party.data.phone),
        assignedVehicleId: vehicle.id, assignedVehicleNumber: vehicle.number, payoutSource: 'offered', fulfilmentRoute: 'marketplace',
        // A vendor driver's trip is the vendor's revenue (as an office assignment records it): paid to the vendor, once.
        ...(fleetVendorId
          ? { assignedVendorId: fleetVendorId, assignedVendorName: vendorName, vendorPayout: payout, confirmedAt: stamp, assignedVendorAt: stamp }
          : { driverPayout: payout }),
        acceptedAt: stamp, assignedAt: stamp, assignmentChanges: FieldValue.increment(1), updatedAt: stamp,
        // The confirmed acceptance is the commitment: the no-show wait and penalty in force now are kept for this duty.
        ...commitmentFields(settings.data(), fleetVendorId ? 'vendor' : 'driver', fleetVendorId || party.uid, responsibleName, 'accepted', b),
        ...(duty ? { ...duty.bookingFields, driverResponse: { driverId: party.uid, viewedAt: stamp, acknowledgedAt: stamp } } : {}),
      });
      tx.update(market, { status: 'Assigned', assignedDriverId: party.uid, assignedDriverName: text(party.data.name), ...(fleetVendorId ? { assignedVendorId: fleetVendorId, assignedVendorName: vendorName } : {}), acceptedAt: stamp, updatedAt: stamp });
      if (duty) {
        // The duty's photo check covers the order.
        tx.set(db.doc(`vehicle_verifications/${bookingId}`), duty.verification);
        tx.update(duty.shiftRef, { lastOrderAt: stamp, orderIds: FieldValue.arrayUnion(bookingId), ...duty.spent, updatedAt: stamp });
        dutyShiftId = duty.shiftId;
      }
    } else {
      // Driver + vehicle must be confirmed by this time (Partner app "Assign by").
      const assignBy = assignByFor(Date.now(), at ? at.getTime() : null, settings.data(), b);
      tx.update(ref, {
        status: 'Confirmed', assignedVendorId: party.uid, assignedVendorName: partnerName, vendorPayout: payout, payoutSource: 'offered', fulfilmentRoute: 'marketplace',
        confirmedAt: stamp, acceptedAt: stamp, assignedVendorAt: stamp, assignmentChanges: FieldValue.increment(1), updatedAt: stamp,
        // Missing it can lead to an office penalty, and counts as late in Vendor Reliability.
        assignBy: Timestamp.fromMillis(assignBy),
        ...openVendorAssignment(party.uid, assignBy, 'accept'),
        ...commitmentFields(settings.data(), 'vendor', party.uid, partnerName, 'accepted', b),
      });
      tx.update(market, { status: 'Assigned', assignedVendorId: party.uid, assignedVendorName: partnerName, acceptedAt: stamp, updatedAt: stamp });
    }
    if (gate) {
      priorityClaimWrites(tx, gate, bookingId, party.uid, party.kind === 'driver' ? text(party.data.name) : partnerName, Date.now(), party.kind);
      tx.update(ref, { 'priorityDispatch.state': 'assigned', 'priorityDispatch.acceptedStage': gate.stage });
    }
    if (pay) {
      tx.update(ref, pay.fields);
      if (pay.pending) {
        const toPay = payNotice(pay, holder, holderId, bookingId, mine);
        pushes.push({ id: notifyInTx(tx, toPay), input: toPay });
      }
    }
    // Bids on a duty that has just been taken can never win.
    for (const bid of bids.docs) if (bid.data().status === 'Pending Review') tx.update(bid.ref, { status: 'Rejected', reviewedAt: stamp });
    tx.create(ref.collection('events').doc(), { type: 'marketplace_accepted', actorId: party.uid, actorRole: party.kind, payout, at: stamp });
    auditInTx(tx, { action: 'marketplace_claimed', entity: 'booking', entityId: bookingId, performedBy: party.uid, performedByName: partnerName || text(party.data.name), role: party.kind, bookingId, next: { payout, partner: party.kind } });
    const admin: NotifyInput = {
      recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'info', sound: 'general', title: 'Marketplace duty taken',
      message: `${mine} accepted by ${partnerName || text(party.data.name)} (${party.kind}) at ${inr(payout)}.`, bookingId, bookingCode: mine,
      cta: { label: 'Open booking', page: 'booking-detail', bookingId }, push: false,
    };
    pushes.push({ id: notifyInTx(tx, admin), input: admin });
    return { booking: { ...b, ...(party.kind === 'driver' ? { assignedDriverName: text(party.data.name) } : { assignedVendorName: partnerName }) }, payout, kind: party.kind, when: at, already: false, priorityCycle: gate?.cycle ?? 0, payToConfirm: pay?.pending ? { amount: pay.amount, payByMs: pay.payByMs } : null };
  });
  if (out.already) return { ok: true, payout: out.payout, kind: out.kind, already: true };
  await pushAfterCommit(pushes);
  // The other partners' offers now read "Duty already taken".
  if (out.priorityCycle) await afterPriorityClaim(bookingId, out.priorityCycle);
  if (dutyShiftId) await refreshShiftSummary(dutyShiftId).catch((err) => console.warn('local duty summary failed', err));
  // With money still to pay, the customer is told once it is paid (confirmDutyPayment).
  const toPay = 'payToConfirm' in out ? out.payToConfirm : null;
  if (!toPay) await sendCustomerMessage(bookingId, out.booking, out.kind === 'driver' ? 'driver_assigned' : 'vendor_assigned').catch((err) => console.warn('customer message failed', err));
  return { ok: true, payout: out.payout, kind: out.kind, ...(toPay ? { payToConfirm: toPay } : {}) };
});

// ── Bids (Admin-reviewed) ───────────────────────────────────────────────────

export const submitMarketplaceBid = onCall({ timeoutSeconds: 60 }, async (request) => {
  if (request.auth?.uid) await assertNotPaused('submitMarketplaceBid', request.auth.uid);
  const party = await partyOf(request.auth?.uid);
  // A vendor (fleet) driver bids too; an awarded bid is paid to their vendor, who answers for the duty.
  const fleetVendorId = party.kind === 'driver' ? text(party.data.vendorId) : '';
  const tripId = docId(request.data?.tripId, 'trip');
  const rate = request.data?.rate;
  const note = text(request.data?.note, 300);
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0 || rate > 1000000 || Math.abs(rate * 100 - Math.round(rate * 100)) > 1e-6) {
    throw new HttpsError('invalid-argument', 'Enter your counter amount in rupees.');
  }
  const market = db.doc(`marketplace_trips/${tripId}`);
  const bookingRef = db.doc(`bookings/${tripId}`);
  const bidRef = market.collection('bids').doc(`${party.kind}_${party.uid}`);
  const placed = await db.runTransaction(async (tx) => {
    const [m, bs, existing, settings, officeDuties, visibility] = await Promise.all([tx.get(market), tx.get(bookingRef), tx.get(bidRef), tx.get(db.doc('settings/operations')), tx.get(db.doc(VENDOR_DRIVER_DUTIES_PATH)), tx.get(db.doc(DUTY_VISIBILITY_PATH))]);
    if (!m.exists || !bs.exists || !['Open', 'Bidding'].includes(String(m.data()!.status)) || !awaitingFulfilment(bs.data()!)) {
      throw new HttpsError('failed-precondition', 'Bidding has closed on this trip.', { code: 'closed' });
    }
    const offer = m.data()!, b = bs.data()!;
    const mode = POSTING_MODES.includes(offer.mode) ? (offer.mode as PostingMode) : null;
    if (mode === 'accept_offer') throw new HttpsError('failed-precondition', 'This trip is taken by accepting the current offer, not by bidding.', { code: 'accept-only' });
    assertAudience(offer, party.kind, !!fleetVendorId);
    const switchedOff = party.kind === 'driver' ? dutyTypeBlocker(officeDuties.data(), party.uid, party.data, b) : '';
    if (switchedOff) throw new HttpsError('failed-precondition', switchedOff, { code: 'duty-type-off' });
    const hidden = visibilityBlocker(visibility.data(), party.kind === 'vendor' ? 'partner' : panelOfDriver(party.data), dutyKindOf(offerDutyFacts(offer), b, offer.rideNow, (offer.publishedAt as Timestamp | undefined)?.toMillis?.() ?? null, pickupInstant(b)?.getTime() ?? null, Date.now()));
    if (hidden) throw new HttpsError('failed-precondition', hidden, { code: 'duty-type-off' });
    const cutoff = (offer.cutoffAt as Timestamp | undefined)?.toMillis?.();
    if (cutoff && Date.now() > cutoff) throw new HttpsError('failed-precondition', 'Bidding has closed on this trip.', { code: 'closed' });
    if (cutoffBlocker(b, bookingRulesOf(settings.data()), Date.now(), 'accept')) throw new HttpsError('failed-precondition', 'Bidding has closed on this trip.', { code: 'closed' });
    if (Array.isArray(offer.excludedPartners) && (offer.excludedPartners.includes(party.uid) || (fleetVendorId && offer.excludedPartners.includes(fleetVendorId)))) throw new HttpsError('failed-precondition', 'This trip was released from you and is offered to other partners.', { code: 'closed' });
    const publishedMs = (offer.publishedAt as Timestamp | undefined)?.toMillis?.() ?? 0;
    const wave = offerAudienceOf(offer) === 'vendors' ? '' : releaseBlocker(releaseConfigOf(settings.data()), party.kind, typeof party.data.rating === 'number' ? party.data.rating : null, publishedMs, Date.now());
    if (wave) throw new HttpsError('failed-precondition', wave, { code: 'not-released' });
    const fare = money(b.fare);
    if (rate > fare) throw new HttpsError('failed-precondition', `A counter amount cannot exceed the customer fare (₹${fare.toLocaleString('en-IN')}).`);
    if (money(offer.ceiling) > 0 && rate > money(offer.ceiling)) throw new HttpsError('failed-precondition', `A counter amount cannot exceed the ceiling (₹${money(offer.ceiling).toLocaleString('en-IN')}).`);
    if (existing.exists && existing.data()!.status !== 'Pending Review') throw new HttpsError('failed-precondition', 'Your bid on this trip has already been decided.');
    await assertDepositPriority(tx, fleetVendorId ? 'vendor' : party.kind, fleetVendorId || party.uid, publishedMs, Date.now(), fleetVendorId ? 'fleet' : 'self');
    await assertPenaltiesAcknowledged(tx, party.kind, party.uid);
    // The same gates as taking the duty: a fleet driver's vendor must be active, verified, up to date and funded.
    let fleetVendorName = '';
    if (fleetVendorId) {
      if (offerAudienceOf(offer) === 'all') await assertPenaltiesAcknowledged(tx, 'vendor', fleetVendorId, 'fleet');
      const fleet = (await tx.get(db.doc(`vendors/${fleetVendorId}`))).data();
      if (!fleet || !approved(fleet.status)) throw new HttpsError('failed-precondition', 'Your fleet partner account is not active.', { code: 'vendor-inactive' });
      if (!vendorDocsComplete(fleet)) throw new HttpsError('failed-precondition', 'Your fleet partner’s documents are not verified yet, so NESAM duties cannot be taken.', { code: 'documents-required' });
      fleetVendorName = text(fleet.companyName || fleet.name);
      if (!fleetDutiesOn(fleet)) throw new HttpsError('failed-precondition', FLEET_DUTIES_OFF, { code: 'fleet-duties-off' });
      // Their own partner decides whether drivers bid at all.
      if (!fleetBiddingAllowed(fleet, (await tx.get(db.doc('settings/vendor_card_visibility'))).data(), fleetVendorId)) throw new HttpsError('failed-precondition', FLEET_BIDDING_OFF, { code: 'fleet-bidding-off' });
      if (!text(party.data.assignedVehicleId)) throw new HttpsError('failed-precondition', 'Attach an approved vehicle to your profile before taking duties.', { code: 'no-vehicle' });
    }
    // A cash duty on "pay to confirm" is paid for after the bid wins, so neither wallet check stops the bid.
    const payRule = payToConfirmOf((await tx.get(db.doc('settings/updates'))).data());
    const paysAfter = request.data?.payToConfirm === true && payToConfirmApplies(payRule, b) && cashShareOf(b, rate) > 0;
    // Admin: how many duties may be held unpaid at once. Checked when the bid is placed, not when it wins.
    if (paysAfter) await assertPayLimitInTx(tx, payRule, fleetVendorId ? 'vendor' : party.kind, fleetVendorId || party.uid, tripId);
    await assertDutyWallet(tx, settings.data(), fleetVendorId ? 'vendor' : party.kind, fleetVendorId || party.uid, fleetVendorId ? 'fleet' : 'self', paysAfter);
    if (!paysAfter) await assertAgentCashCover(tx, b, rate, fleetVendorId ? 'vendor' : party.kind, fleetVendorId || party.uid, fleetVendorId ? 'fleet' : 'self');
    // A driver bids only on a category they may take (their linked vehicle, when there is one).
    const bidVehicleId = party.kind === 'driver' ? text(party.data.assignedVehicleId) : '';
    if (bidVehicleId) {
      const bidVehicle = (await tx.get(db.doc(`vehicles/${bidVehicleId}`))).data();
      if (bidVehicle) {
        assertDriverCategory(party.data, bidVehicle, b, visibility.data());
        const fuelProblem = fuelRuleBlocker(fuelRuleOf(settings.data()), b, bidVehicle);
        if (fuelProblem) throw new HttpsError('failed-precondition', fuelProblem, { code: 'vehicle-not-eligible' });
      }
    }
    // Consent to accept automatically when the approved payout reaches this bid, and to assign within the window.
    const autoAcceptConsent = request.data?.autoAcceptConsent === true;
    if (party.kind === 'vendor' && !autoAcceptConsent) throw new HttpsError('invalid-argument', 'Confirm the automatic acceptance and assignment terms to place a bid.', { code: 'consent-required' });
    const stamp = FieldValue.serverTimestamp();
    const name = text(party.data.companyName || party.data.name);
    tx.set(bidRef, {
      tripId, bookingId: label(b, tripId), bidderType: party.kind, bidderId: party.uid, vendorId: party.kind === 'vendor' ? party.uid : '', driverId: party.kind === 'driver' ? party.uid : '',
      vendorName: name, vendorPhone: text(party.data.phone), offeredPayout: money(offer.offeredPayout), vendorCounterRate: rate, biddingNote: note,
      autoAcceptConsent, consentAt: autoAcceptConsent ? stamp : null,
      // The bidder's app can show a payment if the bid wins.
      payToConfirm: request.data?.payToConfirm === true,
      // A fleet driver's vendor is kept apart from vendorId: the bid stays the driver's own to see and withdraw.
      ...(fleetVendorId ? { fleetVendorId, fleetVendorName } : {}),
      status: 'Pending Review', source: `${party.kind}-app`, submittedAt: existing.exists ? existing.data()!.submittedAt ?? stamp : stamp, updatedAt: stamp,
    });
    // Every eligible partner reads the offer, so no bid amount is kept on it (one stored by an earlier build is removed).
    tx.update(market, { status: 'Bidding', ...(existing.exists ? {} : { bidCount: FieldValue.increment(1) }), lastCounterRate: FieldValue.delete(), lastBidAt: stamp, updatedAt: stamp });
    return { ok: true, bidId: bidRef.id };
  });
  // With no waiting minutes (or the wait already over) the duty is given out at once; the bid itself is saved either way.
  await runBidAllot(Date.now(), tripId).catch((err) => console.warn('bid auto assign failed', tripId, err));
  return placed;
});

export const withdrawMarketplaceBid = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const tripId = docId(request.data?.tripId, 'trip');
  const bidId = docId(request.data?.bidId, 'bid');
  const market = db.doc(`marketplace_trips/${tripId}`);
  const ref = market.collection('bids').doc(bidId);
  await db.runTransaction(async (tx) => {
    const [bid, m, bids] = await Promise.all([tx.get(ref), tx.get(market), tx.get(market.collection('bids'))]);
    if (!bid.exists) throw new HttpsError('not-found', 'Bid not found.');
    const d = bid.data()!;
    if (d.bidderId !== uid && d.vendorId !== uid) throw new HttpsError('permission-denied', 'This is not your bid.');
    if (d.status !== 'Pending Review') throw new HttpsError('failed-precondition', 'Only bids under review can be withdrawn.');
    tx.update(ref, { status: 'Withdrawn', withdrawnAt: FieldValue.serverTimestamp() });
    const remaining = bids.docs.filter((x) => x.id !== bidId && x.data().status === 'Pending Review').length;
    if (m.exists && m.data()!.status === 'Bidding') tx.update(market, { bidCount: remaining, ...(remaining === 0 ? { status: 'Open' } : {}), updatedAt: FieldValue.serverTimestamp() });
  });
  return { ok: true };
});

// ── Offer escalation ────────────────────────────────────────────────────────

export interface EscalationState {
  enabled: boolean;
  ceilingPaise: number;
  stepPercent: number;
  intervalMinutes: number;
  /** Steps already applied. The next one is due at publishedAt + (step + 1) × interval. */
  step: number;
}

/** next = min(ceiling, round(current × (1 + step%), 2)) — in paise, half-up. */
export function nextOfferPaise(currentPaise: number, stepPercent: number, ceilingPaise: number): number {
  return Math.min(ceilingPaise, Math.floor((currentPaise * (100 + stepPercent)) / 100 + 0.5));
}

/**
 * Applies every escalation step that is due. Each step is computed from the PUBLICATION time,
 * so a retried or overlapping run cannot compound the same hour twice: the step counter moves
 * inside the transaction and a second run finds nothing due. Stops on assignment, withdrawal,
 * cut-off and at the ceiling (admin alerted once; the customer fare never changes).
 */
export async function runOfferEscalation(now = Date.now()): Promise<{ checked: number; stepped: number; atCeiling: number }> {
  const open = await db.collection('marketplace_trips').where('status', 'in', ['Open', 'Bidding']).get();
  let stepped = 0, atCeiling = 0;
  for (const d of open.docs) {
    const e = d.data().escalation as EscalationState | undefined;
    if (!e || e.enabled !== true) continue;
    const res = await db.runTransaction(async (tx) => {
      const snap = await tx.get(d.ref);
      const m = snap.data();
      const st = m?.escalation as EscalationState | undefined;
      if (!snap.exists || !m || !st || st.enabled !== true || !['Open', 'Bidding'].includes(String(m.status))) return null;
      const published = (m.publishedAt as Timestamp | undefined)?.toMillis?.();
      if (!published) return null;
      const cutoff = (m.cutoffAt as Timestamp | undefined)?.toMillis?.();
      let current = Math.round(money(m.offeredPayout) * 100);
      let step = st.step || 0;
      let moved = 0;
      // Steps due by now, counted from the publication time (never from the last run), within the cut-off.
      let dueSteps = step;
      while (published + (dueSteps + 1) * st.intervalMinutes * 60000 <= now && dueSteps < 200) {
        if (cutoff && published + (dueSteps + 1) * st.intervalMinutes * 60000 > cutoff) break;
        dueSteps++;
      }
      if (dueSteps > step && current < st.ceilingPaise) {
        // min(ceiling, round(start × (1 + step%)^steps)): the same rule the dashboard previews; a retried run finds nothing due.
        const start = money(m.startOffer) > 0 ? money(m.startOffer) : money(m.offeredPayout);
        const target = Math.round(scheduledOffer(start, st.stepPercent, st.ceilingPaise / 100, dueSteps) * 100);
        moved = dueSteps - step;
        step = dueSteps;
        current = Math.max(current, Math.min(st.ceilingPaise, target));
      }
      if (moved) tx.update(d.ref, { offeredPayout: current / 100, 'escalation.step': step, escalatedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      return { moved, current, ceiling: st.ceilingPaise, bookingId: m.bookingId ?? d.id };
    });
    if (!res) continue;
    if (res.moved) stepped++;
    if (res.current >= res.ceiling) {
      atCeiling++;
      await notify({
        recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'warning', sound: 'general', push: true,
        title: 'Marketplace offer is at its ceiling', message: `${res.bookingId} still has no partner at ${inr(res.ceiling / 100)}. The customer fare is unchanged — assign directly or review.`,
        bookingId: d.id, bookingCode: String(res.bookingId), cta: { label: 'Open booking', page: 'booking-detail', bookingId: d.id }, dedupeKey: `offer_ceiling_${d.id}`,
      }).catch(() => null);
    }
  }
  return { checked: open.size, stepped, atCeiling };
}

// Silence unused import warnings for helpers kept for future wave logic.
void classAllows; void dutyClassOf; void bookingDutyClass; void formatDateTime12;
