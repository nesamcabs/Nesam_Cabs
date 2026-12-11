import { partnerRules } from '../utils/partnerRules';
import { tripName } from '../utils/tripName';
import { takesDirectly } from '../utils/driverRole';
import { isWantedNow } from '../utils/dispatch';
import { callBackend, settleBooking, settlePayout } from './backend';
import { takeOnGoTo, updateDrivePrefs } from './drivePrefs';
import { ActionError, callFunction } from './callables';
import { refreshFleetFeed, subscribeFleetPart } from './fleetFeed';
// Driver data layer. Copied from driver/web/src/services/driverFirestoreService.ts
// and adapted for the mobile app:
//   • the marketplace claim runs in a transaction that re-checks the offer is
//     still Open (on top of firestore.rules driverClaimOk), so two phones can
//     never both win a trip and the loser gets a clear "taken" error;
//   • the driver's live position is written to bookings/{id}.driverLocation
//     during a trip (driverProgressOk allows it) so the customer can track;
//   • the boarding OTP is only ever submitted as `otpAttempt` — the driver
//     never reads booking_secrets; a wrong code is rejected by the rules.

import {
  writeBatch,
  collection,
  collectionGroup,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import type {
  ApprovalStatus,
  BankDetails,
  BookingStatus,
  DocumentStatus,
  DriverAccount,
  DriverNotification,
  DriverPenalty,
  DriverProfile,
  DriverStatus,
  DriverWallet,
  DrivingLicense,
  TripLocation,
  IdentityDetails,
  LedgerEntry,
  DutyTerms,
  MarketplaceOffer,
  TermValue,
  TimePackageInfo,
  PayoutRequest,
  PenaltyStatus,
  RegistrationData,
  TollReceipt,
  TripDetails,
  TripStage,
  VahanSnapshot,
  VehicleCategory,
  VehicleDetails,
} from '../types/driver';
import { withTimeout } from '../utils/retry';
import { verdictsOf } from '../utils/docReview';
import { compactNumber, keepStoredFuel, keepStoredNumbers, sameLicenceNumber,samePlateNumber, storedCabOf, storedLicenceOf } from '../utils/identityNumbers';
import type { VehicleFacts } from '../utils/cabTier';
import { normalizeAadhaar, normalizePan } from '../validation/kyc';
import { toDate as toDateTime } from '../utils/time';
import { parseDutyCommitment, parseReportingMinutes, parseReportingOff, parseNoShowOff } from '../utils/reporting';
import { tripSubStatusOf } from '../utils/tripFlow';
import { localModeOf } from '../utils/localDuty';
import { tripDurationOf } from '../utils/tripDuration';
import { namesAPlace, pickupLabel } from '../utils/places';
import { emitWithPickupAreas } from './pickupAreas';
import { mapLedgerEntry, mapWallet } from '../utils/ledger';
import { categoryOf, ctaOf, severityOf, soundOf } from '../utils/notificationModel';
import { pickupButtonsApply } from '../utils/noShow';
import { holdNumbers } from './identityNumbers';
import { cardShown, type VendorCardSettings } from '../utils/vendorCardVisibility';

export const BOOKINGS_COLLECTION = 'bookings';
export const DRIVERS_COLLECTION = 'drivers';
export const MARKETPLACE_COLLECTION = 'marketplace_trips';
export const PAYOUT_REQUESTS_COLLECTION = 'payout_requests';
/**
 * This app's own inbox. Riders, vendors and the office have separate collections, so a login that also books rides
 * (or runs a fleet) never sees those notifications here (functions/src/notify.ts).
 */
export const NOTIFICATIONS_COLLECTION = 'driver_notifications';
/** The newest notifications kept in the inbox. */
const INBOX_LIMIT = 200;
export const DRIVER_INVITES_COLLECTION = 'driver_invites';

const WRITE_TIMEOUT_MS = 15000;
/** Minimum payout withdrawal limit in rupees. */
/** The smallest payout that can be asked for (the office's setting). */
export const minPayout = () => partnerRules().minPayout;
/** The office can turn payout requests off (Rules & Limits). */
export const withdrawOn = () => partnerRules().withdrawOn === 1;

export class DriverActionError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// ── Small helpers ──────────────────────────────────────────────────────────

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

export function parseAmount(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = parseFloat(str(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export function toDate(v: unknown): Date | null {
  if (!v) return null;
  if (v instanceof Timestamp) return v.toDate();
  if (v instanceof Date) return v;
  if (typeof v === 'object' && typeof (v as { toDate?: unknown }).toDate === 'function') return (v as { toDate: () => Date }).toDate();
  if (typeof v === 'string' || typeof v === 'number') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function formatDateTime(d: Date | null): string {
  if (!d) return '';
  return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

/** Formats an E.164 Indian number (+919876543210) as "+91 98765 43210". */
export function formatPhone(e164: string): string {
  const digits = e164.replace(/\D/g, '');
  const local = digits.length > 10 ? digits.slice(-10) : digits;
  if (local.length !== 10) return e164;
  return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
}

// ── Empty records ──────────────────────────────────────────────────────────

export const EMPTY_IDENTITY: IdentityDetails = { aadhaarNumber: '', aadhaarFrontUrl: '', aadhaarBackUrl: '', panNumber: '', panPhotoUrl: '' };
export const EMPTY_LICENSE: DrivingLicense = { number: '', expiryDate: '', frontPhotoUrl: '', backPhotoUrl: '' };
export const EMPTY_VEHICLE: VehicleDetails = {
  vehicleNumber: '',
  vehicleType: 'Sedan',
  make: '',
  model: '',
  year: '',
  color: '',
  capacity: 4,
  fuelType: 'Diesel',
  rcNumber: '',
  rcDocUrl: '',
  insuranceNumber: '',
  insuranceExpiry: '',
  insuranceDocUrl: '',
  fitnessExpiry: '',
  fitnessDocUrl: '',
  statePermitNumber: '',
  permitExpiry: '',
  statePermitDocUrl: '',
  frontPhotoUrl: '',
  rearPhotoUrl: '',
  sidePhotoUrl: '',
  interiorPhotoUrl: '',
  rcBackDocUrl: '',
  roofCarrierPhotoUrl: '',
};
export const EMPTY_BANK: BankDetails = { accountHolder: '', accountNumber: '', ifsc: '', bankName: '', upiId: '' };

export function emptyRegistration(phone: string): RegistrationData {
  return {
    profile: { name: '', phone, email: '', photoUrl: '', dob: '', gender: '', address: '', city: '', pincode: '', emergencyContactName: '', emergencyContact: '' },
    identity: { ...EMPTY_IDENTITY },
    license: { ...EMPTY_LICENSE },
    vehicle: { ...EMPTY_VEHICLE },
    bank: { ...EMPTY_BANK },
  };
}

// ── Driver account (drivers/{uid}) ─────────────────────────────────────────

const APPROVAL_VALUES: ApprovalStatus[] = ['Pending', 'Approved', 'Rejected', 'Suspended'];
const DOC_VALUES: DocumentStatus[] = ['Pending', 'Approved', 'Rejected'];

function pickStrings(src: DocumentData, keys: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of keys) if (src[k] != null) out[k] = str(src[k]);
  return out;
}

/** Shown until staff record the name from the driving licence: "Driver ••3210". */
export function fallbackName(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 4 ? `Driver ••${digits.slice(-4)}` : 'NESAM Driver';
}

/** The account hold staff set from the admin partner registry (accountStatus + the latest statusHistory reason + holdUntil). */
function holdOf(data: DocumentData): Pick<DriverProfile, 'fleetSuspended' | 'holdLabel' | 'holdReason' | 'holdUntil'> {
  const account = str(data.accountStatus);
  const history = Array.isArray(data.statusHistory) ? (data.statusHistory as Record<string, unknown>[]) : [];
  const last = history.length ? history[history.length - 1] : undefined;
  const until = toDate(data.holdUntil);
  return {
    fleetSuspended: data.fleetStatus === 'Suspended',
    holdLabel: account && account !== 'Active' ? account : data.status === 'Suspended' ? 'Suspended' : '',
    holdReason: last && last.to !== 'Active' ? str(last.reason) : '',
    holdUntil: until && until.getTime() > Date.now() ? until : undefined,
  };
}

export function mapDriverDoc(uid: string, data: DocumentData): DriverAccount {
  const approval = APPROVAL_VALUES.includes(data.status) ? (data.status as ApprovalStatus) : 'Pending';
  const docStatus = DOC_VALUES.includes(data.docStatus) ? (data.docStatus as DocumentStatus) : 'Pending';
  const presence: DriverStatus = data.presenceStatus === 'Online' || data.presenceStatus === 'On Trip' ? data.presenceStatus : 'Offline';
  const created = toDate(data.createdAt);

  const driver: DriverProfile = {
    id: uid,
    // Onboarding no longer asks for a name; staff set it from the licence at review.
    name: str(data.name) || fallbackName(str(data.phone)),
    phone: str(data.phone),
    email: str(data.email),
    photoUrl: str(data.photoUrl),
    dob: str(data.dob),
    gender: str(data.gender),
    address: str(data.address),
    city: str(data.city),
    pincode: str(data.pincode),
    emergencyContactName: str(data.emergencyContactName),
    emergencyContact: str(data.emergencyContact),
    // Only a rating backed by real customer reviews is shown.
    rating: typeof data.rating === 'number' && typeof data.ratingCount === 'number' && data.ratingCount > 0 ? data.rating : null,
    ratingCount: typeof data.ratingCount === 'number' ? data.ratingCount : 0,
    lowRatingCount: typeof data.lowRatingCount === 'number' ? data.lowRatingCount : 0,
    joiningDate: created ? created.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) : str(data.joiningDate) || 'New Partner',
    vendorId: data.vendorId || undefined,
    vendorName: data.vendorName || undefined,
    photoCheckTest: data.photoCheckTest === true ? true : undefined,
    assignedVehicleId: str(data.assignedVehicleId) || undefined,
    approvalStatus: approval,
    docStatus,
    rejectionReason: data.rejectionReason || undefined,
    docVerdicts: verdictsOf(data.approvalHistory),
    presenceStatus: presence,
    ...holdOf(data),
  };

  const li = data.licenseInfo || {};
  const vi = data.vehicleInfo || {};
  const id = data.identity || {};
  const bank = data.bank || {};

  return {
    driver,
    profile: {
      name: driver.name,
      phone: driver.phone,
      email: driver.email,
      photoUrl: driver.photoUrl,
      dob: driver.dob,
      gender: driver.gender,
      address: driver.address,
      city: driver.city,
      pincode: driver.pincode,
      emergencyContactName: driver.emergencyContactName,
      emergencyContact: driver.emergencyContact,
    },
    identity: { ...EMPTY_IDENTITY, ...pickStrings(id, Object.keys(EMPTY_IDENTITY)) },
    license: {
      ...EMPTY_LICENSE,
      ...pickStrings(li, Object.keys(EMPTY_LICENSE)),
      number: str(li.number || data.licenseNumber),
      expiryDate: str(li.expiryDate || data.licenseExpiry),
    },
    vehicle: {
      ...EMPTY_VEHICLE,
      ...pickStrings(vi, Object.keys(EMPTY_VEHICLE).filter((k) => k !== 'capacity')),
      vehicleType: (vi.vehicleType || 'Sedan') as VehicleCategory,
      capacity: typeof vi.capacity === 'number' ? vi.capacity : 4,
      ...(typeof vi.roofCarrier === 'boolean' ? { roofCarrier: vi.roofCarrier } : {}),
      ...(vi.vahan && typeof vi.vahan === 'object' ? { vahan: vi.vahan as VahanSnapshot } : {}),
    },
    bank: { ...EMPTY_BANK, ...pickStrings(bank, Object.keys(EMPTY_BANK)) },
  };
}

export function subscribeToDriverAccount(uid: string, callback: (account: DriverAccount | null) => void, onError?: (error: unknown) => void) {
  let profile: Record<string, unknown> | null | undefined;
  let privateFields: Record<string, unknown> | undefined;
  const emit = () => {
    if (profile === undefined || privateFields === undefined) return;
    callback(profile ? mapDriverDoc(uid, { ...profile, ...privateFields }) : null);
  };
  const a = onSnapshot(doc(db, DRIVERS_COLLECTION, uid), snap => {
    if (!snap.exists() && snap.metadata.fromCache) return;
    profile = snap.exists() ? snap.data() : null; emit();
  }, err => onError?.(err));
  const b = onSnapshot(doc(db, 'driver_private', uid), snap => {
    if (!snap.exists() && snap.metadata.fromCache) return;
    privateFields = snap.data() ?? {}; emit();
  }, err => onError?.(err));
  return () => { a(); b(); };
}
export interface DriverInvite {
  phone?: string;
  name?: string;
  vendorId?: string;
  vendorName?: string;
  preApproved?: boolean;
  approvalStatus?: string;
  rejectionReason?: string;
  licenseNumber?: string;
  licenseDocUrl?: string;
  licenseBackDocUrl?: string;
  selfieUrl?: string;
  licenseExpiry?: string;
  vehicleAssignment?: string | null;
}

/** An admin or vendor may pre-register a driver by phone number. */
export async function getDriverInvite(phoneE164: string): Promise<DriverInvite | null> {
  if (!phoneE164) return null;
  try {
    const snap = await getDoc(doc(db, DRIVER_INVITES_COLLECTION, phoneE164));
    return snap.exists() ? (snap.data() as DriverInvite) : null;
  } catch {
    return null;
  }
}

/**
 * A Driver ID is created, and a licence or cab number written, only by the server: one licence has one Driver ID.
 * The server's reason (for example "already registered") is shown to the driver as it is.
 */
async function numberCall(name: 'submitDriverRegistration' | 'changeDriverLicence' | 'changeDriverCab', data: Record<string, unknown>): Promise<void> {
  try {
    await callFunction(name, data);
  } catch (err) {
    if (err instanceof ActionError) throw new DriverActionError('failed-precondition', err.message);
    throw err;
  }
}

/** Write operational and private fields atomically; no bank/identity data leaks to vendor readers. */
async function writeDriverProfile(uid: string, payload: Record<string, unknown>): Promise<void> {
  const { bank, identity, ...publicFields } = payload;
  const batch = writeBatch(db);
  const ref = doc(db, DRIVERS_COLLECTION, uid);
  batch.update(ref, publicFields);
  if (bank || identity) batch.set(doc(db, 'driver_private', uid), {
    ...(bank ? { bank } : {}), ...(identity ? { identity } : {}), updatedAt: serverTimestamp(),
  }, { merge: true });
  await batch.commit();
}

/**
 * Creates the account of a driver a fleet or NESAM invited, from the licence on the invitation. The server decides the
 * status and the fleet from the invitation itself. An invitation without a licence number creates nothing: the driver
 * enters it on the registration form.
 */
export async function claimDriverInvite(_uid: string, _phoneE164: string, invite: DriverInvite): Promise<void> {
  const licenceNo = (invite.licenseNumber || '').trim().toUpperCase();
  if (!licenceNo) return;
  await numberCall('submitDriverRegistration', {
    profile: {
      name: (invite.name || 'Driver').trim(),
      photoUrl: invite.selfieUrl || '',
      licenseInfo: { number: licenceNo, frontPhotoUrl: invite.licenseDocUrl || '', backPhotoUrl: invite.licenseBackDocUrl || '', expiryDate: invite.licenseExpiry || '' },
      licenseNumber: licenceNo,
      licenseExpiry: invite.licenseExpiry || '',
    },
  });
}

/**
 * What onboarding writes (spec page 13): selfie, licence, and — for an owner
 * driver — the vehicle with its RC, insurance, FC, permit and front photo.
 * Nothing else is touched, so a resubmission never overwrites contact or payout
 * details the driver saved later in the profile.
 */
export function registrationFields(data: RegistrationData, opts: { fleetDriver?: boolean } = {}) {
  const v = data.vehicle;
  const plate = v.vehicleNumber.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const licenceNo = data.license.number.trim().toUpperCase();
  const vehicle = opts.fleetDriver || !plate
    ? {}
    : {
        vehicleInfo: { ...v, vehicleNumber: plate, rcNumber: plate },
        vehicleNumber: plate,
        vehicleType: v.vehicleType,
        vehicle: [v.make, v.model].filter(Boolean).join(' ') ? `${[v.make, v.model].filter(Boolean).join(' ')} • ${plate}` : plate,
      };
  return {
    photoUrl: data.profile.photoUrl,
    licenseInfo: { ...data.license, number: licenceNo },
    licenseNumber: licenceNo,
    licenseExpiry: data.license.expiryDate,
    license: 'Submitted',
    ...vehicle,
    docStatus: 'Pending',
    submittedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

/**
 * Aadhaar / PAN numbers and photos the driver entered, for driver_private (never the vendor-readable drivers doc).
 * Blank fields are left out and the write merges, so a partial update never clears a saved value. firestore.rules
 * accept an identity change only together with docStatus 'Pending', i.e. with a document resubmission for review.
 */
export function identityFields(data: RegistrationData, original?: Partial<IdentityDetails>): { identity?: Partial<IdentityDetails> } {
  const id = data.identity ?? EMPTY_IDENTITY;
  const cleaned: IdentityDetails = { ...EMPTY_IDENTITY, ...id, aadhaarNumber: normalizeAadhaar(id.aadhaarNumber), panNumber: normalizePan(id.panNumber) };
  const saved: IdentityDetails = { ...EMPTY_IDENTITY, ...(original ?? {}), aadhaarNumber: normalizeAadhaar(original?.aadhaarNumber), panNumber: normalizePan(original?.panNumber) };
  // Only what is entered and differs from what is already saved: unchanged values are not rewritten, blanks never erase.
  const entered = Object.fromEntries(
    (Object.keys(cleaned) as (keyof IdentityDetails)[])
      .map((k) => [k, (cleaned[k] ?? '').trim()] as const)
      .filter(([k, v]) => v !== '' && v !== (saved[k] ?? '').trim()),
  ) as Partial<IdentityDetails>;
  return Object.keys(entered).length ? { identity: entered } : {};
}

/**
 * What a new driver sends to sign up: their own details and documents only. Status, role, fleet, phone and money are
 * the server's, so none of them is sent.
 */
export function driverApplication(data: RegistrationData): Record<string, unknown> {
  const sent: Record<string, unknown> = { ...registrationFields(data), name: data.profile.name.trim() };
  // What the Aadhaar scan read for the profile; nothing is sent for a blank one.
  for (const key of ['dob', 'address', 'city', 'pincode'] as const) if (data.profile[key]?.trim()) sent[key] = data.profile[key].trim();
  for (const key of ['license', 'docStatus', 'submittedAt', 'updatedAt']) delete sent[key];
  return sent;
}

/** Creates drivers/{uid} through the server; Pending until an admin approves (unless the office pre-approved this licence). */
export async function registerDriver(data: RegistrationData): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new DriverActionError('unauthenticated', 'Your session has expired. Please sign in again.');
  await numberCall('submitDriverRegistration', { profile: driverApplication(data), ...identityFields(data) });
}

/**
 * Updates KYC details. A rejected driver goes back to 'Pending' for another
 * review; an approved driver stays approved but docStatus drops to 'Pending'.
 */
export async function resubmitDriverDocuments(uid: string, data: RegistrationData, currentStatus: ApprovalStatus, opts: { fleetDriver?: boolean; originalIdentity?: Partial<IdentityDetails> } = {}): Promise<void> {
  // One Aadhaar and one PAN, one Driver ID: refused here before anything is saved.
  await holdNumbers('driver', { aadhaar: data.identity.aadhaarNumber.replace(/s/g, ''), pan: data.identity.panNumber.trim() });
  const read = async () => (await withTimeout(getDoc(doc(db, DRIVERS_COLLECTION, uid)), WRITE_TIMEOUT_MS)).data() ?? {};
  let stored = await read();
  const fields: Record<string, unknown> = registrationFields(data, opts);
  // A different number goes to the server first; it refuses one that belongs to somebody else, or that only the office
  // may change. Nothing else is saved when it refuses.
  const licence = String(fields.licenseNumber ?? '');
  const cab = String(fields.vehicleNumber ?? '');
  const newLicence = !!compactNumber(licence) && !sameLicenceNumber(licence, storedLicenceOf(stored));
  const newCab = !!cab && !samePlateNumber(cab, storedCabOf(stored));
  if (newLicence) await numberCall('changeDriverLicence', { licenseNumber: licence });
  if (newCab) await numberCall('changeDriverCab', { vehicleNumber: cab });
  if (newLicence || newCab) stored = await read();
  await withTimeout(
    writeDriverProfile(uid, {
      ...keepStoredFuel(keepStoredNumbers(fields, stored), stored),
      ...identityFields(data, opts.originalIdentity),
      ...(currentStatus === 'Rejected' ? { status: 'Pending', rejectionReason: '' } : {}),
    }),
    WRITE_TIMEOUT_MS,
  );
}

export type ContactFields = Pick<DriverProfile, 'email' | 'dob' | 'address' | 'city' | 'pincode' | 'emergencyContactName' | 'emergencyContact'> & {
  bank: BankDetails;
};

/** Where one document is saved: on the driver record, or (identity papers) in driver_private. */
export interface DocSlot {
  field?: string;
  identity?: 'aadhaarFrontUrl' | 'aadhaarBackUrl' | 'panPhotoUrl';
  /** Fields that keep this paper's "valid till" date. */
  expiryFields?: string[];
}

/** Replaces one document only; the others stay as they are. It goes back to NESAM for review (docStatus 'Pending'). */
export async function replaceDriverDocument(uid: string, slot: DocSlot, url: string, expiry?: string): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, DRIVERS_COLLECTION, uid), {
    ...(slot.field ? { [slot.field]: url } : {}),
    ...(expiry ? Object.fromEntries((slot.expiryFields ?? []).map((f) => [f, expiry])) : {}),
    docStatus: 'Pending',
    submittedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  if (slot.identity) batch.set(doc(db, 'driver_private', uid), { identity: { [slot.identity]: url }, updatedAt: serverTimestamp() }, { merge: true });
  await withTimeout(batch.commit(), WRITE_TIMEOUT_MS);
}

/** Contact / payout details that don't need re-verification. */
export async function updateDriverContactDetails(uid: string, fields: Partial<ContactFields>): Promise<void> {
  await withTimeout(writeDriverProfile(uid, { ...fields, updatedAt: serverTimestamp() }), WRITE_TIMEOUT_MS);
}

/** Online/offline presence: `presenceStatus`, never `status` (admin approval). */
export async function setDriverPresence(uid: string, presence: DriverStatus): Promise<void> {
  await withTimeout(
    writeDriverProfile(uid, { presenceStatus: presence, lastSeenAt: serverTimestamp(), updatedAt: serverTimestamp() }),
    WRITE_TIMEOUT_MS,
  );
}

// ── Marketplace ────────────────────────────────────────────────────────────

/** The vehicle record paired with this driver (firestore.rules let only its paired driver read it); null when unreadable. */
export function subscribeToLinkedVehicle(vehicleId: string, callback: (vehicle: VehicleFacts | null) => void): () => void {
  return onSnapshot(
    doc(db, 'vehicles', vehicleId),
    (snap) => callback(snap.exists() ? (snap.data() as VehicleFacts) : null),
    () => callback(null),
  );
}

export function mapOffer(id: string, data: DocumentData): MarketplaceOffer & { createdMs: number } {
  const pickup = typeof data.pickup === 'object' && data.pickup ? data.pickup : { address: str(data.pickup) };
  const drop = typeof data.drop === 'object' && data.drop ? data.drop : { address: str(data.drop) };
  return {
    id,
    bookingId: str(data.bookingId) || id,
    pickup: {
      address: pickupLabel(str(pickup.address || pickup.city) || 'Pickup location'),
      ...(str(pickup.district) ? { district: str(pickup.district) } : {}),
      lat: typeof pickup.lat === 'number' ? pickup.lat : undefined,
      lng: typeof pickup.lng === 'number' ? pickup.lng : undefined,
    },
    drop: {
      address: str(drop.address || drop.city) || 'Drop location',
      ...(str(drop.district) ? { district: str(drop.district) } : {}),
      lat: typeof drop.lat === 'number' ? drop.lat : undefined,
      lng: typeof drop.lng === 'number' ? drop.lng : undefined,
    },
    via: viaNames(data),
    pickupTime: str(pickup.time),
    travelDate: str(data.travelDate),
    pickupMs: toDate(data.pickupAt)?.getTime() ?? 0,
    vehicleCategory: str(data.vehicleCategory || data.categoryName),
    vehicleCategoryId: str(data.vehicleCategoryId),
    dutyClass: str(data.dutyClass),
    carName: str(data.categoryName),
    addOns: { roofCarrier: data.addOns?.roofCarrier === true, pets: data.addOns?.pets === true },
    distanceKm: parseAmount(data.distanceKm),
    ...(parseAmount(data.durationMin) > 0 ? { durationMin: parseAmount(data.durationMin) } : {}),
    offeredPayout: parseAmount(data.offeredPayout),
    mode: data.mode === 'bid_review' ? 'bid_review' : data.mode === 'accept_offer' ? 'accept_offer' : '',
    audience: data.audience === 'drivers' ? 'drivers' : '',
    ...(data.driverGroup === 'owner' || data.driverGroup === 'fleet' ? { driverGroup: data.driverGroup as 'owner' | 'fleet' } : {}),
    eligibleClasses: Array.isArray(data.eligibleVehicleClasses) ? data.eligibleVehicleClasses.filter((x: unknown): x is string => typeof x === 'string') : [],
    publishedMs: toDate(data.publishedAt)?.getTime() ?? 0,
    createdMs: toDate(data.createdAt)?.getTime() ?? 0,
    service: str(data.service),
    tripType: str(data.tripType),
    localDuty: data.localDuty === true,
    ...(typeof data.rideNow === 'boolean' ? { rideNow: data.rideNow } : {}),
    fuelType: str(data.fuelType),
    brandId: str(data.brandId),
    fuelService: str(data.fuelService),
    timePackage: timePackageOf(data.timePackage),
    duration: tripDurationOf(data),
    terms: termsOf(data.terms),
  };
}

export interface CategoryNames { byId: Record<string, string>; byName: Record<string, string> }

/** The car name the admin gave each vehicle category (its description, else its name), by id and by class name. */
export function subscribeToCategoryNames(callback: (names: CategoryNames) => void): () => void {
  return onSnapshot(
    collection(db, 'vehicle_categories'),
    (snap) => {
      const names: CategoryNames = { byId: {}, byName: {} };
      for (const d of snap.docs) {
        const name = str(d.data().name);
        const car = str(d.data().description).trim() || name;
        if (!car) continue;
        names.byId[d.id] = car;
        if (name && !names.byName[name.toLowerCase()]) names.byName[name.toLowerCase()] = car;
      }
      callback(names);
    },
    // The names are cosmetic: without them a duty shows its class (e.g. Hatchback).
    () => callback({ byId: {}, byName: {} }),
  );
}

const TERM_VALUES: TermValue[] = ['Included', 'At actuals', 'Not applicable'];
/** A duty's published expense terms (functions/src/marketplace.ts dutyTermsOf); an unknown value reads as "At actuals", as the server stores it. */
function termsOf(raw: unknown): DutyTerms | null {
  const items = raw && typeof raw === 'object' ? (raw as { items?: Record<string, unknown> }).items : null;
  if (!items || typeof items !== 'object') return null;
  const v = (k: string): TermValue => (TERM_VALUES.includes(items[k] as TermValue) ? (items[k] as TermValue) : 'At actuals');
  return { driverBata: v('driverBata'), toll: v('toll'), parking: v('parking'), stateTax: v('stateTax'), nightAllowance: v('nightAllowance') };
}

/** The time-based round trip package on a duty or booking (null for any other trip). */
export function timePackageOf(raw: unknown): TimePackageInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const label = str(r.label);
  if (!label) return null;
  const kind = r.kind === 'same_day' || r.kind === 'next_day' || r.kind === 'morning' ? r.kind : '';
  const ms = (v: unknown) => toDateTime(v)?.getTime() ?? null;
  return { label, kind, includedKm: typeof r.includedKm === 'number' ? r.includedKm : 0, endMs: ms(r.coverageEndAt), morningCutoffMs: ms(r.morningCutoffAt), upgraded: r.upgraded === true };
}

/**
 * A duty the Bookings page lists, regardless of online status: everything but an immediate Local / Rental duty, which belongs
 * to Local Duty and rings (utils/dispatch). So One Way, Round Trip, Multicity and Airport are always here, booked for now or
 * later, and so is a scheduled Rental.
 */
export function isScheduledOffer(o: Pick<MarketplaceOffer, 'service' | 'tripType' | 'pickupMs'> & Partial<MarketplaceOffer>, nowMs = Date.now()): boolean {
  return !isWantedNow(o, nowMs);
}

/** The operations settings, for the office's partner rules (utils/partnerRules.ts). */
export function subscribeToPartnerRules(callback: (ops: unknown) => void): () => void {
  return onSnapshot(
    doc(db, 'settings', 'operations'),
    (snap) => callback(snap.data()),
    () => callback(undefined),
  );
}

/** The office's duty switches for vendor drivers (utils/officeDuties.ts); null when none are saved or they cannot be read. */
export function subscribeToOfficeDuties(callback: (settings: unknown) => void): () => void {
  return onSnapshot(
    doc(db, 'settings', 'vendor_driver_duties'),
    (snap) => callback(snap.exists() ? snap.data() : null),
    () => callback(null),
  );
}

/**
 * A fleet driver's own partner's switches: bidding (vendors/{id}.fleetBidding, off until switched on) and duties
 * (vendors/{id}.fleetDuties, on until switched off). Bidding is also off while the office hides the partner's "Driver bidding"
 * switch (settings/vendor_card_visibility). Unread: no bidding; duties stay, and the server still decides.
 */
export function subscribeToFleetSwitches(vendorId: string, callback: (on: { bidding: boolean; duties: boolean }) => void): () => void {
  let vendor: Record<string, unknown> | null = null;
  let shown: unknown = null;
  const emit = () => callback({
    bidding: vendor?.fleetBidding === true && cardShown(shown as VendorCardSettings | null, vendorId, 'bidding'),
    duties: vendor?.fleetDuties !== false,
  });
  const stopVendor = onSnapshot(doc(db, 'vendors', vendorId), (snap) => { vendor = snap.exists() ? snap.data() : null; emit(); }, () => { vendor = null; emit(); });
  const stopShown = onSnapshot(doc(db, 'settings', 'vendor_card_visibility'), (snap) => { shown = snap.exists() ? snap.data() : null; emit(); }, () => { shown = null; emit(); });
  return () => { stopVendor(); stopShown(); };
}

/** The office's "who sees which duty" switches (utils/dutyVisibility.ts); null when none are saved or they cannot be read. */
export function subscribeToDutyVisibility(callback: (settings: unknown) => void): () => void {
  return onSnapshot(
    doc(db, 'settings', 'duty_visibility'),
    (snap) => callback(snap.exists() ? snap.data() : null),
    () => callback(null),
  );
}

export function subscribeToOpenMarketplace(callback: (offers: MarketplaceOffer[]) => void, onError?: (e: unknown) => void, fleet = false) {
  // The security rules allow a list only for the offers this driver may see, so the query says which. Owner drivers and
  // vendor drivers see the same duties: Drivers-only and All partners. A Vendors-only duty is the vendor's alone.
  const queries = [[where('audience', 'in', ['all', 'drivers'])]];
  // The newest list wins: an area found for an older one is not published over it.
  let turn = 0;
  const lists: (QueryDocumentSnapshot[] | null)[] = queries.map(() => null);
  const emit = () => {
    if (lists.some((l) => l === null)) return;
    const mine = ++turn;
    // A duty past its claim cutoff (pickup + grace, Booking Rules & Penalties) can no longer be taken: it leaves the list now,
    // before the server closes it.
    const now = Date.now();
    const docs = new Map(lists.flatMap((l) => l!).map((d) => [d.id, d]));
    const open = [...docs.values()].filter((d) => !(typeof d.data().claimCutoffAt?.toMillis === 'function' && d.data().claimCutoffAt.toMillis() <= now));
    const offers = open.map((d) => mapOffer(d.id, d.data()));
    offers.sort((a, b) => b.createdMs - a.createdMs);
    emitWithPickupAreas(offers.map(({ createdMs: _createdMs, ...o }) => o), (o) => o.pickup,
      (o, area) => ({ ...o, pickup: { ...o.pickup, address: area } }), callback, () => mine === turn);
  };
  // DVF-07: a fleet driver gets the same duties from the server, with the partner payout left out (services/fleetFeed.ts).
  if (fleet) {
    const stop = subscribeFleetPart('offers', (rows) => {
      lists[0] = rows.map((r) => ({ id: r.id, data: () => r.data })) as unknown as QueryDocumentSnapshot[];
      emit();
    }, (err) => { onError?.(err); });
    return () => { turn++; stop(); };
  }
  const stops = queries.map((q, i) => onSnapshot(
    // A duty with bids ('Bidding') stays open to everyone it is for until the office picks a bid.
    query(collection(db, MARKETPLACE_COLLECTION), where('status', 'in', ['Open', 'Bidding']), ...q),
    (snap) => {
      lists[i] = snap.docs;
      emit();
    },
    (err) => {
      turn++;
      callback([]);
      onError?.(err);
    },
  ));
  return () => {
    turn++;
    stops.forEach((stop) => stop?.());
  };
}

// ── Driver Priority Dispatch (functions/src/priorityDispatch.ts) ──────────────

const PRIORITY_STATUSES = ['Offered', 'Declined', 'Accepted', 'Taken', 'Expired', 'Withdrawn'] as const;

/** A priority offer as the duty card the Bookings page shows (the card fields are the same as an Open duty's). */
export function mapDispatchOffer(data: DocumentData): (MarketplaceOffer & { updatedMs: number }) | null {
  const bookingId = str(data.bookingId);
  if (!bookingId || !data.offer || typeof data.offer !== 'object') return null;
  const status = (PRIORITY_STATUSES as readonly string[]).includes(data.status) ? (data.status as (typeof PRIORITY_STATUSES)[number]) : 'Withdrawn';
  const { createdMs: _c, ...card } = mapOffer(bookingId, data.offer as DocumentData);
  return {
    ...card,
    priority: { stage: data.stage === 2 ? 2 : 1, endsAtMs: toDate(data.firstStageEndsAt)?.getTime() ?? 0, status, cycle: Number(data.cycle) || 0 },
    updatedMs: toDate(data.updatedAt)?.getTime() ?? 0,
  };
}

/** This driver's priority offers (only theirs: firestore.rules), newest first. Offered ones are live; Taken ones read "Duty already taken". */
export function subscribeToMyDispatchOffers(
  driverId: string,
  callback: (offers: (MarketplaceOffer & { updatedMs: number })[]) => void,
  onError?: (e: unknown) => void,
  fleet = false,
): () => void {
  // DVF-07: a fleet driver's priority offers come from the server without the partner payout.
  if (fleet) return subscribeFleetPart('dispatch', (rows) => callback(rows.map((r) => mapDispatchOffer(r.data)).filter((o): o is MarketplaceOffer & { updatedMs: number } => o !== null)), onError);
  return onSnapshot(
    query(collection(db, 'dispatch_offers'), where('driverId', '==', driverId), orderBy('updatedAt', 'desc'), limit(30)),
    (snap) => callback(snap.docs.map((d) => mapDispatchOffer(d.data())).filter((o): o is MarketplaceOffer & { updatedMs: number } => o !== null)),
    (err) => {
      callback([]);
      onError?.(err);
    },
  );
}

/** Declines a priority offer: it is not offered to this driver again in this publish cycle. */
export async function declineDispatchOffer(offer: Pick<MarketplaceOffer, 'id'>): Promise<void> {
  try {
    await callFunction('declineDispatchOffer', { bookingId: offer.id }, 20000);
  } catch (err) {
    if (err instanceof ActionError) throw new DriverActionError('taken', err.message);
    throw err;
  }
}

/** The countdown reached zero on this phone: the server opens the duty to the next drivers if its own clock agrees. */
export const tickPriorityDispatch = (bookingId: string) => callFunction('priorityDispatchTick', { bookingId }, 20000).catch(() => undefined);

/** The once-a-minute heartbeat that counts Login / Online / Active Duty / Trip hours (the server reads the state itself). */
export const sendActivityPing = () => callFunction('driverActivityPing', {}, 15000).catch(() => undefined);

/**
 * Takes an open marketplace duty. The claim runs on the server (claimMarketplaceDuty), which applies
 * the same checks as every other assignment — account, approved vehicle class and seats, documents
 * valid through the trip, no schedule overlap — and picks exactly one winner. The app writes nothing.
 */
export async function acceptMarketplaceTrip(driver: DriverProfile, _registeredVehicleNumber: string, offer: MarketplaceOffer): Promise<void> {
  if (!takesDirectly(driver, offer)) throw new DriverActionError('taken', 'Fleet drivers receive trips from their vendor, not the marketplace.');
  try {
    // payToConfirm: this app can show the payment a low wallet owes on a cash duty (components/nx/DutyPay).
    await callFunction('claimMarketplaceDuty', { bookingId: offer.id, payToConfirm: true }, 30000);
  } catch (err) {
    if (err instanceof ActionError) throw scheduleConflictError(err) ?? new DriverActionError('taken', err.message);
    throw err;
  }
  // Taken while Go-To is on: it counts as one of today's. The duty is the driver's whether or not this phone can note it.
  await updateDrivePrefs(driver.id, (p) => takeOnGoTo(p, offer.bookingId)).catch(() => undefined);
}

/**
 * A vendor driver's request to take an Outstation Round Trip directly (functions/src/driverTripRequests.ts).
 * Unlike acceptMarketplaceTrip this never assigns the trip itself — it only files the request; the
 * driver's own vendor decides, and the booking surfaces in Trips automatically once approved.
 */
export async function requestRoundTripDuty(offer: MarketplaceOffer): Promise<void> {
  try {
    await callFunction('requestRoundTripDuty', { bookingId: offer.id }, 30000);
  } catch (err) {
    if (err instanceof ActionError) throw scheduleConflictError(err) ?? new DriverActionError('taken', err.message);
    throw err;
  }
}

export interface DriverTripRequest {
  id: string;
  bookingId: string;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
}

/** This driver's own round-trip requests still awaiting their vendor's decision. */
export function subscribeToMyOpenTripRequests(driverId: string, callback: (requests: DriverTripRequest[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'driver_trip_requests'), where('driverId', '==', driverId), where('status', '==', 'Pending')),
    (snap) => callback(snap.docs.map((d) => ({ id: d.id, bookingId: str(d.data().bookingId), status: 'Pending' as const }))),
    () => callback([]),
  );
}

/** An assignment refused for a schedule clash (eligibility.ts assertScheduleFree) carries details.conflict; give the driver the plain overlap alert instead of the admin-facing detail. */
function scheduleConflictError(err: ActionError): DriverActionError | null {
  const details = err.details as { conflict?: boolean } | undefined;
  if (!details?.conflict) return null;
  return new DriverActionError('conflict', 'Booking overlap: You have an upcoming assigned trip and cannot complete this ride in time.');
}

/** Sends a driver's counter amount for a duty NESAM reviews bids on (owner or fleet driver). */
export async function submitDutyBid(offer: MarketplaceOffer, rate: number, note: string): Promise<void> {
  try {
    await callFunction('submitMarketplaceBid', { tripId: offer.id, rate, note: note.trim().slice(0, 300), payToConfirm: true }, 30000);
  } catch (err) {
    if (err instanceof ActionError) throw new DriverActionError('closed', err.message);
    throw err;
  }
}

/** A bid this driver placed on a duty NESAM reviews bids on (marketplace_trips/{trip}/bids/driver_{uid}). */
export interface DriverBid {
  id: string;
  tripId: string;
  bookingId: string;
  /** NESAM's offered payout when the bid was placed. */
  offeredPayout: number;
  /** The driver's counter amount. */
  counterRate: number;
  note: string;
  /** 'Pending Review' | 'Awarded' | 'Rejected' | 'Withdrawn' — decided by NESAM / the bidder. */
  status: string;
  submittedAt: Date | null;
}

const amount = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);

export function mapDriverBid(id: string, d: DocumentData): DriverBid {
  return {
    id,
    tripId: str(d.tripId),
    bookingId: str(d.bookingId) || str(d.tripId),
    offeredPayout: amount(d.offeredPayout),
    counterRate: amount(d.vendorCounterRate),
    note: str(d.biddingNote),
    status: str(d.status) || 'Pending Review',
    submittedAt: toDate(d.submittedAt),
  };
}

/** Live list of this driver's own bids, newest first (firestore.rules lets a driver read bids whose driverId is theirs). */
export function subscribeToMyBids(driverId: string, callback: (bids: DriverBid[]) => void, onError?: (e: unknown) => void, fleet = false): () => void {
  // DVF-07: a fleet driver's own bids come from the server without the NESAM offer amount.
  if (fleet) {
    return subscribeFleetPart('bids', (rows) => {
      const bids = rows.map((r) => mapDriverBid(r.id, { tripId: r.tripId, ...r.data }));
      bids.sort((a, b) => (b.submittedAt?.getTime() ?? 0) - (a.submittedAt?.getTime() ?? 0));
      callback(bids);
    }, onError);
  }
  return onSnapshot(
    query(collectionGroup(db, 'bids'), where('driverId', '==', driverId)),
    (snap) => {
      const bids = snap.docs.map((x) => mapDriverBid(x.id, x.data()));
      bids.sort((a, b) => (b.submittedAt?.getTime() ?? 0) - (a.submittedAt?.getTime() ?? 0));
      callback(bids);
    },
    (err) => {
      callback([]);
      onError?.(err);
    },
  );
}

/** Withdraws a bid still under review (the server checks that it is this driver's and still pending). */
export async function withdrawBid(bid: DriverBid): Promise<void> {
  if (bid.status !== 'Pending Review') throw new DriverActionError('closed', 'Only bids under review can be withdrawn.');
  try {
    await callFunction('withdrawMarketplaceBid', { tripId: bid.tripId, bidId: bid.id }, 30000);
  } catch (err) {
    if (err instanceof ActionError) throw new DriverActionError('closed', err.message);
    throw err;
  }
}

/** Withdraws this driver's pending bid on a duty (the bid document id is "driver_<uid>"; the server checks ownership and status). */
export async function withdrawDutyBid(offer: MarketplaceOffer): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new DriverActionError('closed', 'Sign in again to withdraw your bid.');
  try {
    await callFunction('withdrawMarketplaceBid', { tripId: offer.id, bidId: `driver_${uid}` }, 30000);
  } catch (err) {
    if (err instanceof ActionError) throw new DriverActionError('closed', err.message);
    throw err;
  }
}

