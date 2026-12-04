import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentReference,
} from "firebase/firestore";
import { db } from "./firebase";
import { COLLECTIONS, describeDataError } from "./adminFirestoreService";
import type { VehicleCategory } from "../types";

export class CategoryActionError extends Error {}

export type BrandImageKey = "nesam" | "people_taxi" | "onewaycarrentals";
export const BRAND_IMAGE_BRANDS: { id: BrandImageKey; name: string }[] = [
  { id: "nesam", name: "Nesam Cabs" },
  { id: "people_taxi", name: "People Taxi" },
  { id: "onewaycarrentals", name: "One Way Car Rentals" },
];

export const ALL_BRAND_KEYS: BrandImageKey[] = BRAND_IMAGE_BRANDS.map((b) => b.id);

/** Brands whose site offers a category (older records without the list are offered everywhere). */
export const brandsOfCategory = (cat: Pick<VehicleCategory, "brands">): BrandImageKey[] =>
  Array.isArray(cat.brands) ? cat.brands.filter((b) => ALL_BRAND_KEYS.includes(b)) : ALL_BRAND_KEYS;

export const categoryOffersBrand = (cat: Pick<VehicleCategory, "brands">, brand: BrandImageKey) =>
  brandsOfCategory(cat).includes(brand);

/** What a brand's customers get: hidden everywhere when the category itself is Inactive, otherwise this brand's own switch. */
export const categoryStatusForBrand = (cat: Pick<VehicleCategory, "status" | "brandStatus">, brand: BrandImageKey): "Active" | "Inactive" =>
  cat.status === "Inactive" || cat.brandStatus?.[brand] === "Inactive" ? "Inactive" : "Active";

/** The car picture a brand shows: its own image, else the shared one. */
export const carImageForBrand = (cat: Pick<VehicleCategory, "brandImages" | "imageUrl">, brand: BrandImageKey) =>
  cat.brandImages?.[brand] || cat.imageUrl || "";

/** A category carries no fares: every price is set in Service & Fare Settings. */
export type CategoryForm = Omit<VehicleCategory, "id" | "vehicleCount" | "createdAt" | "updatedAt" | "createdBy">;

export type CategoryField =
  | "name"
  | "code"
  | "imageUrl"
  | "iconUrl"
  | "seatingCapacity"
  | "recommendedPassengers"
  | "displayOrder";

/** "Innova Crysta" → "INNOVA_CRYSTA". */
export const deriveCategoryCode = (value: string) =>
  value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .slice(0, 30)
    .replace(/^_+|_+$/g, "");

export function validateCategory(
  form: CategoryForm,
  categories: VehicleCategory[],
  editingId: string | null,
): Partial<Record<CategoryField, string>> {
  const errors: Partial<Record<CategoryField, string>> = {};
  const name = form.name.trim();
  const code = deriveCategoryCode(form.code || form.name);
  if (name.length < 2 || name.length > 50) errors.name = "Name must be 2–50 characters.";
  else if (categories.some((c) => c.id !== editingId && (c.name || "").trim().toLowerCase() === name.toLowerCase())) {
    errors.name = `A category named "${name}" already exists.`;
  }
  if (!code) errors.code = "Code must contain letters or numbers.";
  else if (categories.some((c) => c.id !== editingId && deriveCategoryCode(c.code || c.name || "") === code)) {
    errors.code = `Code ${code} is already used by another category.`;
  }
  if (form.imageUrl && !/^https?:\/\/\S+$/i.test(form.imageUrl.trim())) {
    errors.imageUrl = "Enter a full image link starting with http:// or https://.";
  }
  if (form.iconUrl && !/^https?:\/\/\S+$/i.test(form.iconUrl.trim())) {
    errors.iconUrl = "Enter a valid icon image URL.";
  }
  if (!Number.isInteger(form.seatingCapacity) || form.seatingCapacity < 1 || form.seatingCapacity > 60) {
    errors.seatingCapacity = "Seating must be a whole number from 1 to 60.";
  }
  const rec = form.recommendedPassengers ?? 0;
  if (rec && (!Number.isInteger(rec) || rec < 1 || rec > form.seatingCapacity)) {
    errors.recommendedPassengers = "Recommended passengers must be between 1 and the seating capacity.";
  }
  if (!Number.isInteger(form.displayOrder ?? 1) || (form.displayOrder ?? 1) < 1) {
    errors.displayOrder = "Display order must be a whole number of 1 or more.";
  }
  return errors;
}

