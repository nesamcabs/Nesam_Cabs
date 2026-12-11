// The driving licence and registration numbers of a driver record are written only by the server
// (functions/src/identityRegistration.ts). An app that sends documents again leaves every stored number spelt exactly
// as it is; a different number goes to the server first. "Same number" means the same as in shared/ocr/ids.ts.
export const compactNumber = (v: unknown): string => String(v ?? '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** TN 1 AB 12 and TN01AB0012 are one registration number. */
export function plateKey(v: unknown): string {
  const n = compactNumber(v);
  const m = /^([A-Z]{2})(\d{1,2})([A-Z]{1,3})(\d{1,4})$/.exec(n);
  return m ? `${m[1]}${m[2]!.padStart(2, '0')}${m[3]}${m[4]!.padStart(4, '0')}` : n;
}

export const sameLicenceNumber = (a: unknown, b: unknown): boolean => compactNumber(a) === compactNumber(b);
export const samePlateNumber = (a: unknown, b: unknown): boolean => plateKey(a) === plateKey(b);

type Bag = Record<string, unknown>;
const bag = (v: unknown): Bag => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Bag) : {});
export const storedLicenceOf = (d: Bag): string => String(d.licenseNumber || bag(d.licenseInfo).number || '');
export const storedCabOf = (d: Bag): string => String(d.vehicleNumber || bag(d.vehicleInfo).vehicleNumber || '');

/** Where a record keeps its numbers: the top-level key, and the same number inside a map. */
const NUMBER_PLACES = [['licenseNumber', 'licenseInfo', 'number'], ['vehicleNumber', 'vehicleInfo', 'vehicleNumber']] as const;

/** The payload with the saved cab fuel type put back: only the office changes it (firestore.rules). */
export function keepStoredFuel(payload: Bag, stored: Bag): Bag {
  const was = bag(stored.vehicleInfo).fuelType;
  if (!was || !payload.vehicleInfo || typeof payload.vehicleInfo !== 'object') return payload;
  return { ...payload, vehicleInfo: { ...bag(payload.vehicleInfo), fuelType: was } };
}

/**
 * The payload with every number put back to what `stored` has, and left out where `stored` has none. firestore.rules
 * refuse a write that adds, removes or respells one of them.
 */
export function keepStoredNumbers(payload: Bag, stored: Bag): Bag {
  const out: Bag = { ...payload };
  for (const [top, map, key] of NUMBER_PLACES) {
    if (top in out) {
      if (stored[top] === undefined) delete out[top];
      else out[top] = stored[top];
    }
    if (out[map] && typeof out[map] === 'object') {
      const next: Bag = { ...bag(out[map]) };
      const was = bag(stored[map])[key];
      if (was === undefined) delete next[key];
      else next[key] = was;
      out[map] = next;
    }
  }
  return out;
}
