// The only doors through which a Driver ID or a Car ID is created, or a licence or registration number written. Apps
// call these instead of writing the records themselves, and firestore.rules refuse the direct writes. Each door takes
// the number's claim and writes the record in one transaction. Nothing here approves a document: a record created here
// waits for the office exactly as before.
import { onCall, HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp, type DocumentData, type Transaction } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { db } from './admin';
import { auditInTx } from './audit';
import { approved, requireAction, requirePermission, text } from './shared';
import type { AdminAccess, StaffModule } from './permissions';
import { CLAIMS, IdentityInvalid, IdentityTaken, identitySecret, planIdentity, type Owner, type Want } from './identityClaims';
import { partnerRulesOf } from './domain/partnerRules';
import { formatName } from './domain/names';
import { isoDateIST } from './domain/time';
import { formatTemporaryId, isTemporaryId, temporaryValidityProblem } from './domain/temporaryVehicle';
import { claimId, compact, isAadhaarNumber, isLicenceNumber, isPanNumber, isVehicleNumber, normalizeLicenceNumber, normalizeVehicleNumber, storedSpellings } from './domain/identityKeys';

const OPTS = { timeoutSeconds: 60 } as const;
/** What only the office's review writes on a vehicle (firestore.rules vehicleReviewKeys). */
const VEHICLE_REVIEW_KEYS = ['reviewedAt', 'reviewedBy', 'approvedAt', 'approvalStatus', 'approvalHistory', 'accountStatus', 'disputeStatus', 'disputeHandler', 'holdUntil', 'statusHistory'];
/** The application fields a driver sends. Anything else in a request is ignored: status, role and fleet are the server's. */
const DRIVER_KEYS = ['name', 'email', 'photoUrl', 'dob', 'gender', 'address', 'city', 'pincode', 'emergencyContactName', 'emergencyContact', 'licenseInfo', 'licenseNumber', 'licenseExpiry', 'vehicleInfo', 'vehicleNumber', 'vehicleType', 'vehicle'];
/** The admin's category for an owner cab type the driver chose (admin/src/domain/partners.ts). */
const REGISTERED_CATEGORY: Record<string, string> = { 'Premium SUV': 'Innova Crysta' };

const refused = (message: string, code: string) => new HttpsError('failed-precondition', message, { code });
const bad = (message: string) => new HttpsError('invalid-argument', message);
const bag = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** A plain copy of request data: text, numbers, booleans and plain objects only, of a sensible size. */
function plain(v: unknown, depth = 0): unknown {
  if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return v;
  if (typeof v === 'string') return v.slice(0, 2000);
  if (depth >= 4) return undefined;
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => plain(x, depth + 1)).filter((x) => x !== undefined);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as object).slice(0, 60).map(([k, x]) => [k, plain(x, depth + 1)]).filter(([, x]) => x !== undefined));
  return undefined;
}
const pick = (source: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(keys.filter((k) => source[k] !== undefined).map((k) => [k, plain(source[k])]));

function secretOrRefuse(): string {
  try { return identitySecret(); } catch {
    throw refused('Registration is not configured on the server yet (IDENTITY_HMAC_KEY). Call the NESAM office.', 'identity-not-configured');
  }
}

/** Claim errors become answers an app can show. They never say who holds a number. */
async function answering<T>(job: () => Promise<T>): Promise<T> {
  try { return await job(); } catch (e) {
    if (e instanceof IdentityTaken) throw new HttpsError('already-exists', e.message, { code: e.kind === 'plate' ? 'vehicle-registered' : `${e.kind}-registered` });
    if (e instanceof IdentityInvalid) throw bad(e.message);
    throw e;
  }
}

// A permission key alone only shows that staff may SEE an area. Every staff change below also needs the action itself
// (create / edit / approve) on the module of the record being changed.
const driverModule = (vendorId: unknown): StaffModule => (text(vendorId, 128) ? 'Vendor Drivers' : 'Driver Partners');
type Right = 'createDriver' | 'createVehicle' | 'approveDriverDocs';
async function staffWith(auth: CallableRequest['auth'], module: 'people' | 'fleet', right?: Right): Promise<AdminAccess> {
  const admin = await requirePermission(auth, module);
  if (right && !admin.isSuper && admin.matrix.partnerRights?.[right] !== true) throw new HttpsError('permission-denied', 'Your staff access does not include this action.');
  return admin;
}

async function callerVendor(auth: CallableRequest['auth']): Promise<{ id: string; name: string } | null> {
  if (!auth?.uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const snap = await db.doc(`vendors/${auth.uid}`).get();
  if (!snap.exists) return null;
  const v = snap.data()!;
  if (!approved(v.status)) throw refused('Your fleet partner account is not active.', 'vendor-not-active');
  return { id: snap.id, name: text(v.companyName || v.name, 120) || 'Fleet partner' };
}

const docId = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_+-]{1,128}$/.test(v)) throw bad(`Invalid ${what}.`);
  return v;
};
const e164 = (v: unknown): string => {
  const m = /^(?:\+?91)?([6-9]\d{9})$/.exec(String(v ?? '').replace(/[\s-]/g, ''));
  if (!m) throw bad('Enter a valid 10-digit mobile number.');
  return `+91${m[1]}`;
};
const licenceOf = (d: DocumentData | undefined): string => String(d?.licenseNumber || bag(d?.licenseInfo).number || '');
const cabOf = (d: DocumentData | undefined): string => String(d?.vehicleNumber || bag(d?.vehicleInfo).vehicleNumber || '');
/** The number as the apps show it. Taken from the verified sign-in, never from the request. */
const shownPhone = (e: string): string => e.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2');

/** A history line of an office action. The time and the staff member are the server's, never the request's. */
const officeEntry = (action: string, staff: AdminAccess, extra: Record<string, unknown> = {}) => ({ action, ...extra, byName: staff.name, at: Timestamp.now() });
const noteOf = (v: unknown) => ({ reason: text(bag(v).reason, 300), remarks: text(bag(v).remarks, 600) });

