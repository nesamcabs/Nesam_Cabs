// Mandatory pre-trip photos: the driver's selfie and the vehicle front.
//
// Flow (every step is checked here, not in the app):
//   1. createCaptureSession   – short-lived session tied to driver, booking, vehicle
//   2. getSlotChallenge       – a random instruction + code, valid for three minutes
//   3. the app takes the photo with the camera and uploads it to the session path
//   4. submitCapturePhoto     – the server reads the uploaded file and scores it
//   5. finalizeVehicleVerification – both present → verification is Submitted
//
// The scoring is a set of SIGNALS (reused file, near-duplicate, missing or
// mismatching metadata, screenshot dimensions, glare, screen-moiré). They flag
// a photo for admin review; none of them proves a photo is genuine or fake.
// Exact reuse of a file from another trip is refused outright.
import { onCall, HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getDownloadURL } from 'firebase-admin/storage';
import exifr from 'exifr';
import { db } from './admin';
import { audit } from './audit';
import { notify } from './notify';
import { assertDeviceTrusted, logSecurityEvent, requestIp } from './security';
import { tripSubStatusOf } from './domain/bookingFlow';
import {
  CAPTURE_SESSION_MS, INSTRUCTION_MS, MAX_CAPTURE_TO_UPLOAD_MS, MAX_FILE_BYTES, NEAR_DUPLICATE_DISTANCE, RiskSignal, SHIFT_SLOTS, SLOT_FIELD, SLOT_LABEL, TRIP_SLOTS, VEHICLE_SLOTS,
  VehicleSlot, analyzeImage, hammingDistance, isVehicleSlot, looksLikeScreenshot, perceptualHash, randomInstruction, randomVerificationCode, scoreSignals, sha256Hex,
} from './domain/verification';
import { findUploadedPhoto, logPhotoEvent, storageErrorInfo } from './photoStorage';
import { approved, inIndia, text } from './shared';
import { selfieDueAt, selfieFresh, selfieRuleFor, selfieRulesOf, selfieTakenMs, selfieUsedMs, tripSelfieNeeded, tripServiceOf } from './domain/selfieRules';
import { localModeOf, servicesOf } from './domain/localShift';

const docId = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v)) throw new HttpsError('invalid-argument', `Invalid ${what}.`, { reason: 'invalid-id' });
  return v;
};

async function activeDriver(uid: string | undefined) {
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.', { reason: 'sign-in-required' });
  const d = await db.doc(`drivers/${uid}`).get();
  const p = d.data();
  if (!d.exists || !p || !approved(p.status) || p.fleetStatus === 'Suspended') throw new HttpsError('permission-denied', 'Your driver account is not active.', { reason: 'driver-not-active' });
  // photoCheckTest is set by the office only (a driver cannot write it: firestore.rules lists the fields a driver may change).
  return { uid, name: text(p.name), photoCheckTest: p.photoCheckTest === true };
}

/**
 * Where a photo must be uploaded. The name carries the moment its instruction was
 * issued, so a retake is always a brand-new object (storage never overwrites).
 */
export const photoPath = (uid: string, bookingId: string, sessionId: string, slot: VehicleSlot, issuedAtMs: number) =>
  `drivers/${uid}/trips/${bookingId}/verification/${sessionId}/${slot}-${issuedAtMs}.jpg`;

/** A local duty is checked once, before it starts; its photos live under the duty instead of a trip. */
export const shiftPhotoPath = (uid: string, shiftId: string, sessionId: string, slot: VehicleSlot, issuedAtMs: number) =>
  `drivers/${uid}/shifts/${shiftId}/verification/${sessionId}/${slot}-${issuedAtMs}.jpg`;

/** Where a session's photo must be uploaded: under the duty for a local-duty session, else under the trip. */
const sessionPhotoPath = (uid: string, s: FirebaseFirestore.DocumentData, sessionId: string, slot: VehicleSlot, issuedAtMs: number) =>
  typeof s.shiftId === 'string' && s.shiftId ? shiftPhotoPath(uid, s.shiftId, sessionId, slot, issuedAtMs) : photoPath(uid, String(s.bookingId), sessionId, slot, issuedAtMs);

/** The verification record key of a local duty (vehicle_verifications/shift_{id}); a booking id never starts with it. */
export const shiftVerificationKey = (shiftId: string) => `shift_${shiftId}`;

/** The driver's last selfie from any duty (server only), for the services asking "once a day". */
const lastSelfieRef = (uid: string) => db.doc(`driver_selfies/${uid}`);

/** What a trip's check needs now: the selfie by Admin → Driver verification, then the vehicle front. */
function tripCheckPlan(b: FirebaseFirestore.DocumentData, ops: FirebaseFirestore.DocumentData | undefined, last: FirebaseFirestore.DocumentData | undefined, nowMs: number, withOdometer: boolean) {
  const takenMs: number | null = (last?.takenAt as Timestamp | undefined)?.toMillis?.() ?? null;
  const rules = selfieRulesOf(ops);
  const service = localModeOf(b) ?? tripServiceOf(b, false);
  const selfie = tripSelfieNeeded(service, rules, takenMs, nowMs);
  const required: VehicleSlot[] = TRIP_SLOTS.filter((slot) => slot !== 'selfie' || selfie);
  // The odometer photo is for typed-kilometre trips, and only from an app that can take it.
  if (withOdometer && !localModeOf(b)) required.push('odometer');
  // Already taken today ("once a day"): the trip carries that selfie. Switched off: it carries none.
  const reused = !selfie && service && selfieRuleFor(service, rules).on ? text(last?.path, 600) : '';
  return { required, reused };
}

