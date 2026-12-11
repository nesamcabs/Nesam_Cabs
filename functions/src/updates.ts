// What the server does for the admin "Updates" folder (rules in domain/updates.ts, all off until the office turns one on):
//   • SOS: the office is emailed (and WhatsApped where that is set up) the moment a customer or a driver raises one. The
//     server sends no phone push to the office, so the contacts are what actually reaches someone away from the panel.
//   • Low ratings: the office is told, or the driver is suspended, once a driver reaches the rule.
// The office contacts are kept in system/sos_contacts, which no app can read.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from './admin';
import { audit } from './audit';
import { notify, notifyAdmins } from './notify';
import { sendEmail, sendWhatsApp, type SendResult } from './providers';
import { requireAction, requirePermission, text } from './shared';
import { autoTripTypeOf } from './domain/publishing';
import { lowRatingRuleOf, lowRatingsReached, sosContactsOf, sosRuleOf, type CountedRating } from './domain/updates';

const SETTINGS = 'settings/updates';
const CONTACTS = 'system/sos_contacts';
/** One message per trip in this time, however often the button is pressed. */
const REPEAT_MS = 2 * 60000;

const settingsData = async () => (await db.doc(SETTINGS).get()).data();
const millis = (v: unknown): number => (v instanceof Timestamp ? v.toMillis() : 0);
const point = (lat: unknown, lng: unknown) =>
  typeof lat === 'number' && typeof lng === 'number' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : { lat: null, lng: null };

// ── SOS ──────────────────────────────────────────────────────────────────

type Tally = { sent: number; failed: number; notConfigured: number };
const tally = (): Tally => ({ sent: 0, failed: 0, notConfigured: 0 });
const count = (t: Tally, r: SendResult) => { if (r.status === 'sent') t.sent += 1; else if (r.status === 'not_configured') t.notConfigured += 1; else t.failed += 1; };

/** Sends one message to the office contacts and says what became of it. */
async function tellContacts(subject: string, message: string): Promise<{ email: Tally; whatsapp: Tally }> {
  const { emails, phones } = sosContactsOf((await db.doc(CONTACTS).get()).data());
  const out = { email: tally(), whatsapp: tally() };
  const template = (process.env.WHATSAPP_TEMPLATE_BROADCAST ?? '').trim();
  const failed = (channel: 'email' | 'whatsapp'): SendResult => ({ ok: false, channel, status: 'failed', provider: '', providerMessageId: '' });
  await Promise.all([
    ...emails.map(async (to) => count(out.email, await sendEmail(to, { subject, text: message }).catch(() => failed('email')))),
    ...phones.map(async (to) => count(out.whatsapp, template
      ? await sendWhatsApp(to, { name: template, bodyParams: ['NESAM office', `${subject}: ${message.replace(/\s+/g, ' ')}`] }).catch(() => failed('whatsapp'))
      : { ok: false, channel: 'whatsapp', status: 'not_configured', provider: 'whatsapp_cloud', providerMessageId: '' })),
  ]);
  return out;
}

async function sendSosAlert(id: string, a: DocumentData): Promise<{ email: Tally; whatsapp: Tally }> {
  const who = a.source === 'driver-app' ? `Driver ${text(a.driverName, 80)}` : `Customer ${text(a.customerName, 80)}`;
  const lines = [
    `${who} pressed SOS. Call now.`,
    a.bookingCode ? `Trip: ${a.bookingCode}` : '',
    a.source === 'driver-app' ? `Driver phone: ${text(a.driverPhone, 20)}` : `Customer phone: ${text(a.customerPhone, 20)}`,
    a.source === 'driver-app' ? '' : `Driver: ${text(a.driverName, 80)} ${text(a.driverPhone, 20)}`,
    a.vehicleNumber ? `Vehicle: ${text(a.vehicleNumber, 20)}` : '',
    a.emergencyContact ? `Customer's emergency contact: ${text(a.emergencyContact, 20)}` : '',
    typeof a.lat === 'number' && typeof a.lng === 'number' ? `Location: https://maps.google.com/?q=${a.lat},${a.lng}` : 'Location: not available',
  ].filter(Boolean);
  await notifyAdmins({
    category: 'trips', severity: 'critical', sound: 'general', title: `SOS · ${who}`, message: lines.slice(0, 3).join(' · '),
    bookingId: text(a.bookingId, 128) || undefined, cta: { label: 'Open Support', page: 'support' }, dedupeKey: `sos_${id}`, push: true,
  }).catch((err) => console.warn('sos inbox notice failed', err));
  return tellContacts(`SOS ${a.bookingCode ?? ''}`.trim(), lines.join('\n\n'));
}

