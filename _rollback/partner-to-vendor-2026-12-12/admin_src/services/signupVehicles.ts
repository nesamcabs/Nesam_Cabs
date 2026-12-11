// The vehicles a partner gave while signing up live on vendors/{id}.fleet.vehicles. The partner app, duties and the
// office's vehicle pages all read the `vehicles` collection, so each one is registered there once the partner is
// approved. It is added as Pending: sign-up does not ask for the category or seats, so the office reviews it in
// Vehicle verification like any other vehicle.
import { collection, doc, getDocs, query, where } from "firebase/firestore";
import { db } from "./firebase";
import { callFunction } from "./callables";
import { resolveStorageUrl } from "./vendorReviewService";
import { normalizeVehicleNumber } from "../ocr/ids";

interface SignupFile {
  path: string;
  name: string;
}

export interface SignupVehicle {
  registrationNumber: string;
  category: string;
  make: string;
  model: string;
  fuelType: string;
  passengerSeats: number;
  year: string;
  insuranceUpto: string;
  fitnessUpto: string;
  permitUpto: string;
  rcFiles: SignupFile[];
  insuranceFiles: SignupFile[];
  fitnessFiles: SignupFile[];
  permitFiles: SignupFile[];
  frontPhotoFiles: SignupFile[];
  backPhotoFiles?: SignupFile[];
}

/** "TN19BB1249" → "TN 19 BB 1249", as the office and partner forms store it. */
function spaced(plate: string): string {
  const n = plate.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const m = /^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/.exec(n);
  return m ? m.slice(1).filter(Boolean).join(" ") : n;
}

/** The sign-up vehicles that have no record under this partner yet. */
export async function missingSignupVehicles(vendorId: string, all: SignupVehicle[]): Promise<SignupVehicle[]> {
  // A sign-up starts with one blank vehicle (the rules want a list); a partner who was not asked for a vehicle keeps it blank.
  const list = all.filter((v) => (v.registrationNumber ?? "").trim());
  if (!list.length) return [];
  const snap = await getDocs(query(collection(db, "vehicles"), where("vendorId", "==", vendorId)));
  const have = new Set(snap.docs.map((d) => normalizeVehicleNumber(d.data().vehicleNumber || d.data().number)));
  return list.filter((v) => !have.has(normalizeVehicleNumber(v.registrationNumber)));
}

const urlOf = async (file?: SignupFile): Promise<string> => (file ? resolveStorageUrl(file.path) : "");

/** Front and back of the RC are told apart by their file names; older uploads count in order. */
function rcSides(files: SignupFile[]): [SignupFile | undefined, SignupFile | undefined] {
  const back = files.find((f) => /-back\./.test(f.name)) ?? files.filter((f) => !/-front\./.test(f.name))[1];
  return [files.find((f) => /-front\./.test(f.name)) ?? files.find((f) => f !== back), back];
}

async function register(vendorId: string, vendorName: string, v: SignupVehicle): Promise<void> {
  const [rcFront, rcBack] = rcSides(v.rcFiles ?? []);
  const [rcDocUrl, rcBackDocUrl, insuranceDocUrl, fitnessDocUrl, statePermitDocUrl, photoUrl, backPhotoUrl] = await Promise.all(
    [rcFront, rcBack, v.insuranceFiles?.[0], v.fitnessFiles?.[0], v.permitFiles?.[0], v.frontPhotoFiles?.[0], v.backPhotoFiles?.[0]].map(urlOf),
  );
  const number = spaced(v.registrationNumber);
  await callFunction("registerVehicle", {
    vehicleId: doc(collection(db, "vehicles")).id,
    entry: { reason: "Partner sign-up", remarks: "Added from the partner's application" },
    vehicle: {
      source: "vendor-signup", vehicleNumber: number, number, rcNumber: number.replace(/\s/g, ""),
      vendorId, vendorName, category: v.category || "", make: v.make || "", model: v.model || "", year: v.year || "", fuelType: v.fuelType || "",
      ...(v.passengerSeats > 0 ? { seatingCapacity: v.passengerSeats } : {}),
      status: "Active", docStatus: "Pending", approvalStatus: "Unapproved", accountStatus: "Active", rejectionReason: "",
      insuranceExpiry: v.insuranceUpto || "", fitnessExpiry: v.fitnessUpto || "", permitExpiry: v.permitUpto || "",
      rcDocUrl, rcBackDocUrl, insuranceDocUrl, fitnessDocUrl, statePermitDocUrl, photoUrl, backPhotoUrl,
    },
  });
}

/** Registers each missing sign-up vehicle. One that is refused (say, already registered elsewhere) is reported. */
export async function addSignupVehicles(vendorId: string, vendorName: string, list: SignupVehicle[]): Promise<{ added: string[]; failed: string[] }> {
  const added: string[] = [];
  const failed: string[] = [];
  for (const v of await missingSignupVehicles(vendorId, list)) {
    const plate = spaced(v.registrationNumber);
    try {
      await register(vendorId, vendorName, v);
      added.push(plate);
    } catch (err) {
      failed.push(`${plate}: ${(err as { message?: string })?.message || "not added"}`);
    }
  }
  return { added, failed };
}