/** A capture session for a local duty: the driver's selfie, once for the whole duty. */
async function createShiftSession(driver: { uid: string; name: string }, shiftId: string, platform: string) {
  const key = shiftVerificationKey(shiftId);
  const shiftRef = db.doc(`local_shifts/${shiftId}`);
  const sessionRef = db.collection('capture_sessions').doc();
  return db.runTransaction(async (tx) => {
    const [snap, open, done, opsSnap] = await Promise.all([
      tx.get(shiftRef),
      tx.get(db.collection('capture_sessions').where('bookingId', '==', key).where('status', '==', 'open')),
      tx.get(db.doc(`vehicle_verifications/${key}`)),
      tx.get(db.doc('settings/operations')),
    ]);
    const s = snap.data();
    if (!snap.exists || !s || s.driverId !== driver.uid) throw new HttpsError('permission-denied', 'This local duty is not assigned to you.');
    if (!['Scheduled', 'Active'].includes(s.status)) throw new HttpsError('failed-precondition', 'This local duty is closed.');
    // Already submitted, and still counting (Admin → Driver verification decides for how long).
    const taken = selfieTakenMs(s.verification) ?? (done.exists && done.data()!.status === 'Submitted' && done.data()!.driverId === driver.uid ? selfieTakenMs(done.data()) : null);
    if (taken !== null && selfieFresh(taken, servicesOf(s.services), selfieRulesOf(opsSnap.data()), Date.now(), selfieUsedMs(s))) {
      throw new HttpsError('failed-precondition', 'The photo check for this duty is already submitted.');
    }
    for (const x of open.docs) tx.update(x.ref, { status: 'superseded' });
    const now = Date.now();
    tx.create(sessionRef, {
      id: sessionRef.id, driverId: driver.uid, bookingId: key, tripId: key, shiftId, vehicleId: text(s.vehicleId), vehicleNumber: text(s.vehicleNumber),
      platform, status: 'open', challenges: {}, submitted: {}, createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(now + CAPTURE_SESSION_MS),
    });
    return {
      sessionId: sessionRef.id, expiresAtMs: now + CAPTURE_SESSION_MS,
      slots: SHIFT_SLOTS.map((x) => ({ slot: x, label: SLOT_LABEL[x] })), vehicleNumber: text(s.vehicleNumber),
    };
  });
}

/** The ending odometer photo of a running One Way, Round Trip, Multicity or Airport trip. */
async function createEndOdometerSession(driver: { uid: string }, bookingId: string, platform: string) {
  const sessionRef = db.collection('capture_sessions').doc();
  return db.runTransaction(async (tx) => {
    const [snap, open] = await Promise.all([
      tx.get(db.doc(`bookings/${bookingId}`)),
      tx.get(db.collection('capture_sessions').where('bookingId', '==', bookingId).where('status', '==', 'open')),
    ]);
    if (!snap.exists) throw new HttpsError('not-found', 'This trip no longer exists.');
    const b = snap.data()!;
    if (b.assignedDriverId !== driver.uid) throw new HttpsError('permission-denied', 'This trip is not assigned to you.');
    if (b.status !== 'Ongoing' || tripSubStatusOf(b) !== 'Trip Started' || localModeOf(b)) throw new HttpsError('failed-precondition', 'The ending odometer photo is taken while the trip is running.');
    for (const s of open.docs) tx.update(s.ref, { status: 'superseded' });
    const now = Date.now();
    tx.create(sessionRef, {
      id: sessionRef.id, driverId: driver.uid, bookingId, tripId: bookingId, vehicleId: text(b.assignedVehicleId), vehicleNumber: text(b.assignedVehicleNumber),
      phase: 'end', required: ['odometer'], reusedSelfie: '',
      platform, status: 'open', challenges: {}, submitted: {}, createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(now + CAPTURE_SESSION_MS),
    });
    return { sessionId: sessionRef.id, expiresAtMs: now + CAPTURE_SESSION_MS, slots: [{ slot: 'odometer', label: SLOT_LABEL.odometer }], vehicleNumber: text(b.assignedVehicleNumber) };
  });
}

