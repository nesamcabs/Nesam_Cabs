// The papers the office attaches while adding a driver. They are saved where the driver app saves its own, so the
// Verification page shows them: the selfie and licence on the driver, Aadhaar and PAN in driver_private.
import { doc, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { db, storage } from "./firebase";

export const DRIVER_FILES = {
  selfie: { label: "Selfie", field: "photoUrl" },
  licence: { label: "Licence front", field: "licenseInfo.frontPhotoUrl" },
  licenceBack: { label: "Licence back", field: "licenseInfo.backPhotoUrl" },
  aadhaar: { label: "Aadhaar front", identity: "aadhaarFrontUrl" },
  aadhaarBack: { label: "Aadhaar back", identity: "aadhaarBackUrl" },
  pan: { label: "PAN card", identity: "panPhotoUrl" },
} as const;
export type DriverFileKey = keyof typeof DRIVER_FILES;

/** Called after the Driver ID exists. Returns what could not be saved, so the office knows what to add again. */
export async function saveDriverPapers(
  driverId: string,
  files: Partial<Record<DriverFileKey, File>>,
  numbers: { aadhaarNumber: string; panNumber: string },
): Promise<string[]> {
  const failed: string[] = [];
  const record: Record<string, string> = {};
  const identity: Record<string, string> = Object.fromEntries(Object.entries(numbers).filter(([, v]) => v));
  const onRecord: string[] = [];
  const onPrivate: string[] = identity.aadhaarNumber || identity.panNumber ? ["Aadhaar / PAN numbers"] : [];

  for (const key of Object.keys(DRIVER_FILES) as DriverFileKey[]) {
    const file = files[key];
    if (!file) continue;
    const slot = DRIVER_FILES[key];
    try {
      const ext = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
      const target = ref(storage, `drivers/${driverId}/kyc/office-${key}-${Date.now()}.${ext}`);
      await uploadBytes(target, file, { contentType: file.type });
      const url = await getDownloadURL(target);
      if ("field" in slot) { record[slot.field] = url; onRecord.push(slot.label); }
      else { identity[slot.identity] = url; onPrivate.push(slot.label); }
    } catch {
      failed.push(slot.label);
    }
  }
  if (onRecord.length) {
    await updateDoc(doc(db, "drivers", driverId), { ...record, updatedAt: serverTimestamp() }).catch(() => { failed.push(...onRecord); });
  }
  if (onPrivate.length) {
    await setDoc(doc(db, "driver_private", driverId), { identity, updatedAt: serverTimestamp() }, { merge: true }).catch(() => { failed.push(...onPrivate); });
  }
  return failed;
}
