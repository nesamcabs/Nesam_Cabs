// Copied from vendor/web/src/services/onboardingService.ts; imports point at
// the app-local firebase/config/types, and the profile now carries the
// admin-set commission rate. Logic and rule contract are unchanged.
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { VENDOR_INVITES_COLLECTION, VENDOR_KYC_COLLECTION } from '../config/onboarding';
import type {
  AdminReview,
  BusinessInfo,
  FleetDetails,
  FleetVehicleDoc,
  OnboardingSection,
  PayoutDetails,
  VendorProfile,
  VendorRecord,
  VendorStatus,
} from '../types/vendor';
import { withRetry, withTimeout } from '../utils/retry';
import { buildFleetDetails, emptyVehicle, fleetIsComplete } from '../utils/fleet';
import { callFunction } from './callables';
import { holdNumbers } from './identityNumbers';

const VENDORS = 'vendors';

/** Statuses in which the vendor may edit and (re)submit the application. */
export const EDITABLE_STATUSES: VendorStatus[] = ['INCOMPLETE', 'CHANGES_REQUESTED', 'REJECTED'];

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw Object.assign(new Error('Your session has expired. Please sign in again.'), { code: 'unauthenticated' });
  return uid;
}

function toMillis(value: unknown): number | null {
  if (!value) return null;
  if (typeof value === 'number') return value;
  const ts = value as { toMillis?: () => number };
  return typeof ts.toMillis === 'function' ? ts.toMillis() : null;
}

/**
 * Maps both the canonical statuses and the legacy ones written by earlier
 * versions of the vendor/admin panels ('Pending', 'Approved', 'Active', …).
 */
export function normalizeVendorStatus(data: DocumentData): VendorStatus {
  const raw = String(data.status ?? data.verificationStatus ?? '');
  switch (raw) {
    case 'INCOMPLETE':
    case 'PENDING_APPROVAL':
    case 'CHANGES_REQUESTED':
    case 'APPROVED':
    case 'REJECTED':
    case 'SUSPENDED':
      return raw;
    case 'Approved':
    case 'Active':
      return 'APPROVED';
    case 'Needs Correction':
      return 'CHANGES_REQUESTED';
    case 'Rejected':
      return 'REJECTED';
    case 'Suspended':
    case 'Blacklisted':
      return 'SUSPENDED';
    default:
      // Legacy 'Pending' docs were created by the old one-screen signup and
      // never collected documents — send them through the wizard.
      return data.submittedAt ? 'PENDING_APPROVAL' : 'INCOMPLETE';
  }
}

function mapReview(raw: unknown): AdminReview | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    note: typeof r.note === 'string' ? r.note : '',
    flaggedSections: Array.isArray(r.flaggedSections) ? (r.flaggedSections as OnboardingSection[]) : [],
    reviewedAt: toMillis(r.reviewedAt) ?? undefined,
  };
}

export function mapVendorRecord(uid: string, data: DocumentData): VendorRecord {
  return {
    uid,
    phone: data.phone || auth.currentUser?.phoneNumber || '',
    status: normalizeVendorStatus(data),
    onboardingStep: typeof data.onboardingStep === 'number' ? data.onboardingStep : 0,
    business: data.business ?? null,
    documents: data.documents ?? null,
    fleet: data.fleet ?? null,
    payoutSummary: data.payoutSummary ?? null,
    fleetBidding: data.fleetBidding === true,
    fleetDuties: data.fleetDuties !== false,
    review: mapReview(data.review),
    submittedAt: toMillis(data.submittedAt),
    docVerdicts: fileVerdicts(data.approvalHistory),
  };
}

/** The office decides file by file on the Verification page; a later decision on the same file replaces an earlier one. */
function fileVerdicts(history: unknown): Record<string, { ok: boolean; why: string }> {
  const out: Record<string, { ok: boolean; why: string }> = {};
  for (const entry of Array.isArray(history) ? history : []) {
    for (const x of Array.isArray(entry?.documents) ? entry.documents : []) {
      if (typeof x?.url === 'string' && x.url) out[x.url] = { ok: x.ok === true, why: typeof x.why === 'string' ? x.why : '' };
    }
  }
  return out;
}