export const createCaptureSession = onCall(async (request) => {
  const driver = await activeDriver(request.auth?.uid);
  const platform = text(request.data?.platform, 12) || 'android';
  if (typeof request.data?.shiftId === 'string' && request.data.shiftId) {
    const shiftId = docId(request.data.shiftId, 'duty');
    await assertDeviceTrusted(driver.uid, platform, request.rawRequest);
    return createShiftSession(driver, shiftId, platform);
  }
  const bookingId = docId(request.data?.bookingId, 'booking');
  await assertDeviceTrusted(driver.uid, platform, request.rawRequest);
  if (request.data?.phase === 'end') return createEndOdometerSession(driver, bookingId, platform);
  const withOdometer = request.data?.odometerPhoto === true;
  const bookingRef = db.doc(`bookings/${bookingId}`);
  const sessionRef = db.collection('capture_sessions').doc();
  // The app asks what the check needs before showing its steps; nothing is written.
  const planOnly = request.data?.planOnly === true;
  return db.runTransaction(async (tx) => {
    const [snap, open, opsSnap, last] = await Promise.all([
      tx.get(bookingRef),
      tx.get(db.collection('capture_sessions').where('bookingId', '==', bookingId).where('status', '==', 'open')),
      tx.get(db.doc('settings/operations')),
      tx.get(lastSelfieRef(driver.uid)),
    ]);
    if (!snap.exists) throw new HttpsError('not-found', 'This trip no longer exists.');
    const b = snap.data()!;
    if (b.assignedDriverId !== driver.uid) throw new HttpsError('permission-denied', 'This trip is not assigned to you.');
    // Before leaving or at the pickup — any time before Trip Started.
    if (!['Assigned', 'Confirmed'].includes(b.status) || !['Not Started', 'Reached Pickup'].includes(tripSubStatusOf(b))) throw new HttpsError('failed-precondition', 'Vehicle verification is only needed before the trip starts.');
    const done = await tx.get(db.doc(`vehicle_verifications/${bookingId}`));
    if (done.exists && done.data()!.status === 'Submitted' && done.data()!.driverId === driver.uid) {
      throw new HttpsError('failed-precondition', 'Vehicle verification is already submitted for this trip. Ask NESAM if it must be redone.');
    }
    const now = Date.now();
    const plan = tripCheckPlan(b, opsSnap.data(), last.data(), now, withOdometer);
    const slots = plan.required.map((s) => ({ slot: s, label: SLOT_LABEL[s] }));
    if (planOnly) return { sessionId: '', expiresAtMs: 0, slots, vehicleNumber: text(b.assignedVehicleNumber) };
    // A new session replaces any earlier one: old photos can no longer be submitted.
    for (const s of open.docs) tx.update(s.ref, { status: 'superseded' });
    tx.create(sessionRef, {
      id: sessionRef.id, driverId: driver.uid, bookingId, tripId: bookingId, vehicleId: text(b.assignedVehicleId), vehicleNumber: text(b.assignedVehicleNumber),
      required: plan.required, reusedSelfie: plan.reused,
      platform, status: 'open', challenges: {}, submitted: {}, createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(now + CAPTURE_SESSION_MS),
    });
    return { sessionId: sessionRef.id, expiresAtMs: now + CAPTURE_SESSION_MS, slots, vehicleNumber: text(b.assignedVehicleNumber) };
  });
});

async function loadSession(sessionId: string, uid: string) {
  const ref = db.doc(`capture_sessions/${sessionId}`);
  const snap = await ref.get();
  const s = snap.data();
  if (!snap.exists || !s || s.driverId !== uid) throw new HttpsError('permission-denied', 'This capture session is not yours.', { reason: 'session-not-yours' });
  if (s.status !== 'open') throw new HttpsError('failed-precondition', 'This capture session is no longer valid. Start the verification again.', { reason: 'session-closed' });
  if ((s.expiresAt as Timestamp).toMillis() < Date.now()) {
    await ref.update({ status: 'expired' });
    throw new HttpsError('failed-precondition', 'The capture session expired. Start the verification again.', { reason: 'session-expired' });
  }
  return { ref, s };
}

export const getSlotChallenge = onCall(async (request) => {
  const driver = await activeDriver(request.auth?.uid);
  const sessionId = docId(request.data?.sessionId, 'session');
  if (!isVehicleSlot(request.data?.slot)) throw new HttpsError('invalid-argument', 'Choose selfie, front or odometer.');
  const slot: VehicleSlot = request.data.slot;
  const { ref, s } = await loadSession(sessionId, driver.uid);
  const now = Date.now();
  const challenge = { instruction: randomInstruction(slot), code: randomVerificationCode(), issuedAtMs: now, expiresAtMs: now + INSTRUCTION_MS, used: false };
  await ref.update({ [`challenges.${slot}`]: challenge });
  return {
    slot, label: SLOT_LABEL[slot], instruction: challenge.instruction, code: challenge.code, expiresAtMs: challenge.expiresAtMs,
    storagePath: sessionPhotoPath(driver.uid, s, sessionId, slot, now),
  };
});

interface Prior { sha: string; phash: string; bookingId: string; slot: string; sessionId: string }

/** How far one submit got, for the log of a refused or failed one. Ids and the object path only: no photo, link or token. */
interface CaptureTrace {
  stage: 'driver' | 'request' | 'session' | 'challenge' | 'storage-lookup' | 'file-checks' | 'storage-download' | 'analysis' | 'save';
  requestId?: string;
  driverId?: string;
  sessionId?: string;
  slot?: string;
  kind?: 'local-duty' | 'trip';
  objectPath?: string;
}

export const submitCapturePhoto = onCall({ timeoutSeconds: 120, memory: '1GiB' }, async (request) => {
  const clientId = request.rawRequest?.headers?.['x-client-request-id'];
  const trace: CaptureTrace = { stage: 'driver', ...(typeof clientId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(clientId) ? { requestId: clientId } : {}) };
  try {
    return await submitPhoto(request, trace);
  } catch (err) {
    if (err instanceof HttpsError) {
      logPhotoEvent('submit_refused', { ...trace, code: err.code, reason: (err.details as { reason?: string } | undefined)?.reason });
    } else {
      // Not one of our refusals: only the status and machine code are logged here (the HTTP layer records the stack).
      // Firestore reports a numeric gRPC code (9 = failed precondition, e.g. a missing index).
      const raw = (err as { code?: unknown } | null)?.code;
      logPhotoEvent('submit_failed', { ...trace, ...storageErrorInfo(err), ...(typeof raw === 'number' && raw < 100 ? { grpcCode: raw } : {}) }, 'error');
    }
    throw err;
  }
});