/**
 * The operating limits the server applies to trip steps (settings/operations, readable by every signed-in user).
 * Same defaults and ranges as functions/src/trips.ts. A null result means the settings could not be read; the screen
 * then does not guess and the server's own message is shown instead.
 */
export interface TripRules {
  /** How long before the pickup time the first trip step (Reached Pickup) opens. */
  startWindowMs: number;
  pickupRadiusKm: number;
  /** Every duty reports this many minutes before its pickup time. */
  reportingMinutes: number;
  /** Services with no early reporting time. */
  reportingOff?: string[];
  /** Minutes the driver waits for a customer before "Customer not here" opens; null = off. */
  noShowWaitMinutes?: number | null;
  /** Services with no customer no-show wait. */
  noShowOff?: string[];
}

export function parseTripRules(d: Record<string, unknown> | undefined): TripRules {
  const n = (v: unknown, dflt: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : dflt);
  return { startWindowMs: n(d?.tripStartWindowMinutes, 180, 15, 4320) * 60000, pickupRadiusKm: n(d?.pickupRadiusKm, 3, 0.1, 25), reportingMinutes: parseReportingMinutes(d), reportingOff: parseReportingOff(d), noShowOff: parseNoShowOff(d), noShowWaitMinutes: n((d?.bookingRules as { customerNoShowWaitMinutes?: unknown } | undefined)?.customerNoShowWaitMinutes, 0, 1, 240) || null };
}

