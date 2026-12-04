/**
 * What the office changes on a driver or vendor record for the partner: contact and licence details, a document uploaded for
 * them, and taking a driver offline. Every change adds a history line. Selfies, identity numbers and bank details are left out:
 * the first two are the partner's own proof, and bank changes go through Partner Requests.
 */
import { isVehicleYear, vehicleYearMessage } from "./vehicleYear";
import { formatName } from "./names";
import { arrayUnion, collection, doc, getDocs, query, serverTimestamp, Timestamp, updateDoc, where } from "firebase/firestore";
import { getDownloadURL, ref as storageRef, uploadBytes } from "firebase/storage";
import { auth, db, storage } from "../services/firebase";
import { plateHolder, type PartnerKind, type Raw } from "./partners";
import { ActionError, callFunction } from "../services/callables";
import { FUEL_TYPES, formatRegNumber, regKey, validateRegNumber } from "../services/vehicleService";

export type DriverKind = Extract<PartnerKind, "driver" | "vendor-driver">;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const bag = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const who = () => auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff";
const history = (action: string, reason: string) => arrayUnion({ action, reason, byName: who(), at: Timestamp.now() });

export class PartnerDetailError extends Error {}

export interface Field { key: string; label: string; value: string; type?: "text" | "date" | "number" | "select"; options?: readonly string[]; /** Verification evidence: needs the document-approval right. */ evidence?: boolean }

export function detailFields(kind: PartnerKind, r: Raw): Field[] {
  if (kind === "vendor") {
    const b = bag(r.business);
    return [
      { key: "contactPerson", label: "Contact person", value: str(r.contactPerson) || str(r.owner) || str(b.vendorName) },
      { key: "business.altPhone", label: "Alternate mobile", value: str(b.altPhone) },
      { key: "business.operatingCity", label: "Operating city", value: str(b.operatingCity) },
    ];
  }
  const li = bag(r.licenseInfo);
  return [
    { key: "name", label: "Name, as printed on the licence", value: str(r.name), evidence: true },
    { key: "licenseNumber", label: "Driving licence number", value: str(r.licenseNumber) || str(li.number), evidence: true },
    { key: "licenseExpiry", label: "Licence valid until", value: str(r.licenseExpiry) || str(li.expiryDate), type: "date", evidence: true },
    { key: "address", label: "Address", value: str(r.address) },
    { key: "city", label: "City", value: str(r.city) },
    { key: "pincode", label: "PIN code", value: str(r.pincode) },
    { key: "emergencyContactName", label: "Emergency contact name", value: str(r.emergencyContactName) },
    { key: "emergencyContact", label: "Emergency contact mobile", value: str(r.emergencyContact) },
    // An owner driver's own cab, as typed on the application.
    ...(kind === "driver" && str(bag(r.vehicleInfo).vehicleNumber) ? cabFields(bag(r.vehicleInfo)) : []),
  ];
}

const licenceKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

function cabFields(vi: Record<string, unknown>): Field[] {
  const field = (key: string, label: string, extra: Partial<Field> = {}): Field => ({ key: `vehicleInfo.${key}`, label, value: String(vi[key] ?? ""), evidence: true, ...extra });
  return [
    field("vehicleNumber", "Cab number"), field("make", "Cab make"), field("model", "Cab model"), field("year", "Cab year"),
    field("fuelType", "Cab fuel type", { type: "select", options: FUEL_TYPES }), field("capacity", "Cab seats", { type: "number" }),
  ];
}