// ── Aadhaar and PAN a fleet adds with an invitation (both optional) ──

/** Held here until the driver signs up, away from the invitation itself, which every admin and the fleet can read. */
const INVITE_PRIVATE = 'driver_invite_private';

function inviteIdentity(sent: Record<string, unknown>): Record<string, string> {
  const aadhaar = String(sent.aadhaarNumber ?? '').replace(/[\s-]/g, '');
  if (aadhaar && (!/^\d{12}$/.test(aadhaar) || /^(\d)\1{11}$/.test(aadhaar))) throw bad('Enter a valid 12-digit Aadhaar number.');
  const pan = String(sent.panNumber ?? '').trim().toUpperCase();
  if (pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) throw bad('Enter a valid PAN (e.g. ABCDE1234F).');
  const link = (v: unknown) => (typeof v === 'string' && v.startsWith('https://') ? v.slice(0, 2000) : '');
  const all = { aadhaarNumber: aadhaar, aadhaarFrontUrl: link(sent.aadhaarFrontUrl), aadhaarBackUrl: link(sent.aadhaarBackUrl), panNumber: pan, panPhotoUrl: link(sent.panPhotoUrl) };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v));
}

/** The Aadhaar and PAN to hold for a driver. One that is not the shape of a number is left to the office's review. */
function personalWants(ids: Record<string, unknown>, owner: Owner, extra: Partial<Want> = {}): Want[] {
  const aadhaar = String(ids.aadhaarNumber ?? '');
  const pan = String(ids.panNumber ?? '');
  return [
    ...(isAadhaarNumber(aadhaar) ? [{ kind: 'aadhaar' as const, number: aadhaar, owner, state: 'active' as const, ...extra }] : []),
    ...(isPanNumber(pan) ? [{ kind: 'pan' as const, number: pan, owner, state: 'active' as const, ...extra }] : []),
  ];
}

// ── A driver registers (own sign-up, or the account made from an invitation) ──