export function subscribeToTripRules(callback: (rules: TripRules | null) => void) {
  return onSnapshot(
    doc(db, 'settings', 'operations'),
    (snap) => callback(parseTripRules(snap.data())),
    () => callback(null),
  );
}

// ── Assigned bookings / trip execution ─────────────────────────────────────

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Bookings store a location as flat fields (pickup/pickupAddress/pickupLat…) or as an object. */
function readLocation(data: DocumentData, key: 'pickup' | 'drop', fallback: string) {
  const v = data[key];
  if (v && typeof v === 'object') {
    return {
      address: str(v.address || v.name || data[`${key}Address`]) || fallback,
      lat: num(v.lat) ?? num(data[`${key}Lat`]),
      lng: num(v.lng) ?? num(data[`${key}Lng`]),
    };
  }
  return { address: str(data[`${key}Address`] || v) || fallback, lat: num(data[`${key}Lat`]), lng: num(data[`${key}Lng`]) };
}

/** A booking's pickup: its address, or its saved name when the address is only a map pin. */
function readPickup(data: DocumentData) {
  const pickup = readLocation(data, 'pickup', 'Pickup location');
  // An address that is only "Tamil Nadu" must not hide the town the customer chose ("Chennai"): use the saved name then.
  const named = namesAPlace(pickup.address) ? pickup.address : (namesAPlace(str(data.pickup)) ? str(data.pickup) : pickup.address);
  return { ...pickup, address: pickupLabel(named, str(data.pickup)) };
}

