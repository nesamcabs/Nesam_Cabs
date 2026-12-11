// Local duty ("continuous moving") for drivers.
//
// An owner driver or a vendor (fleet) driver goes on duty themselves (the Driver app's On Duty switch), in their paired
// vehicle, for Hourly Rental, Pickup & Drop or both. A fleet partner neither plans nor approves it. While the duty is on,
// the driver:
//   • takes a selfie ONCE for the duty (vehicleVerification.ts, shift sessions), not photos once per order;
//   • sees the local orders around them (localShiftBoard): the fleet's own unassigned local orders and the open NESAM
//     marketplace duties of the same kind, inside the duty area, with distance from where they are;
//   • takes them one after another (takeLocalOrder): a current order plus one next order, never two rentals at once;
//   • runs each order through the ordinary server trip workflow (trips.ts) — boarding OTP, start, end, kilometres, payments.
// The duty's totals are always worked out from its own bookings (shiftTotals), so they can never drift from what was billed
// and collected. Clients can read their own duties (firestore.rules) and never write them.
//
//   localDutyOptions   driver     cities to choose from
//   createLocalShift   driver     a duty from now (or with a chosen window), in their paired vehicle
//   endLocalShift      driver     end now, or after the orders in hand are finished
//   localShiftAction   driver     start (after the photo check), take a break, resume
//   localShiftBoard    driver     nearby orders for the duty (also records the driver's position)
//   takeLocalOrder     driver     take one order onto the duty
//   releaseLocalOrder  driver     hand an order back to the fleet before reaching the pickup
import { partnerRulesOf } from './domain/partnerRules';
import { VENDOR_DRIVER_DUTIES_PATH, dutyTypeBlocker } from './domain/vendorDriverDuties';
import { FLEET_DUTIES_OFF, fleetDutiesOn } from './fleetDuties';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { assertNotPaused } from './maintenance';
import { DocumentData, FieldValue, Timestamp, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { awaitingFulfilment } from './domain/advanceBooking';
import { tripSubStatusOf } from './domain/bookingFlow';
import { expiryMs, trustedLicenceExpiry, vehicleClassOf } from './domain/eligibility';
import {
  BOARD_LIMIT, LOCAL_MODE_LABEL, LocalMode, OPEN_SHIFT_STATUSES, OVERDUE_GRACE_MS, pickupGone, RADIUS_DEFAULT_KM, RADIUS_MAX_KM, RADIUS_MIN_KM,
  SHIFT_EARLY_START_MS, bookingDutyFacts, dutyLocalMode, immediateDuty, isPoint, kmBetween, localDutyProblem, localModeOf, offerDutyFacts, overlaps, queueProblem, radiusOf, servicesOf, shiftTotals, shiftWindowProblem,
} from './domain/localShift';
import { vendorAssignmentMet } from './vendorReliability';
import { commitmentFields } from './bookingLifecycle';
import { formatDateTime12, formatTime12, isoDateIST, pickupInstant } from './domain/time';
import { type SelfieRules, selfieDueAt, selfieFresh, selfieNeededText, selfieRulesOf, selfieTakenMs, selfieUsedMs } from './domain/selfieRules';
import { DUTY_VISIBILITY_PATH, bookingKindOf, dutyKindOf, panelOfDriver, panelShows, visibilityBlocker } from './domain/dutyVisibility';
import { sendCustomerMessage } from './customerComms';
import { assertDriverCategory, assertDriverEligible, assertScheduleFree, bookingDutyClass, driverAccessTo, loadHeldDuties, loadScheduleConfig } from './eligibility';
import { fuelRuleBlocker, fuelRuleOf } from './domain/fuelRule';
import { assertAudience, assignableVehicle, docId, eligibleClassesFor, money, prioritiseRepublished } from './marketplace';
import { VENDORS_ONLY_FOR_FLEET_DRIVER, audienceAllows, driverGroupBlocker, fleetDriverMayTake, offerAudienceOf } from './domain/publishing';
import { DISPATCHING, afterPriorityClaim, priorityClaimGate, priorityClaimWrites } from './priorityDispatch';
import { POSTING_MODES } from './claims';
import { vendorDocsComplete } from './domain/vendorDocs';
import { releaseBlocker, releaseConfigOf } from './release';
import { assertDutyWallet, assertPenaltiesAcknowledged } from './partnerOps';
import { assertDepositPriority } from './partnerMoneyRules';
import { depositDueOf, depositOpensAt } from './domain/securityDeposit';
import { notify, notifyInTx, pushAfterCommit, NotifyInput, inr } from './notify';
import { onlineDrivers, riderKindOf, type OnlineDriver, type RiderKind } from './riderVisibility';
import { approved, inIndia, requireAction, requireDuty, requirePermission, text } from './shared';

const SHIFTS = 'local_shifts';
/** A marketplace pickup is published rounded to two decimals (~1 km); allow for that when checking the duty area. */
const APPROX_TOLERANCE_KM = 2;
const VEHICLE_DOCS = [['insuranceExpiry', 'insurance'], ['fitnessExpiry', 'fitness certificate'], ['permitExpiry', 'permit'], ['pucExpiry', 'PUC certificate'], ['rcExpiry', 'registration']] as const;

const DRIVERS_RUN_LOCAL_DUTY = 'Drivers go on Local Duty themselves with On Duty in the Driver app. Fleet partners no longer plan it.';
const bad = (message: string, details?: unknown) => new HttpsError('invalid-argument', message, details);
const refused = (message: string, details?: unknown) => new HttpsError('failed-precondition', message, details);
const tsMs = (v: unknown): number | null => (v && typeof (v as Timestamp).toMillis === 'function' ? (v as Timestamp).toMillis() : null);
const code = (b: DocumentData, id: string) => text(b.bookingId) || id;
const servicesText = (list: LocalMode[]) => list.map((m) => LOCAL_MODE_LABEL[m]).join(' + ');
const windowText = (start: number, end: number) => `${formatDateTime12(new Date(start))} – ${formatTime12(new Date(end))}`;

/** An instant from the client: epoch milliseconds, or an ISO-8601 string with a zone. */
function instantOf(v: unknown, what: string): number {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return Math.round(v);
  if (typeof v === 'string' && /T.*(Z|[+-]\d\d:?\d\d)$/.test(v)) {
    const t = Date.parse(v);
    if (Number.isFinite(t)) return t;
  }
  throw bad(`Choose the ${what}.`);
}

interface Fix { lat: number; lng: number; accuracy: number | null }
function fixOf(v: unknown): Fix | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!inIndia(o.lat, o.lng)) return null;
  return { lat: o.lat as number, lng: o.lng as number, accuracy: typeof o.accuracy === 'number' && Number.isFinite(o.accuracy) ? Math.round(o.accuracy) : null };
}

async function activeDriver(uid: string | undefined) {
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const snap = await db.doc(`drivers/${uid}`).get();
  const d = snap.data();
  if (!snap.exists || !d || !approved(d.status) || d.fleetStatus === 'Suspended') throw new HttpsError('permission-denied', 'Your driver account is not active.');
  return { uid, data: d, name: text(d.name) || 'Driver' };
}

/** Break time so far, closing an open break at `now`. */
const breakSoFar = (s: DocumentData, now: number) => Math.max(0, Number(s.breakMs) || 0) + (s.paused && tsMs(s.pausedAt) ? Math.max(0, now - (tsMs(s.pausedAt) as number)) : 0);

function dutyNotice(s: DocumentData, shiftId: string, to: 'driver' | 'vendor', title: string, message: string, severity: NotifyInput['severity'] = 'info', push = true): NotifyInput {
  return {
    recipientType: to, recipientId: String(to === 'driver' ? s.driverId : s.vendorId), category: 'trips', severity, sound: 'general', title, message,
    cta: { label: to === 'driver' ? 'Open Local Taxi' : 'View trips', page: to === 'driver' ? 'local' : 'bookings' }, push, meta: { shiftId },
  };
}

// ── Vendor: plan and manage ─────────────────────────────────────────────────

export const localDutyOptions = onCall(async (request) => {
  const uid = request.auth?.uid;
  const v = uid ? await db.doc(`vendors/${uid}`).get() : null;
  if (!(v?.exists && approved(v.data()!.status))) await activeDriver(uid);
  const snap = await db.collection('locations').where('type', '==', 'City').where('status', '==', 'Active').get();
  const cities = snap.docs
    .map((d) => {
      const l = d.data();
      return { id: d.id, name: text(l.name || l.city, 80), state: text(l.state, 60), hasCentre: inIndia(l.lat, l.lng) };
    })
    .filter((c) => c.name)
    .sort((a, b) => a.name.localeCompare(b.name));
  return { cities, radius: { default: RADIUS_DEFAULT_KM, min: RADIUS_MIN_KM, max: RADIUS_MAX_KM } };
});