/** Called by a customer app right after it saves an SOS. */
export const notifySos = onCall({ timeoutSeconds: 45 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const id = text(request.data?.alertId, 128);
  if (!id || id.includes('/')) throw new HttpsError('invalid-argument', 'Missing alert.');
  const ref = db.doc(`sos_alerts/${id}`);
  const snap = await ref.get();
  const a = snap.data();
  if (!a || a.customerId !== uid) throw new HttpsError('permission-denied', 'This is not your alert.');
  const rule = sosRuleOf(await settingsData());
  const booking = a.bookingId ? (await db.doc(`bookings/${a.bookingId}`).get()).data() : undefined;
  if (!rule.officeAlert || (booking && rule.skip.includes(autoTripTypeOf(booking)))) return { sent: false };
  const others = a.bookingId ? await db.collection('sos_alerts').where('bookingId', '==', a.bookingId).limit(50).get() : null;
  if (others?.docs.some((d) => Date.now() - millis(d.data().officeNoticeAt) < REPEAT_MS)) return { sent: false };
  const claimed = await db.runTransaction(async (tx) => {
    const now = await tx.get(ref);
    if (now.data()?.officeNoticeAt) return false;
    tx.update(ref, { officeNoticeAt: Timestamp.now() });
    return true;
  });
  if (!claimed) return { sent: false };
  const result = await sendSosAlert(id, a);
  await ref.update({ officeNotice: result });
  return { sent: true };
});

/** The Driver app's "Alert NESAM office". */
export const raiseDriverSos = onCall({ timeoutSeconds: 45 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const driver = (await db.doc(`drivers/${uid}`).get()).data();
  if (!driver) throw new HttpsError('permission-denied', 'Only a driver can raise this.');
  const rule = sosRuleOf(await settingsData());
  if (!rule.driverSos) throw new HttpsError('failed-precondition', 'SOS is not switched on. Call 112 or the NESAM office.');
  const held = (await db.collection('bookings').where('assignedDriverId', '==', uid).where('status', 'in', ['Assigned', 'Ongoing']).get()).docs;
  const code = text(request.data?.tripCode, 40);
  const trip = held.find((d) => code && d.data().bookingId === code) ?? held.find((d) => d.data().status === 'Ongoing');
  const b = trip?.data();
  if (b && rule.skip.includes(autoTripTypeOf(b))) throw new HttpsError('failed-precondition', 'SOS is not switched on for this service. Call 112 or the NESAM office.');
  const guard = db.doc(`system/driver_sos_${uid}`);
  const first = await db.runTransaction(async (tx) => {
    if (Date.now() - millis((await tx.get(guard)).data()?.at) < REPEAT_MS) return false;
    tx.set(guard, { at: Timestamp.now() });
    return true;
  });
  if (!first) return { sent: true, repeated: true };
  const name = text(driver.name, 80) || 'Driver';
  const phone = text(driver.phone, 20);
  const alert = {
    bookingId: trip?.id ?? '', bookingCode: text(b?.bookingId, 40), customerId: '', customerName: `${name} (driver)`, customerPhone: phone,
    driverId: uid, driverName: name, driverPhone: phone, vehicleNumber: text(b?.assignedVehicleNumber ?? driver.vehicleNumber, 20),
    ...point(request.data?.lat, request.data?.lng), status: 'Open', source: 'driver-app', message: `Driver pressed SOS. Call ${name} now.`,
  };
  const incident = INCIDENTS.includes(request.data?.incident) ? String(request.data.incident) : 'emergency';
  const vendorId = text(driver.vendorId, 128);
  const ref = await db.collection('sos_alerts').add({ ...alert, incident, ...(vendorId ? { vendorId } : {}), createdAt: FieldValue.serverTimestamp(), officeNoticeAt: Timestamp.now() });
  const officeNotice = await sendSosAlert(ref.id, alert);
  // DVF-14: a fleet driver's Nesam Partner is told at once too (in the Partner app and by push).
  const vendorTold = vendorId ? await tellVendor(vendorId, ref.id, alert, incident).catch(() => false) : false;
  await ref.update({ officeNotice, vendorNotice: vendorId ? { told: vendorTold } : null });
  // DVF-14: the driver is told honestly what was reached. The office inbox always has it; e-mail / WhatsApp only when set up.
  const contactsReached = officeNotice.email.sent + officeNotice.whatsapp.sent;
  return { sent: true, alertId: ref.id, reached: { officeInbox: true, officeContacts: contactsReached, vendor: vendorTold } };
});