async function submitPhoto(request: CallableRequest, trace: CaptureTrace) {
  const driver = await activeDriver(request.auth?.uid);
  trace.driverId = driver.uid;
  trace.stage = 'request';
  const input = request.data ?? {};
  const sessionId = docId(input.sessionId, 'session');
  trace.sessionId = sessionId;
  if (!isVehicleSlot(input.slot)) throw new HttpsError('invalid-argument', 'Choose selfie, front or odometer.', { reason: 'invalid-slot' });
  const slot: VehicleSlot = input.slot;
  trace.slot = slot;
  trace.stage = 'session';
  const { ref: sessionRef, s } = await loadSession(sessionId, driver.uid);
  const bookingId: string = s.bookingId;
  trace.kind = s.shiftId ? 'local-duty' : 'trip';
  trace.stage = 'challenge';
  const ch = s.challenges?.[slot];
  const ip = requestIp(request);
  const path = ch ? sessionPhotoPath(driver.uid, s, sessionId, slot, ch.issuedAtMs) : '';
  // With no challenge `path` is '', so that case is refused here too.
  if (!path || input.storagePath !== path) {
    throw new HttpsError('invalid-argument', 'The photo was not uploaded to the capture session. Request the instruction for this photo first.', { reason: ch ? 'path-mismatch' : 'challenge-missing' });
  }
  trace.objectPath = path;
  const reject = async (type: string, message: string, reason: string) => {
    await logSecurityEvent({ type, severity: type === 'gallery_capture_attempt' ? 'high' : 'medium', userId: driver.uid, role: 'driver', bookingId, source: 'server', details: { slot, sessionId }, ip }).catch(() => null);
    throw new HttpsError('failed-precondition', message, { reason });
  };
  if (ch.used === true) throw new HttpsError('failed-precondition', 'This instruction was already used. Request a new one to retake the photo.', { reason: 'instruction-used' });
  if (ch.expiresAtMs < Date.now()) throw new HttpsError('failed-precondition', 'The instruction for this photo expired. Request a new one and capture again.', { reason: 'instruction-expired' });

  trace.stage = 'storage-lookup';
  const lookup = await findUploadedPhoto(path);
  if (!lookup.found) {
    logPhotoEvent('storage_lookup_failed', { ...trace, problem: lookup.problem, checks: lookup.checks }, lookup.problem === 'missing' ? 'warn' : 'error');
    if (lookup.problem === 'missing') throw new HttpsError('failed-precondition', 'The photo has not finished uploading. Try again.', { reason: 'photo-not-found' });
    // The server cannot read storage: taking the photo again will not help, so say so.
    throw new HttpsError('unavailable', `NESAM could not read the photo because of a storage problem on our server. Please tell NESAM support. (Reference: photo-${lookup.problem})`, { reason: `photo-${lookup.problem}` });
  }
  if (lookup.role !== 'configured') logPhotoEvent('storage_bucket_fallback', { ...trace, checks: lookup.checks });
  const { file, meta } = lookup;
  trace.stage = 'file-checks';
  const size = Number(meta.size ?? 0);
  if (meta.contentType !== 'image/jpeg') await reject('invalid_capture_session', 'Only camera photos in JPEG format are accepted.', 'bad-content-type');
  if (!(size > 10 * 1024) || size > MAX_FILE_BYTES) await reject('invalid_capture_session', 'The photo is too small or too large. Capture it again with the camera.', 'bad-size');
  if (meta.metadata?.source !== 'camera_session' || meta.metadata?.sessionId !== sessionId || meta.metadata?.slot !== slot) {
    await reject('gallery_capture_attempt', 'Photos must be captured live with the in-app camera. Gallery or file uploads are not accepted.', 'metadata-mismatch');
  }
  const uploadedAtMs = new Date(String(meta.timeCreated)).getTime();
  trace.stage = 'storage-download';
  const [bytes] = await file.download();
  trace.stage = 'analysis';

  const signals: RiskSignal[] = [];
  const sig = (code: string, weight: number, message: string) => signals.push({ code, weight, message });
  // Capture time: the photo must be taken after the instruction was shown and uploaded promptly.
  const capturedAtMs = typeof input.capturedAt === 'number' && Number.isFinite(input.capturedAt) ? input.capturedAt : 0;
  if (capturedAtMs && capturedAtMs < ch.issuedAtMs - 5000) sig('captured_before_instruction', 40, 'The photo was taken before the instruction was shown.');
  if (uploadedAtMs - ch.issuedAtMs > MAX_CAPTURE_TO_UPLOAD_MS + 60000) sig('slow_upload', 15, 'The photo was uploaded long after the instruction.');
  if (capturedAtMs && Math.abs(uploadedAtMs - capturedAtMs) > MAX_CAPTURE_TO_UPLOAD_MS) sig('capture_upload_gap', 25, 'The reported capture time is far from the upload time.');

  // Embedded metadata (can be stripped or edited, so it only adds signals).
  let hasCameraExif = false;
  let exifTimeMs = 0;
  try {
    const x: any = await exifr.parse(bytes, { pick: ['Make', 'Model', 'DateTimeOriginal', 'CreateDate', 'Software'] });
    hasCameraExif = !!(x?.Make || x?.Model);
    const t = x?.DateTimeOriginal ?? x?.CreateDate;
    exifTimeMs = t instanceof Date ? t.getTime() : 0;
    if (typeof x?.Software === 'string' && /photoshop|gimp|snapseed|lightroom|canva/i.test(x.Software)) sig('edited_software', 50, `Edited with ${String(x.Software).slice(0, 30)}.`);
  } catch { /* unreadable EXIF is treated as absent */ }
  if (!hasCameraExif) sig('no_camera_metadata', 10, 'No camera metadata (stripped, or taken by a non-camera source).');
  if (exifTimeMs) {
    const age = uploadedAtMs - exifTimeMs;
    if (age > 24 * 3600000) sig('old_photo', 60, 'The camera timestamp inside the file is more than a day old.');
    else if (Math.abs(age) > 10 * 60000) sig('exif_time_mismatch', 30, 'The camera timestamp inside the file does not match the upload time.');
  }

  // Duplicates. Exact reuse is refused; near-duplicates are flagged.
  const sha = sha256Hex(bytes);
  const phash = perceptualHash(bytes);
  const hashRef = db.doc(`vehicle_photo_hashes/${sha}`);
  const [exact, byVehicle, byDriver, sameSession] = await Promise.all([
    hashRef.get(),
    s.vehicleId ? db.collection('vehicle_photo_hashes').where('vehicleId', '==', s.vehicleId).orderBy('createdAt', 'desc').limit(100).get() : Promise.resolve(null),
    db.collection('vehicle_photo_hashes').where('driverId', '==', driver.uid).orderBy('createdAt', 'desc').limit(100).get(),
    db.collection('vehicle_photo_hashes').where('sessionId', '==', sessionId).get(),
  ]);
  const priors = new Map<string, Prior>();
  for (const d of [...(byVehicle?.docs ?? []), ...byDriver.docs]) {
    const p = d.data();
    if (p.sessionId !== sessionId && p.bookingId !== bookingId) priors.set(d.id, { sha: d.id, phash: String(p.phash ?? ''), bookingId: p.bookingId, slot: p.slot, sessionId: p.sessionId });
  }
  if (exact.exists && exact.data()!.sessionId !== sessionId) {
    await file.delete().catch(() => null);
    await logSecurityEvent({ type: 'reused_vehicle_photo', severity: 'high', userId: driver.uid, role: 'driver', bookingId, source: 'server', details: { slot, sessionId, firstUsedOn: String(exact.data()!.bookingId) }, ip });
    throw new HttpsError('failed-precondition', 'This exact photo was already submitted before. Capture a new photo with the camera.', { reason: 'photo-reused' });
  }
  // One car's dashboard looks the same every day, and its digits glare and shimmer: only exact reuse counts for it.
  const dashboard = slot === 'odometer';
  if (phash && !dashboard) {
    for (const p of priors.values()) {
      if (p.phash && hammingDistance(phash, p.phash) <= NEAR_DUPLICATE_DISTANCE) { sig('near_duplicate_other_trip', 60, 'Looks almost identical to a photo from another trip.'); break; }
    }
    for (const d of sameSession.docs) {
      if (d.data().slot !== slot && d.data().phash && hammingDistance(phash, d.data().phash) <= 4) { sig('same_picture_two_slots', 50, `Looks the same as the ${SLOT_LABEL[d.data().slot as VehicleSlot] ?? 'other'} photo.`); break; }
    }
  } else if (!phash) sig('image_unreadable', 15, 'The image could not be analysed.');

  // Pixel signals.
  const img = analyzeImage(bytes);
  if (img) {
    if (Math.max(img.width, img.height) < 640) sig('low_resolution', 15, 'Very low resolution.');
    if (looksLikeScreenshot(img.width, img.height, hasCameraExif)) sig('screenshot_dimensions', 40, 'The size matches a phone screen capture.');
    if (!dashboard && img.glareRatio > 0.25) sig('display_glare', 20, 'Large bright glare, as when photographing a screen.');
    if (!dashboard && img.moireScore > 2.4) sig('screen_moire', 30, 'Fine repeating texture typical of photographing a display.');
  }
  // Location at capture (shared voluntarily by the driver).
  const gps = inIndia(input.gps?.lat, input.gps?.lng) ? { lat: input.gps.lat as number, lng: input.gps.lng as number, accuracy: Number.isFinite(input.gps.accuracy) ? Math.round(input.gps.accuracy) : null } : null;
  if (!gps) sig('no_location', 5, 'Location was not shared for this photo.');
  const risk = scoreSignals(signals);

  const entry = {
    path, sha256: sha, phash: phash ?? '', capturedAtMs, uploadedAtMs, gps, width: img?.width ?? 0, height: img?.height ?? 0, bytes: size,
    instruction: ch.instruction, code: ch.code, riskScore: risk.score, riskLevel: risk.level, signals,
  };
  trace.stage = 'save';
  // The ending odometer photo goes straight onto the trip; the start check's record is left as it is.
  if (s.phase === 'end') {
    if (slot !== 'odometer') throw new HttpsError('invalid-argument', 'Only the odometer is photographed at the end.', { reason: 'invalid-slot' });
    const bookingRef = db.doc(`bookings/${bookingId}`);
    await db.runTransaction(async (tx) => {
      const [sess, booking] = await Promise.all([tx.get(sessionRef), tx.get(bookingRef)]);
      if (sess.data()!.status !== 'open') throw new HttpsError('failed-precondition', 'This capture session is no longer valid. Take the photo again.', { reason: 'session-closed' });
      if (booking.data()?.assignedDriverId !== driver.uid || booking.data()?.status !== 'Ongoing') throw new HttpsError('failed-precondition', 'This trip is not in progress.', { reason: 'trip-not-running' });
      tx.update(bookingRef, { endOdometerPhoto: path, endOdometerPhotoAt: Timestamp.now(), endOdometerPhotoRisk: risk.level, updatedAt: FieldValue.serverTimestamp() });
      tx.update(sessionRef, { status: 'completed', completedAt: FieldValue.serverTimestamp(), [`challenges.${slot}.used`]: true, [`submitted.${slot}`]: true });
      tx.set(hashRef, { driverId: driver.uid, bookingId, vehicleId: s.vehicleId, slot, sessionId, phash: phash ?? '', createdAt: FieldValue.serverTimestamp() });
    });
    return { slot, label: SLOT_LABEL[slot], accepted: true, flagged: risk.level !== 'low' };
  }
  const verRef = db.doc(`vehicle_verifications/${bookingId}`);
  await db.runTransaction(async (tx) => {
    const [cur, sess] = await Promise.all([tx.get(verRef), tx.get(sessionRef)]);
    if (sess.data()!.status !== 'open') throw new HttpsError('failed-precondition', 'This capture session is no longer valid. Start the verification again.', { reason: 'session-closed' });
    const base = cur.exists && cur.data()!.sessionId === sessionId ? cur.data()! : null;
    const photos = { ...(base?.photos ?? {}), [slot]: entry };
    tx.set(verRef, {
      bookingId, tripId: bookingId, driverId: driver.uid, vehicleId: s.vehicleId, vehicleNumber: s.vehicleNumber, sessionId, status: 'InProgress',
      photos, [SLOT_FIELD[slot]]: path, capturedAt: base?.capturedAt ?? FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      ...(base ? {} : { createdAt: FieldValue.serverTimestamp() }),
    }, { merge: true });
    tx.update(sessionRef, { [`challenges.${slot}.used`]: true, [`submitted.${slot}`]: true });
    tx.set(hashRef, { driverId: driver.uid, bookingId, vehicleId: s.vehicleId, slot, sessionId, phash: phash ?? '', createdAt: FieldValue.serverTimestamp() });
  });
  return { slot, label: SLOT_LABEL[slot], accepted: true, flagged: risk.level !== 'low' };
}