export const createLocalShift = onCall({ timeoutSeconds: 60 }, async (request) => {
  const input = request.data ?? {};
  const uid = request.auth?.uid;
  if (uid) await assertNotPaused('createLocalShift', uid);
  // A duty is the driver's own, in their paired vehicle: a fleet partner neither plans nor approves it.
  // A person with both records goes on duty as a driver; only a call made as the fleet partner is refused.
  const [vendorSnap, ownSnap] = uid ? await Promise.all([db.doc(`vendors/${uid}`).get(), db.doc(`drivers/${uid}`).get()]) : [null, null];
  if (vendorSnap?.exists && (!ownSnap?.exists || (input.driverId && input.driverId !== uid))) throw new HttpsError('permission-denied', DRIVERS_RUN_LOCAL_DUTY, { code: 'vendor-local-duty-removed' });
  const me = await activeDriver(uid);
  const fleetId = text(me.data.vendorId);
  let vendor: { uid: string; data: DocumentData; name: string };
  if (fleetId) {
    const vs = await db.doc(`vendors/${fleetId}`).get();
    if (!vs.exists || !approved(vs.data()!.status)) throw refused('Your fleet partner account is not active.');
    vendor = { uid: vs.id, data: vs.data()!, name: text(vs.data()!.companyName || vs.data()!.name) || 'Your fleet partner' };
  } else {
    // An owner-driver runs the duty on their own account, in their own attached vehicle.
    vendor = { uid: '', data: {}, name: '' };
  }
  const driverId = me.uid;
  const paired = text(input.vehicleId) || text(me.data.assignedVehicleId);
  // An owner-driver cannot link the vehicle themselves: say which vehicle, and who has to act.
  const registered = text(me.data.vehicleNumber, 20);
  if (!paired) throw refused(fleetId ? 'Ask your fleet partner to pair a vehicle with you first.' : `NESAM has not linked ${registered ? `your vehicle ${registered}` : 'a vehicle'} to your account yet. Ask NESAM to link and approve it, then try again.`, { code: 'no-vehicle' });
  const vehicleId = docId(paired, 'vehicle');
  // The Driver app's On Duty switch: a duty from now that the driver never has to set up. It lasts as long as a duty may,
  // its area follows the driver, and a selfie already taken today counts for it.
  const auto = input.auto === true;
  const services = servicesOf(input.services);
  if (!services.length) throw bad('Choose Local, Rental or both.');
  const now = Date.now();
  const startMs = auto || input.startsAt == null || input.startsAt === 'now' ? now : instantOf(input.startsAt, 'start time');
  // The office's limits (Rules & Limits): how long a duty may run, and how wide an automatic duty's area is.
  const limits = partnerRulesOf((await db.doc('settings/operations').get()).data());
  const shiftMaxMs = limits.shiftMaxHours * 3600000;
  let endMs = auto ? startMs + shiftMaxMs : instantOf(input.endsAt, 'end time');
  const problem = shiftWindowProblem(startMs, endMs, now, true, shiftMaxMs);
  if (problem) throw bad(problem);
  const radiusKm = radiusOf(input.radiusKm ?? limits.dutyRadiusKm);
  const note = text(input.note, 200);

  // The city: a master City (its centre, when saved, is the duty centre), or a name typed by the partner — then the duty
  // centre is where the driver starts the duty.
  let city: { id: string; name: string; state: string; centre: { lat: number; lng: number } | null };
  const cityId = typeof input.cityId === 'string' && input.cityId ? docId(input.cityId, 'city') : '';
  if (cityId) {
    const c = await db.doc(`locations/${cityId}`).get();
    const l = c.data();
    if (!c.exists || !l || l.type !== 'City' || l.status !== 'Active') throw bad('Choose an active city.');
    city = { id: c.id, name: text(l.name || l.city, 80), state: text(l.state, 60), centre: inIndia(l.lat, l.lng) ? { lat: l.lat as number, lng: l.lng as number } : null };
  } else {
    const name = text(input.cityName, 80);
    if (name.length < 2) throw bad('Choose the city for this local duty.');
    city = { id: '', name, state: '', centre: null };
  }

  const ref = db.collection(SHIFTS).doc();
  const pushes: { id: string; input: NotifyInput }[] = [];
  let verified = false;
  await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [driverSnap, driverShifts, vehicleShifts, recent, opsSnap] = await Promise.all([
      tx.get(db.doc(`drivers/${driverId}`)),
      tx.get(db.collection(SHIFTS).where('driverId', '==', driverId).where('status', 'in', [...OPEN_SHIFT_STATUSES])),
      tx.get(db.collection(SHIFTS).where('vehicleId', '==', vehicleId).where('status', 'in', [...OPEN_SHIFT_STATUSES])),
      auto ? tx.get(db.collection(SHIFTS).where('driverId', '==', driverId).orderBy('startsAt', 'desc').limit(20)) : Promise.resolve(null),
      tx.get(db.doc('settings/operations')),
    ]);
    const selfieRules = selfieRulesOf(opsSnap.data());
    // A duty a fleet partner planned before drivers ran their own, and never started, no longer holds the driver or the car.
    const retired = new Map([...driverShifts.docs, ...vehicleShifts.docs].filter((x) => auto && x.data().status === 'Scheduled' && x.data().createdByRole === 'vendor').map((x) => [x.id, x.ref]));
    const openShifts = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => docs.filter((x) => !retired.has(x.id));
    if (auto) {
      // It stops where a duty already planned for this driver or vehicle begins.
      for (const x of openShifts([...driverShifts.docs, ...vehicleShifts.docs])) {
        const next = tsMs(x.data().startsAt) ?? 0;
        if (next > startMs && next < startMs + shiftMaxMs) endMs = Math.min(endMs, next);
      }
      const short = shiftWindowProblem(startMs, endMs, now, true, shiftMaxMs);
      if (short) throw refused('A local duty already planned for you starts within the hour. It appears here when it is time.');
    }
    // The last selfie is carried onto the new duty while it still counts for the duty's services (Admin → Driver
    // verification: once a day, or until a ride uses it); with the selfie switched off none is needed.
    const lastSelfie = recent?.docs.map((x) => x.data().verification).filter((v) => selfieTakenMs(v) !== null).sort((a, b) => (selfieTakenMs(b) ?? 0) - (selfieTakenMs(a) ?? 0))[0] ?? null;
    // The same selfie may have been carried over several duties: any of them may have used it on a ride.
    const used = lastSelfie ? Math.max(0, ...recent!.docs.filter((x) => selfieTakenMs(x.data().verification) === selfieTakenMs(lastSelfie)).map((x) => selfieUsedMs(x.data()) ?? 0)) || null : null;
    const selfie = lastSelfie && selfieFresh(selfieTakenMs(lastSelfie), services, selfieRules, now, used) ? lastSelfie : null;
    const due = selfieDueAt(selfieTakenMs(selfie), services, selfieRules, used);
    verified = !!selfie || due === null;
    const d = driverSnap.data();
    if (!driverSnap.exists || !d || (d.vendorId || '') !== vendor.uid) throw refused('Choose a driver from your own fleet.');
    const name = text(d.name) || 'This driver';
    if (!approved(d.status)) throw refused(`${name} is not approved by NESAM yet.`);
    if (d.fleetStatus === 'Suspended') throw refused(`${name} is suspended in your fleet.`);
    // The licence date NESAM approved: a renewed date waiting for review does not count yet (DVF-01).
    const licence = expiryMs(trustedLicenceExpiry(d));
    if (licence !== null && licence < endMs) throw refused(`${name}'s driving licence expires before this duty ends.`);
    const vehicle = await assignableVehicle(tx, vehicleId, vendor.uid, driverId);
    for (const [field, what] of VEHICLE_DOCS) {
      const at = expiryMs(vehicle.data[field]);
      if (at !== null && at < endMs) throw refused(`${vehicle.number}: the ${what} expires before this duty ends. Renew it first.`);
    }
    const mine = { start: startMs, end: endMs };
    const clash = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => docs.find((x) => overlaps(mine, { start: tsMs(x.data().startsAt) ?? 0, end: tsMs(x.data().endsAt) ?? 0 }));
    const dc = clash(openShifts(driverShifts.docs));
    if (dc) throw refused(`${name} already has local duty ${windowText(tsMs(dc.data().startsAt) ?? 0, tsMs(dc.data().endsAt) ?? 0)}. Change or end it first.`, { shiftId: dc.id });
    const vc = clash(openShifts(vehicleShifts.docs));
    if (vc) throw refused(`${vehicle.number} is already on local duty ${windowText(tsMs(vc.data().startsAt) ?? 0, tsMs(vc.data().endsAt) ?? 0)}.`, { shiftId: vc.id });

    const stamp = FieldValue.serverTimestamp();
    const vClass = vehicleClassOf({ vehicleClass: vehicle.data.vehicleClass, category: vehicle.data.category, make: vehicle.data.make, model: vehicle.data.model, name: vehicle.data.name, seatingCapacity: vehicle.data.seatingCapacity });
    const record = {
      id: ref.id, vendorId: vendor.uid, vendorName: vendor.name,
      driverId, driverName: name, driverPhone: text(d.phone, 20),
      vehicleId: vehicle.id, vehicleNumber: vehicle.number, vehicleCategory: text(vehicle.data.category || vehicle.data.vehicleClass, 40), vehicleClass: vClass ?? '',
      cityId: city.id, cityName: city.name, cityState: city.state, centre: city.centre, centreSource: city.centre ? 'city' : 'pending', radiusKm, services,
      date: isoDateIST(new Date(startMs)), startsAt: Timestamp.fromMillis(startMs), endsAt: Timestamp.fromMillis(endMs),
      status: 'Scheduled', paused: false, pausedAt: null, breakMs: 0, verification: selfie, releases: 0, orderIds: [], auto,
      // When the next selfie is due (the Driver app's prompt); null when the selfie is switched off. The server always re-checks.
      selfieDueAt: due === null ? null : Timestamp.fromMillis(due),
      ...(selfie && used ? { selfieUsedAt: Timestamp.fromMillis(used) } : {}),
      stats: shiftTotals([]), note, createdBy: driverId, createdByRole: 'driver', createdAt: stamp, updatedAt: stamp,
    };
    for (const old of retired.values()) tx.update(old, { status: 'Cancelled', endedAt: stamp, endedBy: 'system', endReason: 'Drivers now run their own local duty.', updatedAt: stamp });
    tx.create(ref, record);
    auditInTx(tx, {
      action: 'local_duty_planned', entity: 'local_shift', entityId: ref.id, performedBy: driverId, performedByName: name, role: 'driver',
      next: { driverId, vehicleId: vehicle.id, city: city.name, services, startsAt: startMs, endsAt: endMs, radiusKm },
    });
  });
  return { ok: true, shiftId: ref.id, verified };
});