/** What a driver may report with SOS (the app sends 'emergency' unless it offers a choice). */
const INCIDENTS = ['emergency', 'accident', 'breakdown', 'medical', 'customer', 'other'];

async function tellVendor(vendorId: string, alertId: string, a: DocumentData, incident: string): Promise<boolean> {
  const where = typeof a.lat === 'number' && typeof a.lng === 'number' ? ` Location: https://maps.google.com/?q=${a.lat},${a.lng}` : '';
  const id = await notify({
    recipientType: 'vendor', recipientId: vendorId, category: 'trips', severity: 'critical', sound: 'general', push: true,
    title: `SOS from your driver ${text(a.driverName, 80)}`,
    message: `${incident === 'emergency' ? 'Emergency' : incident[0]!.toUpperCase() + incident.slice(1)}${a.bookingCode ? ` on trip ${a.bookingCode}` : ''}. Call ${text(a.driverPhone, 20)} now.${where}`,
    bookingId: text(a.bookingId, 128) || undefined, bookingCode: text(a.bookingCode, 40) || undefined, dedupeKey: `sos_vendor_${alertId}`,
  });
  return !!id;
}

/** How long an SOS may stay Open (no one in the office marked it handled) before everyone is told again. */
export const SOS_ESCALATE_MS = 5 * 60000;

/**
 * DVF-14: an SOS that is still Open some minutes after it was raised is sent again to the office contacts, the office inbox
 * (critical) and the fleet partner, once. Run by the periodic jobs. A message is sent only when the alert is claimed in a
 * transaction, so two runs never escalate it twice.
 */
export async function runSosEscalation(now = Date.now()): Promise<{ checked: number; escalated: number }> {
  const open = await db.collection('sos_alerts').where('status', '==', 'Open').limit(50).get();
  let escalated = 0;
  for (const d of open.docs) {
    const raised = millis(d.data().createdAt) || millis(d.data().officeNoticeAt);
    if (!raised || now - raised < SOS_ESCALATE_MS || d.data().escalatedAt) continue;
    const claimed = await db.runTransaction(async (tx) => {
      const cur = await tx.get(d.ref);
      if (!cur.exists || cur.data()!.status !== 'Open' || cur.data()!.escalatedAt) return null;
      tx.update(d.ref, { escalatedAt: Timestamp.fromMillis(now) });
      return cur.data()!;
    });
    if (!claimed) continue;
    escalated++;
    const minutes = Math.round((now - raised) / 60000);
    const who = claimed.source === 'driver-app' ? `Driver ${text(claimed.driverName, 80)}` : `Customer ${text(claimed.customerName, 80)}`;
    await notifyAdmins({
      category: 'trips', severity: 'critical', sound: 'general', push: true, title: `SOS not handled for ${minutes} min · ${who}`,
      message: `Nobody has marked this SOS handled. Call ${text(claimed.source === 'driver-app' ? claimed.driverPhone : claimed.customerPhone, 20)} now.`,
      bookingId: text(claimed.bookingId, 128) || undefined, cta: { label: 'Open Support', page: 'support' }, dedupeKey: `sos_escalated_${d.id}`,
    }).catch(() => null);
    const again = await tellContacts(`SOS NOT HANDLED ${claimed.bookingCode ?? ''}`.trim(), `${who} pressed SOS ${minutes} minutes ago and nobody has marked it handled. Call now.`).catch(() => null);
    const vendorId = text(claimed.vendorId, 128);
    if (vendorId) await tellVendor(vendorId, `${d.id}_again`, claimed, String(claimed.incident ?? 'emergency')).catch(() => false);
    await d.ref.update({ escalationNotice: again ?? { error: 'not sent' } }).catch(() => null);
  }
  return { checked: open.size, escalated };
}

export const getSosContacts = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'system');
  requireAction(admin, 'Settings', 'view');
  return sosContactsOf((await db.doc(CONTACTS).get()).data());
});

