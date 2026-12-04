/**
 * GSTIN validation: format, GST state code and the 15th check character (Luhn mod 36, factors 1 and 2 alternating from the
 * left over the first 14 characters). This proves a number is well formed, NOT that it is registered: no government
 * verification service is connected, so "verified" always means an authorised member of staff checked it (see
 * gstinVerification on customer and business records).
 */
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** GST state and union territory codes; 25 (Daman and Diu, merged into 26) and 28 (undivided Andhra Pradesh) are retired. */
const STATE_CODES = new Set(['01','02','03','04','05','06','07','08','09','10','11','12','13','14','15','16','17','18','19','20','21','22','23','24','26','27','29','30','31','32','33','34','35','36','37','38']);

export const normalizeGstin = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, '').toUpperCase() : '');

export function gstinCheckDigit(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = ALPHABET.indexOf(first14[i]!) * (i % 2 ? 2 : 1);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return ALPHABET[(36 - (sum % 36)) % 36]!;
}

/** '' when the GSTIN is well formed with a correct state code and check character; otherwise what is wrong with it. */
export function gstinProblem(value: unknown): string {
  const g = normalizeGstin(value);
  if (!g) return 'Enter the GSTIN.';
  if (!GSTIN_PATTERN.test(g)) return 'A GSTIN is 15 characters, for example 33ABCDE1234F1Z7.';
  if (!STATE_CODES.has(g.slice(0, 2))) return `${g.slice(0, 2)} is not a GST state code.`;
  if (gstinCheckDigit(g) !== g[14]) return 'The GSTIN check character does not match. Re-check the number.';
  return '';
}
export const isValidGstin = (value: unknown): boolean => !gstinProblem(value);
/** The state of a valid GSTIN (its first two digits); '' for anything else. */
export const gstinState = (value: unknown): string => (isValidGstin(value) ? normalizeGstin(value).slice(0, 2) : '');

export interface GstinVerification { gstin: string; status: 'verified'; method: string; note: string; byUid: string; byName: string; at: unknown }

/**
 * The GSTIN a record may be billed with. A number typed by anyone is only "entered"; it counts for tax once staff have
 * verified that exact number (a later change makes it unverified again).
 */
export function recordGstin(record: Record<string, unknown> | undefined | null): { entered: string; verified: string; problem: string } {
  const entered = normalizeGstin(record?.gstin || record?.gstNumber || record?.gst);
  if (!entered) return { entered: '', verified: '', problem: '' };
  const invalid = gstinProblem(entered);
  if (invalid) return { entered, verified: '', problem: invalid };
  const v = record?.gstinVerification as Partial<GstinVerification> | undefined;
  const verified = v?.status === 'verified' && normalizeGstin(v.gstin) === entered ? entered : '';
  return { entered, verified, problem: verified ? '' : 'The GSTIN has not been verified by the office yet.' };
}