/** The places a tour passes through between pickup and drop: names on a published duty (`via`), stop objects on a booking (`stops`). */
function viaNames(data: DocumentData): string[] {
  const list: unknown[] = Array.isArray(data.via) ? data.via : Array.isArray(data.stops) ? data.stops : [];
  return list
    .map((x) => (typeof x === 'string' ? x : str((x as { name?: string; address?: string } | null)?.name || (x as { address?: string } | null)?.address)))
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 10);
}

/** The tour's places with their coordinates, in order (a booking carries them as `stops`; a published duty only the names). */
function viaPlacesOf(data: DocumentData): TripLocation[] {
  const list: unknown[] = Array.isArray(data.stops) ? data.stops : [];
  return list
    .map((x): TripLocation | null => {
      if (!x || typeof x !== 'object') return null;
      const s = x as { name?: string; address?: string; lat?: unknown; lng?: unknown };
      const address = str(s.address || s.name).trim();
      return address ? { address, lat: num(s.lat), lng: num(s.lng) } : null;
    })
    .filter((x): x is TripLocation => x !== null)
    .slice(0, 8);
}

const STAGES: TripStage[] = ['Assigned', 'En Route Pickup', 'Reached Pickup', 'In Progress', 'Arrived Destination', 'Completed'];
const STATUSES: BookingStatus[] = ['Pending', 'Approved', 'Confirmed', 'Assigned', 'Ongoing', 'Completed', 'Cancelled', 'Rejected'];
const LEGACY_STAGE: Record<string, TripStage> = { 'Not Started': 'Assigned', 'Reached Pickup': 'Reached Pickup', 'Trip Started': 'In Progress', 'Trip Ended': 'Completed' };

