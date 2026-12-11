/**
 * Every document a partner uploaded, gathered for the Verification page. Pure: it only reads the stored records.
 * Drivers and vehicles keep download URLs; vendor onboarding keeps Storage paths (resolved when shown).
 */
import type { PartnerKind, Raw } from "./partners";

export interface VerifyDoc {
  /** Stable key within one record. */
  key: string;
  group: string;
  label: string;
  url?: string;
  path?: string;
  contentType?: string;
  expiry?: string;
  /** Approval is blocked while a required document is not on file. */
  required: boolean;
}

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => (v && typeof v === "object" && !Array.isArray(v) ? (v as Bag) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");

export const isUploaded = (d: VerifyDoc) => !!(d.url || d.path);

/** Papers that run out: the reviewer compares the entered date with the one printed on them. */
export const hasExpiry = (d: VerifyDoc) => !!d.expiry || ["dl-front", "dl-renewed", "insurance", "fitness", "permit", "puc"].includes(d.key.split(":")[1] ?? "");

const UNCLEAR = "Photo is not clear, cannot be read";
const PAPER = [UNCLEAR, "Full document is not visible", "Wrong document uploaded"];
const dated = (expired: string) => [...PAPER, expired, "Entered expiry date does not match the document", "Vehicle number does not match"];
const licence = [...PAPER, "Licence has expired", "Entered expiry date does not match the licence", "Licence number does not match", "Name does not match"];
const carPhoto = [UNCLEAR, "Full vehicle is not visible", "Photo of a different vehicle"];

const REJECT_REASONS: Record<string, string[]> = {
  selfie: ["Face is not clear", "Face is covered (cap, mask or glasses)", "Not a live selfie (photo of a photo)", "Does not match the licence photo"],
  "dl-front": licence,
  "dl-renewed": licence,
  "dl-back": [...PAPER, "Not the back of the same licence"],
  "aadhaar-front": [...PAPER, "Aadhaar number does not match", "Name does not match"],
  "aadhaar-back": [...PAPER, "Not the back of the same Aadhaar card"],
  pan: [...PAPER, "PAN number does not match", "Name does not match"],
  rc: [...PAPER, "Vehicle number does not match", "Vehicle details do not match the RC"],
  "rc-back": [...PAPER, "Not the back of the same RC"],
  insurance: dated("Insurance has expired"),
  fitness: dated("Fitness (FC) has expired"),
  permit: dated("Permit has expired"),
  puc: dated("PUC has expired"),
  front: [...carPhoto, "Number plate is not visible"],
  back: [...carPhoto, "Number plate is not visible"],
  rear: [...carPhoto, "Number plate is not visible"],
  side: carPhoto,
  photo: [...carPhoto, "Number plate is not visible"],
  interior: [UNCLEAR, "Interior is not fully visible", "Photo of a different vehicle"],
  carrier: [UNCLEAR, "Roof carrier is not visible", "Photo of a different vehicle"],
  id: [...PAPER, "ID number does not match", "Name does not match the owner"],
  business: [...PAPER, "Business name or number does not match"],
};

/** The ready reasons for rejecting one document; the partner reads the chosen one. */
export function rejectReasons(d: VerifyDoc): string[] {
  const list = REJECT_REASONS[d.key.split(":")[1] ?? ""] ?? PAPER;
  return hasExpiry(d) && !d.expiry ? ["Expiry date is not entered", ...list] : list;
}

/** A document's name where its group is needed to tell it apart (a vendor's vehicles share the same labels). */
export const docName = (d: VerifyDoc) => (d.group === "Driver" || d.group === "Papers" ? d.label : `${d.label} (${d.group})`);

/** What the reviewer decided about one document, after seeing it. */
export type DocMark = "ok" | "bad";
/** A decision belongs to the file that was seen: a new upload in the same slot has to be checked again. */
export const markKey = (d: VerifyDoc) => `${d.key}|${d.url || d.path || ""}`;

/** One slot with a single URL. Optional slots that are empty are left out. */
function slot(out: VerifyDoc[], group: string, key: string, label: string, url: unknown, required: boolean, expiry?: unknown) {
  if (str(url) || required) out.push({ key: `${group}:${key}`, group, label, url: str(url) || undefined, required, expiry: str(expiry) || undefined });
}

/** One slot holding a list of vendor uploads ({ path, name, contentType }). */
function files(out: VerifyDoc[], group: string, key: string, label: string, list: unknown, required: boolean, expiry?: unknown) {
  const rows = Array.isArray(list) ? list.map(bag).filter((f) => str(f.path)) : [];
  if (!rows.length) {
    if (required) out.push({ key: `${group}:${key}`, group, label, required, expiry: str(expiry) || undefined });
    return;
  }
  rows.forEach((f, i) =>
    out.push({ key: `${group}:${key}:${str(f.path)}`, group, label: rows.length > 1 ? `${label} ${i + 1}` : label, path: str(f.path), contentType: str(f.contentType), required, expiry: str(expiry) || undefined }),
  );
}

function driverDocs(r: Raw, vendorDriver: boolean, privateData: Bag): VerifyDoc[] {
  const out: VerifyDoc[] = [];
  const li = bag(r.licenseInfo);
  const vi = bag(r.vehicleInfo);
  // Older applications kept identity on the driver record; current ones keep it in driver_private.
  const id = { ...bag(r.identity), ...bag(privateData.identity) };
  const ownCab = !vendorDriver && !!str(vi.vehicleNumber);

  slot(out, "Driver", "selfie", "Selfie", r.photoUrl, true);
  slot(out, "Driver", "dl-front", "Licence front", li.frontPhotoUrl, true, li.expiryDate || r.licenseExpiry);
  slot(out, "Driver", "dl-back", "Licence back", li.backPhotoUrl, true);
  slot(out, "Driver", "dl-renewed", "Renewed licence", li.renewedDocUrl, false, r.licenseExpiry);

  slot(out, "Identity", "aadhaar-front", "Aadhaar front", id.aadhaarFrontUrl, false);
  slot(out, "Identity", "aadhaar-back", "Aadhaar back", id.aadhaarBackUrl, false);
  slot(out, "Identity", "pan", "PAN card", id.panPhotoUrl, false);

  // An own bike needs no permit or FC; its back photo is needed instead (the same list as a vehicle record).
  const ownBike = isBikeCategory(vi.vehicleType || r.vehicleType);
  slot(out, "Vehicle", "rc", "RC", vi.rcDocUrl, ownCab);
  slot(out, "Vehicle", "rc-back", "RC back", vi.rcBackDocUrl, false);
  slot(out, "Vehicle", "insurance", "Insurance", vi.insuranceDocUrl, ownCab, vi.insuranceExpiry);
  slot(out, "Vehicle", "fitness", "Fitness (FC)", vi.fitnessDocUrl, ownCab && !ownBike, vi.fitnessExpiry);
  slot(out, "Vehicle", "permit", "Permit", vi.statePermitDocUrl, ownCab && !ownBike, vi.permitExpiry);
  slot(out, "Vehicle", "front", "Front (plate)", vi.frontPhotoUrl, ownCab);
  slot(out, "Vehicle", "rear", "Rear", vi.rearPhotoUrl, ownCab && ownBike);
  slot(out, "Vehicle", "side", "Side", vi.sidePhotoUrl, false);
  slot(out, "Vehicle", "interior", "Interior", vi.interiorPhotoUrl, false);
  return out;
}

/** A two-wheeler, by its category name, as the duty functions read it (localOnlyClassOf). */
export const isBikeCategory = (category: unknown) => /(^|[^a-z])(bike|scooter|scooty|motor ?cycle|two[- ]?wheeler)s?([^a-z]|$)/i.test(str(category));

function vehicleDocs(r: Raw): VerifyDoc[] {
  const out: VerifyDoc[] = [];
  // A bike needs RC, insurance and its front and back photos. A permit or FC is shown only if one was uploaded.
  const bike = isBikeCategory(r.category);
  slot(out, "Papers", "rc", "RC", r.rcDocUrl, true);
  // Not required here: vehicles added before the back was asked for have none.
  slot(out, "Papers", "rc-back", "RC back", r.rcBackDocUrl, false);
  slot(out, "Papers", "insurance", "Insurance", r.insuranceDocUrl, true, r.insuranceExpiry);
  slot(out, "Papers", "permit", "Permit", r.statePermitDocUrl, !bike, r.permitExpiry);
  slot(out, "Papers", "fitness", "Fitness (FC)", r.fitnessDocUrl, !bike, r.fitnessExpiry);
  slot(out, "Papers", "puc", "PUC", r.pucDocUrl, false, r.pucExpiry);
  slot(out, "Photos", "photo", bike ? "Front photo" : "Vehicle photo", r.photoUrl, bike);
  slot(out, "Photos", "back", "Back photo", r.backPhotoUrl, bike);
  slot(out, "Photos", "carrier", "Roof carrier", r.roofCarrierPhotoUrl, false);
  return out;
}

/** The same documents firestore.rules and the duty functions require (vendorDocsComplete). */
function vendorDocs(r: Raw): VerifyDoc[] {
  const out: VerifyDoc[] = [];
  const d = bag(r.documents);
  const f = bag(r.fleet);
  files(out, "Owner & business", "id", "Owner ID", bag(d.identityProof).files, true);
  files(out, "Owner & business", "business", "Business proof", bag(d.businessRegistration).files, false);

  const vehicles = Array.isArray(f.vehicles) ? f.vehicles.map(bag).filter((v) => str(v.registrationNumber)) : [];
  // Signed up without a vehicle (the vehicle step was switched off): no vehicle papers are due.
  if (f.vehicleSkipped === true && !vehicles.length) return out;
  if (vehicles.length) {
    for (const v of vehicles) {
      const group = str(v.registrationNumber) || "Vehicle";
      // A bike needs its RC, insurance and front and back photos; it has no FC or permit.
      const bike = v.category === "Bike";
      files(out, group, "rc", "RC", v.rcFiles, true);
      files(out, group, "insurance", "Insurance", v.insuranceFiles, true, v.insuranceUpto);
      files(out, group, "fitness", "Fitness (FC)", v.fitnessFiles, !bike, v.fitnessUpto);
      files(out, group, "permit", "Permit", v.permitFiles, !bike, v.permitUpto);
      files(out, group, "front", bike ? "Bike front" : "Vehicle front", v.frontPhotoFiles, true);
      files(out, group, "back", "Bike back", v.backPhotoFiles, bike);
    }
  } else {
    files(out, "Fleet", "rc", "RC", f.rcFiles, true);
    files(out, "Fleet", "insurance", "Insurance", f.insuranceFiles, true);
    files(out, "Fleet", "fitness", "Fitness (FC)", f.fcFiles, true);
    files(out, "Fleet", "permit", "Permit", f.permitFiles, true);
    files(out, "Fleet", "front", "Vehicle photo", f.vehiclePhotos, true);
  }
  return out;
}

export function partnerDocuments(kind: PartnerKind, r: Raw, privateData: Bag = {}): VerifyDoc[] {
  if (kind === "vendor") return vendorDocs(r);
  if (kind === "vehicle") return vehicleDocs(r);
  return driverDocs(r, kind === "vendor-driver", privateData);
}

/** The paper a file belongs to. A vendor's key ends with the file's path, which changes on every upload. */
export const slotOf = (d: VerifyDoc) => d.key.split(":").slice(0, 2).join(":");

export interface ReviewMemory {
  /** Earlier decisions that still stand, by markKey. */
  marks: Record<string, DocMark>;
  reasons: Record<string, string>;
  /** Uploaded again (or its date changed) since it was decided, by markKey: why it was rejected then, "" if it was approved. */
  again: Record<string, string>;
}

/**
 * What the office already decided, read from the review history. A decision stands while the same file with the same expiry
 * date is on record, so a later review only has to look at what was uploaded again.
 */
export function reviewMemory(history: unknown, docs: VerifyDoc[]): ReviewMemory {
  const byFile = new Map<string, Bag>();
  const bySlot = new Map<string, Bag>();
  for (const entry of Array.isArray(history) ? history.map(bag) : []) {
    for (const v of Array.isArray(entry.documents) ? entry.documents.map(bag) : []) {
      if (str(v.url)) byFile.set(str(v.url), v);
      if (str(v.slot)) bySlot.set(str(v.slot), v);
    }
  }
  const out: ReviewMemory = { marks: {}, reasons: {}, again: {} };
  for (const d of docs.filter(isUploaded)) {
    const id = markKey(d);
    const same = byFile.get(d.url || d.path || "");
    if (same && str(same.expiry) === (d.expiry ?? "")) {
      out.marks[id] = same.ok === true ? "ok" : "bad";
      if (same.ok !== true) out.reasons[id] = str(same.why);
      continue;
    }
    const before = bySlot.get(slotOf(d)) ?? same;
    if (before) out.again[id] = before.ok === true ? "" : str(before.why);
  }
  return out;
}

export interface Readiness {
  uploaded: number;
  checked: number;
  /** Why "Approve" is not available yet; empty when it is. */
  blocker: string;
}

/** Approval needs every required document on file and every uploaded one approved by the reviewer, one by one. */
export function readiness(docs: VerifyDoc[], approved: ReadonlySet<string>, missingDetails: string[] = [], notCorrect: ReadonlySet<string> = new Set()): Readiness {
  const uploaded = docs.filter(isUploaded);
  const checked = uploaded.filter((d) => approved.has(d.key)).length;
  const wrong = uploaded.filter((d) => notCorrect.has(d.key)).map((d) => d.label);
  const missing = [...missingDetails, ...docs.filter((d) => d.required && !isUploaded(d)).map((d) => (d.group === "Driver" || d.group === "Papers" ? d.label : `${d.label} (${d.group})`))];
  const blocker = missing.length
    ? `Not uploaded: ${missing.slice(0, 4).join(", ")}${missing.length > 4 ? ` and ${missing.length - 4} more` : ""}.`
    : !uploaded.length
      ? "No documents uploaded yet."
      : wrong.length
        ? `Rejected: ${wrong.join(", ")}. Reject the application or request changes.`
        : checked < uploaded.length
          ? `Check and approve every document — ${uploaded.length - checked} left.`
          : "";
  return { uploaded: uploaded.length, checked, blocker };
}
