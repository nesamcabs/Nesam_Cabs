/**
 * The office never reads a database record id (iGICECKNeBgipIS3bRy6). It sees the Booking ID or the
 * partner / customer code; where a record has none, the last six characters as "#ABC123".
 */

/** A database id: long, no spaces, and not one of the printed codes (NTT-…, NSM-…). */
export const isRecordId = (v?: string | null): v is string =>
  !!v && v.length >= 16 && /^[A-Za-z0-9_-]+$/.test(v) && !/^[A-Z]{2,5}-/.test(v);

export const shortRef = (id: string) => `#${id.slice(-6).toUpperCase()}`;

/** For plain text (titles, messages): a code stays as it is, a record id is shortened. */
export const shortCode = (v?: string | null) => (isRecordId(v) ? shortRef(v) : v || "");

/** The Booking ID of a booking that is already loaded. */
export const bookingRef = (b: { id: string; bookingId?: string }) => shortCode(b.bookingId || b.id);

/**
 * A customer's ID is the running number the server gave them (NSM-123456), kept on their record. Screens that only hold the
 * customer's record id (a booking, a review) look it up here; the customer list fills this in whenever it loads. A customer the
 * server has not numbered yet shows the older NSM-CU-XXXXXX look.
 */
const customerCodes = new Map<string, string>();
export function rememberCustomerCodes(rows: { id: string; customerCode?: string }[]): void {
  for (const r of rows) if (r.customerCode) customerCodes.set(r.id, r.customerCode);
}
export const customerRef = (id?: string | null) => (id ? customerCodes.get(id) || `NSM-CU-${id.slice(0, 6).toUpperCase()}` : "");
export const vendorRef = (id?: string | null) => (id ? `NSM-VN-${id.slice(0, 6).toUpperCase()}` : "");

/** Whoever a record points at, from the kind of account and its id. */
export function partyRef(kind: string | undefined, id?: string | null): string {
  if (!id) return "";
  const k = (kind || "").toLowerCase();
  return k.includes("customer") ? customerRef(id) : k.includes("vendor") ? vendorRef(id) : shortRef(id);
}
