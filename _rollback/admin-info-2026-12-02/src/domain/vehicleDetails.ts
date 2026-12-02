/**
 * The office corrects what a vendor or driver typed wrongly on a vehicle (category, make, seats, fuel, dates…).
 * Only the changed fields are checked and saved, so an older record with other gaps can still be fixed.
 * The registration number goes through correctVehicleNumber, which also checks for a duplicate and updates the paired driver.
 */
import { isVehicleYear, vehicleYearMessage } from "./vehicleYear";
import { arrayUnion, deleteField, doc, serverTimestamp, Timestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "../services/firebase";
import { FUEL_TYPES, VehicleActionError, activeTripFor, mapVehicle, regKey } from "../services/vehicleService";
import type { Booking, Vehicle, VehicleCategory } from "../types";
import { correctVehicleNumber, type Raw } from "./partners";

export interface VehicleForm {
  vehicleNumber: string;
  categoryId: string;
  category: string;
  make: string;
  model: string;
  year: string;
  seatingCapacity: string;
  fuelType: string;
  rcNumber: string;
  insuranceExpiry: string;
  permitExpiry: string;
  fitnessExpiry: string;
}

const LABEL: Record<keyof VehicleForm, string> = {
  vehicleNumber: "vehicle number", categoryId: "category", category: "category", make: "make", model: "model", year: "year", seatingCapacity: "seats",
  fuelType: "fuel type", rcNumber: "RC number", insuranceExpiry: "insurance date", permitExpiry: "permit date", fitnessExpiry: "fitness date",
};

export function vehicleFormOf(r: Raw): VehicleForm {
  const v = mapVehicle(r as unknown as Vehicle);
  return {
    vehicleNumber: v.vehicleNumber, categoryId: v.categoryId, category: v.category, make: v.make, model: v.model, year: v.year,
    seatingCapacity: v.seatingCapacity ? String(v.seatingCapacity) : "", fuelType: v.fuelType, rcNumber: v.rcNumber,
    insuranceExpiry: v.insuranceExpiry, permitExpiry: v.permitExpiry, fitnessExpiry: v.fitnessExpiry,
  };
}

export async function saveVehicleDetails(params: {
  raw: Raw;
  form: VehicleForm;
  reason: string;
  categories: readonly VehicleCategory[];
  drivers: readonly { id: string; assignedVehicleId?: string }[];
  bookings: Booking[];
}): Promise<void> {
  const { raw, form, reason, categories, drivers, bookings } = params;
  const before = vehicleFormOf(raw);
  const changed = (Object.keys(form) as (keyof VehicleForm)[]).filter((k) => form[k].trim() !== before[k].trim());
  if (!changed.length) throw new VehicleActionError("Nothing was changed.");
  const has = (k: keyof VehicleForm) => changed.includes(k);

  for (const k of ["make", "model"] as const) if (has(k) && !form[k].trim()) throw new VehicleActionError(`Enter the ${LABEL[k]}.`);
  if (has("year") && !isVehicleYear(form.year)) throw new VehicleActionError(vehicleYearMessage());
  const seats = Number(form.seatingCapacity);
  if (has("seatingCapacity") && !(Number.isInteger(seats) && seats >= 1 && seats <= 60)) throw new VehicleActionError("Seats must be a whole number from 1 to 60.");
  if (has("fuelType") && !(FUEL_TYPES as readonly string[]).includes(form.fuelType)) throw new VehicleActionError("Choose a fuel type.");

  // Category and seats decide which duties the vehicle may take, so they stay as they are while it is on one.
  if (has("categoryId") || has("category") || has("seatingCapacity")) {
    const trip = activeTripFor(mapVehicle(raw as unknown as Vehicle), bookings);
    if (trip) throw new VehicleActionError(`This vehicle is on duty ${trip.bookingId || trip.id}. Change the category or seats after it ends.`);
  }

  const patch: Record<string, unknown> = {};
  if (has("categoryId") || has("category")) {
    const cat = categories.find((c) => c.id === form.categoryId);
    if (!cat) throw new VehicleActionError("Choose a vehicle category.");
    patch.categoryId = cat.id;
    patch.category = cat.name;
  }
  for (const k of ["make", "model", "year", "insuranceExpiry", "permitExpiry", "fitnessExpiry"] as const) if (has(k)) patch[k] = form[k].trim();
  if (has("rcNumber")) patch.rcNumber = form.rcNumber.trim().toUpperCase();
  // Older records kept these under other names; the old name goes so every screen reads the corrected value.
  if (has("seatingCapacity")) { patch.seatingCapacity = seats; patch.seats = deleteField(); }
  if (has("fuelType")) { patch.fuelType = form.fuelType; patch.fuel = deleteField(); }

  const numberChanged = regKey(form.vehicleNumber) !== regKey(before.vehicleNumber);
  // The number first: it is the change that can be refused (invalid, or already on another record).
  if (numberChanged) await correctVehicleNumber(raw, form.vehicleNumber, reason, drivers, bookings);
  if (!Object.keys(patch).length) return;
  const names = Array.from(new Set(changed.filter((k) => k !== "vehicleNumber").map((k) => LABEL[k])));
  await updateDoc(doc(db, "vehicles", raw.id), {
    ...patch,
    statusHistory: arrayUnion({ action: `Details corrected by office: ${names.join(", ")}`, reason, byName: auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff", at: Timestamp.now() }),
    updatedAt: serverTimestamp(),
  });
}