/** Shape consumed by the post-approval dashboard components. */
export function mapVendorProfile(uid: string, data: DocumentData): VendorProfile {
  const b: Partial<BusinessInfo> = data.business ?? {};
  const status = normalizeVendorStatus(data);
  return {
    id: uid,
    companyName: b.businessName || data.companyName || 'Vendor Partner',
    contactPerson: b.vendorName || data.contactPerson || '',
    phone: data.phone || '',
    email: b.email || data.email || '',
    gstin: data.gstin || '',
    panNumber: data.panNumber || '',
    address: b.address ? [b.address.line1, b.address.line2].filter(Boolean).join(', ') : data.address || '',
    city: b.address?.city || data.city || '',
    totalFleetSize: data.fleet?.fleetSize ?? data.totalFleetSize ?? 0,
    totalDriversCount: typeof data.totalDriversCount === 'number' ? data.totalDriversCount : 0,
    verificationStatus:
      status === 'APPROVED' ? 'Approved'
      : status === 'REJECTED' ? 'Rejected'
      : status === 'CHANGES_REQUESTED' ? 'Needs Correction'
      : 'Pending',
    joinedDate: data.joinedDate || '',
    bankAccountName: data.payoutSummary?.accountHolderName || '',
    bankAccountNumber: data.payoutSummary?.bankLast4 ? `••••${data.payoutSummary.bankLast4}` : '',
    ifscCode: data.payoutSummary?.ifsc || '',
    upiId: data.payoutSummary?.upiId || '',
    commissionRate:
      typeof data.commissionRate === 'number' && data.commissionRate >= 0 && data.commissionRate < 1 ? data.commissionRate : 0.15,
    rating: data.ratingCount > 0 && typeof data.rating === 'number' ? data.rating : 0,
    ratingCount: data.ratingCount > 0 ? data.ratingCount : 0,
  };
}

export interface VendorSnapshot {
  record: VendorRecord;
  profile: VendorProfile;
}

/**
 * Real-time listener on vendors/{uid}. Emits null while the doc does not
 * exist (brand-new signup). Drives all routing, so an admin approval flips
 * the vendor to the dashboard without a reload.
 */
export function subscribeToVendor(
  uid: string,
  onData: (snap: VendorSnapshot | null) => void,
  onError: (error: unknown) => void,
): () => void {
  // Whether the server has ever confirmed the document. A brand-new sign-up is applied locally before the server
  // accepts it; if the security rules then reject it the local copy is rolled back. Emitting that unconfirmed copy would
  // unmount the sign-up screen (losing the error) and remount it empty, so it is held back until the server confirms.
  let confirmed = false;
  return onSnapshot(
    doc(db, VENDORS, uid),
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.exists() && !snap.metadata.hasPendingWrites) confirmed = true;
      if (snap.exists() && snap.metadata.hasPendingWrites && !confirmed) return;
      if (!snap.exists()) {
        // A cache miss while offline looks like "no document" — wait for the
        // server rather than sending an existing vendor back to onboarding.
        if (snap.metadata.fromCache) return;
        onData(null);
        return;
      }
      const data = snap.data();
      onData({ record: mapVendorRecord(uid, data), profile: mapVendorProfile(uid, data) });
    },
    onError,
  );
}

export interface VendorInvite {
  businessName: string;
  vendorName: string;
  email: string;
  city: string;
  preApproved: boolean;
}

/** Admin pre-registration keyed by E.164 phone. Absent/unreadable → null. */
export async function getVendorInvite(phoneE164: string): Promise<VendorInvite | null> {
  if (!phoneE164) return null;
  try {
    const snap = await withRetry(() => getDoc(doc(db, VENDOR_INVITES_COLLECTION, phoneE164)));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      businessName: d.companyName || d.businessName || '',
      vendorName: d.contactPerson || d.vendorName || '',
      email: d.email || '',
      city: d.city || '',
      preApproved: d.preApproved === true,
    };
  } catch {
    return null;
  }
}

