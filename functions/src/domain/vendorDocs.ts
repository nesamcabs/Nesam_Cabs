// A fleet partner's documents, as NESAM verifies them. Pure: used by the marketplace claim, local duty and driver priority.
type Doc = Record<string, any>;
const filesOf = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

/** Every vehicle in the application is a bike: a bike has no FC or permit to show. */
export const bikesOnly = (vehicles: unknown): boolean => Array.isArray(vehicles) && vehicles.length > 0 && vehicles.every((v) => (v as Doc | null)?.category === 'Bike');

/** A vehicle with a registration number; the blank one every sign-up starts with does not count. */
const hasRealVehicle = (vehicles: unknown): boolean => Array.isArray(vehicles) && vehicles.some((v) => String((v as Doc | null)?.registrationNumber ?? '').trim() !== '');

/**
 * Identity proof, and the fleet's RC, insurance and vehicle photo, with FC and permit unless every vehicle is a bike (business
 * proof is optional) — the same test as firestore.rules vendorDocsComplete and the Partner app. Approval by NESAM after upload
 * is the verification.
 */
export function vendorDocsComplete(v: Doc): boolean {
  const d = (v.documents ?? {}) as Doc;
  const f = (v.fleet ?? {}) as Doc;
  // Signed up without a vehicle (the office switched the vehicle step off): only the identity proof is due.
  if (f.vehicleSkipped === true && !hasRealVehicle(f.vehicles)) return filesOf(d.identityProof?.files) > 0;
  return filesOf(d.identityProof?.files) > 0
    && filesOf(f.rcFiles) > 0 && filesOf(f.insuranceFiles) > 0 && filesOf(f.vehiclePhotos) > 0
    && (bikesOnly(f.vehicles) || (filesOf(f.fcFiles) > 0 && filesOf(f.permitFiles) > 0));
}
