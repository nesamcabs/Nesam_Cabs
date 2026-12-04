// The office's own check of a trip's photos (Admin → Trip photo check): is the selfie this driver, and the photo
// the assigned vehicle? A person decides; nothing here reads the pictures.
//
// "Wrong" before the trip has started sends the check back: the verification is no longer Submitted, so
// advanceTrip refuses to start the trip until the driver takes the photos again. After the start it is only recorded.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { audit } from './audit';
import { notify } from './notify';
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
  const part = request.data?.part as Part;
  if (!PARTS.includes(part)) throw new HttpsError('invalid-argument', 'Choose selfie or vehicle.');
  const verdict = request.data?.verdict;
  if (verdict !== 'ok' && verdict !== 'wrong') throw new HttpsError('invalid-argument', 'Mark the photo correct or wrong.');
  const note = text(request.data?.note, 300);
  if (verdict === 'wrong' && !note) throw new HttpsError('invalid-argument', 'Say what is wrong with the photo.');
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
    const last = await tx.get(lastRef);

    const before = v.review?.sessionId === sessionId ? v.review : { sessionId };
    const review = { ...before, [part]: { verdict, note, byId: actor.uid, byName: actor.name, at: Timestamp.now() } };
    const wrong = PARTS.filter((p) => review[p]?.verdict === 'wrong');
    const notStarted = ['Assigned', 'Confirmed'].includes(b.status) && ['Not Started', 'Reached Pickup'].includes(tripSubStatusOf(b));
    // Changing a "wrong" back to "correct" (an office mistake) puts the check back as submitted.
    const status = notStarted ? (wrong.length ? 'Rejected' : 'Submitted') : v.status;
    const stamp = FieldValue.serverTimestamp();
    tx.update(verRef, { review, status, updatedAt: stamp });
    if (status !== v.status) {
      tx.update(bookingRef, { 'vehicleVerification.status': status, updatedAt: stamp });
    }
    // A refused selfie is not carried to the driver's other trips of the day ("once a day").
    if (part === 'selfie' && verdict === 'wrong' && last.exists && last.data()!.path === v.driverSelfiePhoto) tx.delete(lastRef);
    return { retake: status === 'Rejected', driverId: String(v.driverId), code: text(b.bookingId) || bookingId, previous: text(before[part]?.verdict) };
  });

  await audit({
    action: 'trip_photo_reviewed', entity: 'booking', entityId: bookingId, performedBy: actor.uid, performedByName: actor.name, role: 'admin', bookingId,
    previous: { [part]: res.previous }, next: { [part]: verdict, note, retake: res.retake },
  });
  if (verdict === 'wrong' && res.retake) {
    await notify({
      recipientType: 'driver', recipientId: res.driverId, category: 'trips', severity: 'warning', sound: 'general',
      title: 'Take your trip photos again', message: `NESAM refused the ${PART_LABEL[part]} for trip ${res.code}: ${note}`,
      bookingId, bookingCode: res.code,
    }).catch(() => null);
  }
  return { ok: true, retake: res.retake };
});
