// DVF-02 (11 Dec 2026): a toll or parking amount reaches the customer's bill only with evidence. Pure rules.
//
// The driver app saves tolls onto the booking during the trip (an older app writes them straight to the record). At Trip
// End the server sorts them:
//   billed  the receipt photo is the driver's own upload for this trip (drivers/{uid}/trips/{bookingId}/tolls/…, a folder
//           only that driver can write to, storage.rules), the amount is sane, and it is within the amount the office lets
//           through without a look (or the office approved that receipt).
//   held    anything else. It is kept on the booking (tollsHeld) with the reason, never added to what the customer pays,
//           and the office sees it for review. The driver is shown the reason before ending the trip.
// Lines the office itself enters when closing a trip (id OFFICE-…) are the office's decision and are billed.

export interface TollLine { id: string; name: string; amount: number; receiptPhotoUrl: string; uploadedAt: string }
export type HeldReason = 'no-receipt' | 'receipt-not-for-this-trip' | 'receipt-not-found' | 'needs-office-approval' | 'amount';
export interface HeldToll extends TollLine { reason: HeldReason }

/** Largest single receipt the driver app accepts. */
export const TOLL_MAX_EACH = 10000;
/** A receipt above this needs the office's approval before it is billed (settings/operations.tollRules.reviewAbove). */
export const TOLL_REVIEW_ABOVE_DEFAULT = 2000;

export const HELD_REASON_TEXT: Record<HeldReason, string> = {
  'no-receipt': 'No receipt photo',
  'receipt-not-for-this-trip': 'The receipt photo is not this trip’s upload',
  'receipt-not-found': 'The receipt photo could not be found',
  'needs-office-approval': 'Above the amount that needs NESAM approval',
  amount: 'The amount is not valid',
};

export function tollRulesOf(ops: Record<string, unknown> | undefined): { reviewAbove: number } {
  const r = (ops?.tollRules ?? {}) as { reviewAbove?: unknown };
  const v = r.reviewAbove;
  return { reviewAbove: typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= TOLL_MAX_EACH ? v : TOLL_REVIEW_ABOVE_DEFAULT };
}

/** The storage path inside a Firebase Storage download URL (or a plain path), '' when it is neither. */
export function storagePathOf(url: unknown): string {
  if (typeof url !== 'string' || !url.trim()) return '';
  const u = url.trim();
  const m = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/([^?#]+)/.exec(u);
  if (m) {
    try { return decodeURIComponent(m[1]!); } catch { return ''; }
  }
  return /^drivers\/[A-Za-z0-9_-]+\//.test(u) ? u : '';
}

/** Whether a receipt photo is the driver's own upload for this trip. */
export function receiptIsForTrip(url: unknown, driverId: string, bookingId: string): boolean {
  const path = storagePathOf(url);
  if (!path || path.includes('..') || !driverId) return false;
  return path.startsWith(`drivers/${driverId}/trips/${bookingId}/tolls/`);
}

/**
 * Sorts the trip's toll lines. `approved` are toll ids the office approved; `missing` are receipt paths the server looked
 * for and did not find (when storage could not be asked, nothing is missing).
 */
export function sortTolls(tolls: TollLine[], o: { driverId: string; bookingId: string; reviewAbove: number; approved?: readonly string[]; missing?: ReadonlySet<string> }): { billed: TollLine[]; held: HeldToll[] } {
  const billed: TollLine[] = [], held: HeldToll[] = [];
  const approved = new Set(o.approved ?? []);
  for (const t of tolls) {
    if (t.id.startsWith('OFFICE-')) { billed.push(t); continue; }
    const hold = (reason: HeldReason) => held.push({ ...t, reason });
    if (!(t.amount > 0) || t.amount > TOLL_MAX_EACH) { hold('amount'); continue; }
    if (!t.receiptPhotoUrl) { hold('no-receipt'); continue; }
    if (!receiptIsForTrip(t.receiptPhotoUrl, o.driverId, o.bookingId)) { hold('receipt-not-for-this-trip'); continue; }
    if (o.missing?.has(storagePathOf(t.receiptPhotoUrl))) { hold('receipt-not-found'); continue; }
    if (t.amount > o.reviewAbove && !approved.has(t.id)) { hold('needs-office-approval'); continue; }
    billed.push(t);
  }
  return { billed, held };
}
