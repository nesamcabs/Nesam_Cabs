// The office's own check of a trip's photos (Admin → Trip photo check): is the selfie this driver, and the photo
// the assigned vehicle? A person decides; nothing here reads the pictures.
//
// Every "wrong" is counted on the driver (drivers/{id}.photoMistakes). The first `warnings` times of the same mistake are
// only a warning.
//
// While the wrong driver / vehicle rule is on, a "wrong" after the warnings also opens a case (vehicle_verifications.mismatch.{driverId}). It
// is kept apart from the review so a retake does not erase it, and charged only by decidePhotoMismatch, after the calls.
//
// "Wrong" before the customer's boarding OTP is entered (and so before the start) sends the check back: the verification is no longer Submitted, so
// advanceTrip refuses to start the trip until the driver takes the photos again. After the OTP or the start it is only recorded.
// `retakeOnly` is the office asking for new photos without any penalty (taken in a hurry): possible only before the OTP.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { audit } from './audit';
import { inr, notify, notifyInTx, pushAfterCommit, NotifyInput } from './notify';
import { bookingRulesOf, MAX_RULE_PENALTY, photoMistakeNumber, PhotoMistakeLog, samePhotoMistake } from './domain/bookingRules';
import { autoTripTypeOf } from './domain/publishing';
import { tripSubStatusOf } from './domain/bookingFlow';
import { requireAction, requirePermission, text } from './shared';

const PARTS = ['selfie', 'vehicle'] as const;
type Part = (typeof PARTS)[number];
const PART_LABEL: Record<Part, string> = { selfie: 'selfie', vehicle: 'vehicle photo' };