/** The driver's own. With no order in hand the duty ends now; otherwise no new order can be taken and it ends after them. */
export const endLocalShift = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const shiftId = docId(request.data?.shiftId, 'duty');
  const reason = text(request.data?.reason, 200);
  const ref = db.doc(`${SHIFTS}/${shiftId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, held] = await Promise.all([tx.get(ref), tx.get(db.collection('bookings').where('localShiftId', '==', shiftId).where('status', 'in', ['Assigned', 'Ongoing']))]);
    const s = snap.data();
    if (!snap.exists || !s) throw new HttpsError('not-found', 'This local duty no longer exists.');
    if (s.driverId !== uid) throw new HttpsError('permission-denied', 'This local duty is not yours.');
    const by = 'driver';
    if (!OPEN_SHIFT_STATUSES.includes(s.status)) return { status: String(s.status), already: true };
    const now = Date.now();
    const stamp = FieldValue.serverTimestamp();
    const who = text(s.driverName) || 'The driver';
    let status: string;
    if (s.status === 'Scheduled') {
      tx.update(ref, { status: 'Cancelled', endedAt: stamp, endedBy: by, endReason: reason, updatedAt: stamp });
      status = 'Cancelled';
    } else if (held.empty) {
      tx.update(ref, { status: 'Ended', endedAt: stamp, endedBy: by, endReason: reason, paused: false, pausedAt: null, breakMs: breakSoFar(s, now), updatedAt: stamp });
      status = 'Ended';
    } else {
      if (s.endRequestedAt) return { status: 'Ending', already: true, open: held.size };
      tx.update(ref, { endRequestedAt: stamp, endRequestedBy: by, endReason: reason, updatedAt: stamp });
      status = 'Ending';
    }
    auditInTx(tx, { action: status === 'Ending' ? 'local_duty_end_requested' : 'local_duty_ended', entity: 'local_shift', entityId: shiftId, performedBy: uid, performedByName: who, role: by, previous: { status: s.status }, next: { status }, reason });
    return { status, open: held.size };
  });
  await pushAfterCommit(pushes);
  if (out.status === 'Ended') await refreshShiftSummary(shiftId).catch((err) => console.warn('local duty summary failed', err));
  return out;
});

// ── Driver: run the duty ────────────────────────────────────────────────────

export const localShiftAction = onCall(async (request) => {
  const driver = await activeDriver(request.auth?.uid);
  const input = request.data ?? {};
  const shiftId = docId(input.shiftId, 'duty');
  const action = input.action === 'pause' || input.action === 'resume' ? input.action : input.action === 'start' ? 'start' : null;
  if (!action) throw bad('Choose start, pause or resume.');
  const fix = fixOf(input.location);
  const ref = db.doc(`${SHIFTS}/${shiftId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, opsSnap] = await Promise.all([tx.get(ref), tx.get(db.doc('settings/operations'))]);
    const s = snap.data();
    if (!snap.exists || !s || s.driverId !== driver.uid) throw new HttpsError('not-found', 'This local duty is not assigned to you.');
    const now = Date.now();
    const stamp = FieldValue.serverTimestamp();
    const taken = selfieTakenMs(s.verification);
    const selfieOk = selfieFresh(taken, servicesOf(s.services), selfieRulesOf(opsSnap.data()), now, selfieUsedMs(s));
    const startMs = tsMs(s.startsAt) ?? now;
    const endMs = tsMs(s.endsAt) ?? now;
    if (action === 'start') {
      if (s.status === 'Active') return { ok: true, status: 'Active', already: true };
      if (s.status !== 'Scheduled') throw refused('This local duty is closed.');
      if (now >= endMs) throw refused('This local duty’s time is over. Ask your fleet partner to plan a new one.');
      if (now < startMs - SHIFT_EARLY_START_MS) throw refused(`You can start this duty from ${formatTime12(new Date(startMs - SHIFT_EARLY_START_MS))}.`, { code: 'too-early' });
      if (!selfieOk) throw refused(selfieNeededText(taken), { code: 'verification-required', shiftId });
      const centre = isPoint(s.centre) ? s.centre : fix ? { lat: fix.lat, lng: fix.lng } : null;
      if (!centre) throw refused('Turn on location so the duty area can be set around you.', { code: 'location-required' });
      // The vehicle must still be in service and approved now.
      await assignableVehicle(tx, String(s.vehicleId), String(s.vendorId), driver.uid);
      tx.update(ref, {
        status: 'Active', startedAt: stamp, centre, ...(isPoint(s.centre) ? {} : { centreSource: 'driver' }),
        ...(fix ? { lastLocation: { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, at: Timestamp.now() } } : {}), paused: false, pausedAt: null, updatedAt: stamp,
      });
      tx.update(db.doc(`drivers/${driver.uid}`), { presenceStatus: 'Online', presenceUpdatedAt: stamp });
      return { ok: true, status: 'Active' };
    }
    if (s.status !== 'Active') throw refused('Start the duty first.');
    if (action === 'pause') {
      if (s.paused) return { ok: true, paused: true, already: true };
      tx.update(ref, { paused: true, pausedAt: stamp, updatedAt: stamp });
      return { ok: true, paused: true };
    }
    if (!s.paused) return { ok: true, paused: false, already: true };
    if (s.pausedBy === 'office') throw refused(`The NESAM office paused this duty${s.pauseReason ? `: ${text(s.pauseReason)}` : ''}. Call the office to resume.`, { code: 'paused-by-office' });
    if (!selfieOk) throw refused(selfieNeededText(taken), { code: 'verification-required', shiftId });
    tx.update(ref, { paused: false, pausedAt: null, breakMs: breakSoFar(s, now), updatedAt: stamp });
    return { ok: true, paused: false };
  });
  await pushAfterCommit(pushes);
  return out;
});

export interface BoardOrder {
  id: string;
  code: string;
  source: 'fleet' | 'marketplace';
  mode: LocalMode;
  pickup: { name: string; address: string; lat: number; lng: number; approx: boolean };
  drop: { name: string; lat: number | null; lng: number | null } | null;
  pickupAtMs: number | null;
  overdue: boolean;
  tripKm: number;
  awayKm: number;
  rentalHours: number | null;
  includedKm: number | null;
  fare: number;
  /** A published NESAM duty's partner pay (absent on a fleet partner's own order). */
  payout?: number;
  paymentMethod: string;
  vehicleCategory: string;
}