/** The cash-duty payment of whoever holds the booking now; an earlier holder's is not shown. */
function payHold(data: DocumentData): TripDetails['payToConfirm'] {
  const h = data.payToConfirm;
  if (!h || (h.party !== 'driver' && h.party !== 'vendor') || (h.party === 'vendor' ? data.assignedVendorId : data.assignedDriverId) !== h.partyId) return undefined;
  return { status: str(h.status), party: h.party, amount: parseAmount(h.amount), share: parseAmount(h.share), penalty: parseAmount(h.penalty), payByMs: toDateTime(h.payBy)?.getTime() ?? 0 };
}

export function mapBooking(id: string, data: DocumentData): TripDetails {
  const fare = parseAmount(data.fare);
  const raw = str(data.status);
  const status: BookingStatus = (STATUSES as string[]).includes(raw) ? (raw as BookingStatus) : raw === 'Trip Started' ? 'Ongoing' : 'Pending';
  const subStatus = tripSubStatusOf(data);
  // The server mirrors the sub-status into tripStage; trips from before it existed keep their own stage.
  let stage: TripStage = STAGES.includes(data.tripStage) ? data.tripStage : (LEGACY_STAGE[subStatus] ?? 'Assigned');
  if (status === 'Completed') stage = 'Completed';

  // The server records the payout; the app never estimates one. Once finance has
  // finalized the trip, its snapshot is the amount that counts.
  const fin = data.finance && typeof data.finance === 'object' && data.finance.schema === 1 ? data.finance : null;
  const finalized = !!fin && fin.partnerType === 'driver' && typeof fin.partnerPayout === 'number' && Number.isFinite(fin.partnerPayout);
  const payoutRecorded = finalized || (data.driverPayout != null && data.driverPayout !== '');
  const payout = finalized ? fin.partnerPayout : payoutRecorded ? parseAmount(data.driverPayout) : 0;
  const preTrip = data.preTrip && typeof data.preTrip === 'object' ? data.preTrip : undefined;

  return {
    id,
    bookingId: str(data.bookingId) || id,
    customerName: str(data.passengerName || data.customer || data.customerName) || 'Passenger',
    // The raw number is not on the booking; it is revealed on demand (T-8h) by getCustomerContact.
    customerPhone: '',
    customerPhoneMasked: str(data.phoneMasked),
    pickup: readPickup(data),
    drop: readLocation(data, 'drop', 'Drop location'),
    via: viaNames(data),
    viaPlaces: viaPlacesOf(data),
    distanceKm: parseAmount(data.distanceKm),
    vehicleType: str(data.categoryName || data.vehicleCategory || data.vehicle),
    fuelType: [data.fuelType, data.pricing?.fuelType].includes('cng') ? 'cng' : 'diesel_petrol',
    serviceType: tripName(data),
    fareAmount: fare,
    driverEarnings: payout,
    payoutRecorded,
    payoutFinalized: finalized,
    fleetTrip: !!str(data.assignedVendorId) || fin?.partnerType === 'vendor',
    tollCharges: parseAmount(data.tollCharges),
    status,
    stage,
    subStatus: status === 'Completed' ? 'Trip Ended' : subStatus,
    verificationSubmitted: data.vehicleVerification?.status === 'Submitted',
    // Trips started under the earliest flow checked the OTP at start and kept no boarding stamp.
    boardingVerified: !!data.boardingVerifiedAt || (!!data.startedAt && !data.tripStartedAt),
    balanceDue: typeof data.paymentSummary?.balanceDue === "number" ? data.paymentSummary.balanceDue : undefined,
    totalPaid: typeof data.paymentSummary?.totalPaid === "number" ? data.paymentSummary.totalPaid : undefined,
    paidOnline: typeof data.paymentSummary?.companyCollected === "number" ? data.paymentSummary.companyCollected : undefined,
    paidCash: typeof data.paymentSummary?.partnerCashHeld === "number" ? data.paymentSummary.partnerCashHeld : undefined,
    // Not shown once NESAM has corrected that cash record (the customer paid another way).
    cashAtTripEnd: typeof data.cashAutoRecorded?.amount === "number" && data.cashAutoRecorded.reversed !== true ? data.cashAutoRecorded.amount : undefined,
    cashAtTripEndMethod: data.cashAutoRecorded?.method === "UPI" ? "UPI" : undefined,
    endOdometerPhoto: str(data.endOdometerPhoto) || undefined,
    finalBill: Array.isArray(data.finalFare?.bill?.lines) && Array.isArray(data.finalFare.bill.tax)
      ? { totalKm: Number(data.finalFare.totalKm) || 0, coveredKm: Number(data.finalFare.coveredKm) || 0, extraKm: Number(data.finalFare.extraKm) || 0, bill: data.finalFare.bill }
      : undefined,
    fareTax: typeof data.fareBreakdown?.gst === 'number' && typeof data.fareBreakdown?.total === 'number'
      ? { gst: data.fareBreakdown.gst, rate: typeof data.fareBreakdown.gstRate === 'number' ? data.fareBreakdown.gstRate : null, total: data.fareBreakdown.total }
      : undefined,
    fareLines: Array.isArray(data.fareBreakup?.lines) ? data.fareBreakup.lines : undefined,
    reachedPickupAt: toDateTime(data.reachedPickupAt),
    pickupButtons: pickupButtonsApply(data),
    noShowTerms: data.partnerCommitment ?? null,
    customerCannotFindMe: data.driverMissingReport?.status === 'Open' && data.driverMissingReport?.driverId === data.assignedDriverId,
    closedAsNoShow: data.cancellation?.outcome === 'Customer No-Show',
    acceptedAt: toDateTime(data.acceptedAt) ?? toDateTime(data.assignedAt),
    cancellationRequest: data.cancellationRequest && typeof data.cancellationRequest === 'object' && data.cancellationRequest.partyType === 'driver'
      ? { requestId: str(data.cancellationRequest.requestId), status: str(data.cancellationRequest.status), quotedPenalty: parseAmount(data.cancellationRequest.quotedPenalty) }
      : null,
    extraUsage: data.extraUsage && typeof data.extraUsage === 'object' && typeof data.extraUsage.revision === 'number'
      ? { revision: data.extraUsage.revision, status: data.extraUsage.status, reviewNote: str(data.extraUsage.reviewNote), usage: data.extraUsage.usage ?? { stops: null, hill: null, carrier: null } }
      : null,
    driverResponse: data.driverResponse && typeof data.driverResponse === 'object' && data.driverResponse.driverId === data.assignedDriverId
      ? { viewedAt: toDateTime(data.driverResponse.viewedAt), acknowledgedAt: toDateTime(data.driverResponse.acknowledgedAt) }
      : null,
    pickupAt: toDateTime(data.pickupAt) ?? toDateTime(data.scheduledAt),
    commitment: parseDutyCommitment(data.partnerCommitment),
    scheduledDate: str(data.date),
    scheduledTime: str(data.time),
    paymentMode: str(data.paymentMethod) || 'Cash',
    payToConfirm: payHold(data),
    notes: str(data.notes),
    startOdometer: typeof data.startOdometer === 'number' ? data.startOdometer : undefined,
    endOdometer: typeof data.endOdometer === 'number' ? data.endOdometer : undefined,
    preTrip: preTrip
      ? {
          vehicleFront: str(preTrip.vehicleFront),
          vehicleRear: str(preTrip.vehicleRear),
          vehicleInterior: str(preTrip.vehicleInterior),
          odometerReading: parseAmount(preTrip.odometerReading),
          capturedAt: str(preTrip.capturedAt),
        }
      : undefined,
    tolls: Array.isArray(data.tolls)
      ? (data.tolls as unknown[]).filter((t): t is TollReceipt => !!t && typeof t === 'object' && typeof (t as TollReceipt).amount === 'number')
      : [],
    completedAt: toDate(data.completedAt),
    assignedAt: toDate(data.assignedAt),
    ...localFields(data),
  };
}

