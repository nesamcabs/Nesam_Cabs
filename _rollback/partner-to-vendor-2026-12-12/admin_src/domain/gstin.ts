// GSTIN validation, identical to functions/src/domain/gstin.ts (the server checks again). Format, state code and the
// Luhn mod 36 check character; this proves a number is well formed, not that it is registered.
export const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const STATE_CODES = new Set(["01","02","03","04","05","06","07","08","09","10","11","12","13","14","15","16","17","18","19","20","21","22","23","24","26","27","29","30","31","32","33","34","35","36","37","38"]);

export const normalizeGstin = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, "").toUpperCase() : "");

export function gstinCheckDigit(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = ALPHABET.indexOf(first14[i]!) * (i % 2 ? 2 : 1);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return ALPHABET[(36 - (sum % 36)) % 36]!;
}

export function gstinProblem(value: unknown): string {
  const g = normalizeGstin(value);
  if (!g) return "Enter the GSTIN.";
  if (!GSTIN_PATTERN.test(g)) return "A GSTIN is 15 characters, for example 33ABCDE1234F1Z7.";
  if (!STATE_CODES.has(g.slice(0, 2))) return `${g.slice(0, 2)} is not a GST state code.`;
  if (gstinCheckDigit(g) !== g[14]) return "The GSTIN check character does not match. Re-check the number.";
  return "";
}
export const isValidGstin = (value: unknown): boolean => !gstinProblem(value);

/** Whether the office verified exactly the GSTIN saved on a customer or business record. */
export function isGstinVerified(record: { gstin?: string; gstinVerification?: { status?: string; gstin?: string } } | null | undefined): boolean {
  const entered = normalizeGstin(record?.gstin);
  return !!entered && record?.gstinVerification?.status === "verified" && normalizeGstin(record.gstinVerification.gstin) === entered;
}