function payloadFrom(form: CategoryForm) {
  return {
    name: form.name.trim(),
    code: deriveCategoryCode(form.code || form.name),
    description: (form.description || "").trim(),
    imageUrl: (form.imageUrl || "").trim(),
    brandImages: Object.fromEntries(
      Object.entries(form.brandImages ?? {}).filter(([, url]) => typeof url === "string" && /^https?:\/\/\S+$/i.test(url.trim())),
    ) as NonNullable<VehicleCategory["brandImages"]>,
    brands: brandsOfCategory(form),
    brandStatus: Object.fromEntries(
      Object.entries(form.brandStatus ?? {}).filter(([brand, s]) => ALL_BRAND_KEYS.includes(brand as BrandImageKey) && s === "Inactive"),
    ) as NonNullable<VehicleCategory["brandStatus"]>,
    iconUrl: (form.iconUrl || "").trim(),
    icon: form.icon || "🚘",
    seatingCapacity: form.seatingCapacity,
    luggageCapacity: typeof form.luggageCapacity === "string" ? form.luggageCapacity.trim() : form.luggageCapacity ?? "",
    acSupported: form.acSupported ?? "Both",
    recommendedPassengers: form.recommendedPassengers || form.seatingCapacity,
    displayOrder: form.displayOrder || 1,
    cngEnabled: form.cngEnabled === true,
    status: form.status,
  };
}

// ── References ──────────────────────────────────────────────────────────────

export interface CategoryReferences {
  vehicles: number;
  fareRules: number;
  services: number;
  tourPackages: number;
  coupons: number;
}

const matchesCategory = (cat: VehicleCategory, value?: string) => {
  const v = (value || "").trim().toLowerCase();
  return !!v && (v === (cat.name || "").trim().toLowerCase() || v === (cat.code || "").toLowerCase() || v === cat.id.toLowerCase());
};

/** Vehicles belonging to a category (by id, or by name/code for older records). */
export function vehiclesInCategory<T extends { categoryId?: string; category?: string }>(cat: VehicleCategory, vehicles: T[]): T[] {
  return vehicles.filter((v) => (v.categoryId ? v.categoryId === cat.id : matchesCategory(cat, v.category)));
}

export async function findCategoryReferences(
  cat: VehicleCategory,
  vehicles: { categoryId?: string; category?: string }[],
): Promise<CategoryReferences> {
  const count = async (coll: string, field: string, op: "==" | "array-contains") =>
    (await getDocs(query(collection(db, coll), where(field, op, cat.id)))).size;
  try {
    const [fareRules, services, tourPackages, coupons] = await Promise.all([
      count(COLLECTIONS.FARE_RULES, "vehicleCategoryId", "=="),
      count(COLLECTIONS.SERVICES, "allowedVehicleCategoryIds", "array-contains"),
      count(COLLECTIONS.TOUR_PACKAGES, "allowedVehicleCategoryIds", "array-contains"),
      count(COLLECTIONS.COUPONS, "vehicleCategoryIds", "array-contains"),
    ]);
    return { vehicles: vehiclesInCategory(cat, vehicles).length, fareRules, services, tourPackages, coupons };
  } catch (err) {
    throw new CategoryActionError(describeDataError(err));
  }
}

export function describeReferences(r: CategoryReferences): string {
  const parts = [
    [r.vehicles, "vehicle"],
    [r.fareRules, "fare rule"],
    [r.services, "service"],
    [r.tourPackages, "tour package"],
    [r.coupons, "coupon"],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, label]) => `${n} ${label}${n === 1 ? "" : "s"}`);
  return parts.join(", ");
}

// ── Writes ──────────────────────────────────────────────────────────────────

async function commitInChunks(updates: { ref: DocumentReference; data: Record<string, unknown> }[]) {
  for (let i = 0; i < updates.length; i += 400) {
    const batch = writeBatch(db);
    for (const u of updates.slice(i, i + 400)) batch.update(u.ref, u.data);
    await batch.commit();
  }
}

/** Earlier names some linked records may still carry because updating them was refused, by category id (until the page reloads). */
const staleNames = new Map<string, string[]>();

type Update = { ref: DocumentReference; data: Record<string, unknown> };

/**
 * Keeps the denormalised category name in step on linked records. Each kind of record is updated on its own, so a kind this
 * account may not read or change does not stop the others. Returns how many were updated and which kinds were refused.
 */