export const submitDriverRegistration = onCall(OPTS, async (request) => {
  const uid = request.auth?.uid;
  const phone = String(request.auth?.token?.phone_number ?? '');
  if (!uid || !phone) throw new HttpsError('unauthenticated', 'Sign in with your mobile number first.');
  const secret = secretOrRefuse();
  const sent = bag(request.data?.profile);
  const application = pick(sent, DRIVER_KEYS) as Record<string, unknown>;
  if (typeof application.name === 'string') application.name = formatName(application.name);
  const licence = String(application.licenseNumber ?? bag(application.licenseInfo).number ?? '').trim().toUpperCase();
  // No Driver ID is created without its licence number.
  if (!compact(licence)) throw refused('Enter your driving licence number to register.', 'licence-required');
  if (!isLicenceNumber(licence)) throw bad('Enter a valid driving licence number.');
  const bank = request.data?.bank ? plain(request.data.bank) : undefined;
  const identity = request.data?.identity ? plain(request.data.identity) : undefined;

  return answering(() => db.runTransaction(async (tx) => {
    const ref = db.doc(`drivers/${uid}`);
    const invitePrivateRef = db.doc(`${INVITE_PRIVATE}/${phone}`);
    const [mine, inviteSnap, invitePrivate] = await Promise.all([tx.get(ref), tx.get(db.doc(`driver_invites/${phone}`)), tx.get(invitePrivateRef)]);
    if (mine.exists) {
      // The same request again (a lost reply) is answered, never repeated. A different licence is refused.
      if (normalizeLicenceNumber(licenceOf(mine.data())) === normalizeLicenceNumber(licence)) return { driverId: uid, status: String(mine.data()!.status), existing: true };
      throw refused('This mobile number already has a Driver ID. Call the NESAM office to correct it.', 'account-exists');
    }
    const invite = inviteSnap.data();
    const fleetId = text(invite?.vendorId, 128);
    // An invitation approves an account only when the office approved that very licence number on it. A "pre-approved"
    // mark without a checked licence never skips the office's review.
    const officeApproved = !!invite && invite.preApproved === true && invite.approvalStatus === 'Approved'
      && !!compact(invite.licenseNumber) && normalizeLicenceNumber(invite.licenseNumber) === normalizeLicenceNumber(licence);
    // A fleet answers for the driver it added, so that driver goes straight in without waiting for the office: when the
    // fleet gave the whole set (this very licence, in date, its front and back, and the selfie) and the office has not
    // turned the invitation down. The office can still check the papers, suspend or reject the account afterwards.
    const fleetVouched = !!fleetId && !!invite && invite.officeReview !== true && invite.approvalStatus !== 'Rejected'
      && !!compact(invite.licenseNumber) && normalizeLicenceNumber(invite.licenseNumber) === normalizeLicenceNumber(licence)
      && /^\d{4}-\d{2}-\d{2}$/.test(text(invite.licenseExpiry, 10)) && text(invite.licenseExpiry, 10) >= isoDateIST(new Date())
      && !!text(invite.selfieUrl, 2000) && !!text(invite.licenseDocUrl, 2000) && !!text(invite.licenseBackDocUrl, 2000);
    // What the fleet answers for is what goes on the record, not what the request says.
    if (fleetVouched) {
      application.photoUrl = text(invite!.selfieUrl, 2000);
      application.licenseExpiry = text(invite!.licenseExpiry, 10);
      application.licenseInfo = { ...bag(application.licenseInfo), expiryDate: text(invite!.licenseExpiry, 10), frontPhotoUrl: text(invite!.licenseDocUrl, 2000), backPhotoUrl: text(invite!.licenseBackDocUrl, 2000) };
      if (text(invite!.name, 80)) application.name = formatName(text(invite!.name, 80));
    }
    // DVF-01: an approved account's licence date is the one on the invitation the office (or the fleet) answered for, never
    // a date the request typed. Duty checks trust only that date until the office approves a newer one.
    const invitedUntil = /^\d{4}-\d{2}-\d{2}$/.test(text(invite?.licenseExpiry, 10)) ? text(invite!.licenseExpiry, 10) : '';
    if (officeApproved && invitedUntil) {
      application.licenseExpiry = invitedUntil;
      application.licenseInfo = { ...bag(application.licenseInfo), expiryDate: invitedUntil };
    }
    const verifiedUntil = (officeApproved || fleetVouched) && invitedUntil ? invitedUntil : '';

    const [topCab, nestedCab] = [String(application.vehicleNumber ?? ''), String(bag(application.vehicleInfo).vehicleNumber ?? '')];
    // One application names one cab: a second number could otherwise be stored without being claimed.
    if (!fleetId && compact(topCab) && compact(nestedCab) && normalizeVehicleNumber(topCab) !== normalizeVehicleNumber(nestedCab)) throw bad('This application shows two different registration numbers.');
    const ownCab = fleetId ? '' : topCab || nestedCab;
    if (ownCab && !isVehicleNumber(ownCab)) throw bad('Enter a valid registration number (e.g. TN 01 AB 1234).');
    if (fleetId) for (const key of ['vehicleInfo', 'vehicleNumber', 'vehicleType', 'vehicle']) delete application[key];

    const record: Record<string, unknown> = {
      ...application,
      uid, id: uid, role: 'driver', phone: shownPhone(phone), phoneE164: phone,
      ...(text(invite?.vehicleAssignment, 20) ? { assignedVehicleNumber: text(invite?.vehicleAssignment, 20) } : {}),
      licenseNumber: licence, licenseInfo: { ...bag(application.licenseInfo), number: licence }, license: 'Submitted',
      status: officeApproved || fleetVouched ? 'Approved' : 'Pending', verified: false, docStatus: 'Pending', presenceStatus: 'Offline',
      ...(fleetVouched && !officeApproved ? { approvedByFleet: true } : {}),
      ...(verifiedUntil ? { verifiedLicenseExpiry: verifiedUntil } : {}),
      vendorId: fleetId, vendorName: fleetId ? text(invite?.vendorName, 120) : '',
      submittedAt: FieldValue.serverTimestamp(), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    };
    const inherit: Owner[] = [{ type: 'invite', id: phone }];
    const claim: Want[] = [{ kind: 'licence', number: licence, owner: { type: 'driver', id: uid }, state: 'active', inherit }];
    // An owner-driver's cab is held for them from sign-up; its vehicle record takes the claim over when the office adds it.
    if (ownCab) claim.push({ kind: 'plate', number: ownCab, owner: { type: 'driver', id: uid }, state: 'active' });
    // The fleet's Aadhaar / PAN follow the driver into that fleet only. What the driver enters themselves wins.
    const held = invitePrivate.data();
    const fromFleet = fleetId && held && held.vendorId === fleetId ? bag(held.identity) : {};
    const ids = { ...fromFleet, ...Object.fromEntries(Object.entries(bag(identity)).filter(([, v]) => v !== '')) };
    claim.push(...personalWants(ids, { type: 'driver', id: uid }, { inherit }));
    const write = await planIdentity(db, tx, { claim, proofs: [{ recordId: uid, kind: 'licence', stored: licence }] }, secret);
    write();
    tx.create(ref, record);
    const hasIds = Object.keys(ids).length > 0;
    if (bank || hasIds) tx.set(db.doc(`driver_private/${uid}`), { ...(bank ? { bank } : {}), ...(hasIds ? { identity: ids } : {}), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (invitePrivate.exists) tx.delete(invitePrivateRef);
    return { driverId: uid, status: String(record.status), existing: false };
  }));
});

// ── Is a licence number already on NESAM? ──

/** Asked while the form is being filled, so a number that cannot be added is known before the end. Nothing is written,
 * and the answer never says who holds it: only whether it is the caller's own fleet. createDriverInvite still decides. */
export const checkDriverLicence = onCall(OPTS, async (request) => {
  const vendor = await callerVendor(request.auth);
  if (!vendor) await staffWith(request.auth, 'people');
  const secret = secretOrRefuse();
  const licence = String(request.data?.licenseNumber ?? '').trim().toUpperCase();
  if (!isLicenceNumber(licence)) throw bad('Enter a valid driving licence number.');
  const taken = await db.runTransaction(async (tx) => {
    try {
      await planIdentity(db, tx, { claim: [{ kind: 'licence', number: licence, owner: { type: 'invite', id: 'check' }, state: 'reserved' }] }, secret);
      return false;
    } catch (e) {
      if (e instanceof IdentityTaken) return true;
      throw e;
    }
  });
  if (!taken || !vendor) return { taken, mine: false };
  const held = (await db.doc(`${CLAIMS}/${claimId('licence', licence, secret)}`).get()).data();
  const holder = held?.ownerType === 'driver' ? `drivers/${held.ownerId}` : held?.ownerType === 'invite' ? `driver_invites/${held.ownerId}` : '';
  const mine = !!holder && text((await db.doc(holder).get()).data()?.vendorId, 128) === vendor.id;
  return { taken, mine };
});

// ── Invitations (Vendor "Add driver", Admin KYC desk) ──

export const createDriverInvite = onCall(OPTS, async (request) => {
  const vendor = await callerVendor(request.auth);
  const staff = vendor ? null : await staffWith(request.auth, 'people');
  const secret = secretOrRefuse();
  const phone = e164(request.data?.phone);
  const licence = String(request.data?.licenseNumber ?? '').trim().toUpperCase().replace(/[\s-]/g, '');
  if (licence && !isLicenceNumber(licence)) throw bad('Enter a valid driving licence number.');
  // A fleet always sends the licence; only the office may invite a number without one.
  if (vendor && !licence) throw bad('Enter the driver’s driving licence number.');
  const ids = vendor ? inviteIdentity(bag(request.data)) : {};
  // How long the number is held for this mobile number: Admin → Rules & Limits.
  const holdDays = partnerRulesOf((await db.doc('settings/operations').get()).data()).inviteHoldDays;

  return answering(() => db.runTransaction(async (tx) => {
    const ref = db.doc(`driver_invites/${phone}`);
    const now = (await tx.get(ref)).data();
    const heldIds = vendor ? bag((await tx.get(db.doc(`${INVITE_PRIVATE}/${phone}`))).data()?.identity) : {};
    if (vendor && now && text(now.vendorId, 128) !== vendor.id) throw new HttpsError('permission-denied', 'This number has already been invited by another fleet or by NESAM.', { code: 'taken' });
    // The office adds to an invitation: what a fleet entered on it (its name, the licence, the photos) is kept unless
    // the office sends something else. A fleet's own invitation is replaced by what it sends now.
    const kept: DocumentData = staff && now ? now : {};
    const fleetId = vendor ? vendor.id : request.data?.vendorId === undefined ? text(kept.vendorId, 128) : text(request.data.vendorId, 128);
    if (staff) {
      requireAction(staff, driverModule(fleetId), 'create');
      if (now) requireAction(staff, driverModule(now.vendorId), 'edit');
    }
    const earlier = String(now?.licenseNumber ?? '');
    const effective = licence || String(kept.licenseNumber ?? '');
    const changed = !!compact(earlier) && normalizeLicenceNumber(earlier) !== normalizeLicenceNumber(effective);
    const record: Record<string, unknown> = {
      ...kept,
      ...pick(bag(request.data), ['name', 'licenseDocUrl', 'licenseBackDocUrl', 'selfieUrl', 'licenseExpiry', 'vehicleAssignment']),
      // Once the office has turned a driver down, sending them again waits for the office: the fleet alone cannot let them in.
      ...(vendor && (now?.approvalStatus === 'Rejected' || now?.officeReview === true) ? { officeReview: true } : {}),
      phone,
      ...(effective ? { licenseNumber: effective } : {}),
      ...(vendor ? { vendorId: vendor.id, vendorName: vendor.name, preApproved: false }
        : { vendorId: fleetId, preApproved: request.data?.preApproved === true, invitedBy: 'admin' }),
      createdAt: FieldValue.serverTimestamp(),
    };
    if (typeof record.name === 'string') record.name = formatName(record.name);
    // An office decision belongs to the licence it was made on.
    if (changed) for (const key of ['approvalStatus', 'rejectionReason']) delete record[key];
    const owner: Owner = { type: 'invite', id: phone };
    const until = Date.now() + holdDays * 86_400_000;
    const write = await planIdentity(db, tx, {
      claim: [
        ...(effective && isLicenceNumber(effective) ? [{ kind: 'licence' as const, number: effective, owner, state: 'reserved' as const, reservedUntil: until }] : []),
        // A fleet adding again a driver it already has: that driver's own numbers stay theirs.
        ...personalWants(ids, owner, { state: 'reserved', reservedUntil: until }),
      ],
      drop: [
        ...(changed ? [{ kind: 'licence' as const, number: earlier, owner, how: 'release' as const }] : []),
        ...(vendor ? personalWants(heldIds, owner).map((w) => ({ kind: w.kind, number: w.number, owner, how: 'release' as const })) : []),
      ],
    }, secret);
    write();
    tx.set(ref, record);
    // A fleet's invitation is replaced as a whole, its private part too. The office's edits leave it alone.
    if (vendor) {
      const privateRef = db.doc(`${INVITE_PRIVATE}/${phone}`);
      if (Object.keys(ids).length) tx.set(privateRef, { vendorId: vendor.id, identity: ids, updatedAt: FieldValue.serverTimestamp() });
      else tx.delete(privateRef);
    }
    return { phone };
  }));
});

export const revokeDriverInvite = onCall(OPTS, async (request) => {
  const vendor = await callerVendor(request.auth);
  const staff = vendor ? null : await staffWith(request.auth, 'people');
  const secret = secretOrRefuse();
  const phone = e164(request.data?.phone);
  return answering(() => db.runTransaction(async (tx) => {
    const ref = db.doc(`driver_invites/${phone}`);
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: true, existing: false };
    if (staff) requireAction(staff, driverModule(snap.data()!.vendorId), 'edit');
    if (vendor && text(snap.data()!.vendorId, 128) !== vendor.id) throw new HttpsError('permission-denied', 'This invitation belongs to another fleet.');
    const licence = String(snap.data()!.licenseNumber ?? '');
    const owner: Owner = { type: 'invite', id: phone };
    const heldIds = bag((await tx.get(db.doc(`${INVITE_PRIVATE}/${phone}`))).data()?.identity);
    // Only a hold that is still the invitation's is let go: after sign-up the claim is the driver's.
    const write = await planIdentity(db, tx, {
      drop: [
        ...(licence ? [{ kind: 'licence' as const, number: licence, owner, how: 'release' as const }] : []),
        ...personalWants(heldIds, owner).map((w) => ({ kind: w.kind, number: w.number, owner, how: 'release' as const })),
      ],
    }, secret);
    write();
    tx.delete(ref);
    tx.delete(db.doc(`${INVITE_PRIVATE}/${phone}`));
    return { ok: true, existing: true };
  }));
});

// ── The office adds a driver ──

export const officeCreateDriver = onCall(OPTS, async (request) => {
  const staff = await staffWith(request.auth, 'people', 'createDriver');
  const approving = request.data?.status === 'Approved';
  requireAction(staff, driverModule(request.data?.vendorId), 'create');
  if (approving && !staff.isSuper && staff.matrix.partnerRights?.approveDriverDocs !== true) throw new HttpsError('permission-denied', 'Your staff access does not include approving drivers.');
  if (approving) requireAction(staff, driverModule(request.data?.vendorId), 'approve');
  const secret = secretOrRefuse();
  const phone = e164(request.data?.phone);
  const licence = compact(request.data?.licenseNumber);
  if (!isLicenceNumber(licence)) throw bad('Enter the DL number (Driver ID).');
  const name = formatName(text(request.data?.name, 80));
  if (name.length < 2) throw bad('Enter the driver name.');
  // A licence that has run out, or whose validity was not entered, cannot be approved. The driver can still be added on hold.
  if (approving) {
    const until = text(request.data?.licenseExpiry, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) throw refused('Enter the date the driving licence is valid until before approving.', 'licence-expiry-required');
    if (until < isoDateIST(new Date())) throw refused(`This driving licence expired on ${until.split('-').reverse().join('-')}, so the driver cannot be approved. Save without approval, or enter the renewed validity.`, 'licence-expired');
  }
  // The approval recorded must be the one actually given: only an approving request (which needs the approval right) may
  // record "Approved".
  const asked = text(request.data?.approvalStatus, 40);
  const approvalStatus = !asked ? '' : approving ? 'Approved' : asked === 'Incomplete' ? 'Incomplete' : 'Unapproved';

  // The Driver ID is the sign-in account's own id, so the driver reaches this very record when they sign in with this
  // number and cannot end up with a second one.
  let uid = '';
  let madeAccount = false;
  try { uid = (await getAuth().getUserByPhoneNumber(phone)).uid; } catch (e) {
    if ((e as { code?: string }).code !== 'auth/user-not-found') throw e;
    uid = (await getAuth().createUser({ phoneNumber: phone })).uid;
    madeAccount = true;
  }
  try {
    return await answering(() => db.runTransaction(async (tx) => {
      const ref = db.doc(`drivers/${uid}`);
      const mine = await tx.get(ref);
      if (mine.exists) {
        if (normalizeLicenceNumber(licenceOf(mine.data())) === licence) return { driverId: uid, existing: true };
        throw refused('This mobile number already has a Driver ID.', 'account-exists');
      }
      const write = await planIdentity(db, tx, {
        claim: [{ kind: 'licence', number: licence, owner: { type: 'driver', id: uid }, state: 'active', inherit: [{ type: 'invite', id: phone }] }],
        proofs: [{ recordId: uid, kind: 'licence', stored: licence }],
      }, secret);
      write();
      tx.create(ref, {
        ...pick(bag(request.data), ['licenseExpiry', 'licenceClass']),
        verified: approving, accountStatus: 'Active', fleetStatus: 'Active',
        ...(request.data?.entry ? { statusHistory: [officeEntry('Audited office entry', staff, noteOf(request.data.entry))] } : {}),
        uid, id: uid, role: 'driver', name, phone, phoneE164: phone, licenseNumber: licence, license: licence, licenseInfo: { number: licence },
        vendorId: text(request.data?.vendorId, 128), status: approving ? 'Approved' : 'Pending', docStatus: approving ? 'Approved' : 'Pending',
        // The licence date the approving staff member entered is the one duty checks trust (DVF-01).
        ...(approving ? { verifiedLicenseExpiry: text(request.data?.licenseExpiry, 10) } : {}),
        ...(approvalStatus ? { approvalStatus } : {}),
        presenceStatus: 'Offline', createdBy: staff.uid, createdByName: staff.name, source: 'admin', createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      });
      auditInTx(tx, { action: 'driver_created_by_office', entity: 'driver', entityId: uid, performedBy: staff.uid, performedByName: staff.name, role: 'admin', next: { status: approving ? 'Approved' : 'Pending' } });
      return { driverId: uid, existing: false };
    }));
  } catch (e) {
    // Nothing is left behind by a refused request: a sign-in account made just now is taken away again.
    if (madeAccount) await getAuth().deleteUser(uid).catch(() => undefined);
    throw e;
  }
});

// ── Changing a licence number ──

const underOfficeOnly = (d: DocumentData) => !['Pending', 'Rejected'].includes(String(d.status)) || d.docStatus === 'Approved';

export const changeDriverLicence = onCall(OPTS, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const driverId = docId(request.data?.driverId ?? uid, 'driver');
  const self = driverId === uid && !(await db.doc(`admins/${uid}`).get()).exists;
  const staff = self ? null : await staffWith(request.auth, 'people');
  const secret = secretOrRefuse();
  const next = String(request.data?.licenseNumber ?? '').trim().toUpperCase();
  if (!isLicenceNumber(next)) throw bad('Enter a valid driving licence number.');
  const reason = text(request.data?.reason, 300);
  if (!self && reason.length < 3) throw bad('Say why the licence number is changing.');
  // A renewal or re-issue keeps the old number locked to this driver; correcting a typing mistake frees it.
  const mode = self ? 'correction' : request.data?.mode === 'renewal' ? 'renewal' : request.data?.mode === 'correction' ? 'correction' : null;
  if (!mode) throw bad('Say whether this corrects a typing mistake or is a renewed licence.');

  return answering(() => db.runTransaction(async (tx) => {
    const ref = db.doc(`drivers/${driverId}`);
    const d = (await tx.get(ref)).data();
    if (!d) throw new HttpsError('not-found', 'Driver not found.');
    if (staff) requireAction(staff, driverModule(d.vendorId), 'edit');
    const earlier = licenceOf(d);
    // A driver may correct only an application the office has not approved. After that only the office changes it. A
    // record that has no number yet may take its first one: it is claimed like any other and goes back to review.
    if (self && compact(earlier) && underOfficeOnly(d)) {
      throw refused('Your licence number was checked by NESAM. Call the office to change it.', 'office-only');
    }
    const owner: Owner = { type: 'driver', id: driverId };
    const write = await planIdentity(db, tx, {
      claim: [{ kind: 'licence', number: next, owner, state: 'active' }],
      drop: earlier ? [{ kind: 'licence', number: earlier, owner, how: mode === 'renewal' ? 'lock' : 'release' }] : [],
      proofs: [{ recordId: driverId, kind: 'licence', stored: next }],
    }, secret);
    write();
    tx.update(ref, {
      licenseNumber: next, 'licenseInfo.number': next, ...(d.license && compact(d.license) === compact(earlier) ? { license: next } : {}),
      ...(self ? { docStatus: 'Pending' } : {}), updatedAt: FieldValue.serverTimestamp(),
    });
    auditInTx(tx, { action: 'driver_licence_changed', entity: 'driver', entityId: driverId, performedBy: uid, performedByName: staff?.name ?? 'Driver', role: self ? 'driver' : 'admin', next: { mode, reason, lastFour: compact(next).slice(-4) } });
    return { ok: true };
  }));
});