/** Nearby local orders the driver can take now, closest first. Also records where the driver is. */
export const localShiftBoard = onCall({ timeoutSeconds: 30 }, async (request) => {
  const driver = await activeDriver(request.auth?.uid);
  const shiftId = docId(request.data?.shiftId, 'duty');
  const fix = fixOf(request.data?.location);
  const ref = db.doc(`${SHIFTS}/${shiftId}`);
  const snap = await ref.get();
  const s = snap.data();
  if (!snap.exists || !s || s.driverId !== driver.uid) throw new HttpsError('not-found', 'This local duty is not assigned to you.');
  const now = Date.now();
  if (fix && s.status === 'Active') {
    await ref.update({ lastLocation: { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, at: Timestamp.now() } }).catch(() => null);
  }
  const closed = (reason: string) => ({ open: false, reason, orders: [] as BoardOrder[], serverTime: now, radiusKm: radiusOf(s.radiusKm), centre: isPoint(s.centre) ? s.centre : null });
  if (s.status !== 'Active') return closed(s.status === 'Scheduled' ? 'Start the duty to see orders.' : 'This duty is closed.');
  if (s.endRequestedAt) return closed('The duty is ending. Finish the orders in hand.');
  if (s.paused) return closed('You are on a break. Resume to see orders.');
  // Owner and vendor drivers are offered orders only while online (starting a duty puts them online).
  if (driver.data.presenceStatus === 'Offline') return closed('Go online to see orders.');
  const endMs = tsMs(s.endsAt) ?? now;
  if (now >= endMs) return closed('The duty time is over. Finish the orders in hand.');
  const centre = isPoint(s.centre) ? s.centre : fix;
  if (!centre) return closed('Turn on location to see nearby orders.');
  const here = fix ?? centre;
  const radiusKm = radiusOf(s.radiusKm);
  const services = servicesOf(s.services);
  const vClass = text(s.vehicleClass);

  const [fleet, market, settings, vendorSnap, officeDuties, visibility] = await Promise.all([
    s.vendorId ? db.collection('bookings').where('assignedVendorId', '==', s.vendorId).where('status', '==', 'Confirmed').limit(200).get() : Promise.resolve(null),
    db.collection('marketplace_trips').where('status', 'in', ['Open', 'Bidding']).limit(300).get(),
    db.doc('settings/operations').get(),
    s.vendorId ? db.doc(`vendors/${s.vendorId}`).get() : Promise.resolve(null),
    db.doc(VENDOR_DRIVER_DUTIES_PATH).get(),
    db.doc(DUTY_VISIBILITY_PATH).get(),
  ]);
  if (s.vendorId && !fleetDutiesOn(vendorSnap?.data())) return closed(FLEET_DUTIES_OFF);
  const panel = panelOfDriver(driver.data);
  const chosen = (b: DocumentData) => (b.pickupChoice === 'now' ? true : b.pickupChoice === 'scheduled' ? false : undefined);
  const orders: BoardOrder[] = [];
  const seen = new Set<string>();
  const dutyCar = (await db.doc(`vehicles/${text(s.vehicleId, 128) || '-'}`).get()).data();
  const fuelRule = fuelRuleOf(settings.data());
  const classOk = (b: DocumentData) => {
    const classes = eligibleClassesFor(bookingDutyClass(b));
    return (!classes.length || !vClass || classes.includes(vClass)) && !!dutyCar && driverAccessTo(driver.data, dutyCar, b, visibility.data()) === 'accept' && !fuelRuleBlocker(fuelRule, b, dutyCar);
  };

  for (const d of fleet?.docs ?? []) {
    const b = d.data();
    if (b.assignedDriverId || tripSubStatusOf(b) !== 'Not Started') continue;
    // A Vendors-only duty the vendor has claimed waits for the vendor to assign it.
    if (!fleetDriverMayTake(b.publishAudience, b.publishDriverGroup)) continue;
    const mode = dutyLocalMode(bookingDutyFacts(b));
    if (!mode || !services.includes(mode) || !classOk(b)) continue;
    if (dutyTypeBlocker(officeDuties.data(), driver.uid, driver.data, b, mode)) continue;
    const pick = { lat: Number(b.pickupLat), lng: Number(b.pickupLng) };
    if (!isPoint(pick) || kmBetween(pick, centre) > radiusKm) continue;
    const at = pickupInstant(b)?.getTime() ?? null;
    if (!panelShows(visibility.data(), panel, bookingKindOf(b, chosen(b), null, at, now))) continue;
    if (at !== null && (at < now - OVERDUE_GRACE_MS || at > endMs)) continue;
    seen.add(d.id);
    orders.push(orderOf(d.id, b, 'fleet', mode, { ...pick, approx: false }, here, at, now));
  }

  // Open NESAM duties of the same kind: the partner may take them through its driver, on the published terms.
  // A fleet driver takes them for the fleet partner; an owner-driver for themselves.
  const owner = !s.vendorId;
  const vendor = vendorSnap?.data();
  const marketOpen = owner ? true : !!vendor && approved(vendor.status) && vendorDocsComplete(vendor);
  if (marketOpen) {
    const release = releaseConfigOf(settings.data());
    // Security Deposit → "Paid first": until the minutes pass, the list leaves out a new duty for a holder who has not paid.
    const holder = owner ? `driver_${driver.uid}` : `vendor_${s.vendorId}`;
    const [depositPolicy, depositRecord] = (await db.getAll(db.doc('settings/security_deposit'), db.doc(`partner_deposits/${holder}`))).map((d) => d.data());
    const unpaid = depositDueOf(owner ? 'driver' : 'vendor', depositPolicy, depositRecord) > 0;
    const candidates: { id: string; o: DocumentData; mode: LocalMode; pick: { lat: number; lng: number }; at: number }[] = [];
    // A priority duty is not on the Open feed: the ones offered to this driver join the list.
    const offered: { id: string; data: () => DocumentData }[] = [];
    {
      const mine = await db.collection('dispatch_offers').where('driverId', '==', driver.uid).where('status', '==', 'Offered').limit(20).get();
      const trips = await Promise.all(mine.docs.map((d) => db.doc(`marketplace_trips/${text(d.data().bookingId, 128)}`).get()));
      for (const t of trips) if (t.exists && t.data()!.status === DISPATCHING) offered.push({ id: t.id, data: () => t.data()! });
    }
    for (const d of [...market.docs, ...offered]) {
      if (seen.has(d.id)) continue;
      const o = d.data();
      const priority = o.status === DISPATCHING;
      if ((owner ? !audienceAllows(o, 'driver') : !fleetDriverMayTake(offerAudienceOf(o))) || driverGroupBlocker(o, !owner)) continue;
      // A partner whose commitment on this duty failed does not get it again (owner driver, vendor driver or vendor).
      if (Array.isArray(o.excludedPartners) && (o.excludedPartners.includes(driver.uid) || (!owner && o.excludedPartners.includes(s.vendorId)))) continue;
      // Owner and vendor drivers both come in on the drivers' side (as in claimMarketplaceDuty); a vendor driver's vendor is paid.
      const rating = typeof driver.data.rating === 'number' ? driver.data.rating : null;
      const mode = dutyLocalMode(offerDutyFacts(o));
      if (!mode || !services.includes(mode)) continue;
      if (dutyTypeBlocker(officeDuties.data(), driver.uid, driver.data, o, mode)) continue;
      if (o.mode && !POSTING_MODES.includes(o.mode)) continue;
      const pick = { lat: Number(o.pickup?.lat), lng: Number(o.pickup?.lng) };
      if (!isPoint(pick) || kmBetween(pick, centre) > radiusKm + APPROX_TOLERANCE_KM) continue;
      const at = tsMs(o.pickupAt);
      if (!at || at > endMs || pickupGone(o.rideNow, at, tsMs(o.claimCutoffAt), now)) continue;
      // A scheduled duty waits on Bookings, not here.
      if (!immediateDuty(mode, o.rideNow, tsMs(o.publishedAt), at, now)) continue;
      if (!panelShows(visibility.data(), panel, dutyKindOf(offerDutyFacts(o), o, o.rideNow, tsMs(o.publishedAt), at, now))) continue;
      const cutoff = tsMs(o.cutoffAt);
      if (cutoff && now > cutoff) continue;
      const classes: string[] = Array.isArray(o.eligibleVehicleClasses) ? o.eligibleVehicleClasses : [];
      if (classes.length && vClass && !classes.includes(vClass)) continue;
      if (!dutyCar || driverAccessTo(driver.data, dutyCar, o, visibility.data()) !== 'accept') continue;
      if (!(money(o.offeredPayout) > 0)) continue;
      if (!priority && releaseBlocker(release, 'driver', rating, tsMs(o.publishedAt) ?? 0, now)) continue;
      if (!priority && unpaid && now < depositOpensAt(depositPolicy, tsMs(o.publishedAt) ?? 0)) continue;
      candidates.push({ id: d.id, o, mode, pick, at });
    }
    candidates.sort((a, b) => kmBetween(here, a.pick) - kmBetween(here, b.pick));
    const top = candidates.slice(0, BOARD_LIMIT);
    const bookings = top.length ? await db.getAll(...top.map((c) => db.doc(`bookings/${c.id}`))) : [];
    top.forEach((c, i) => {
      const b = bookings[i]?.data();
      if (!b || !awaitingFulfilment(b) || b.fareVerified !== true || fuelRuleBlocker(fuelRule, b, dutyCar)) return;
      orders.push(orderOf(c.id, b, 'marketplace', c.mode, { ...c.pick, approx: true }, here, c.at, now, c.o));
    });
  }

  orders.sort((a, b) => a.awayKm - b.awayKm || (a.pickupAtMs ?? Infinity) - (b.pickupAtMs ?? Infinity));
  // DVF-07: a vendor's driver is never sent the partner payout (it is the vendor's commercial term).
  const shown = driver.data.vendorId ? orders.map(({ payout: _payout, ...o }) => o as BoardOrder) : orders;
  return { open: true, reason: '', orders: shown.slice(0, BOARD_LIMIT), serverTime: now, radiusKm, centre, marketplace: marketOpen, owner };
});

function orderOf(id: string, b: DocumentData, source: BoardOrder['source'], mode: LocalMode, pick: { lat: number; lng: number; approx: boolean }, here: { lat: number; lng: number }, at: number | null, now: number, offer?: DocumentData): BoardOrder {
  const p = b.pricing && typeof b.pricing === 'object' ? b.pricing : {};
  const dropPoint = { lat: Number(offer ? offer.drop?.lat : b.dropLat), lng: Number(offer ? offer.drop?.lng : b.dropLng) };
  return {
    id, code: code(b, id), source, mode,
    // A published duty shows the area only until it is taken (as on the marketplace); a fleet order is already the partner's.
    pickup: { name: text(b.pickup, 120) || 'Pickup', address: source === 'fleet' ? text(b.pickupAddress, 240) : '', lat: pick.lat, lng: pick.lng, approx: pick.approx },
    drop: mode === 'rental' ? null : { name: text(b.drop, 120) || 'Drop', lat: isPoint(dropPoint) ? dropPoint.lat : null, lng: isPoint(dropPoint) ? dropPoint.lng : null },
    // A published "Ride now" still waiting for a driver is wanted now, not running late.
    ...(offer?.rideNow === true && at !== null && at < now ? { pickupAtMs: now, overdue: false } : { pickupAtMs: at, overdue: at !== null && at < now }),
    tripKm: Math.round(money(b.distanceKm) * 10) / 10,
    awayKm: Math.round(kmBetween(here, pick) * 10) / 10,
    rentalHours: mode === 'rental' && Number(p.rentalHours) > 0 ? Number(p.rentalHours) : null,
    includedKm: Number(p.includedKm) > 0 ? Number(p.includedKm) : null,
    fare: money(b.fare), paymentMethod: text(b.paymentMethod, 20) || 'Cash', vehicleCategory: text(b.vehicleCategory || b.vehicle, 40),
    ...(offer ? { payout: money(offer.offeredPayout) } : {}),
  };
}

/** The pre-trip evidence of the duty, copied onto an order so the order needs no photo check of its own. */
function inheritedVerification(s: DocumentData, shiftId: string, bookingId: string, driverId: string) {
  const v = s.verification ?? {};
  return {
    bookingId, tripId: bookingId, driverId, vehicleId: text(s.vehicleId), vehicleNumber: text(s.vehicleNumber), sessionId: text(v.sessionId), status: 'Submitted',
    inheritedFromShift: shiftId, riskLevel: text(v.riskLevel) || 'low', riskScore: typeof v.riskScore === 'number' ? v.riskScore : 0, flagged: v.flagged === true,
    driverSelfiePhoto: text(v.photos?.selfie, 600), vehicleFrontPhoto: text(v.photos?.front, 600), vehicleRearPhoto: text(v.photos?.rear, 600), vehicleInteriorPhoto: text(v.photos?.interior, 600),
    submittedAt: v.submittedAt ?? Timestamp.now(), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
  };
}

/**
 * What a ride joining the duty writes on it: its selfie is now used, and when the next one is due. Only "every duty"
 * services care; the Driver app asks for the new selfie once the ride is over.
 */
function selfieSpent(s: DocumentData, rules: SelfieRules, nowMs: number) {
  const due = selfieDueAt(selfieTakenMs(s.verification), servicesOf(s.services), rules, nowMs);
  return { selfieUsedAt: Timestamp.fromMillis(nowMs), selfieDueAt: due === null ? null : Timestamp.fromMillis(due) };
}

/** Booking fields that put an order on a duty. */
function dutyFields(s: DocumentData, shiftId: string, mode: LocalMode, source: string) {
  const v = s.verification ?? {};
  return {
    localShiftId: shiftId,
    localShift: { id: shiftId, mode, source, city: text(s.cityName), takenAt: Timestamp.now() },
    vehicleVerification: { status: 'Submitted', riskLevel: text(v.riskLevel) || 'low', flagged: v.flagged === true, submittedAt: v.submittedAt ?? Timestamp.now(), source: 'local_duty', shiftId },
    preTrip: { driverSelfie: text(v.photos?.selfie, 600), vehicleFront: text(v.photos?.front, 600), vehicleRear: text(v.photos?.rear, 600), vehicleInterior: text(v.photos?.interior, 600), odometerReading: null, capturedAt: v.submittedAt?.toDate?.()?.toISOString?.() ?? '', sessionId: text(v.sessionId), shiftId },
  };
}

interface HeldRow { id: string; code: string; mode: LocalMode | null; status: string; subStatus: string }
const heldRows = (docs: FirebaseFirestore.QueryDocumentSnapshot[]): HeldRow[] =>
  docs.map((d) => ({ id: d.id, code: code(d.data(), d.id), mode: dutyLocalMode(bookingDutyFacts(d.data())), status: String(d.data().status), subStatus: tripSubStatusOf(d.data()) }));