export const finalizeVehicleVerification = onCall(async (request) => {
  const driver = await activeDriver(request.auth?.uid);
  const sessionId = docId(request.data?.sessionId, 'session');
  const { ref: sessionRef, s } = await loadSession(sessionId, driver.uid);
  if (typeof s.shiftId === 'string' && s.shiftId) return finalizeShiftVerification(driver, sessionRef, s);
  const reading = request.data?.odometerReading;
  if (!Number.isSafeInteger(reading) || reading <= 0 || reading > 5000000) throw new HttpsError('invalid-argument', 'Enter the starting odometer reading in kilometres.');
  const bookingId: string = s.bookingId;
  const verRef = db.doc(`vehicle_verifications/${bookingId}`);
  const bookingRef = db.doc(`bookings/${bookingId}`);
  // Test mode: only a driver the office has marked as a test account may finish the check without photos.
  const skipPhotos = request.data?.skipPhotos === true;
  if (skipPhotos && !driver.photoCheckTest) throw new HttpsError('permission-denied', 'Test mode is not on for your account.', { reason: 'test-mode-off' });
  const res = await db.runTransaction(async (tx) => {
    const [ver, b] = await Promise.all([tx.get(verRef), tx.get(bookingRef)]);
    const v = ver.data();
    if (skipPhotos) {
      if (!b.exists || b.data()!.assignedDriverId !== driver.uid) throw new HttpsError('permission-denied', 'This trip is no longer assigned to you.');
      const stamp = FieldValue.serverTimestamp();
      const own = ver.exists && v && v.driverId === driver.uid ? v : null;
      const selfie: string = own?.driverSelfiePhoto ?? '';
      const front: string = own?.vehicleFrontPhoto ?? '';
      tx.set(verRef, {
        bookingId, tripId: bookingId, driverId: driver.uid, vehicleId: s.vehicleId, vehicleNumber: s.vehicleNumber, sessionId,
        status: 'Submitted', testSkip: true, odometerReading: reading, riskScore: 0, riskLevel: 'low', flagged: false, submittedAt: stamp, updatedAt: stamp,
        ...(own ? {} : { createdAt: stamp }),
      }, { merge: true });
      tx.update(sessionRef, { status: 'completed', completedAt: stamp });
      tx.update(bookingRef, {
        driverSelfiePhoto: selfie, vehicleFrontPhoto: front, vehicleRearPhoto: '', vehicleInteriorPhoto: '',
        preTrip: { driverSelfie: selfie, vehicleFront: front, vehicleRear: '', vehicleInterior: '', odometerReading: reading, capturedAt: new Date().toISOString(), sessionId, testSkip: true },
        vehicleVerification: { status: 'Submitted', riskLevel: 'low', flagged: false, testSkip: true, submittedAt: Timestamp.now() }, startOdometer: reading, updatedAt: stamp,
      });
      return { level: 'low', score: 0, flagged: false, code: text(b.data()!.bookingId) || bookingId };
    }
    if (!ver.exists || !v || v.sessionId !== sessionId || v.driverId !== driver.uid) throw new HttpsError('failed-precondition', 'No photos were captured in this session.');
    // What this session asked for when it was made, so a setting changed in between does not fail a check half done.
    const required: readonly VehicleSlot[] = Array.isArray(s.required) && s.required.length ? s.required : TRIP_SLOTS;
    const missing = required.filter((slot) => !v.photos?.[slot]);
    if (missing.length) throw new HttpsError('failed-precondition', `Capture the photos first. Missing: ${missing.map((m) => SLOT_LABEL[m]).join(', ')}.`, { missing });
    if (!b.exists || b.data()!.assignedDriverId !== driver.uid) throw new HttpsError('permission-denied', 'This trip is no longer assigned to you.');
    // An older app's rear / dashboard photos count only when they belong to this session, never ones left from an earlier one.
    const taken = VEHICLE_SLOTS.filter((slot) => required.includes(slot) || String(v.photos?.[slot]?.path ?? '').includes(`/${sessionId}/`));
    const selfie: string = taken.includes('selfie') ? v.driverSelfiePhoto ?? '' : text(s.reusedSelfie, 600);
    const rear: string = taken.includes('rear') ? v.vehicleRearPhoto ?? '' : '';
    const interior: string = taken.includes('interior') ? v.vehicleInteriorPhoto ?? '' : '';
    const odometer: string = taken.includes('odometer') ? v.startOdometerPhoto ?? '' : '';
    const scores = taken.map((slot) => v.photos[slot].riskScore as number);
    const score = Math.min(100, Math.max(...scores) + (scores.filter((x) => x >= 25).length > 1 ? 15 : 0));
    const level = score >= 60 ? 'high' : score >= 25 ? 'medium' : 'low';
    const flagged = level !== 'low';
    const stamp = FieldValue.serverTimestamp();
    tx.update(verRef, { status: 'Submitted', driverSelfiePhoto: selfie, odometerReading: reading, riskScore: score, riskLevel: level, flagged, submittedAt: stamp, updatedAt: stamp });
    tx.update(sessionRef, { status: 'completed', completedAt: stamp });
    if (taken.includes('selfie')) tx.set(lastSelfieRef(driver.uid), { path: selfie, takenAt: Timestamp.now(), key: bookingId });
    tx.update(bookingRef, {
      driverSelfiePhoto: selfie, vehicleFrontPhoto: v.vehicleFrontPhoto, vehicleRearPhoto: rear, vehicleInteriorPhoto: interior, startOdometerPhoto: odometer,
      preTrip: { driverSelfie: selfie, vehicleFront: v.vehicleFrontPhoto, vehicleRear: rear, vehicleInterior: interior, odometerPhoto: odometer, odometerReading: reading, capturedAt: new Date().toISOString(), sessionId },
      vehicleVerification: { status: 'Submitted', riskLevel: level, flagged, submittedAt: Timestamp.now() }, startOdometer: reading, updatedAt: stamp,
    });
    return { level, score, flagged, code: text(b.data()!.bookingId) || bookingId };
  });
  await audit({ action: 'vehicle_verification_submitted', entity: 'booking', entityId: bookingId, performedBy: driver.uid, performedByName: driver.name, role: 'driver', bookingId, next: { riskLevel: res.level, riskScore: res.score, ...(skipPhotos ? { testSkip: true } : {}) } });
  if (res.flagged) {
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'trips', severity: res.level === 'high' ? 'critical' : 'warning', sound: 'general',
      title: `Vehicle photos flagged (${res.level} risk)`, message: `${driver.name} · trip ${res.code}. Review the photos before the trip proceeds.`, bookingId, bookingCode: res.code,
      cta: { label: 'Review photos', page: 'booking-detail', bookingId }, dedupeKey: `vv_flag_${bookingId}_${res.level}`, push: res.level === 'high',
    }).catch(() => null);
  } else if (!skipPhotos) {
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'trips', severity: 'info', sound: 'general',
      title: 'Trip photos to check', message: `${driver.name} · trip ${res.code}. Check the selfie and the vehicle.`, bookingId, bookingCode: res.code,
      cta: { label: 'Check photos', page: 'trip-photos', bookingId }, dedupeKey: `vv_check_${sessionId}`, push: false,
    }).catch(() => null);
  }
  return { ok: true, flagged: res.flagged };
});

