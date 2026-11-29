// A fleet partner's documents, as NESAM verifies them. Pure: used by the marketplace claim, local duty and driver priority.
type Doc = Record<string, any>;
const filesOf = (v: unknown): number => (Array.isArray(v) ? v.length : 0);

/**
 * Identity proof, and the fleet's RC, insurance, FC, permit and vehicle photo (business proof is optional) — the same test as
 * firestore.rules vendorDocsComplete and the Partner app. Approval by NESAM after upload is the verification.
 */
export function vendorDocsComplete(v: Doc): boolean {
  const d = (v.documents ?? {}) as Doc;
  const f = (v.fleet ?? {}) as Doc;
  return filesOf(d.identityProof?.files) > 0
    && filesOf(f.rcFiles) > 0 && filesOf(f.insuranceFiles) > 0 && filesOf(f.fcFiles) > 0 && filesOf(f.permitFiles) > 0 && filesOf(f.vehiclePhotos) > 0;
}