/**
 * An immediate Local / Rental duty accepted outside the Local Duty screen (the ring, claimMarketplaceDuty): the driver must
 * be online on a running Local Duty that serves it (order type, duty vehicle category, service area, room for one more).
 * Reads only: call it before the transaction's first write. The accept then joins the order to that duty.
 */
export async function localDutyForAccept(
  tx: Transaction, driver: { id: string; presenceStatus?: unknown }, b: DocumentData, bookingId: string,
  need: { mode: LocalMode; classes: readonly string[] }, nowMs: number,
) {
  if (driver.presenceStatus === 'Offline') throw refused('Go online to take orders.', { code: 'offline' });
  const [active, opsSnap] = await Promise.all([
    tx.get(db.collection(SHIFTS).where('driverId', '==', driver.id).where('status', '==', 'Active').limit(1)),
    tx.get(db.doc('settings/operations')),
  ]);
  const found = active.docs[0];
  const s = found?.data();
  const selfieRules = selfieRulesOf(opsSnap.data());
  const taken = selfieTakenMs(s?.verification);
  if (found && s && s.status === 'Active' && !selfieFresh(taken, [need.mode], selfieRules, nowMs, selfieUsedMs(s))) throw refused(selfieNeededText(taken), { code: 'verification-required', shiftId: found.id });
  const problem = localDutyProblem(s, { ...need, pickup: { lat: Number(b.pickupLat), lng: Number(b.pickupLng) }, pickupMs: pickupInstant(b)?.getTime() ?? null }, nowMs, selfieRules);
  if (!found || !s || problem) throw refused(problem || 'Go on duty to take immediate Local and Rental orders.', { code: 'local-duty-required' });
  const shiftId = found.id;
  const inShift = await tx.get(db.collection('bookings').where('localShiftId', '==', shiftId).where('status', 'in', ['Assigned', 'Ongoing']));
  const full = queueProblem(heldRows(inShift.docs.filter((x) => x.id !== bookingId)), need.mode, partnerRulesOf(opsSnap.data()).maxHeldOrders);
  if (full) throw refused(full, { code: 'queue-full' });
  return {
    shiftId,
    shiftRef: db.doc(`${SHIFTS}/${shiftId}`),
    /** Written on the duty with the order: this ride has used the duty's selfie. */
    spent: selfieSpent(s, selfieRules, nowMs),
    vehicleId: String(s.vehicleId),
    /** Orders already on this duty do not clash with the next one. */
    outside: (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => docs.filter((x) => x.data().localShiftId !== shiftId),
    bookingFields: dutyFields(s, shiftId, need.mode, 'marketplace'),
    verification: inheritedVerification(s, shiftId, bookingId, driver.id),
  };
}

export const takeLocalOrder = onCall({ timeoutSeconds: 60 }, async (request) => {
  const driver = await activeDriver(request.auth?.uid);
  const shiftId = docId(request.data?.shiftId, 'duty');
  const bookingId = docId(request.data?.bookingId, 'order');
  const shiftRef = db.doc(`${SHIFTS}/${shiftId}`);
  const ref = db.doc(`bookings/${bookingId}`);
  const market = db.doc(`marketplace_trips/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];

  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [shiftSnap, snap, m, inShift, bids, cfg, opsSnap, officeDuties, visibility] = await Promise.all([
      tx.get(shiftRef), tx.get(ref), tx.get(market),
      tx.get(db.collection('bookings').where('localShiftId', '==', shiftId).where('status', 'in', ['Assigned', 'Ongoing'])),
      tx.get(market.collection('bids')), loadScheduleConfig(tx), tx.get(db.doc('settings/operations')), tx.get(db.doc(VENDOR_DRIVER_DUTIES_PATH)), tx.get(db.doc(DUTY_VISIBILITY_PATH)),
    ]);
    const s = shiftSnap.data();
    if (!shiftSnap.exists || !s || s.driverId !== driver.uid) throw new HttpsError('not-found', 'This local duty is not assigned to you.');
    const now = Date.now();
    if (s.status !== 'Active') throw refused(s.status === 'Scheduled' ? 'Start your duty first.' : 'This duty is closed.');
    if (s.endRequestedAt) throw refused('Your duty is ending. No new orders can be taken.');
    if (s.paused) throw refused('You are on a break. Resume the duty to take orders.');
    if (now >= (tsMs(s.endsAt) ?? now)) throw refused('Your duty time is over. Finish the orders in hand.');
    if (!snap.exists) throw refused('This order is no longer available.', { code: 'taken' });
    const b = snap.data()!;
    const mode = dutyLocalMode(bookingDutyFacts(b));
    const services = servicesOf(s.services);
    if (!mode || !services.includes(mode)) throw refused(`This order is not part of today’s duty (${servicesText(services)}).`);
    const switchedOff = dutyTypeBlocker(officeDuties.data(), driver.uid, driver.data, b, mode);
    if (switchedOff) throw refused(switchedOff, { code: 'duty-type-off' });
    const published = m.data();
    const dueMs = pickupInstant(b)?.getTime() ?? null;
    const hidden = visibilityBlocker(visibility.data(), panelOfDriver(driver.data), published
      ? dutyKindOf(offerDutyFacts(published), b, published.rideNow, tsMs(published.publishedAt), dueMs, now)
      : bookingKindOf(b, b.pickupChoice === 'now' ? true : b.pickupChoice === 'scheduled' ? false : undefined, null, dueMs, now));
    if (hidden) throw refused(hidden, { code: 'duty-type-off' });
    const taken = selfieTakenMs(s.verification);
    if (!selfieFresh(taken, [mode], selfieRulesOf(opsSnap.data()), now, selfieUsedMs(s))) throw refused(selfieNeededText(taken), { code: 'verification-required', shiftId });
    const centre = isPoint(s.centre) ? s.centre : null;
    const pick = { lat: Number(b.pickupLat), lng: Number(b.pickupLng) };
    if (centre && isPoint(pick) && kmBetween(pick, centre) > radiusOf(s.radiusKm) + APPROX_TOLERANCE_KM) throw refused('This pickup is outside your duty area.');

    const vendorId = String(s.vendorId);
    const owner = !vendorId;
    if (driver.data.presenceStatus === 'Offline') throw refused('Go online to take orders.', { code: 'offline' });
    const fleetOrder = !owner && b.assignedVendorId === vendorId && b.status === 'Confirmed' && !b.assignedDriverId && tripSubStatusOf(b) === 'Not Started';
    if (!owner && !fleetDutiesOn((await tx.get(db.doc(`vendors/${vendorId}`))).data())) throw refused(FLEET_DUTIES_OFF, { code: 'fleet-duties-off' });
    if (fleetOrder && !fleetDriverMayTake(b.publishAudience)) throw refused(VENDORS_ONLY_FOR_FLEET_DRIVER.message, { code: VENDORS_ONLY_FOR_FLEET_DRIVER.code });
    const vendorKept = fleetOrder ? driverGroupBlocker({ audience: b.publishAudience, driverGroup: b.publishDriverGroup }, true) : null;
    if (vendorKept) throw refused(vendorKept.message, { code: vendorKept.code });
    const offer = m.exists ? m.data()! : null;
    // A priority duty is open to the drivers it is offered to; the gate below applies the dispatch's own rules.
    const priority = offer?.status === DISPATCHING;
    const marketOrder = !fleetOrder && !!offer && (priority || ['Open', 'Bidding'].includes(String(offer.status))) && awaitingFulfilment(b);
    if (!fleetOrder && !marketOrder) throw refused('Another driver or partner has taken this order.', { code: 'taken' });

    const problem = queueProblem(heldRows(inShift.docs), mode, partnerRulesOf(opsSnap.data()).maxHeldOrders);
    if (problem) throw refused(problem, { code: 'queue-full' });

    let payout = 0;
    let vendor: DocumentData | null = null;
    let gate: Awaited<ReturnType<typeof priorityClaimGate>> | null = null;
    let ops: DocumentData | undefined;
    if (marketOrder) {
      if (!centre || !isPoint(pick)) throw refused('This pickup cannot be checked against your duty area.');
      if (owner) assertAudience(offer, 'driver', false);
      else if (!fleetDriverMayTake(offerAudienceOf(offer))) throw refused(VENDORS_ONLY_FOR_FLEET_DRIVER.message, { code: VENDORS_ONLY_FOR_FLEET_DRIVER.code });
      else {
        const leftOut = driverGroupBlocker(offer, true);
        if (leftOut) throw refused(leftOut.message, { code: leftOut.code });
      }
      if (Array.isArray(offer!.excludedPartners) && (offer!.excludedPartners.includes(driver.uid) || (!owner && offer!.excludedPartners.includes(vendorId)))) {
        throw refused('This trip was released from you and is offered to other partners.', { code: 'taken' });
      }
      // A vendor driver comes in on the drivers' side (as in claimMarketplaceDuty); the vendor is still the payee.
      const vs = owner ? null : await tx.get(db.doc(`vendors/${vendorId}`));
      vendor = owner ? driver.data : vs?.data() ?? null;
      if (!vendor || !approved(vendor.status)) throw refused('Your fleet partner account is not active.');
      if (!owner && !vendorDocsComplete(vendor)) throw refused('Your fleet partner’s documents are not verified yet, so NESAM duties cannot be taken.', { code: 'documents-required' });
      if (b.fareVerified !== true) throw refused('This order is not ready to be taken yet.');
      const at = pickupInstant(b);
      if (at && pickupGone(offer!.rideNow, at.getTime(), tsMs(offer!.claimCutoffAt), now)) throw refused('The pickup time of this order has passed.', { code: 'expired' });
      if (!immediateDuty(mode, offer!.rideNow, tsMs(offer!.publishedAt), at ? at.getTime() : null, now)) throw refused('This is a scheduled booking. Take it from Bookings.', { code: 'scheduled' });
      const cutoff = tsMs(offer!.cutoffAt);
      if (cutoff && now > cutoff) throw refused('This order has closed.', { code: 'expired' });
      const settings = await tx.get(db.doc('settings/operations'));
      ops = settings.data();
      const wave = priority ? '' : releaseBlocker(releaseConfigOf(settings.data()), 'driver', typeof driver.data.rating === 'number' ? driver.data.rating : null, tsMs(offer!.publishedAt) ?? 0, now);
      if (wave) throw refused(wave, { code: 'not-released' });
      payout = money(offer!.offeredPayout);
      if (!(payout > 0)) throw refused('This order has no valid offer.');
      if (priority) gate = await priorityClaimGate(tx, bookingId, driver.uid, 'driver', driver.data, b, now);
      await assertPenaltiesAcknowledged(tx, 'driver', driver.uid);
      if (!owner && offerAudienceOf(offer) === 'all') await assertPenaltiesAcknowledged(tx, 'vendor', vendorId, 'fleet');
      await assertDutyWallet(tx, ops, owner ? 'driver' : 'vendor', owner ? driver.uid : vendorId, owner ? 'self' : 'fleet');
      if (!priority) await assertDepositPriority(tx, owner ? 'driver' : 'vendor', owner ? driver.uid : vendorId, tsMs(offer!.publishedAt) ?? 0, now, owner ? 'self' : 'fleet');
    }

    // Orders outside this duty still keep the driver's and the vehicle's ordinary schedule.
    const [driverHeld, vehicleHeld] = await Promise.all([loadHeldDuties(tx, 'assignedDriverId', driver.uid), loadHeldDuties(tx, 'assignedVehicleId', String(s.vehicleId))]);
    const outside = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => docs.filter((d) => d.data().localShiftId !== shiftId);
    assertDriverEligible(driver.data, b, cfg);
    const vehicle = await assignableVehicle(tx, String(s.vehicleId), vendorId, driver.uid, b);
    assertDriverCategory(driver.data, vehicle.data, b, visibility.data());
    assertScheduleFree(outside(driverHeld), 'You', b, bookingId, cfg);
    assertScheduleFree(outside(vehicleHeld), `Vehicle ${vehicle.number}`, b, bookingId, cfg);

    // ── writes ──
    const stamp = FieldValue.serverTimestamp();
    const label = code(b, bookingId);
    const vendorName = owner ? '' : text(s.vendorName) || text(vendor?.companyName || vendor?.name);
    const verificationRef = db.doc(`vehicle_verifications/${bookingId}`);
    tx.update(ref, {
      status: 'Assigned', tripStage: 'Assigned', tripSubStatus: 'Not Started',
      assignedDriverId: driver.uid, assignedDriverName: driver.name, driver: driver.name, driverPhone: text(driver.data.phone),
      assignedVehicleId: vehicle.id, assignedVehicleNumber: vehicle.number, assignedAt: stamp,
      ...dutyFields(s, shiftId, mode, fleetOrder ? 'fleet' : 'marketplace'),
      // The driver chose the order themselves: it is seen and acknowledged.
      driverResponse: { driverId: driver.uid, viewedAt: stamp, acknowledgedAt: stamp },
      lastAssignment: { action: 'assign', by: driver.uid, byName: driver.name, reason: 'Taken on local duty', at: Timestamp.now() },
      assignmentChanges: FieldValue.increment(1), updatedAt: stamp,
      ...(marketOrder && owner ? { driverPayout: payout, payoutSource: 'offered', fulfilmentRoute: 'marketplace', acceptedAt: stamp } : {}),
      ...(marketOrder && !owner ? {
        assignedVendorId: vendorId, assignedVendorName: vendorName, vendorPayout: payout, payoutSource: 'offered', fulfilmentRoute: 'marketplace',
        confirmedAt: stamp, acceptedAt: stamp, assignedVendorAt: stamp,
      } : {}),
      // The vendor's own order taken by its driver: the vendor's "assign a driver by" is met.
      ...(fleetOrder ? vendorAssignmentMet(b, vendorId, 'fleet_driver', now) : {}),
      // Who answers for a published duty taken here (penalties follow it): an owner driver, or a vendor driver's vendor.
      ...(marketOrder ? commitmentFields(ops, owner ? 'driver' : 'vendor', owner ? driver.uid : vendorId, owner ? driver.name : vendorName, 'accepted', b) : {}),
    });
    tx.set(verificationRef, inheritedVerification(s, shiftId, bookingId, driver.uid));
    if (gate) {
      priorityClaimWrites(tx, gate, bookingId, driver.uid, driver.name, now);
      tx.update(ref, { 'priorityDispatch.state': 'assigned', 'priorityDispatch.acceptedStage': gate.stage });
    }
    if (marketOrder) {
      tx.update(market, { status: 'Assigned', ...(owner ? {} : { assignedVendorId: vendorId, assignedVendorName: vendorName }), assignedDriverId: driver.uid, assignedDriverName: driver.name, acceptedAt: stamp, updatedAt: stamp });
      for (const bid of bids.docs) if (bid.data().status === 'Pending Review') tx.update(bid.ref, { status: 'Rejected', reviewedAt: stamp });
    }
    tx.update(shiftRef, { lastOrderAt: stamp, orderIds: FieldValue.arrayUnion(bookingId), ...selfieSpent(s, selfieRulesOf(opsSnap.data()), now), updatedAt: stamp });
    const newDriver = { id: driver.uid, name: driver.name, vehicleId: vehicle.id, vehicleNumber: vehicle.number, vendorId };
    tx.create(ref.collection('assignments').doc(), { action: 'assign', oldDriver: null, newDriver, changedBy: driver.uid, changedByName: driver.name, reason: 'Taken on local duty', shiftId, at: stamp });
    tx.create(ref.collection('events').doc(), { type: 'local_duty_taken', actorId: driver.uid, actorRole: 'driver', shiftId, source: fleetOrder ? 'fleet' : 'marketplace', ...(marketOrder ? { payout } : {}), at: stamp });
    auditInTx(tx, {
      action: 'local_order_taken', entity: 'booking', entityId: bookingId, performedBy: driver.uid, performedByName: driver.name, role: 'driver', bookingId,
      next: { shiftId, mode, source: fleetOrder ? 'fleet' : 'marketplace', vendorId, vehicleId: vehicle.id, ...(marketOrder ? { payout } : {}) },
    });
    const toVendor = dutyNotice(s, shiftId, 'vendor', 'Local order taken',
      `${driver.name} took ${label} (${LOCAL_MODE_LABEL[mode]}) on local duty · ${text(b.pickup)}${mode === 'rental' ? '' : ` → ${text(b.drop)}`}${marketOrder ? ` · payout ₹${payout.toLocaleString('en-IN')}` : ''}.`, 'info', false);
    toVendor.bookingId = bookingId;
    toVendor.bookingCode = label;
    if (toVendor.recipientId) pushes.push({ id: notifyInTx(tx, toVendor), input: toVendor });
    if (marketOrder) {
      const admin: NotifyInput = {
        recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'info', sound: 'general', title: 'Marketplace duty taken on local duty',
        message: `${label} taken by ${driver.name} for ${vendorName} (local duty, ${text(s.cityName)}) at ${inr(payout)}.`, bookingId, bookingCode: label,
        cta: { label: 'Open booking', page: 'booking-detail', bookingId }, push: false,
      };
      if (admin.recipientId) pushes.push({ id: notifyInTx(tx, admin), input: admin });
    }
    return { booking: { ...b, assignedDriverName: driver.name, driver: driver.name, assignedVehicleNumber: vehicle.number, assignedVendorName: vendorName }, mode, priorityCycle: gate?.cycle ?? 0 };
  });
  await pushAfterCommit(pushes);
  // The other drivers' priority offers now read "Duty already taken".
  if (out.priorityCycle) await afterPriorityClaim(bookingId, out.priorityCycle);
  await sendCustomerMessage(bookingId, out.booking, 'driver_assigned').catch((err) => console.warn('customer message failed', err));
  await refreshShiftSummary(shiftId).catch((err) => console.warn('local duty summary failed', err));
  return { ok: true, bookingId, mode: out.mode };
});

/** Who takes an order off a local duty: the duty's driver handing it back, or the office taking it back. */
type HandBackBy = { office: false; id: string; name: string } | { office: true; id: string; name: string };

/** Hands an order back to the fleet partner before the pickup is reached (the partner reassigns it). */
export const releaseLocalOrder = onCall(async (request) => {
  const driver = await activeDriver(request.auth?.uid);
  const shiftId = docId(request.data?.shiftId, 'duty');
  const bookingId = docId(request.data?.bookingId, 'order');
  const reason = text(request.data?.reason, 200);
  if (reason.length < 3) throw bad('Say why you are handing this order back.');
  await handBack(shiftId, bookingId, reason, { office: false, id: driver.uid, name: driver.name });
  return { ok: true };
});

async function handBack(shiftId: string, bookingId: string, reason: string, by: HandBackBy): Promise<void> {
  const shiftRef = db.doc(`${SHIFTS}/${shiftId}`);
  const ref = db.doc(`bookings/${bookingId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  // An owner driver's order goes back to Open Duties.
  let reopened = false;
  await db.runTransaction(async (tx) => {
    pushes.length = 0;
    reopened = false;
    const [shiftSnap, snap, ver, market, opsSnap] = await Promise.all([tx.get(shiftRef), tx.get(ref), tx.get(db.doc(`vehicle_verifications/${bookingId}`)), tx.get(db.doc(`marketplace_trips/${bookingId}`)), tx.get(db.doc('settings/operations'))]);
    const maxHandBacks = partnerRulesOf(opsSnap.data()).maxHandBacks;
    const s = shiftSnap.data();
    if (!shiftSnap.exists || !s || (!by.office && s.driverId !== by.id)) throw new HttpsError('not-found', by.office ? 'This local duty no longer exists.' : 'This local duty is not assigned to you.');
    const driver = { uid: String(s.driverId), name: by.office ? text(s.driverName) || 'Driver' : by.name };
    const role = by.office ? 'admin' : 'driver';
    const b = snap.data();
    if (!snap.exists || !b || b.localShiftId !== shiftId || b.assignedDriverId !== driver.uid) throw refused(by.office ? 'This order is no longer on this duty.' : 'This order is no longer yours.');
    if (b.status !== 'Assigned' || tripSubStatusOf(b) !== 'Not Started') throw refused(by.office ? 'The driver has reached the pickup, so the order cannot be taken back. Use Close trip or Cancel booking.' : 'After reaching the pickup an order can no longer be handed back. Call the office for help.');
    // The limit is on the driver handing orders back, not on the office taking one back.
    if (!by.office && (Number(s.releases) || 0) >= maxHandBacks) {
      throw refused(maxHandBacks ? `You have already handed back ${maxHandBacks} orders on this duty. Call your fleet partner.` : 'Orders cannot be handed back. Call your fleet partner.');
    }
    const stamp = FieldValue.serverTimestamp();
    const del = FieldValue.delete();
    const owner = !s.vendorId;
    if (owner && market.exists) {
      tx.update(market.ref, { status: 'Open', assignedDriverId: del, assignedDriverName: del, acceptedAt: del, updatedAt: stamp });
      reopened = true;
    }
    tx.update(ref, {
      // A fleet order goes back to the fleet partner; an owner-driver's order goes back to Open Duties.
      status: owner ? 'Approved' : 'Confirmed', tripStage: 'Assigned', tripSubStatus: 'Not Started',
      ...(owner ? { driverPayout: del, payoutSource: del, acceptedAt: del, partnerCommitment: del } : {}),
      assignedDriverId: del, assignedDriverName: del, driver: del, driverPhone: del, assignedVehicleId: del, assignedVehicleNumber: del,
      localShiftId: del, localShift: del, vehicleVerification: del, preTrip: del, driverResponse: del,
      lastAssignment: { action: 'release', by: by.id, byName: by.name, reason, at: Timestamp.now() },
      assignmentChanges: FieldValue.increment(1), updatedAt: stamp,
    });
    if (ver.exists && ver.data()!.inheritedFromShift === shiftId) tx.update(ver.ref, { status: 'Superseded', supersededAt: stamp });
    tx.update(shiftRef, { ...(by.office ? {} : { releases: FieldValue.increment(1) }), updatedAt: stamp });
    tx.create(ref.collection('assignments').doc(), {
      action: 'remove', oldDriver: { id: driver.uid, name: driver.name, vehicleId: text(b.assignedVehicleId), vehicleNumber: text(b.assignedVehicleNumber), vendorId: text(s.vendorId) },
      newDriver: null, changedBy: by.id, changedByName: by.name, reason: `${by.office ? 'Taken back by the office' : 'Handed back'} on local duty: ${reason}`, shiftId, at: stamp,
    });
    tx.create(ref.collection('events').doc(), { type: 'local_duty_released', actorId: by.id, actorRole: role, shiftId, reason, at: stamp });
    auditInTx(tx, { action: 'local_order_released', entity: 'booking', entityId: bookingId, performedBy: by.id, performedByName: by.name, role, bookingId, previous: { driverId: driver.uid, shiftId }, next: { status: 'Confirmed' }, reason });
    const label = code(b, bookingId);
    if (by.office) {
      const d = dutyNotice(s, shiftId, 'driver', 'Order taken back', `The NESAM office took ${label} (${text(b.pickup)}) off your duty: ${reason}`, 'warning');
      if (d.recipientId) pushes.push({ id: notifyInTx(tx, d), input: d });
    }
    const n = dutyNotice(s, shiftId, 'vendor', by.office ? 'Order taken back' : 'Order handed back', `${by.office ? `The NESAM office took ${label} off ${driver.name}'s duty` : `${driver.name} handed back ${label}`} (${text(b.pickup)}): ${reason}. Assign another driver.`, 'warning');
    n.bookingId = bookingId;
    n.bookingCode = label;
    n.cta = { label: 'Assign driver', page: 'trips', bookingId };
    if (n.recipientId) pushes.push({ id: notifyInTx(tx, n), input: n });
  });
  await pushAfterCommit(pushes);
  // With Driver Priority on, the reopened duty is dispatched again.
  if (reopened) await prioritiseRepublished(bookingId).catch((err) => console.warn('priority after hand back failed', err));
  await refreshShiftSummary(shiftId).catch((err) => console.warn('local duty summary failed', err));
}

// ── Office: control a local duty ────────────────────────────────────────────

const OFFICE_DUTY_TEXT: Record<string, (whose: string) => string> = {
  Cancelled: (w) => `The NESAM office cancelled ${w}`,
  Ended: (w) => `The NESAM office ended ${w}`,
  Ending: (w) => `The NESAM office is ending ${w}. No new orders; it closes after the orders in hand`,
  Paused: (w) => `The NESAM office paused ${w}`,
  Active: (w) => `The NESAM office resumed ${w}`,
  Unlocked: (w) => `The NESAM office lifted the pause on ${w}. A new duty photo is needed to resume in the app`,
};

/**
 * The office ends, pauses or resumes a driver's local duty, or takes an order back from it. A reason is required and kept
 * in the audit log. A pause set by the office can only be lifted by the office; resuming keeps the driver's photo check rule.
 */
export const officeLocalDuty = onCall(async (request) => {
  const admin = await requirePermission(request.auth, 'operations');
  requireAction(admin, 'Bookings', 'edit');
  const input = request.data ?? {};
  const shiftId = docId(input.shiftId, 'duty');
  const action = (['end', 'pause', 'resume', 'release'] as const).find((x) => x === input.action);
  if (!action) throw bad('Choose end, pause, resume or take back an order.');
  const reason = text(input.reason, 200);
  if (reason.length < 5) throw bad('Give the reason (at least 5 characters). It is kept on the duty record.');
  if (action === 'release') {
    requireDuty(admin, 'remove');
    await handBack(shiftId, docId(input.bookingId, 'order'), reason, { office: true, id: admin.uid, name: admin.name });
    return { ok: true, status: 'Released' };
  }
  const ref = db.doc(`${SHIFTS}/${shiftId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  const out = await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, held, opsSnap] = await Promise.all([tx.get(ref), tx.get(db.collection('bookings').where('localShiftId', '==', shiftId).where('status', 'in', ['Assigned', 'Ongoing'])), tx.get(db.doc('settings/operations'))]);
    const s = snap.data();
    if (!snap.exists || !s) throw new HttpsError('not-found', 'This local duty no longer exists.');
    if (!OPEN_SHIFT_STATUSES.includes(s.status)) throw refused('This local duty is already closed.');
    const now = Date.now();
    const stamp = FieldValue.serverTimestamp();
    let status = String(s.status);
    let title: string;
    if (action === 'end') {
      if (s.status === 'Scheduled') {
        tx.update(ref, { status: 'Cancelled', endedAt: stamp, endedBy: 'office', endReason: reason, updatedAt: stamp });
        status = 'Cancelled';
        title = 'Local duty cancelled';
      } else if (held.empty) {
        tx.update(ref, { status: 'Ended', endedAt: stamp, endedBy: 'office', endReason: reason, paused: false, pausedAt: null, pausedBy: FieldValue.delete(), breakMs: breakSoFar(s, now), updatedAt: stamp });
        status = 'Ended';
        title = 'Local duty ended';
      } else {
        // Orders in hand are finished first; the duty closes after the last one, and takes no new order meanwhile.
        if (s.endRequestedAt) return { status: 'Ending', open: held.size };
        tx.update(ref, { endRequestedAt: stamp, endRequestedBy: 'office', endReason: reason, updatedAt: stamp });
        status = 'Ending';
        title = 'Local duty ending';
      }
    } else {
      if (s.status !== 'Active') throw refused('The driver has not started this duty.');
      if (action === 'pause') {
        // Also takes over a break the driver started, so the driver cannot resume it.
        tx.update(ref, { paused: true, pausedAt: s.paused && s.pausedAt ? s.pausedAt : stamp, pausedBy: 'office', pauseReason: reason, updatedAt: stamp });
        status = 'Paused';
        title = 'Local duty paused';
      } else {
        if (!s.paused) throw refused('This duty is not paused.');
        const taken = selfieTakenMs(s.verification);
        if (!selfieFresh(taken, servicesOf(s.services), selfieRulesOf(opsSnap.data()), now, selfieUsedMs(s))) {
          // The office lock is lifted so the driver can take the photo and resume from the app.
          tx.update(ref, { pausedBy: FieldValue.delete(), pauseReason: FieldValue.delete(), updatedAt: stamp });
          status = 'Unlocked';
          title = 'Local duty unlocked';
        } else {
          tx.update(ref, { paused: false, pausedAt: null, pausedBy: FieldValue.delete(), pauseReason: FieldValue.delete(), breakMs: breakSoFar(s, now), updatedAt: stamp });
          status = 'Active';
          title = 'Local duty resumed';
        }
      }
    }
    auditInTx(tx, { action: `local_duty_office_${action}`, entity: 'local_shift', entityId: shiftId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: { status: s.status, paused: !!s.paused }, next: { status }, reason });
    for (const to of ['driver', 'vendor'] as const) {
      const whose = to === 'vendor' ? `${text(s.driverName) || 'your driver'}'s local duty` : 'your local duty';
      const n = dutyNotice(s, shiftId, to, title, `${OFFICE_DUTY_TEXT[status]?.(whose) ?? title} (${text(s.cityName)}): ${reason}`, action === 'resume' ? 'info' : 'warning');
      if (n.recipientId) pushes.push({ id: notifyInTx(tx, n), input: n });
    }
    return { status, open: held.size };
  });
  await pushAfterCommit(pushes);
  if (out.status === 'Ended') await refreshShiftSummary(shiftId).catch((err) => console.warn('local duty summary failed', err));
  return { ok: true, ...out };
});

// ── Totals, closing and the vendor assignment hook ──────────────────────────

/**
 * Re-works the duty's totals from its bookings, and closes a duty whose end was asked for once no order is left in hand.
 * Idempotent: any number of calls give the same result.
 */
export async function refreshShiftSummary(shiftId: string): Promise<void> {
  const ref = db.doc(`${SHIFTS}/${shiftId}`);
  const pushes: { id: string; input: NotifyInput }[] = [];
  await db.runTransaction(async (tx) => {
    pushes.length = 0;
    const [snap, trips] = await Promise.all([tx.get(ref), tx.get(db.collection('bookings').where('localShiftId', '==', shiftId))]);
    const s = snap.data();
    if (!snap.exists || !s) return;
    const stats = shiftTotals(trips.docs.map((d) => d.data()));
    const now = Date.now();
    const closing = s.status === 'Active' && !!s.endRequestedAt && stats.active === 0;
    tx.update(ref, {
      stats, statsUpdatedAt: FieldValue.serverTimestamp(),
      ...(closing ? { status: 'Ended', endedAt: FieldValue.serverTimestamp(), endedBy: text(s.endRequestedBy) || 'system', paused: false, pausedAt: null, breakMs: breakSoFar(s, now) } : {}),
    });
    if (closing) {
      const summary = `${stats.completed} order${stats.completed === 1 ? '' : 's'} · ${stats.km} km · fare ₹${stats.fare.toLocaleString('en-IN')} · cash with driver ₹${stats.cashInHand.toLocaleString('en-IN')}`;
      for (const to of ['driver', 'vendor'] as const) {
        const n = dutyNotice(s, shiftId, to, 'Local duty closed', `Local duty in ${text(s.cityName)} closed: ${summary}.`, 'success', false);
        if (n.recipientId) pushes.push({ id: notifyInTx(tx, n), input: n });
      }
    }
  });
  await pushAfterCommit(pushes);
}

/**
 * Vendor assignment hook (vendorDispatch.ts): when the chosen driver is on an active local duty in the same vehicle and the
 * order is the kind the duty serves, the order joins the duty and uses its photo check. Reads only — call it before the
 * transaction's first write. Returns the booking fields to write and the verification record to store (or null).
 */
export async function dutyAttachment(tx: Transaction, driverId: string, vehicleId: string, b: DocumentData, bookingId: string) {
  const [active, opsSnap] = await Promise.all([
    tx.get(db.collection(SHIFTS).where('driverId', '==', driverId).where('status', '==', 'Active').limit(1)),
    tx.get(db.doc('settings/operations')),
  ]);
  const doc = active.docs[0];
  const s = doc?.data();
  const mode = localModeOf(b);
  if (!doc || !s || s.vehicleId !== vehicleId || s.endRequestedAt || s.verification?.status !== 'Submitted' || !mode || !servicesOf(s.services).includes(mode)) {
    // A reassignment away from a duty takes the order off it.
    return b.localShiftId ? { fields: { localShiftId: FieldValue.delete(), localShift: FieldValue.delete() } as Record<string, unknown>, verification: null, shiftId: null, spent: null } : null;
  }
  const rules = selfieRulesOf(opsSnap.data());
  const now = Date.now();
  const fields = dutyFields(s, doc.id, mode, 'vendor') as Record<string, unknown>;
  const spent = selfieSpent(s, rules, now);
  // "Every duty" and an earlier ride has used the selfie: the order joins the duty, but takes its own photo check on the trip.
  if (rules.enabled && rules.local[mode].on && rules.local[mode].mode === 'duty' && !selfieFresh(selfieTakenMs(s.verification), [mode], rules, now, selfieUsedMs(s))) {
    return { fields: { ...fields, vehicleVerification: FieldValue.delete() }, verification: null, shiftId: doc.id, spent };
  }
  return { fields, verification: inheritedVerification(s, doc.id, bookingId, driverId), shiftId: doc.id, spent };
}

/**
 * Periodic sweep (jobs.ts): a duty whose time is over stops taking orders and closes once its orders are finished; a duty
 * that never started is marked missed; the totals of every running duty are refreshed.
 */
export async function runLocalShiftSweep(budgetMs = 30000): Promise<{ ending: number; missed: number; refreshed: number }> {
  const started = Date.now();
  const now = Timestamp.now();
  let ending = 0, missed = 0, refreshed = 0;
  const overdue = await db.collection(SHIFTS).where('status', 'in', [...OPEN_SHIFT_STATUSES]).where('endsAt', '<=', now).limit(100).get();
  for (const d of overdue.docs) {
    if (Date.now() - started > budgetMs) break;
    const s = d.data();
    if (s.status === 'Scheduled') {
      await d.ref.update({ status: 'Missed', endedAt: FieldValue.serverTimestamp(), endedBy: 'system', updatedAt: FieldValue.serverTimestamp() });
      // A duty found more than a day after its end (the server's clock was not running) is marked quietly: old news.
      const endedMs = s.endsAt instanceof Timestamp ? s.endsAt.toMillis() : 0;
      if (s.vendorId && now.toMillis() - endedMs < 24 * 3600_000) await notify(dutyNotice(s, d.id, 'vendor', 'Local duty not started', `${text(s.driverName)} did not start the local duty in ${text(s.cityName)}.`, 'warning', false)).catch(() => null);
      missed++;
    } else if (!s.endRequestedAt) {
      await d.ref.update({ endRequestedAt: FieldValue.serverTimestamp(), endRequestedBy: 'system', endReason: 'Duty time over', updatedAt: FieldValue.serverTimestamp() });
      ending++;
    }
  }
  const running = await db.collection(SHIFTS).where('status', '==', 'Active').limit(200).get();
  for (const d of running.docs) {
    if (Date.now() - started > budgetMs) break;
    await refreshShiftSummary(d.id).catch((err) => console.warn('local duty refresh failed', d.id, err));
    refreshed++;
  }
  return { ending, missed, refreshed };
}

// ── Live position of a running duty, and the duty drivers near a rider ───────────────────────────────────────────────────────

/** A duty driver's position older than this is not shown to riders (the app sends it every 25 s while the duty page is open). */
const NEARBY_FRESH_MS = 10 * 60000;
/** How far from the rider's pickup a duty driver counts as nearby. */
const NEARBY_KM = 10;
/** The most drivers drawn on a rider's map. */
const NEARBY_LIMIT = 25;
/** Running duties are read at most this often per server instance, however many riders are looking. */
const NEARBY_CACHE_MS = 15000;

/** The driver app's position on a running duty, sent with every refresh of the Local Taxi page. */
export const localShiftPing = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const shiftId = docId(request.data?.shiftId, 'duty');
  const fix = fixOf(request.data?.location);
  if (!fix) return { ok: false };
  const ref = db.doc(`${SHIFTS}/${shiftId}`);
  const s = (await ref.get()).data();
  if (!s || s.driverId !== uid) throw new HttpsError('not-found', 'This local duty is not assigned to you.');
  if (s.status !== 'Active') return { ok: false };
  // The On Duty switch has no chosen town: its area is around wherever the driver is now.
  await ref.update({ lastLocation: { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, at: Timestamp.now() }, ...(s.auto ? { centre: { lat: fix.lat, lng: fix.lng }, centreSource: 'driver' } : {}) });
  return { ok: true };
});

interface NearbySources { shown: boolean; duties: DocumentData[]; online: OnlineDriver[] }
let nearbyCache: (NearbySources & { at: number }) | null = null;
async function nearbySources(now: number): Promise<NearbySources> {
  if (nearbyCache && now - nearbyCache.at < NEARBY_CACHE_MS) return nearbyCache;
  // Rules & Limits: with the switch off no driver is read at all.
  const shown = partnerRulesOf((await db.doc('settings/operations').get()).data()).showNearbyDrivers === 1;
  const [duties, online] = shown
    ? await Promise.all([db.collection(SHIFTS).where('status', '==', 'Active').limit(1000).get().then((s) => s.docs.map((d) => d.data())), onlineDrivers(now, NEARBY_FRESH_MS)])
    : [[], []];
  nearbyCache = { at: now, shown, duties, online };
  return nearbyCache;
}

/**
 * For a rider's map (Pickup & Drop and Hourly Rental only): the drivers near a pickup with a position seen in the last few
 * minutes — those on local duty for that service, and those who are online and not driving a booking (riderVisibility.ts).
 * A driver with a running local duty follows the duty (its services, breaks and end), never the online rule. Only a rounded
 * position (about 100 m) and the kind of vehicle go out, never a name, number or id, so it is open to signed-out riders too.
 */
export const nearbyLocalDrivers = onCall(async (request) => {
  const lat = request.data?.lat;
  const lng = request.data?.lng;
  if (!inIndia(lat, lng)) throw bad('Choose a place in India.');
  const mode: LocalMode = request.data?.mode === 'rental' ? 'rental' : 'pickup_drop';
  const at = { lat: lat as number, lng: lng as number };
  const now = Date.now();
  const near: { lat: number; lng: number; kind: RiderKind; km: number }[] = [];
  const add = (p: { lat: number; lng: number }, kind: RiderKind) => {
    const km = kmBetween(at, p);
    if (km <= NEARBY_KM) near.push({ lat: Math.round(p.lat * 1000) / 1000, lng: Math.round(p.lng * 1000) / 1000, kind, km });
  };
  const { shown, duties, online } = await nearbySources(now);
  // `off` tells the page to take the card and the cars away, which is not the same as "no drivers nearby".
  if (!shown) return { off: true, count: 0, nearestKm: null, drivers: [] };
  const onlineById = new Map(online.map((o) => [o.driverId, o]));
  for (const s of duties) {
    if (s.paused || s.endRequestedAt || !servicesOf(s.services).includes(mode)) continue;
    const end = tsMs(s.endsAt);
    if (end !== null && end <= now) continue;
    // The newer of the duty page's position and the one the online app sends from any other page.
    const mine = onlineById.get(String(s.driverId));
    const dutySeen = isPoint(s.lastLocation) ? tsMs((s.lastLocation as { at?: unknown }).at) : null;
    const p = mine && (dutySeen === null || mine.seenMs > dutySeen) ? { lat: mine.lat, lng: mine.lng } : s.lastLocation;
    const seen = Math.max(dutySeen ?? 0, mine?.seenMs ?? 0);
    if (!isPoint(p) || !seen || now - seen > NEARBY_FRESH_MS) continue;
    add(p, riderKindOf(text(s.vehicleClass)));
  }
  const onDuty = new Set(duties.map((s) => String(s.driverId)));
  for (const o of online) {
    if (o.busy || onDuty.has(o.driverId) || now - o.seenMs > NEARBY_FRESH_MS) continue;
    add(o, o.kind);
  }
  near.sort((a, b) => a.km - b.km);
  return {
    count: near.length,
    nearestKm: near.length ? Math.round(near[0]!.km * 10) / 10 : null,
    drivers: near.slice(0, NEARBY_LIMIT).map((d) => ({ lat: d.lat, lng: d.lng, kind: d.kind })),
  };
});