async function propagateRename(cat: VehicleCategory, oldNames: string[], newName: string) {
  const stamp = serverTimestamp();
  const change = (ref: DocumentReference, data: Record<string, unknown>): Update => ({ ref, data: { ...data, updatedAt: stamp } });
  const linked = (coll: string, field: string) => getDocs(query(collection(db, coll), where(field, "array-contains", cat.id)));
  const isOld = (n: unknown) => oldNames.includes(n as string);
  const renameIn = (names: unknown) => (Array.isArray(names) ? names.map((n) => (isOld(n) ? newName : n)) : names);

  const kinds: [string, () => Promise<Update[]>][] = [
    ["vehicles", async () => {
      const coll = collection(db, COLLECTIONS.VEHICLES);
      const [byId, ...byName] = await Promise.all([
        getDocs(query(coll, where("categoryId", "==", cat.id))),
        ...oldNames.map((name) => getDocs(query(coll, where("category", "==", name)))),
      ]);
      // Older vehicles only carry the name; link them to the category id as well.
      const older = byName.flatMap((snap) => snap.docs).filter((d) => !d.data().categoryId);
      return [...byId.docs.map((d) => change(d.ref, { category: newName })), ...older.map((d) => change(d.ref, { category: newName, categoryId: cat.id }))];
    }],
    ["fare rules", async () => {
      const rules = await getDocs(query(collection(db, COLLECTIONS.FARE_RULES), where("vehicleCategoryId", "==", cat.id)));
      // A managed route fare is written only by its server function (the rules refuse anyone else); its screen reads the name by id.
      return rules.docs.filter((d) => d.data().managed !== true).map((d) => change(d.ref, { vehicleCategoryName: newName }));
    }],
    ["services", async () => (await linked(COLLECTIONS.SERVICES, "allowedVehicleCategoryIds")).docs
      .map((d) => change(d.ref, { allowedVehicleCategoryNames: renameIn(d.data().allowedVehicleCategoryNames) ?? [] }))],
    ["tour packages", async () => (await linked(COLLECTIONS.TOUR_PACKAGES, "allowedVehicleCategoryIds")).docs
      .map((d) => change(d.ref, { allowedVehicleCategoryNames: renameIn(d.data().allowedVehicleCategoryNames) ?? [] }))],
    ["coupons", async () => (await linked(COLLECTIONS.COUPONS, "vehicleCategoryIds")).docs
      .filter((d) => Array.isArray(d.data().vehicleCategoryNames))
      .map((d) => change(d.ref, { vehicleCategoryNames: renameIn(d.data().vehicleCategoryNames) }))],
  ];

  let renamed = 0;
  let reason = "";
  const refused: string[] = [];
  for (const [kind, collect] of kinds) {
    try {
      const updates = await collect();
      await commitInChunks(updates);
      renamed += updates.length;
    } catch (err) {
      refused.push(kind);
      reason = describeDataError(err);
    }
  }
  return { renamed, refused, reason };
}

/**
 * Creates (auto id) or updates a category. Returns how many linked records had
 * their stored category name updated after a rename.
 */