export interface VendorKyc {
  identityNumber: string;
  /** A PAN given along with the Aadhaar. */
  panNumber?: string;
  payout: PayoutDetails | null;
}

/** Private KYC (full ID number + bank details) — owner and admin only. */
export async function getVendorKyc(): Promise<VendorKyc> {
  const uid = requireUid();
  const snap = await withRetry(() => getDoc(doc(db, VENDOR_KYC_COLLECTION, uid)));
  const d = snap.exists() ? snap.data() : {};
  return {
    identityNumber: d.identityProof?.number || '',
    panNumber: d.identityProof?.panNumber || '',
    payout: d.payout ?? null,
  };
}

const nextStep = (record: VendorRecord | null, completedIndex: number) =>
  Math.max(record?.onboardingStep ?? 0, completedIndex + 1);

/** Contact fields onboarding no longer asks for; kept as empty values so the profile screens that edit them still work. */
const EMPTY_ADDRESS = { line1: '', line2: '', city: '', state: '', pincode: '' };

/**
 * Step 1 (business/account details). Supports both new self-registered vendors
 * (record may be null for a brief window before the listener fires) and
 * vendors resuming an existing application. Uses setDoc+merge so it works
 * whether or not the document already has all fields.
 * Bank details are not asked here: an approved partner adds them under Profile → Bank details.
 */