/** Local-order details: the kind of order, the duty it was taken on and the hourly-rental package and clock. */
function localFields(data: DocumentData): Pick<TripDetails, 'timePackage' | 'tripType' | 'localMode' | 'localShiftId' | 'rentalHours' | 'includedKm' | 'extraHourRate' | 'tripStartedAt' | 'rentalUsage' | 'cashHeld' | 'totalKm'> {
  const p = data.pricing && typeof data.pricing === 'object' ? data.pricing : {};
  const usage = data.rentalUsage && typeof data.rentalUsage === 'object' && data.rentalUsage.schema === 1 ? data.rentalUsage : null;
  const amount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    tripType: str(data.tripType),
    timePackage: timePackageOf(data.timePackage),
    localMode: localModeOf(data),
    localShiftId: str(data.localShiftId) || undefined,
    rentalHours: amount(p.rentalHours) > 0 ? amount(p.rentalHours) : null,
    includedKm: amount(p.includedKm) > 0 ? amount(p.includedKm) : null,
    extraHourRate: amount(p.extraHourRatePaise) > 0 ? Math.round(amount(p.extraHourRatePaise)) / 100 : null,
    tripStartedAt: toDateTime(data.tripStartedAt),
    cashHeld: amount(data.paymentSummary?.partnerCashHeld),
    totalKm: amount(data.totalKm) > 0 ? amount(data.totalKm) : null,
    rentalUsage: usage
      ? { packageHours: amount(usage.packageHours), usedMinutes: amount(usage.usedMinutes), overtimeMinutes: amount(usage.overtimeMinutes), extraHours: amount(usage.extraHours), extraHourRate: amount(usage.extraHourRate), indicativeExtra: amount(usage.indicativeExtra) }
      : null,
  };
}