/** Completes a local duty's photo check: the evidence is stored on the duty and every order taken on it uses it. */
async function finalizeShiftVerification(driver: { uid: string; name: string }, sessionRef: FirebaseFirestore.DocumentReference, s: FirebaseFirestore.DocumentData) {
  const shiftId = String(s.shiftId);
  const key = shiftVerificationKey(shiftId);
  const verRef = db.doc(`vehicle_verifications/${key}`);
  const shiftRef = db.doc(`local_shifts/${shiftId}`);
  const res = await db.runTransaction(async (tx) => {
    const [ver, shift, opsSnap] = await Promise.all([tx.get(verRef), tx.get(shiftRef), tx.get(db.doc('settings/operations'))]);
    const v = ver.data();
    if (!ver.exists || !v || v.sessionId !== sessionRef.id || v.driverId !== driver.uid) throw new HttpsError('failed-precondition', 'No photos were captured in this session.');
    const missing = SHIFT_SLOTS.filter((slot) => !v.photos?.[slot]);
    if (missing.length) throw new HttpsError('failed-precondition', 'Take your selfie first.', { missing });
    const d = shift.data();
    if (!shift.exists || !d || d.driverId !== driver.uid || !['Scheduled', 'Active'].includes(d.status)) throw new HttpsError('permission-denied', 'This local duty is no longer assigned to you.');
    const scores = SHIFT_SLOTS.map((slot) => v.photos[slot].riskScore as number);
    const score = Math.min(100, Math.max(...scores) + (scores.filter((x) => x >= 25).length > 1 ? 15 : 0));
    const level = score >= 60 ? 'high' : score >= 25 ? 'medium' : 'low';
    const flagged = level !== 'low';
    const stamp = FieldValue.serverTimestamp();
    tx.update(verRef, { status: 'Submitted', riskScore: score, riskLevel: level, flagged, submittedAt: stamp, updatedAt: stamp });
    tx.update(sessionRef, { status: 'completed', completedAt: stamp });
    tx.set(lastSelfieRef(driver.uid), { path: v.driverSelfiePhoto ?? '', takenAt: Timestamp.now(), key });
    tx.update(shiftRef, {
      verification: {
        status: 'Submitted', sessionId: sessionRef.id, riskScore: score, riskLevel: level, flagged, submittedAt: Timestamp.now(),
        photos: { selfie: v.driverSelfiePhoto ?? '', front: '', rear: '', interior: '' },
      },
      selfieDueAt: ((due) => (due === null ? null : Timestamp.fromMillis(due)))(selfieDueAt(Date.now(), servicesOf(d.services), selfieRulesOf(opsSnap.data()))),
      updatedAt: stamp,
    });
    return { level, score, flagged, city: text(d.cityName), vehicle: text(d.vehicleNumber) };
  });
  await audit({ action: 'vehicle_verification_submitted', entity: 'local_shift', entityId: shiftId, performedBy: driver.uid, performedByName: driver.name, role: 'driver', next: { riskLevel: res.level, riskScore: res.score } });
  if (res.flagged) {
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'trips', severity: res.level === 'high' ? 'critical' : 'warning', sound: 'general',
      title: `Local duty photos flagged (${res.level} risk)`, message: `${driver.name} · ${res.vehicle} · local duty in ${res.city}. Review the photos.`,
      dedupeKey: `vv_flag_${key}_${res.level}`, push: res.level === 'high',
    }).catch(() => null);
  }
  return { ok: true, flagged: res.flagged };
}