/** Saves only the fields that were changed. */
export async function savePartnerDetails(kind: PartnerKind, r: Raw, changes: Record<string, string>, reason: string) {
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(changes)) patch[key] = ["name", "contactPerson", "emergencyContactName"].includes(key) ? formatName(value) : value.trim();
  // The licence and cab numbers are written by the server only, which refuses one that belongs to somebody else.
  const numbers: { licence?: string; cab?: string } = {};
  if (!Object.keys(patch).length) throw new PartnerDetailError("Nothing was changed.");
  if ("pincode" in patch && patch.pincode && !/^\d{6}$/.test(String(patch.pincode))) throw new PartnerDetailError("Enter a 6-digit PIN code.");
  if ("licenseNumber" in patch) {
    const next = String(patch.licenseNumber).toUpperCase();
    if (licenceKey(next).length < 8) throw new PartnerDetailError("Enter the full driving licence number.");
    const same = await getDocs(query(collection(db, "drivers"), where("licenseNumber", "==", next)));
    if (same.docs.some((d) => d.id !== r.id)) throw new PartnerDetailError("Another driver record already has this licence number.");
    numbers.licence = next;
    delete patch.licenseNumber;
  }
  if ("licenseExpiry" in patch) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(patch.licenseExpiry))) throw new PartnerDetailError("Choose the licence expiry date.");
    patch["licenseInfo.expiryDate"] = patch.licenseExpiry;
  }
  if ("contactPerson" in patch) {
    if (String(patch.contactPerson).length < 2) throw new PartnerDetailError("Enter the contact person's name.");
    patch.owner = patch.contactPerson;
  }
  if ("name" in patch && String(patch.name).length < 3) throw new PartnerDetailError("Enter the driver's full name.");
  // An owner driver's own cab follows the same year rule as every other vehicle; the year may be left empty.
  if (patch["vehicleInfo.year"] && !isVehicleYear(String(patch["vehicleInfo.year"]))) throw new PartnerDetailError(vehicleYearMessage());
  if ("vehicleInfo.capacity" in patch) {
    const seats = Number(patch["vehicleInfo.capacity"]);
    if (!Number.isInteger(seats) || seats < 1 || seats > 60) throw new PartnerDetailError("Seats must be a whole number from 1 to 60.");
    patch["vehicleInfo.capacity"] = seats;
  }
  if ("vehicleInfo.vehicleNumber" in patch) {
    const typed = String(patch["vehicleInfo.vehicleNumber"]);
    const invalid = validateRegNumber(typed);
    if (invalid) throw new PartnerDetailError(invalid);
    const plate = regKey(typed);
    const vehicles = await getDocs(collection(db, "vehicles"));
    const taken = plateHolder(r.id, plate, vehicles.docs.map((d) => ({ ...d.data(), id: d.id })));
    if (taken) throw new PartnerDetailError(`${formatRegNumber(typed)} is already registered to another partner: ${taken.holder}.`);
    numbers.cab = plate;
    delete patch["vehicleInfo.vehicleNumber"];
  }
  const changed = Object.keys(changes).join(", ");
  // Numbers first: they are the changes that can be refused.
  try {
    if (numbers.licence) await callFunction("changeDriverLicence", { driverId: r.id, licenseNumber: numbers.licence, mode: "correction", reason: reason.trim() });
    if (numbers.cab) await callFunction("changeDriverCab", { driverId: r.id, vehicleNumber: numbers.cab, reason: reason.trim() });
  } catch (e) {
    if (e instanceof ActionError) throw new PartnerDetailError(e.message);
    throw e;
  }
  await updateDoc(doc(db, kind === "vendor" ? "vendors" : "drivers", r.id), {
    ...patch, statusHistory: history(`Details edited by office: ${changed}`, reason.trim()), updatedAt: serverTimestamp(),
  });
}

export interface DocSlot {
  id: string;
  label: string;
  /** Firestore field the file is saved to. */
  field: string;
  /** vendor: a list of stored files; driver: one download URL. */
  list: boolean;
  folder: "kyc" | "vehicle" | "vendor";
  has: boolean;
}