export const saveSosContacts = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'system');
  requireAction(admin, 'Settings', 'edit');
  const contacts = sosContactsOf(request.data);
  await db.doc(CONTACTS).set({ ...contacts, updatedAt: FieldValue.serverTimestamp(), updatedBy: admin.uid });
  await audit({ action: 'sos_contacts_saved', entity: 'settings', entityId: 'sos_contacts', performedBy: admin.uid, performedByName: admin.name, role: 'admin', meta: { emails: contacts.emails.length, phones: contacts.phones.length } });
  return contacts;
});

/** A harmless message to the saved contacts, so the office can see that it really arrives. */
export const testSosAlert = onCall({ timeoutSeconds: 45 }, async (request) => {
  const admin = await requirePermission(request.auth, 'system');
  requireAction(admin, 'Settings', 'edit');
  return tellContacts('Test · NESAM SOS', `This is a test of the SOS message, sent by ${admin.name}. No one needs help.`);
});

// ── Low ratings ──────────────────────────────────────────────────────────

/** Run after a low rating is counted. Never fails the rating itself (the caller catches). */
export async function applyLowRatingRule(driverId: string): Promise<void> {
  const rule = lowRatingRuleOf(await settingsData());
  if (!rule.on || !driverId) return;
  const ref = db.doc(`drivers/${driverId}`);
  const driver = (await ref.get()).data();
  if (!driver) return;
  const rows = await db.collection('driverRatings').where('driverId', '==', driverId).limit(500).get();
  const ratings: CountedRating[] = rows.docs.map((d) => {
    const r = d.data();
    return { stars: Number(r.stars), atMs: millis(r.createdAt), service: autoTripTypeOf({ tripType: r.tripType, service: r.serviceName }) };
  });
  const since = millis(driver.lowRatingActionAt);
  const reached = lowRatingsReached(rule, ratings, Date.now(), since);
  if (!reached) return;
  // A driver with a duty in hand is not suspended: they could not finish it.
  const holds = rule.action === 'suspend' && !(await db.collection('bookings').where('assignedDriverId', '==', driverId).where('status', 'in', ['Assigned', 'Ongoing']).limit(1).get()).empty;
  const suspend = rule.action === 'suspend' && !holds;
  const reason = `${reached} ratings of ${rule.stars} stars or less in ${rule.days} days`;
  const done = await db.runTransaction(async (tx) => {
    const now = (await tx.get(ref)).data();
    if (!now || millis(now.lowRatingActionAt) !== since || now.fleetStatus === 'Suspended') return false;
    // While the driver holds a duty the count is left as it is, so the next low rating tries the suspension again.
    tx.update(ref, {
      ...(holds ? {} : { lowRatingActionAt: Timestamp.now() }),
      // The same fields the office's own "Suspend ID" writes, so "Reactivate ID" undoes it (admin/src/domain/partners.ts).
      ...(suspend ? {
        accountStatus: 'Suspended', status: 'Suspended', fleetStatus: 'Suspended', presenceStatus: 'Offline', updatedAt: FieldValue.serverTimestamp(),
        statusHistory: FieldValue.arrayUnion({ action: 'Suspend ID', from: 'Active', to: 'Suspended', reason: 'Low ratings', remarks: reason, byName: 'Automatic rule', at: Timestamp.now() }),
      } : {}),
    });
    return true;
  });
  if (!done) return;
  const name = text(driver.name, 80) || 'A driver';
  await notifyAdmins({
    category: 'general', severity: 'warning', title: suspend ? `${name} suspended for low ratings` : `${name} reached the low rating limit`,
    message: holds ? `${reason}. Not suspended: a duty is in hand. Suspend from the driver's profile after it.` : `${reason}.`,
    dedupeKey: `low_rating_rule_${driverId}_${new Date().toISOString().slice(0, 10)}_${suspend}`, push: true,
  });
  if (suspend) {
    await notify({ recipientType: 'driver', recipientId: driverId, category: 'general', severity: 'critical', title: 'Account suspended', message: `Your account is suspended after low ratings (${reason}). Call the NESAM office.`, push: true });
    await audit({ action: 'driver_auto_suspended', entity: 'driver', entityId: driverId, performedBy: 'system', performedByName: 'Automatic rule', role: 'system', meta: { reason } });
  }
}