/** Every booking ever assigned to this driver (active + history). */
export function subscribeToDriverBookings(driverId: string, callback: (trips: TripDetails[]) => void, onError?: (e: unknown) => void, fleet = false) {
  let turn = 0;
  // DVF-07: a fleet driver's trips come from the server with the partner's payout and commission left out.
  if (fleet) {
    const stop = subscribeFleetPart('trips', (rows) => {
      const mine = ++turn;
      emitWithPickupAreas(rows.map((r) => mapBooking(r.id, r.data)), (t) => t.pickup,
        (t, area) => ({ ...t, pickup: { ...t.pickup, address: area } }), callback, () => mine === turn);
    }, (err) => onError?.(err));
    return () => { turn++; stop(); };
  }
  const stop = onSnapshot(
    query(collection(db, BOOKINGS_COLLECTION), where('assignedDriverId', '==', driverId)),
    (snap) => {
      const mine = ++turn;
      emitWithPickupAreas(snap.docs.map((d) => mapBooking(d.id, d.data())), (t) => t.pickup,
        (t, area) => ({ ...t, pickup: { ...t.pickup, address: area } }), callback, () => mine === turn);
    },
    (err) => onError?.(err),
  );
  return () => {
    turn++;
    stop?.();
  };
}

export function tollTotal(tolls: TollReceipt[]): number {
  return Math.round(tolls.reduce((s, t) => s + (Number.isFinite(t.amount) ? t.amount : 0), 0) * 100) / 100;
}

/** Saves toll/parking receipts as they are added so an app restart doesn't lose them. */
export async function saveTripTolls(bookingId: string, tolls: TollReceipt[]): Promise<void> {
  await withTimeout(
    updateDoc(doc(db, BOOKINGS_COLLECTION, bookingId), { tolls, tollCharges: tollTotal(tolls), updatedAt: serverTimestamp() }).then(() => { void refreshFleetFeed(); }),
    WRITE_TIMEOUT_MS,
  );
  settleBooking(bookingId);
}

/** Manual collection methods the server accepts when settings/payment_methods names none (functions/src/domain/bookingFlow.ts). */
export const DEFAULT_PAYMENT_METHODS = ['Cash', 'UPI', 'Bank Transfer'];

/** The same list recordPayment checks against: settings/payment_methods.enabled minus 'Gateway', else the defaults. */
export function parsePaymentMethods(d: Record<string, unknown> | undefined): string[] {
  const list = d?.enabled;
  const extra = Array.isArray(list) ? list.filter((m: unknown): m is string => typeof m === 'string' && m.length > 0 && m.length <= 30 && m !== 'Gateway') : [];
  return extra.length ? extra : [...DEFAULT_PAYMENT_METHODS];
}

export function subscribeToPaymentMethods(callback: (methods: string[]) => void) {
  return onSnapshot(
    doc(db, 'settings', 'payment_methods'),
    (snap) => callback(parsePaymentMethods(snap.data())),
    () => callback([...DEFAULT_PAYMENT_METHODS]),
  );
}

/** Live position for the customer's tracking view (allowed while Assigned/Ongoing). */
export async function updateDriverLocation(bookingId: string, loc: { lat: number; lng: number; heading: number | null }): Promise<void> {
  await updateDoc(doc(db, BOOKINGS_COLLECTION, bookingId), {
    driverLocation: { lat: loc.lat, lng: loc.lng, heading: loc.heading, updatedAt: serverTimestamp() },
    updatedAt: serverTimestamp(),
  });
}

// ── Payouts ────────────────────────────────────────────────────────────────

export function validatePayoutAmount(amount: number, available: number): string {
  if (!withdrawOn()) return 'Withdrawals are turned off by NESAM right now.';
  if (!Number.isFinite(amount) || amount <= 0) return 'Enter an amount.';
  if (!Number.isInteger(amount)) return 'Enter a whole-rupee amount.';
  if (amount < minPayout()) return `Minimum payout is ₹${minPayout()}.`;
  if (amount > available) return 'Amount exceeds your available balance.';
  return '';
}