export function documentSlots(kind: PartnerKind, r: Raw): DocSlot[] {
  if (kind === "vendor") {
    const d = bag(r.documents);
    const count = (v: unknown) => (Array.isArray(bag(v).files) ? (bag(v).files as unknown[]).length : 0);
    return [
      { id: "id", label: "Owner ID", field: "documents.identityProof.files", list: true, folder: "vendor", has: count(d.identityProof) > 0 },
      { id: "business", label: "Business proof", field: "documents.businessRegistration.files", list: true, folder: "vendor", has: count(d.businessRegistration) > 0 },
    ];
  }
  const li = bag(r.licenseInfo);
  const vi = bag(r.vehicleInfo);
  const url = (id: string, label: string, parent: string, key: string, folder: DocSlot["folder"], source: Record<string, unknown>): DocSlot =>
    ({ id, label, field: `${parent}.${key}`, list: false, folder, has: !!str(source[key]) });
  return [
    url("dl-front", "Licence front", "licenseInfo", "frontPhotoUrl", "kyc", li),
    url("dl-back", "Licence back", "licenseInfo", "backPhotoUrl", "kyc", li),
    // The selfie is kept on the driver record itself, where the Driver app and Verification read it.
    { id: "selfie", label: "Driver selfie", field: "photoUrl", list: false, folder: "kyc", has: !!str(r.photoUrl) },
    // An owner driver's own cab papers kept on the application.
    ...(kind === "driver" && str(vi.vehicleNumber) ? [
      url("rc", "Cab RC", "vehicleInfo", "rcDocUrl", "vehicle", vi),
      url("rc-back", "Cab RC back", "vehicleInfo", "rcBackDocUrl", "vehicle", vi),
      url("insurance", "Cab insurance", "vehicleInfo", "insuranceDocUrl", "vehicle", vi),
      url("fitness", "Cab fitness (FC)", "vehicleInfo", "fitnessDocUrl", "vehicle", vi),
      url("permit", "Cab permit", "vehicleInfo", "statePermitDocUrl", "vehicle", vi),
      url("front", "Cab front photo", "vehicleInfo", "frontPhotoUrl", "vehicle", vi),
      url("rear", "Cab back photo", "vehicleInfo", "rearPhotoUrl", "vehicle", vi),
    ] : []),
  ];
}

/** Uploads a document the partner gave the office. The old file stays in storage; the record points to the new one. */
export async function uploadPartnerDocument(r: Raw, slot: DocSlot, file: File, reason: string) {
  const image = file.type.startsWith("image/");
  if (slot.id === "selfie" && !image) throw new PartnerDetailError("The selfie must be a photo.");
  if (!image && file.type !== "application/pdf") throw new PartnerDetailError("Choose a photo or a PDF.");
  if (!file.size || file.size >= 10 * 1024 * 1024) throw new PartnerDetailError("The file must be smaller than 10 MB.");
  const ext = (file.name.split(".").pop() || (image ? "jpg" : "pdf")).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5);
  const name = `office-${slot.id}-${Date.now()}.${ext}`;
  const path = slot.folder === "vendor" ? `vendors/${r.id}/documents/${name}` : `drivers/${r.id}/${slot.folder}/${name}`;
  const target = storageRef(storage, path);
  await uploadBytes(target, file, { contentType: file.type });
  const value = slot.list
    ? arrayUnion({ path, name: file.name.slice(0, 120), contentType: file.type, size: file.size, uploadedAt: Date.now() })
    : await getDownloadURL(target);
  await updateDoc(doc(db, slot.folder === "vendor" ? "vendors" : "drivers", r.id), {
    [slot.field]: value, statusHistory: history(`Document uploaded by office: ${slot.label}`, reason.trim()), updatedAt: serverTimestamp(),
  });
}

/** Takes a driver offline without suspending them. They can go online again from their app. */
export async function setDriverOffline(r: Raw, reason: string) {
  await updateDoc(doc(db, "drivers", r.id), {
    presenceStatus: "Offline", statusHistory: history("Taken offline by office", reason.trim()), updatedAt: serverTimestamp(),
  });
}