export async function saveBusinessAccountStep(
  record: VendorRecord | null,
  business: Pick<BusinessInfo, 'vendorName' | 'businessName'> & {
    email?: string;
    altPhone?: string;
    operatingCity?: string;
    operatingAreas?: string[];
    estimatedFleetSize?: number;
  },
): Promise<void> {
  const uid = requireUid();
  const prev = record?.business;
  await withTimeout(setDoc(
    doc(db, VENDORS, uid),
    {
      business: {
        vendorName: business.vendorName,
        businessName: business.businessName,
        email: business.email ?? prev?.email ?? '',
        altPhone: business.altPhone ?? prev?.altPhone ?? '',
        address: prev?.address ?? EMPTY_ADDRESS,
        operatingCity: business.operatingCity ?? '',
        operatingAreas: business.operatingAreas ?? [],
        estimatedFleetSize: business.estimatedFleetSize ?? 1,
      },
      companyName: business.businessName,
      name: business.businessName,
      contactPerson: business.vendorName,
      owner: business.vendorName,
      onboardingStep: nextStep(record, 0),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  ));
}

/** Step 2 (identity & business documents). Saves vendor_kyc identity number + public document metadata. */
export async function saveDocumentsStep(record: VendorRecord, documents: import('../types/vendor').VendorDocuments, identityNumber: string, panNumber = '', skipVehicle = false): Promise<void> {
  const uid = requireUid();
  // One Aadhaar and one PAN, one partner account: the server takes them before anything is saved.
  const type = documents.identityProof.type;
  await holdNumbers('vendor', { aadhaar: type === 'AADHAAR' ? identityNumber : '', pan: type === 'PAN' ? identityNumber : panNumber });
  const batch = writeBatch(db);
  batch.set(doc(db, VENDOR_KYC_COLLECTION, uid), { identityProof: { type: documents.identityProof.type, number: identityNumber, panNumber }, updatedAt: serverTimestamp() }, { merge: true });
  batch.set(
    doc(db, VENDORS, uid),
    {
      documents,
      // No vehicle asked: the application is marked, so no vehicle papers are due (it keeps its one blank vehicle, which the rules want).
      ...(skipVehicle && !hasRealVehicle(record.fleet) ? { fleet: { ...(record.fleet ?? buildFleetDetails([emptyVehicle()])), fleetSize: 0, vehicleSkipped: true }, fleetSize: 0, totalFleetSize: 0 } : {}),
      onboardingStep: nextStep(record, skipVehicle ? 2 : 1),
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );
  await withTimeout(batch.commit());
}

/** Step 3 (spec page 13: "fleet documentation"). */
export async function saveFleetStep(record: VendorRecord, fleet: FleetDetails): Promise<void> {
  const uid = requireUid();
  // One registration number, one Car ID: the application holds its vehicles until they get theirs.
  await holdNumbers('vendor', { plates: fleet.plates });
  await withTimeout(
    updateDoc(doc(db, VENDORS, uid), {
      fleet,
      fleetSize: fleet.fleetSize,
      totalFleetSize: fleet.fleetSize,
      onboardingStep: nextStep(record, 2),
      updatedAt: serverTimestamp(),
    }),
  );
}

/** Returns the sections that are still missing required data. */
/** The documents every vehicle needs before NESAM can verify the partner. */
export const VEHICLE_DOC_LABELS: [keyof Pick<FleetVehicleDoc, 'rcFiles' | 'insuranceFiles' | 'fitnessFiles' | 'permitFiles' | 'frontPhotoFiles'>, string][] = [
  ['rcFiles', 'RC'],
  ['insuranceFiles', 'Insurance'],
  ['fitnessFiles', 'Fitness (FC)'],
  ['permitFiles', 'Permit'],
  ['frontPhotoFiles', 'Vehicle photo'],
];

/** A bike has no FC or permit: it needs its RC, insurance, and a front and a back photo showing the number plate. */
const BIKE_DOC_LABELS: [keyof Pick<FleetVehicleDoc, 'rcFiles' | 'insuranceFiles' | 'frontPhotoFiles' | 'backPhotoFiles'>, string][] = [
  ['rcFiles', 'RC'],
  ['insuranceFiles', 'Insurance'],
  ['frontPhotoFiles', 'Front photo'],
  ['backPhotoFiles', 'Back photo'],
];

/** The application lists a vehicle with a registration number (the blank one every sign-up starts with does not count). */
const hasRealVehicle = (fleet: FleetDetails | null | undefined) => !!fleet?.vehicles?.some((v) => v.registrationNumber.trim());

export const isBikeVehicle = (v: Pick<FleetVehicleDoc, 'category'>) => v.category === 'Bike';

/** Labels of the documents a vehicle is still missing (empty = complete). */
export function vehicleDocsMissing(v: FleetVehicleDoc): string[] {
  return (isBikeVehicle(v) ? BIKE_DOC_LABELS : VEHICLE_DOC_LABELS).filter(([k]) => !(v[k]?.length)).map(([, label]) => label);
}

/**
 * Identity proof, and the RC, insurance, FC, permit and vehicle photo of the fleet (business proof such as GST is
 * optional). The same test runs in firestore.rules (vendorDocsComplete) and in the duty functions (functions/src/claims.ts), so a partner
 * without verified documents cannot take or bid on duties.
 */
export function vendorDocsComplete(record: Pick<VendorRecord, 'documents' | 'fleet'>): boolean {
  const d = record.documents;
  const f = record.fleet;
  // With nothing but bikes there is no FC or permit to upload.
  const bikesOnly = !!f?.vehicles?.length && f.vehicles.every(isBikeVehicle);
  // Signed up without a vehicle: only the identity proof is due; vehicles are added later under Fleet.
  if (f?.vehicleSkipped && !hasRealVehicle(f)) return !!d?.identityProof?.files?.length;
  return !!d?.identityProof?.files?.length
    && !!f?.rcFiles?.length && !!f?.insuranceFiles?.length && !!f?.vehiclePhotos?.length
    && (bikesOnly || (!!f.fcFiles?.length && !!f.permitFiles?.length));
}

/** Approved (or awaiting approval) but documents missing: the partner must upload them before using the workspace. */
export const needsDocuments = (record: VendorRecord) => (record.status === 'APPROVED' || record.status === 'PENDING_APPROVAL') && !vendorDocsComplete(record);

export function missingSections(record: VendorRecord): OnboardingSection[] {
  const missing: OnboardingSection[] = [];
  if (!record.business?.businessName || !record.business?.vendorName) missing.push('business');
  if (!record.documents?.identityProof?.files?.length) missing.push('documents');
  const noVehicle = !!record.fleet?.vehicleSkipped && !hasRealVehicle(record.fleet);
  if (!noVehicle && (!fleetIsComplete(record.fleet) || (record.fleet?.vehicles ?? []).some((v) => vehicleDocsMissing(v).length > 0))) missing.push('fleet');
  return missing;
}

/**
 * Reopens an application whose documents are missing so the partner can upload them (firestore.rules lets the owner
 * make only this status change). It then goes back to NESAM for verification before duties can be taken.
 */
export async function reopenForDocuments(record: VendorRecord): Promise<void> {
  const uid = requireUid();
  if (!needsDocuments(record)) throw new Error('Your documents are already on file.');
  await withTimeout(updateDoc(doc(db, VENDORS, uid), {
    status: (record.status === 'APPROVED' ? 'CHANGES_REQUESTED' : 'INCOMPLETE') as VendorStatus,
    updatedAt: serverTimestamp(),
  }));
}

// ── Sign-up ─────────────────────────────────────────────────────────────────

export type SignupBusiness = Required<Pick<BusinessInfo, 'vendorName' | 'businessName'>> & {
  email: string;
  altPhone: string;
  operatingCity: string;
  estimatedFleetSize: number;
};

/**
 * The vendors/{uid} document a new partner signs up with (Firestore rules: vendorSelfCreateOk). It is created when
 * Business details are saved, as a draft. The rules want a vehicle list, so it starts with one blank vehicle that
 * the vehicle step fills in.
 */
export function buildVendorSignupRecord(uid: string, phone: string, business: SignupBusiness) {
  return {
    uid,
    role: 'vendor' as const,
    phone,
    // Starts as a draft: the partner uploads identity and vehicle documents in the wizard, then submits for review.
    status: 'INCOMPLETE' as VendorStatus,
    onboardingStep: 1,
    business: { ...business, address: EMPTY_ADDRESS, operatingAreas: [] as string[] },
    documents: null,
    fleet: buildFleetDetails([emptyVehicle()]),
    fleetSize: 1,
    totalFleetSize: 1,
    payoutSummary: null,
    companyName: business.businessName,
    name: business.businessName,
    contactPerson: business.vendorName,
    owner: business.vendorName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

/** Thrown when this mobile number already belongs to another kind of NESAM account (one number = one role). */
export class RoleConflictError extends Error {
  constructor(public readonly role: 'customer' | 'driver', message: string) {
    super(message);
    this.name = 'RoleConflictError';
  }
}

async function existingRole(uid: string): Promise<'customer' | 'driver' | null> {
  const [c, d] = await Promise.all([
    getDoc(doc(db, 'customers', uid)).catch(() => null),
    getDoc(doc(db, 'drivers', uid)).catch(() => null),
  ]);
  if (d?.exists()) return 'driver';
  if (c?.exists()) return 'customer';
  return null;
}

const roleConflictMessage = (role: 'customer' | 'driver', phone: string) =>
  role === 'driver'
    ? `${phone} is already registered as a NESAM driver. A fleet partner account needs a different mobile number — log out and use your business number, or call the NESAM office to convert this account.`
    : `${phone} is already used for a NESAM customer account (booking app). A fleet partner account needs a different mobile number — log out and use your business number, or call the NESAM office.`;

/** The other kind of NESAM account this number already has, if any: sign-up cannot go on then. */
export async function signupRoleConflict(): Promise<'customer' | 'driver' | null> {
  return existingRole(requireUid());
}

export async function registerVendor(phone: string, business: SignupBusiness): Promise<void> {
  const uid = requireUid();
  const user = auth.currentUser!;
  await user.getIdToken(true);
  const verifiedPhone = user.phoneNumber;
  if (!verifiedPhone) throw Object.assign(new Error('Verify your mobile number again before creating your partner account.'), { code: 'failed-precondition' });
  // firestore.rules (vendorSelfCreateOk) refuses a vendor sign-up for a number that already has a customer or driver
  // account; say so up front instead of letting the write fail.
  const before = await existingRole(uid);
  if (before) throw new RoleConflictError(before, roleConflictMessage(before, phone));
  try {
    await withTimeout(setDoc(doc(db, VENDORS, uid), buildVendorSignupRecord(uid, verifiedPhone, business)));
  } catch (e) {
    if ((e as { code?: string })?.code === 'permission-denied') {
      const role = await existingRole(uid);
      if (role) throw new RoleConflictError(role, roleConflictMessage(role, phone));
      throw Object.assign(new Error('Account creation was blocked by the server security rules. Your application has not been submitted. Please contact NESAM support to check the vendor registration configuration.'), { code: 'failed-precondition' });
    }
    throw e;
  }
}

// ── Registration request → one-time invitation (legacy; kept for back-compat) ─

export type RegistrationState = 'requested' | 'invited' | 'registered';

/** Asks NESAM to open a vendor account for the signed-in, phone-verified user. */
export async function requestVendorRegistration(): Promise<RegistrationState> {
  const r = await callFunction<Record<string, never>, { status: RegistrationState }>('requestVendorRegistration', {});
  return r.status;
}

/** Uses a one-time invitation (link or code) to create this phone's vendor application. */
export async function redeemVendorInvitation(tokenOrLink: string): Promise<void> {
  await callFunction<{ token: string }, { ok: true }>('redeemVendorInvitation', { token: tokenOrLink.trim() });
}

/** The request this user already made, if any (read-only; written by the server). */
export async function getRegistrationRequest(): Promise<{ status: string } | null> {
  const uid = requireUid();
  try {
    const snap = await getDoc(doc(db, 'vendor_requests', uid));
    return snap.exists() ? { status: String(snap.data().status ?? 'Requested') } : null;
  } catch {
    return null;
  }
}

/**
 * Final step. Always flips status to PENDING_APPROVAL — the admin must
 * explicitly approve from the admin panel (no more invite-based pre-approval).
 */
export async function submitForReview(record: VendorRecord): Promise<void> {
  const uid = requireUid();
  const missing = missingSections(record);
  if (missing.length) throw new Error('Please complete every section before submitting.');
  if (!EDITABLE_STATUSES.includes(record.status)) {
    throw new Error('This application has already been submitted.');
  }
  await withTimeout(
    updateDoc(doc(db, VENDORS, uid), {
      status: 'PENDING_APPROVAL' as VendorStatus,
      // firestore.rules (vendorSubmitOk) wants a map here; it stays empty until the bank account is added.
      ...(record.payoutSummary ? {} : { payoutSummary: { accountHolderName: '', bankLast4: '', ifsc: '', upiId: '' } }),
      onboardingStep: 4,
      submittedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
}

/** Approved vendors may update contact details only — never legal names or bank info. */
/** Saves the vendor's own profile photo on the business record (an approved vendor may change `business`; the names stay fixed). */
export async function updateVendorProfilePhoto(business: BusinessInfo, profilePhotoUrl: string): Promise<void> {
  const uid = requireUid();
  await withTimeout(
    updateDoc(doc(db, VENDORS, uid), {
      business: { ...business, profilePhotoUrl },
      updatedAt: serverTimestamp(),
    }),
  );
}

export async function updateApprovedContactInfo(
  business: BusinessInfo,
  changes: Pick<BusinessInfo, 'email' | 'altPhone' | 'address'>,
): Promise<void> {
  const uid = requireUid();
  const next: BusinessInfo = { ...business, ...changes };
  await withTimeout(
    updateDoc(doc(db, VENDORS, uid), {
      business: next,
      email: next.email,
      city: next.address.city,
      updatedAt: serverTimestamp(),
    }),
  );
}