export async function saveCategory(form: CategoryForm, existing: VehicleCategory | null): Promise<{ id: string; renamed: number }> {
  const data = payloadFrom(form);
  try {
    if (!existing) {
      const ref = doc(collection(db, COLLECTIONS.VEHICLE_CATEGORIES));
      await setDoc(ref, { ...data, id: ref.id, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      return { id: ref.id, renamed: 0 };
    }
    await updateDoc(doc(db, COLLECTIONS.VEHICLE_CATEGORIES, existing.id), { ...data, fare: deleteField(), updatedAt: serverTimestamp() });
  } catch (err) {
    throw new CategoryActionError(describeDataError(err));
  }
  // A refused rename is remembered, so saving again retries it although the category already has its new name.
  const oldNames = [...new Set([...(staleNames.get(existing.id) ?? []), existing.name.trim()])].filter((n) => n && n !== data.name);
  if (!oldNames.length) return { id: existing.id, renamed: 0 };
  const { renamed, refused, reason } = await propagateRename(existing, oldNames, data.name);
  if (refused.length) {
    staleNames.set(existing.id, oldNames);
    throw new CategoryActionError(
      `The category was saved, but linked ${refused.join(", ")} still show the old name (${reason}). Save again to retry.`,
    );
  }
  staleNames.delete(existing.id);
  return { id: existing.id, renamed };
}

/** Saves only a car image link of a category (used by the bulk image upload). */
export async function setCategoryImage(cat: VehicleCategory, imageUrl: string, brand?: BrandImageKey): Promise<void> {
  try {
    // One brand's own image, or (no brand) the shared image every brand falls back to.
    const field = brand ? { [`brandImages.${brand}`]: imageUrl } : { imageUrl };
    await updateDoc(doc(db, COLLECTIONS.VEHICLE_CATEGORIES, cat.id), { ...field, updatedAt: serverTimestamp() });
  } catch (err) {
    throw new CategoryActionError(describeDataError(err));
  }
}

/**
 * Moves a category just before or after another one and renumbers 1, 2, 3… The display order is one list shared by
 * every brand. Only the records whose number changes are written.
 */
export async function moveCategory(categories: VehicleCategory[], id: string, targetId: string, place: "before" | "after"): Promise<void> {
  const sorted = [...categories].sort((a, b) => (a.displayOrder || 99) - (b.displayOrder || 99));
  const moved = sorted.find((c) => c.id === id);
  const rest = sorted.filter((c) => c.id !== id);
  const target = rest.findIndex((c) => c.id === targetId);
  if (!moved || target < 0) return;
  rest.splice(place === "after" ? target + 1 : target, 0, moved);
  const batch = writeBatch(db);
  rest.forEach((c, i) => {
    if (c.displayOrder !== i + 1) batch.update(doc(db, COLLECTIONS.VEHICLE_CATEGORIES, c.id), { displayOrder: i + 1, updatedAt: serverTimestamp() });
  });
  try {
    await batch.commit();
  } catch (err) {
    throw new CategoryActionError(describeDataError(err));
  }
}

/** Offers a category on a brand's site, or stops offering it there. Other brands are untouched. */
export async function setCategoryBrand(cat: VehicleCategory, brand: BrandImageKey, offered: boolean): Promise<void> {
  const current = brandsOfCategory(cat);
  const brands = offered ? [...new Set([...current, brand])] : current.filter((b) => b !== brand);
  try {
    await updateDoc(doc(db, COLLECTIONS.VEHICLE_CATEGORIES, cat.id), { brands, updatedAt: serverTimestamp() });
  } catch (err) {
    throw new CategoryActionError(describeDataError(err));
  }
}

/**
 * Hides or shows a category on one brand's site only. A category that is Inactive everywhere is switched back on for this
 * brand alone: the other brands that offer it are kept hidden so they do not appear by surprise.
 */
export async function setCategoryBrandStatus(cat: VehicleCategory, brand: BrandImageKey, status: "Active" | "Inactive"): Promise<void> {
  const brandStatus: Record<string, "Inactive"> = {};
  for (const b of ALL_BRAND_KEYS) if (cat.brandStatus?.[b] === "Inactive") brandStatus[b] = "Inactive";
  const update: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (status === "Inactive") brandStatus[brand] = "Inactive";
  else {
    delete brandStatus[brand];
    if (cat.status === "Inactive") {
      update.status = "Active";
      for (const b of ALL_BRAND_KEYS) if (b !== brand) brandStatus[b] = "Inactive";
    }
  }
  update.brandStatus = brandStatus;
  try {
    await updateDoc(doc(db, COLLECTIONS.VEHICLE_CATEGORIES, cat.id), update);
  } catch (err) {
    throw new CategoryActionError(describeDataError(err));
  }
}

export async function setCategoryStatus(cat: VehicleCategory, status: "Active" | "Inactive"): Promise<void> {
  // Fares come from Service & Fare Settings → Fares (by rate class), so a category no longer needs its own per-km rate to be active.
  try {
    await updateDoc(doc(db, COLLECTIONS.VEHICLE_CATEGORIES, cat.id), { status, updatedAt: serverTimestamp() });
  } catch (err) {
    throw new CategoryActionError(describeDataError(err));
  }
}

/** Deletes a category nothing refers to; otherwise explains what uses it. */
export async function deleteCategory(
  cat: VehicleCategory,
  vehicles: { categoryId?: string; category?: string }[],
): Promise<void> {
  const refs = await findCategoryReferences(cat, vehicles);
  const used = describeReferences(refs);
  if (used) {
    throw new CategoryActionError(
      `"${cat.name}" is used by ${used}. Deactivate it instead, or move those records to another category first.`,
    );
  }
  try {
    await deleteDoc(doc(db, COLLECTIONS.VEHICLE_CATEGORIES, cat.id));
  } catch (err) {
    throw new CategoryActionError(describeDataError(err));
  }
}