// ── An owner-driver's own cab, before it has a vehicle record ──

export const changeDriverCab = onCall(OPTS, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const driverId = docId(request.data?.driverId ?? uid, 'driver');
  const self = driverId === uid && !(await db.doc(`admins/${uid}`).get()).exists;
  const staff = self ? null : await staffWith(request.auth, 'people');
  const secret = secretOrRefuse();
  const next = String(request.data?.vehicleNumber ?? '').trim().toUpperCase();
  if (!isVehicleNumber(next)) throw bad('Enter a valid registration number (e.g. TN 01 AB 1234).');
  const reason = text(request.data?.reason, 300);
  if (!self && reason.length < 3) throw bad('Say why the registration number is changing.');

  return answering(() => db.runTransaction(async (tx) => {
    const ref = db.doc(`drivers/${driverId}`);
    const d = (await tx.get(ref)).data();
    if (!d) throw new HttpsError('not-found', 'Driver not found.');
    if (staff) requireAction(staff, driverModule(d.vendorId), 'edit');
    if (text(d.vendorId, 128)) throw refused('A fleet driver drives the fleet’s vehicles.', 'fleet-driver');
    if (text(d.assignedVehicleId, 128)) throw refused(self ? 'This cab already has a Car ID. Call the NESAM office to change it.' : 'This cab already has a vehicle record. Change the number on that vehicle in Vehicles.', 'office-only');
    const earlier = cabOf(d);
    if (self && compact(earlier) && underOfficeOnly(d)) throw refused('Your vehicle number was checked by NESAM. Call the office to change it.', 'office-only');
    const owner: Owner = { type: 'driver', id: driverId };
    const write = await planIdentity(db, tx, {
      claim: [{ kind: 'plate', number: next, owner, state: 'active' }],
      drop: compact(earlier) ? [{ kind: 'plate', number: earlier, owner, how: 'release' }] : [],
    }, secret);
    write();
    tx.update(ref, {
      vehicleNumber: next, 'vehicleInfo.vehicleNumber': next, ...(bag(d.vehicleInfo).rcNumber && compact(bag(d.vehicleInfo).rcNumber) === compact(earlier) ? { 'vehicleInfo.rcNumber': compact(next) } : {}),
      ...(self ? { docStatus: 'Pending' } : {}), updatedAt: FieldValue.serverTimestamp(),
    });
    auditInTx(tx, { action: 'driver_cab_number_changed', entity: 'driver', entityId: driverId, performedBy: uid, performedByName: staff?.name ?? 'Driver', role: self ? 'driver' : 'admin', next: { reason, lastFour: compact(next).slice(-4) } });
    return { ok: true };
  }));
});

