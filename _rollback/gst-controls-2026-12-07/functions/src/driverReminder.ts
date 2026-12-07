// The office asks a driver to get a trip going (Admin → Live tracking). It only sends a notification: no trip step is
// changed. A fleet driver's Nesam partner is told too.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { audit } from './audit';
import { notify } from './notify';
import { tripSubStatusOf } from './domain/bookingFlow';
import { millisOf } from './domain/bookingRules';
import { requireAction, requirePermission, text } from './shared';

/** A second reminder is not sent sooner than this. */
const GAP_MS = 2 * 60 * 1000;

export const remindDriverToStart = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'operations');
  requireAction(actor, 'Bookings', 'edit');
  const bookingId = text(request.data?.bookingId, 128);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(bookingId)) throw new HttpsError('invalid-argument', 'Invalid booking.');
  const ref = db.doc(`bookings/${bookingId}`);

  const res = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const b = snap.data();
    if (!snap.exists || !b || !['Assigned', 'Confirmed', 'Ongoing'].includes(b.status) || !b.assignedDriverId) throw new HttpsError('failed-precondition', 'This trip has no driver waiting to start it.');
    const step = tripSubStatusOf(b);
    if (step === 'Trip Started' || step === 'Trip Ended') throw new HttpsError('failed-precondition', 'This trip has already started.');
    const now = Date.now();
    const last = millisOf(b.startReminder?.at);
    if (last !== null && now - last < GAP_MS) throw new HttpsError('resource-exhausted', 'A reminder was sent less than 2 minutes ago.');
    const count = (Number(b.startReminder?.count) || 0) + 1;
    tx.update(ref, { startReminder: { at: Timestamp.fromMillis(now), byName: actor.name, count } });
    const next = step === 'Not Started' ? 'Go to the pickup, press Reached pickup and start the trip.'
      : b.boardingVerifiedAt ? 'The OTP is verified. Start the trip now.' : 'Enter the customer OTP and start the trip.';
    return { driverId: String(b.assignedDriverId), vendorId: text(b.assignedVendorId), code: text(b.bookingId) || bookingId, driverName: text(b.assignedDriverName, 80), next, count };
  });

  await notify({
    recipientType: 'driver', recipientId: res.driverId, category: 'trips', severity: 'warning', sound: 'general', push: true, sentBy: actor.uid,
    title: 'Start your trip', message: `NESAM: trip ${res.code} is waiting. ${res.next}`, bookingId, bookingCode: res.code, cta: { label: 'Open trip', page: 'trips', bookingId },
  });
  if (res.vendorId) {
    await notify({
      recipientType: 'vendor', recipientId: res.vendorId, category: 'trips', severity: 'warning', sound: 'general', push: true, sentBy: actor.uid,
      title: 'Your driver has not started a trip', message: `Trip ${res.code}${res.driverName ? ` (${res.driverName})` : ''} is waiting to start. Please ask your driver.`, bookingId, bookingCode: res.code,
    }).catch(() => null);
  }
  await audit({ action: 'driver_start_reminded', entity: 'booking', entityId: bookingId, performedBy: actor.uid, performedByName: actor.name, role: 'admin', bookingId, next: { count: res.count } });
  return { ok: true, count: res.count };
});