export const reviewTripPhotos = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'operations');
  requireAction(actor, 'Bookings', 'edit');
  const bookingId = text(request.data?.bookingId, 128);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(bookingId)) throw new HttpsError('invalid-argument', 'Invalid booking.');
  // Both photos in one call (`marks`), or one photo (part, verdict, note).
  const given: unknown = Array.isArray(request.data?.marks) ? request.data.marks : [request.data];
  const marks = (given as { part?: Part; verdict?: unknown; note?: unknown }[]).map((m) => {
    const part = m?.part as Part;
    if (!PARTS.includes(part)) throw new HttpsError('invalid-argument', 'Choose selfie or vehicle.');
    const verdict = m.verdict;
    if (verdict !== 'ok' && verdict !== 'wrong') throw new HttpsError('invalid-argument', 'Mark the photo correct or wrong.');
    const note = text(m.note, 300);
    if (verdict === 'wrong' && !note) throw new HttpsError('invalid-argument', 'Say what is wrong with the photo.');
    return { part, verdict: verdict as 'ok' | 'wrong', note };
  });
  if (!marks.length || new Set(marks.map((m) => m.part)).size !== marks.length) throw new HttpsError('invalid-argument', 'Mark each photo once.');
  const refused = marks.filter((m) => m.verdict === 'wrong');
  const retakeOnly = request.data?.retakeOnly === true;
  if (retakeOnly && !refused.length) throw new HttpsError('invalid-argument', 'Say which photo has to be taken again.');
  // The check the office was looking at: a retake in the meantime must not take this decision.
  const sessionId = text(request.data?.sessionId, 128);
  const verRef = db.doc(`vehicle_verifications/${bookingId}`);
  const bookingRef = db.doc(`bookings/${bookingId}`);

  const res = await db.runTransaction(async (tx) => {
    const [ver, snap] = await Promise.all([tx.get(verRef), tx.get(bookingRef)]);
    const v = ver.data();
    if (!ver.exists || !v || !['Submitted', 'Rejected'].includes(v.status)) throw new HttpsError('failed-precondition', 'These photos are not waiting for a check any more. Reload the page.');
    if (v.sessionId !== sessionId) throw new HttpsError('failed-precondition', 'The driver has taken new photos. Reload the page and check them.');
    if (v.testSkip === true) throw new HttpsError('failed-precondition', 'This trip was submitted in test mode, with no photos to check.');
    const b = snap.data();
    if (!snap.exists || !b || b.assignedDriverId !== v.driverId) throw new HttpsError('failed-precondition', 'This driver is no longer on the trip.');
    const lastRef = db.doc(`driver_selfies/${v.driverId}`);
    const [last, opsSnap, driverSnap] = await Promise.all([tx.get(lastRef), tx.get(db.doc('settings/operations')), tx.get(db.doc(`drivers/${v.driverId}`))]);

    const before = v.review?.sessionId === sessionId ? v.review : { sessionId };
    const review = { ...before };
    for (const m of marks) review[m.part] = { verdict: m.verdict, note: m.note, byId: actor.uid, byName: actor.name, at: Timestamp.now() };
    const wrong = PARTS.filter((p) => review[p]?.verdict === 'wrong');
    const notStarted = ['Assigned', 'Confirmed'].includes(b.status) && ['Not Started', 'Reached Pickup'].includes(tripSubStatusOf(b));
    // Once the customer's OTP is in, the driver is not sent back for new photos.
    const canRetake = notStarted && !b.boardingVerifiedAt;
    if (retakeOnly && !canRetake) throw new HttpsError('failed-precondition', notStarted ? 'The customer OTP is already entered, so the photos cannot be taken again.' : 'This trip has already started, so the photos cannot be taken again.');
    // Changing a "wrong" back to "correct" (an office mistake) puts the check back as submitted.
    const status = canRetake ? (wrong.length ? 'Rejected' : 'Submitted') : notStarted && !wrong.length ? 'Submitted' : v.status;
    const stamp = FieldValue.serverTimestamp();
    // The penalty case, with the rule's amount and reason as they are when the photo is marked.
    const rule = bookingRulesOf(opsSnap.data()).photoMismatch;
    const cases: Record<string, DocumentData> = { ...(v.mismatch ?? {}) };
    const covered = rule.enabled && (rule.tripTypes.includes('all') || rule.tripTypes.includes(autoTripTypeOf(b)));
    // The driver's count of each mistake. Marking a photo correct takes it out of the count again.
    const log: PhotoMistakeLog = { ...(driverSnap.data()?.photoMistakes ?? {}) };
    const keyOf = (part: Part) => `${bookingId}_${sessionId}_${part}`;
    const times: Partial<Record<Part, number>> = {};
    let counted = false;
    for (const { part, verdict, note } of marks) {
      const key = keyOf(part);
      const had = log[key];
      if (verdict === 'ok') {
        delete log[key];
        continue;
      }
      times[part] = photoMistakeNumber(log, key, part, note);
      if (had && samePhotoMistake(had, part, note)) continue;
      counted = true;
      log[key] = { part, reason: note, n: times[part]!, bookingCode: text(b.bookingId) || bookingId, at: Timestamp.now() };
    }
    for (const { part, verdict, note } of marks) {
      const open: DocumentData | undefined = cases[v.driverId];
      if (verdict === 'wrong' && !retakeOnly && (open ? open.status === 'Open' : covered && times[part]! > rule.warnings)) {
        const path = String((part === 'selfie' ? v.driverSelfiePhoto : v.vehicleFrontPhoto) ?? '');
        cases[v.driverId] = {
          ...(open ?? {
            status: 'Open', driverId: String(v.driverId), vendorId: text(b.assignedVendorId) || text(driverSnap.data()?.vendorId),
            bookingCode: text(b.bookingId) || bookingId, vehicleNumber: text(v.vehicleNumber), amount: rule.amount, mode: rule.mode, reason: rule.reason,
          }),
          parts: { ...(open?.parts ?? {}), [part]: { note, path, count: times[part], byName: actor.name, at: Timestamp.now() } },
        };
      } else if (verdict === 'ok' && open?.status === 'Open' && open.parts?.[part]) {
        // Marked correct after all (an office mistake): that photo leaves the case.
        const parts = { ...open.parts };
        delete parts[part];
        if (Object.keys(parts).length) cases[v.driverId] = { ...open, parts };
        else delete cases[v.driverId];
      }
    }
    const mismatchOpen = Object.values(cases).some((c) => c.status === 'Open');
    tx.update(verRef, { review, status, mismatch: cases, mismatchOpen, updatedAt: stamp });
    if (driverSnap.exists && (counted || Object.keys(log).length !== Object.keys(driverSnap.data()!.photoMistakes ?? {}).length)) {
      tx.update(driverSnap.ref, { photoMistakes: log });
    }
    // The warning this is (the highest, when both photos are refused); 0 when it is not within the warnings.
    const warning = covered && cases[v.driverId]?.status !== 'Open' ? Math.max(0, ...Object.values(times).filter((n) => n! <= rule.warnings) as number[]) : 0;
    if (status !== v.status) {
      tx.update(bookingRef, { 'vehicleVerification.status': status, updatedAt: stamp });
    }
    // A refused selfie is not carried to the driver's other trips of the day ("once a day").
    if (refused.some((m) => m.part === 'selfie') && last.exists && last.data()!.path === v.driverSelfiePhoto) tx.delete(lastRef);
    return { warning, warnings: rule.warnings, counted, penaltyCase: cases[v.driverId]?.status === 'Open', retake: status === 'Rejected', driverId: String(v.driverId), code: text(b.bookingId) || bookingId, previous: Object.fromEntries(marks.map((m) => [m.part, text(before[m.part]?.verdict)])) };
  });

  await audit({
    action: 'trip_photo_reviewed', entity: 'booking', entityId: bookingId, performedBy: actor.uid, performedByName: actor.name, role: 'admin', bookingId,
    previous: res.previous, next: { ...Object.fromEntries(marks.map((m) => [m.part, m.verdict])), note: refused.map((m) => m.note).join('; '), retake: res.retake, retakeOnly },
  });
  if (refused.length && res.retake) {
    await notify({
      recipientType: 'driver', recipientId: res.driverId, category: 'trips', severity: 'warning', sound: 'general',
      title: 'Take your trip photos again',
      message: `${res.warning ? `Warning ${res.warning} of ${res.warnings}. ` : ''}NESAM refused the ${refused.map((m) => PART_LABEL[m.part]).join(' and ')} for trip ${res.code}: ${[...new Set(refused.map((m) => m.note))].join('; ')}`.slice(0, 300),
      bookingId, bookingCode: res.code,
    }).catch(() => null);
  } else if (refused.length && res.warning && res.counted && !retakeOnly) {
    // Too late for new photos: the driver is still told of the warning.
    await notify({
      recipientType: 'driver', recipientId: res.driverId, category: 'trips', severity: 'warning', sound: 'general',
      title: `Trip photo warning ${res.warning} of ${res.warnings}`,
      message: `Trip ${res.code}: ${[...new Set(refused.map((m) => m.note))].join('; ')}. After ${res.warnings} warnings the same mistake brings a penalty.`.slice(0, 300),
      bookingId, bookingCode: res.code,
    }).catch(() => null);
  }
  return { ok: true, retake: res.retake, penaltyCase: res.penaltyCase, warning: res.warning };
});