/**
 * For the rider of a booking: the driver's live selfie and the cab's front photo from the pre-trip check (a local ride uses its
 * duty's check), and the driver's profile photo, as links the booking page can show. Only the booking's own customer gets them,
 * only while a driver is on it, and only the current driver's photos. The rear and dashboard photos stay with the office.
 */
export const customerDriverPhotos = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in to see your driver.');
  const bookingId = docId(request.data?.bookingId, 'booking');
  const snap = await db.doc(`bookings/${bookingId}`).get();
  const b = snap.data();
  if (!snap.exists || !b || b.customerId !== uid) throw new HttpsError('not-found', 'This trip does not exist.');
  const none = { selfieUrl: '', carUrl: '', profileUrl: '', checkedAt: '' };
  const driverId = text(b.assignedDriverId, 128);
  if (!driverId || ['Cancelled', 'Rejected'].includes(text(b.status))) return none;
  const own = `drivers/${driverId}/`;
  const link = async (path: string): Promise<string> => {
    if (!path.startsWith(own) || path.includes('..')) return '';
    try {
      const lookup = await findUploadedPhoto(path);
      if (lookup.found) return await getDownloadURL(lookup.file);
      logPhotoEvent('customer_photo_unavailable', { bookingId, problem: lookup.problem, checks: lookup.checks }, lookup.problem === 'missing' ? 'warn' : 'error');
      return '';
    } catch (err) {
      logPhotoEvent('customer_photo_link_failed', { bookingId, ...storageErrorInfo(err) }, 'error');
      return '';
    }
  };
  const pre = (b.preTrip ?? {}) as Record<string, unknown>;
  const [selfieUrl, carUrl, driver] = await Promise.all([
    link(text(b.driverSelfiePhoto, 600) || text(pre.driverSelfie, 600)),
    link(text(b.vehicleFrontPhoto, 600) || text(pre.vehicleFront, 600)),
    db.doc(`drivers/${driverId}`).get(),
  ]);
  const photo = text(driver.data()?.photoUrl, 2000);
  return { selfieUrl, carUrl, profileUrl: /^https:\/\//.test(photo) ? photo : '', checkedAt: selfieUrl || carUrl ? text(pre.capturedAt, 40) : '' };
});