// ── Vehicles ──

export const registerVehicle = onCall(OPTS, async (request) => {
  const vendor = await callerVendor(request.auth);
  const staff = vendor ? null : await staffWith(request.auth, 'fleet', 'createVehicle');
  const secret = secretOrRefuse();
  const vehicleId = request.data?.vehicleId ? docId(request.data.vehicleId, 'vehicle') : db.collection('vehicles').doc().id;
  const sent = bag(plain(request.data?.vehicle));
  // A temporary ID is the office's own: a vehicle that has only its invoice and insurance yet. The server makes its number.
  const temporary = !vendor && sent.temporary === true;
  const tempUntil = temporary ? String(sent.tempValidUntil ?? '').trim() : '';
  if (temporary) {
    const problem = temporaryValidityProblem(tempUntil, isoDateIST(new Date()));
    if (problem) throw bad(problem);
  }
  let number = String(sent.vehicleNumber ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!temporary && !isVehicleNumber(number)) throw bad('Enter a valid registration number (e.g. TN 01 AB 1234).');
  const record: Record<string, unknown> = { ...sent };
  // Who added a record and its history are the server's to write, for the office too.
  for (const key of ['id', 'createdAt', 'updatedAt', 'createdBy', 'createdByName', 'statusHistory', 'approvalHistory', ...(vendor ? [...VEHICLE_REVIEW_KEYS, 'source', 'docVerdicts', 'temporary', 'tempValidUntil'] : [])]) delete record[key];
  if (!temporary) { delete record.temporary; delete record.tempValidUntil; }
  if (staff) {
    Object.assign(record, { createdBy: staff.uid, createdByName: staff.name });
    if (request.data?.entry) record.statusHistory = [officeEntry('Audited office entry', staff, noteOf(request.data.entry))];
  }
  if (temporary) {
    // The registration papers are not here yet: the RC number stays empty and the last valid day is the RC's end.
    Object.assign(record, { temporary: true, tempValidUntil: tempUntil, rcExpiry: tempUntil, rcNumber: '' });
  } else {
    record.vehicleNumber = number;
    if (record.number !== undefined) record.number = number;
  }
  if (vendor) {
    Object.assign(record, { vendorId: vendor.id, vendorName: vendor.name, docStatus: 'Pending', assignedDriverId: '', assignedDriverName: '' });
    if (!['Active', 'Maintenance', 'Inactive'].includes(String(record.status))) record.status = 'Active';
  } else {
    requireAction(staff!, 'Vehicles', 'create');
    if (record.docStatus === 'Approved' || record.approvalStatus === 'Approved') {
      if (!staff!.isSuper && staff!.matrix.partnerRights?.approveVehicleDocs !== true) throw new HttpsError('permission-denied', 'Your staff access does not include approving vehicles.');
      requireAction(staff!, 'Vehicles', 'approve');
    }
  }

  return answering(() => db.runTransaction(async (tx) => {
    const ref = db.doc(`vehicles/${vehicleId}`);
    const mine = (await tx.get(ref)).data();
    if (mine) {
      // A retry of the same request (the answer was lost) finds its own record.
      if (temporary && mine.temporary === true && mine.createdBy === staff!.uid) return { vehicleId, existing: true, vehicleNumber: text(mine.vehicleNumber, 30) };
      if (!temporary && (!vendor || mine.vendorId === vendor.id) && normalizeVehicleNumber(mine.vehicleNumber) === normalizeVehicleNumber(number)) return { vehicleId, existing: true, vehicleNumber: number };
      throw refused('This Car ID is already in use.', 'vehicle-id-used');
    }
    // The counter is read before any write; it moves on only when this record is made.
    const counter = db.doc('counters/temporary_vehicles');
    let last = 0;
    if (temporary) {
      last = Number((await tx.get(counter)).data()?.last) || 0;
      number = formatTemporaryId(last + 1);
      record.vehicleNumber = number;
      if (record.number !== undefined) record.number = number;
    }
    const write = await planIdentity(db, tx, {
      claim: [{ kind: 'plate', number, owner: { type: 'vehicle', id: vehicleId }, state: 'active', ...(text(record.vendorId, 128) ? { inherit: [{ type: 'vendor' as const, id: text(record.vendorId, 128) }] } : {}) }],
      proofs: [{ recordId: vehicleId, kind: 'plate', stored: number }],
    }, secret);
    write();
    if (temporary) tx.set(counter, { last: last + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    tx.create(ref, { ...record, id: vehicleId, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    if (temporary) auditInTx(tx, { action: 'vehicle_temporary_id_created', entity: 'vehicle', entityId: vehicleId, performedBy: staff!.uid, performedByName: staff!.name, role: 'admin', next: { vehicleNumber: number, validUntil: tempUntil } });
    return { vehicleId, existing: false, vehicleNumber: number };
  }));
});

export const changeVehicleNumber = onCall(OPTS, async (request) => {
  // Only the office changes a registration number: a fleet partner never does.
  const staff = await staffWith(request.auth, 'fleet');
  requireAction(staff, 'Vehicles', 'edit');
  const secret = secretOrRefuse();
  const vehicleId = docId(request.data?.vehicleId, 'vehicle');
  const next = String(request.data?.vehicleNumber ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (!isVehicleNumber(next)) throw bad('Enter a valid registration number (e.g. TN 01 AB 1234).');
  if (isTemporaryId(next)) throw bad('That is a temporary ID. Enter the registration number from the RC.');
  const reason = text(request.data?.reason, 300);
  if (reason.length < 3) throw bad('Say why the registration number is changing.');
  const mode = request.data?.mode === 'reregistration' ? 'reregistration' : request.data?.mode === 'correction' ? 'correction' : null;
  if (!mode) throw bad('Say whether this corrects a typing mistake or is a new registration.');

  return answering(() => db.runTransaction(async (tx) => {
    const ref = db.doc(`vehicles/${vehicleId}`);
    const v = (await tx.get(ref)).data();
    if (!v) throw new HttpsError('not-found', 'Vehicle not found.');
    const earlier = String(v.vehicleNumber || v.number || '');
    // The real registration replaces a temporary ID: that ID is never given again.
    const wasTemporary = v.temporary === true;
    // Every driver paired with this vehicle shows its number.
    const paired = (await tx.get(db.collection('drivers').where('assignedVehicleId', '==', vehicleId))).docs;
    const owner: Owner = { type: 'vehicle', id: vehicleId };
    const write = await planIdentity(db, tx, {
      claim: [{ kind: 'plate', number: next, owner, state: 'active', ownRecords: [...paired.map((d) => d.id), ...(text(v.assignedDriverId, 128) ? [text(v.assignedDriverId, 128)] : [])] }],
      drop: earlier ? [{ kind: 'plate', number: earlier, owner, how: mode === 'reregistration' || wasTemporary ? 'lock' : 'release' }] : [],
      proofs: [{ recordId: vehicleId, kind: 'plate', stored: next }],
    }, secret);
    write();
    tx.update(ref, {
      vehicleNumber: next, ...(v.number !== undefined ? { number: next } : {}), ...(v.rcNumber && compact(v.rcNumber) === compact(earlier) ? { rcNumber: compact(next) } : {}),
      ...(wasTemporary ? {
        // The temporary validity ends with the ID. The RC is read again before the vehicle is approved for good.
        temporary: false, tempValidUntil: FieldValue.delete(), rcNumber: compact(next),
        ...(v.rcExpiry === v.tempValidUntil ? { rcExpiry: FieldValue.delete() } : {}),
        ...(text(v.rcDocUrl, 2000) ? {} : { docStatus: 'Pending', approvalStatus: 'Unapproved' }),
      } : {}),
      statusHistory: FieldValue.arrayUnion(officeEntry(wasTemporary ? 'Temporary ID replaced by the registration number' : mode === 'correction' ? 'Vehicle number corrected' : 'Vehicle re-registered', staff, { from: earlier, to: next, reason })),
      updatedAt: FieldValue.serverTimestamp(),
    });
    for (const d of paired) tx.update(d.ref, { assignedVehicleNumber: next, updatedAt: FieldValue.serverTimestamp() });
    auditInTx(tx, { action: 'vehicle_number_changed', entity: 'vehicle', entityId: vehicleId, performedBy: staff.uid, performedByName: staff.name, role: 'admin', previous: { vehicleNumber: earlier }, next: { vehicleNumber: next, mode, reason } });
    return { ok: true };
  }));
});

/** The office pairs an owner-driver with the cab they registered, adding its vehicle record when there is none. */
export const attachDriverVehicle = onCall(OPTS, async (request) => {
  const staff = await staffWith(request.auth, 'people');
  const secret = secretOrRefuse();
  const driverId = docId(request.data?.driverId, 'driver');
  return answering(() => db.runTransaction((tx) => attachInTx(tx, driverId, staff, secret)));
});

async function attachInTx(tx: Transaction, driverId: string, staff: AdminAccess, secret: string) {
  const driverRef = db.doc(`drivers/${driverId}`);
  const d = (await tx.get(driverRef)).data();
  if (!d) throw new HttpsError('not-found', 'Driver not found.');
  if (text(d.vendorId, 128) || text(d.assignedVehicleId, 128)) return { vehicleId: text(d.assignedVehicleId, 128), added: false, paired: false };
  const info = bag(d.vehicleInfo);
  const typed = String(info.vehicleNumber || d.vehicleNumber || '');
  if (!compact(typed)) return { vehicleId: '', added: false, paired: false };
  requireAction(staff, 'Driver Partners', 'edit');
  const number = typed.trim().toUpperCase().replace(/\s+/g, ' ');

  // Every record that may carry this number is looked at, however it was spelt.
  const spellings = storedSpellings('plate', number);
  const found = new Map<string, DocumentData>();
  for (let i = 0; i < spellings.length; i += 30) {
    (await tx.get(db.collection('vehicles').where('vehicleNumber', 'in', spellings.slice(i, i + 30)).limit(5))).docs.forEach((x) => found.set(x.id, x.data()));
  }
  const taken = [...found].find(([, v]) => text(v.vendorId, 128) || (text(v.assignedDriverId, 128) && text(v.assignedDriverId, 128) !== driverId));
  if (taken || found.size > 1) throw refused(`Vehicle ${number} is already registered to another partner or has more than one record. Correct it in Vehicles first.`, 'vehicle-registered');

  const existing = [...found][0];
  // Pairing changes a vehicle record too, so it needs the vehicle rights that firestore.rules ask for.
  if (!staff.isSuper && (!staff.permissions.includes('fleet') || (!existing && staff.matrix.partnerRights?.createVehicle !== true))) {
    throw new HttpsError('permission-denied', 'Your staff access does not include adding or pairing vehicles.');
  }
  requireAction(staff, 'Vehicles', existing ? 'edit' : 'create');
  const vehicleId = existing ? existing[0] : db.collection('vehicles').doc().id;
  const owner: Owner = { type: 'vehicle', id: vehicleId };
  const stored = existing ? String(existing[1].vehicleNumber) : number;
  // The vehicle takes over the hold made at the driver's sign-up. A claim held by anyone else stops this.
  const claim = db.collection(CLAIMS).doc(claimId('plate', number, secret));
  const held = (await tx.get(claim)).data();
  const alreadyTheirs = held?.ownerType === 'vehicle' && held.ownerId === vehicleId;
  const write = await planIdentity(db, tx, {
    claim: alreadyTheirs ? [] : [{ kind: 'plate', number, owner, state: 'active', inherit: [{ type: 'driver', id: driverId }], ownRecords: [driverId] }],
    proofs: [{ recordId: vehicleId, kind: 'plate', stored }],
  }, secret);
  write();
  const stamp = FieldValue.serverTimestamp();
  if (existing) tx.update(db.doc(`vehicles/${vehicleId}`), { assignedDriverId: driverId, assignedDriverName: text(d.name, 80), updatedAt: stamp });
  else {
    const type = text(info.vehicleType || d.vehicleType, 40);
    tx.create(db.doc(`vehicles/${vehicleId}`), {
      id: vehicleId, vehicleNumber: number, vendorId: '', vendorName: '', categoryId: '',
      // The old sign-up's "Premium SUV" meant an Innova Crysta. A model that says otherwise keeps its own category.
      category: type === 'Premium SUV' && text(info.model, 40) && !/crysta/i.test(text(info.model, 40)) ? type : REGISTERED_CATEGORY[type] ?? type,
      make: text(info.make, 40), model: text(info.model, 40), year: text(info.year, 8), seatingCapacity: Number(info.capacity) || 0, fuelType: text(info.fuelType, 20),
      status: 'Active', assignedDriverId: driverId, assignedDriverName: text(d.name, 80), rcNumber: compact(number), rcDocUrl: text(info.rcDocUrl, 2000),
      insuranceExpiry: text(info.insuranceExpiry, 12), insuranceDocUrl: text(info.insuranceDocUrl, 2000), fitnessExpiry: text(info.fitnessExpiry, 12), fitnessDocUrl: text(info.fitnessDocUrl, 2000),
      permitExpiry: text(info.permitExpiry, 12), statePermitDocUrl: text(info.statePermitDocUrl, 2000), photoUrl: text(info.frontPhotoUrl, 2000),
      rcBackDocUrl: text(info.rcBackDocUrl, 2000), backPhotoUrl: text(info.rearPhotoUrl, 2000), color: text(info.color, 40),
      roofCarrier: info.roofCarrier === true, roofCarrierPhotoUrl: text(info.roofCarrierPhotoUrl, 2000),
      // Reviewed on its own in Verification, like any vehicle the office adds.
      docStatus: 'Pending', rejectionReason: '', source: 'driver-registration', createdAt: stamp, updatedAt: stamp,
    });
  }
  tx.update(driverRef, { assignedVehicleId: vehicleId, assignedVehicleNumber: stored, updatedAt: stamp });
  auditInTx(tx, { action: 'owner_vehicle_attached', entity: 'vehicle', entityId: vehicleId, performedBy: staff.uid, performedByName: staff.name, role: 'admin', next: { driverId, added: !existing } });
  return { vehicleId, added: !existing, paired: true };
}
