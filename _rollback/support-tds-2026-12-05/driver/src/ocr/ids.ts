// Copy of shared/ocr/ids.ts. Do not edit here: change it there and run node shared/ocr/sync.cjs.
// One way to write a driving licence number and a registration number, so the same number typed differently is the same
// number. functions/src/domain/identityKeys.ts holds the same rules for the server; both are checked against
// shared/ocr/test/id-vectors.json. Change them together.

/** Upper case, letters and digits only. */
export const compact = (v: unknown): string => String(v ?? '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');

export const normalizeLicenceNumber = (v: unknown): string => compact(v);

/** Two state letters, then 7 to 18 more with at least four digits among them (the apps' existing format, never stricter on length). */
export const isLicenceNumber = (v: unknown): boolean => {
  const n = compact(v);
  return /^[A-Z]{2}[A-Z0-9]{7,18}$/.test(n) && (n.match(/\d/g)?.length ?? 0) >= 4;
};

/**
 * A registration number. The usual form "state, district, series letters, number" is padded, so TN 1 AB 12 and
 * TN 01 AB 0012 are one vehicle. Without series letters the district and the number cannot be told apart, so such a
 * number, a BH number and any other form are kept as they are: nothing is guessed.
 */
export function normalizeVehicleNumber(v: unknown): string {
  const n = compact(v);
  const m = /^([A-Z]{2})(\d{1,2})([A-Z]{1,3})(\d{1,4})$/.exec(n);
  return m ? `${m[1]}${m[2]!.padStart(2, '0')}${m[3]}${m[4]!.padStart(4, '0')}` : n;
}

export const isVehicleNumber = (v: unknown): boolean => {
  const n = compact(v);
  return (n.length >= 6 && /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/.test(n)) || /^\d{2}BH\d{4}[A-Z]{1,2}$/.test(n);
};

export const sameVehicleNumber = (a: unknown, b: unknown): boolean => !!compact(a) && normalizeVehicleNumber(a) === normalizeVehicleNumber(b);
