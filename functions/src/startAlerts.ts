// "Trip not started" (Admin → Rules & penalties): when a driver has not moved a trip on in time, the driver, their Nesam
// partner and the office each get this notification, once for that driver. Run by the periodic jobs, and asked for by an open
// admin panel (checkStartAlerts). No trip is changed.
import { onCall } from 'firebase-functions/v2/https';
import { Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { notify, NotifyInput } from './notify';
import { loadBookingRules } from './bookingRulesConfig';
import { startAlertDue } from './domain/bookingRules';
import { requirePermission, text } from './shared';

export async function runStartAlerts(nowMs = Date.now()): Promise<{ checked: number; alerted: number }> {
  const rules = await loadBookingRules();
  if (!rules.startAlert.enabled) return { checked: 0, alerted: 0 };
  const snap = await db.collection('bookings').where('status', 'in', ['Assigned', 'Confirmed', 'Ongoing']).limit(1000).get();
  let alerted = 0;
  for (const doc of snap.docs) {
    if (!startAlertDue(doc.data(), rules, nowMs)) continue;
    // Read again and marked in one step, so two runs never alert twice.
    const b = await db.runTransaction(async (tx) => {
      const cur = (await tx.get(doc.ref)).data();
      if (!cur || !startAlertDue(cur, rules, nowMs)) return null;
      tx.update(doc.ref, { startAlert: { at: Timestamp.fromMillis(nowMs), driverId: String(cur.assignedDriverId) } });
      return cur;
    });
    if (!b) continue;
    alerted++;
    const code = text(b.bookingId) || doc.id;
    const driver = text(b.assignedDriverName, 80) || 'The driver';
    const otpDone = Boolean(b.boardingVerifiedAt);
    const common = { category: 'trips' as const, severity: 'warning' as const, sound: 'general' as const, push: true, sentBy: 'system', bookingId: doc.id, bookingCode: code };
    const send = (n: NotifyInput) => notify(n).catch((err) => { console.warn('start alert failed', err); return null; });
    await send({
      ...common, recipientType: 'driver', recipientId: String(b.assignedDriverId), event: 'not_started', title: 'Start your trip now',
      message: otpDone ? `Trip ${code}: the OTP is verified. Start the trip now.` : `Trip ${code} is waiting and the reporting time has passed. Go to the pickup and press Reached pickup.`,
      cta: { label: 'Open trip', page: 'trips', bookingId: doc.id }, dedupeKey: `notstarted_d_${doc.id}_${b.assignedDriverId}`,
    });
    if (b.assignedVendorId) {
      await send({
        ...common, recipientType: 'vendor', recipientId: String(b.assignedVendorId), event: 'not_started', title: 'Your driver has not started a trip',
        message: `Trip ${code} (${driver}) has not started in time. Please call your driver.`, dedupeKey: `notstarted_v_${doc.id}_${b.assignedDriverId}`,
      });
    }
    await send({
      ...common, recipientType: 'admin', recipientId: 'admin', title: 'Trip not started',
      message: `${code} · ${driver} ${otpDone ? 'has the OTP but has not started the trip' : 'has not reached the pickup'}. Open Live Tracking.`,
      cta: { label: 'Open booking', page: 'booking-detail', bookingId: doc.id }, dedupeKey: `notstarted_a_${doc.id}_${b.assignedDriverId}`,
    });
  }
  return { checked: snap.size, alerted };
}

/** An open admin panel saw a late trip: send what is due now instead of waiting for the next scheduled run. */
export const checkStartAlerts = onCall(async (request) => {
  await requirePermission(request.auth, 'operations');
  return runStartAlerts();
});