/** The server re-checks the ledger balance, reserves the amount and pays to the account saved in the profile. */
export async function requestPayout(amount: number, available: number, method: 'UPI' | 'Bank Transfer'): Promise<void> {
  const invalid = validatePayoutAmount(amount, available);
  if (invalid) throw new DriverActionError('invalid-amount', invalid);
  const payoutRef = doc(collection(db, PAYOUT_REQUESTS_COLLECTION));
  await callBackend('requestPartnerPayout', { requestId: payoutRef.id, role: 'driver', amount, method });
  settlePayout(payoutRef.id);
}
/** The server-computed wallet (wallets/driver_{uid}); a missing document is an empty wallet. */
export function subscribeToDriverWallet(driverId: string, callback: (wallet: DriverWallet) => void, onError?: (e: unknown) => void) {
  return onSnapshot(
    doc(db, 'wallets', `driver_${driverId}`),
    (snap) => callback(mapWallet(snap.exists() ? snap.data() : undefined)),
    (err) => onError?.(err),
  );
}

/** This driver's ledger entries (schema 2), newest first. */
export function subscribeToDriverLedger(driverId: string, callback: (entries: LedgerEntry[]) => void, onError?: (e: unknown) => void) {
  return onSnapshot(
    query(collection(db, 'wallet_ledger'), where('driverId', '==', driverId)),
    (snap) => {
      const rows = snap.docs.map((d) => mapLedgerEntry(d.id, d.data())).filter((e): e is LedgerEntry => e !== null);
      rows.sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
      callback(rows);
    },
    (err) => {
      callback([]);
      onError?.(err);
    },
  );
}

export function subscribeToPayoutRequests(driverId: string, callback: (requests: PayoutRequest[]) => void, onError?: (e: unknown) => void) {
  return onSnapshot(
    query(collection(db, PAYOUT_REQUESTS_COLLECTION), where('driverId', '==', driverId)),
    (snap) => {
      const rows = snap.docs.map((d) => {
        const data = d.data();
        const created = toDate(data.createdAt);
        return {
          id: d.id,
          amount: parseAmount(data.amount),
          requestedAt: typeof data.requestedAt === 'string' ? data.requestedAt : formatDateTime(created),
          method: (data.method === 'Bank Transfer' ? 'Bank Transfer' : 'UPI') as PayoutRequest['method'],
          details: str(data.details),
          status: str(data.status) || 'Pending',
          utr: str(data.utr || data.transactionRef || data.referenceId),
          processedAt: str(data.processedAt),
          ...(Number(data.tdsAmount) > 0 ? { tdsAmount: Number(data.tdsAmount) } : {}),
          t: created?.getTime() ?? 0,
        };
      });
      rows.sort((a, b) => b.t - a.t);
      callback(rows.map(({ t: _t, ...r }) => r));
    },
    (err) => {
      callback([]);
      onError?.(err);
    },
  );
}

// ── Notifications ──────────────────────────────────────────────────────────

/**
 * Live newest-first listener on one inbox. While the (recipientId, createdAt) index is still building after a deploy the
 * ordered query is refused; the plain equality query is used then, so the inbox never goes blank.
 */
function listenToInbox(
  recipientId: string,
  onDocs: (docs: QueryDocumentSnapshot<DocumentData>[]) => void,
  onError: (e: unknown) => void,
): () => void {
  const inbox = collection(db, NOTIFICATIONS_COLLECTION);
  let stop = onSnapshot(
    query(inbox, where('recipientId', '==', recipientId), orderBy('createdAt', 'desc'), limit(INBOX_LIMIT)),
    (snap) => onDocs(snap.docs),
    (err) => {
      if ((err as { code?: string }).code !== 'failed-precondition') return onError(err);
      stop = onSnapshot(query(inbox, where('recipientId', '==', recipientId), limit(INBOX_LIMIT)), (snap) => onDocs(snap.docs), onError);
    },
  );
  return () => stop();
}

export function subscribeToDriverNotifications(recipientId: string, callback: (n: DriverNotification[]) => void) {
  if (!recipientId) {
    callback([]);
    return () => undefined;
  }
  return listenToInbox(
    recipientId,
    (docs) => {
      // The collection is the driver inbox; the type check only guards against a record filed in the wrong place.
      const mine = docs.filter((d) => (str(d.data().recipientType) || 'driver') === 'driver');
      const rows = mine.map((d): DriverNotification => {
        const data = d.data();
        const created = toDateTime(data.createdAt);
        const base = { type: str(data.type), category: str(data.category), severity: str(data.severity), priority: str(data.priority), sound: str(data.sound), cta: data.cta, bookingId: str(data.bookingId) };
        return {
          id: d.id,
          title: str(data.title) || 'Notification',
          message: str(data.message || data.desc || data.body),
          time: formatDateTime(created),
          read: Boolean(data.read),
          createdAtMs: created?.getTime() ?? 0,
          category: categoryOf(base),
          severity: severityOf(base),
          sound: soundOf(base),
          bookingId: str(data.bookingId),
          bookingCode: str(data.bookingCode),
          imageUrl: str(data.imageUrl),
          popupStyle: str(data.popupStyle),
          popupOff: data.screenPopup === false,
          ...ctaOf(base),
          popup: data.push !== false,
        };
      });
      rows.sort((a, b) => b.createdAtMs - a.createdAtMs);
      callback(rows);
    },
    () => callback([]),
  );
}

const PENALTY_STATUSES: PenaltyStatus[] = ['Pending', 'Acknowledged', 'Paid', 'Deducted', 'Waived', 'Disputed'];
const LEGACY_PENALTY: Record<string, PenaltyStatus> = { Applied: 'Pending', Recovered: 'Paid', Reversed: 'Waived' };

/**
 * Penalties issued to this driver (read-only here; acknowledging and disputing are server functions), and the ones charged
 * to their fleet partner for duties they were on (`dutyDriverId`), which they only read.
 */
export function subscribeToDriverPenalties(driverId: string, callback: (p: DriverPenalty[]) => void, onError?: (e: unknown) => void) {
  let own: DriverPenalty[] = [];
  let fleet: DriverPenalty[] = [];
  const publish = () => {
    const rows = [...own, ...fleet];
    rows.sort((a, b) => (b.issuedAt?.getTime() ?? 0) - (a.issuedAt?.getTime() ?? 0));
    callback(rows);
  };
  const toRows = (snap: { docs: { id: string; data: () => Record<string, unknown> }[] }, fleetCharge: boolean): DriverPenalty[] =>
    snap.docs.map((d): DriverPenalty => {
        const data = d.data();
        const raw = str(data.status);
        return {
          id: d.id,
          amount: parseAmount(data.amount),
          category: str(data.category) || 'Other',
          reason: str(data.reason),
          description: str(data.description || data.notes),
          bookingCode: str(data.bookingCode),
          bookingId: str(data.bookingDocumentId),
          incidentDate: str(data.incidentDate),
          status: PENALTY_STATUSES.includes(raw as PenaltyStatus) ? (raw as PenaltyStatus) : (LEGACY_PENALTY[raw] ?? 'Pending'),
          acknowledged: data.acknowledged === true,
          acknowledgedAt: toDateTime(data.acknowledgedAt),
          disputeNote: str(data.disputeNote),
          issuedAt: toDateTime(data.issuedAt) ?? toDateTime(data.createdAt),
          issuedByName: str(data.issuedByName),
          ...(fleetCharge ? { fleetCharge: true } : {}),
        };
    });
  const stopOwn = onSnapshot(
    query(collection(db, 'penalties'), where('driverId', '==', driverId)),
    (snap) => { own = toRows(snap, false); publish(); },
    (err) => {
      own = [];
      publish();
      onError?.(err);
    },
  );
  // A fleet driver's duties are answered for by their partner; this second read only lets them see those charges.
  // It is allowed to fail quietly (an older rules version, or an owner driver with none).
  const stopFleet = onSnapshot(
    query(collection(db, 'penalties'), where('dutyDriverId', '==', driverId)),
    (snap) => { fleet = toRows(snap, true); publish(); },
    () => { fleet = []; publish(); },
  );
  return () => { stopOwn(); stopFleet(); };
}

export async function markNotificationRead(id: string): Promise<void> {
  await updateDoc(doc(db, NOTIFICATIONS_COLLECTION, id), { read: true, readAt: serverTimestamp() });
}

/** Marks several notifications read in as few writes as possible (a batch holds at most 500). */
export async function markNotificationsRead(ids: string[]): Promise<void> {
  const unique = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 450) {
    const batch = writeBatch(db);
    for (const id of unique.slice(i, i + 450)) batch.update(doc(db, NOTIFICATIONS_COLLECTION, id), { read: true, readAt: serverTimestamp() });
    await withTimeout(batch.commit(), WRITE_TIMEOUT_MS);
  }
}