/**
 * The office's decision on a case, after phoning: charge the penalty or close it without one. A fleet driver's partner is
 * charged, never the driver. Once decided it cannot be decided again.
 */
export const decidePhotoMismatch = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'operations');
  requireAction(actor, 'Bookings', 'edit');
  const input = request.data ?? {};
  const bookingId = text(input.bookingId, 128);
  const driverId = text(input.driverId, 128);
  if (![bookingId, driverId].every((id) => /^[A-Za-z0-9_-]{1,128}$/.test(id))) throw new HttpsError('invalid-argument', 'Invalid booking or driver.');
  const decision = input.decision;
  if (decision !== 'apply' && decision !== 'none') throw new HttpsError('invalid-argument', 'Choose apply penalty or no penalty.');
  const callNote = text(input.callNote, 500);
  if (callNote.length < 5) throw new HttpsError('invalid-argument', 'Write what was said on the call.');
  if (decision === 'apply') requireAction(await requirePermission(request.auth, 'compliance'), 'Penalties', 'create');
  const verRef = db.doc(`vehicle_verifications/${bookingId}`);
  const penaltyRef = db.doc(`penalties/photo_${bookingId}_${driverId}`.slice(0, 1400));
  const pushes: { id: string; input: NotifyInput }[] = [];

  const res = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [ver, existing] = await Promise.all([tx.get(verRef), tx.get(penaltyRef)]);
    const cases: Record<string, DocumentData> = { ...(ver.data()?.mismatch ?? {}) };
    const c = cases[driverId];
    if (!c || c.status !== 'Open') throw new HttpsError('failed-precondition', 'This case is already closed. Reload the page.');
    const party = c.vendorId ? 'Vendor' as const : 'Driver' as const;
    const partyId = String(c.vendorId || driverId);
    let amount = 0;
    if (decision === 'apply') {
      if (input.spokeDriver !== true) throw new HttpsError('failed-precondition', 'Call the driver first, then tick "Spoke to driver".');
      if (c.vendorId && input.spokePartner !== true) throw new HttpsError('failed-precondition', 'Call the Nesam partner first, then tick "Spoke to partner".');
      // Automatic charges the saved amount; manual takes the office's amount.
      amount = c.mode === 'manual' ? input.amount : c.amount;
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_RULE_PENALTY) throw new HttpsError('invalid-argument', `Enter the penalty in whole rupees, up to ${MAX_RULE_PENALTY.toLocaleString('en-IN')}.`);
    }
    const partner = decision === 'apply' && !existing.exists ? await tx.get(db.doc(`${party === 'Vendor' ? 'vendors' : 'drivers'}/${partyId}`)) : null;
    const stamp = FieldValue.serverTimestamp();
    if (partner) {
      if (!partner.exists) throw new HttpsError('not-found', 'The partner to be charged was not found.');
      const name = text(partner.data()!.companyName || partner.data()!.name, 120);
      const detail = Object.entries(c.parts as Record<string, { note?: string }>).map(([p, m]) => `${PART_LABEL[p as Part]}: ${m.note ?? ''}`).join('; ');
      tx.create(penaltyRef, {
        id: penaltyRef.id, entityType: party, entityId: partyId, entityName: name, driverId: party === 'Driver' ? partyId : '', vendorId: party === 'Vendor' ? partyId : '',
        dutyDriverId: party === 'Vendor' ? driverId : '',
        category: 'Driver / Vehicle Mismatch', reason: `${c.reason} (${detail})`.slice(0, 500), description: detail.slice(0, 1000), notes: callNote,
        amount, customerCompensation: 0, bookingDocumentId: bookingId, bookingCode: text(c.bookingCode), incidentDate: new Date(Date.now() + 19800000).toISOString().slice(0, 10),
        incidentId: penaltyRef.id, failure: 'photo_mismatch', auto: c.mode !== 'manual', liableParty: { type: party === 'Vendor' ? 'vendor' : 'driver', id: partyId, name }, appliedAt: stamp,
        status: 'Pending', requiresAcknowledgement: true, acknowledged: false,
        issuedBy: actor.uid, issuedByName: actor.name, issuedAt: stamp, createdBy: actor.uid, createdAt: stamp, updatedAt: stamp,
        history: [{ status: 'Pending', by: actor.uid, byName: actor.name, at: Timestamp.now(), note: 'Applied after phone confirmation' }],
      });
      const n: NotifyInput = {
        recipientType: party === 'Vendor' ? 'vendor' : 'driver', recipientId: partyId, category: 'penalties', severity: 'critical', sound: 'general', event: 'penalty',
        title: `Penalty of ${inr(amount)} applied`, message: `${c.reason} · ${text(c.bookingCode)}`.slice(0, 300),
        bookingId, bookingCode: text(c.bookingCode), cta: { label: 'View penalty', page: 'penalties' }, push: true, sentBy: actor.uid,
      };
      pushes.push({ id: notifyInTx(tx, n), input: n });
    }
    cases[driverId] = {
      ...c, status: decision === 'apply' ? 'Applied' : 'NoPenalty', callNote, spokeDriver: input.spokeDriver === true, spokePartner: input.spokePartner === true,
      ...(decision === 'apply' ? { amount, penaltyId: penaltyRef.id } : {}), decidedBy: actor.uid, decidedByName: actor.name, decidedAt: Timestamp.now(),
    };
    tx.update(verRef, { mismatch: cases, mismatchOpen: Object.values(cases).some((x) => x.status === 'Open'), updatedAt: stamp });
    return { amount, party, partyId };
  });

  await audit({
    action: decision === 'apply' ? 'penalty_issued' : 'photo_mismatch_closed', entity: decision === 'apply' ? 'penalty' : 'booking',
    entityId: decision === 'apply' ? penaltyRef.id : bookingId, performedBy: actor.uid, performedByName: actor.name, role: 'admin', bookingId,
    next: { driverId, party: res.party, partyId: res.partyId, amount: res.amount }, reason: callNote,
  });
  await pushAfterCommit(pushes);
  return { ok: true, amount: res.amount };
});
