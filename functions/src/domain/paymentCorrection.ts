// FIN-09: correcting a payment after the trip is financially final. Pure rules, shared by the server
// (functions/src/paymentCorrections.ts) and its tests.
//
// Nothing is deleted or rewritten. A correction:
//   • marks the original receipt Reversed (its amount, method and collector stay as they were, with a pointer to the
//     correction), and, where the money really did arrive another way, adds a new receipt;
//   • moves the partner's ledger only by a new compensating entry (wallet_ledger cashcorr_{correctionId});
//   • never touches an issued GST invoice: the taxable value and tax do not change when the way the customer paid changes.
//     A credit note is needed only when the amount billed changes, which is not a payment correction.

export const CORRECTION_KINDS = [
  // The partner (or Trip End) recorded cash that the customer did not pay to them. The customer still owes it.
  'recorded_in_error',
  // The customer paid NESAM directly (UPI, bank transfer or cash at the office) instead of the partner.
  'paid_to_company',
  // The customer paid the partner, but by another method than recorded (e.g. UPI instead of cash).
  'method_changed',
  // The same money was recorded twice.
  'duplicate_entry',
  // The amount recorded was wrong: the right amount is recorded in its place.
  'amount_corrected',
  // The customer and the partner disagree: the receipt is flagged, nothing moves until the office decides.
  'dispute',
] as const;
export type CorrectionKind = (typeof CORRECTION_KINDS)[number];

export const CORRECTION_LABEL: Record<CorrectionKind, string> = {
  recorded_in_error: 'Recorded in error (not received)',
  paid_to_company: 'Customer paid NESAM directly',
  method_changed: 'Payment method changed',
  duplicate_entry: 'Duplicate entry',
  amount_corrected: 'Wrong amount',
  dispute: 'Disputed payment',
};

export const COMPANY_METHODS = ['UPI', 'Bank Transfer', 'Cash'] as const;
/** Above this many rupees a correction needs a second person's approval (settings/trip_payments.correctionApprovalAbove). */
export const DEFAULT_APPROVAL_ABOVE = 2000;

export interface Receipt {
  id: string;
  amount: number;
  method: string;
  status?: string;
  collectorType?: string;
  collectorId?: string;
  paymentDate?: number | null;
  correctionId?: string;
}

export interface CorrectionInput {
  kind: CorrectionKind;
  original: Receipt;
  receipts: Receipt[];
  /** New receipt where the kind adds one. */
  newAmount?: number;
  newMethod?: string;
  newReference?: string;
  newPaymentDate?: number | null;
  duplicateOfId?: string;
  /** Booking's balance due before the correction (rupees). */
  balanceDueBefore: number;
  /** 'YYYY-MM-DD' (India) through which the books are closed; '' when none. */
  lockedThrough: string;
  approvalAbove: number;
  /** The partner ledger already holds this trip's cash (wallet_ledger cash_{bookingId} exists). */
  ledgerHoldsCash: boolean;
  nowMs: number;
}

export interface NewReceipt {
  amount: number;
  method: string;
  reference: string;
  paymentDateMs: number;
  /** 'admin' for money NESAM received; otherwise the original collector. */
  collector: 'company' | 'original';
}

export interface CorrectionPlan {
  reverse: boolean;
  add: NewReceipt | null;
  /** Only flags the receipt (dispute). */
  flagOnly: boolean;
  risk: { affectsLedger: boolean; afterPeriodClose: boolean; overLimit: boolean; highRisk: boolean; reasons: string[] };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const live = (r: Receipt) => (r.status === undefined || r.status === 'Success') && Number.isFinite(r.amount) && r.amount > 0;
/** The India calendar day of an instant. */
export const istDay = (ms: number) => new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10);

export class CorrectionRefused extends Error {}
const refuse = (m: string): never => { throw new CorrectionRefused(m); };

/** What a correction will do, or a CorrectionRefused saying why it cannot be made. */
export function planCorrection(i: CorrectionInput): CorrectionPlan {
  const o = i.original;
  if (!(CORRECTION_KINDS as readonly string[]).includes(i.kind)) refuse('Choose what went wrong.');
  if (!live(o)) refuse(o.status === 'Reversed' ? 'This receipt has already been corrected.' : 'Only a recorded receipt can be corrected.');
  if (o.correctionId) refuse('This receipt already has a correction waiting for approval.');
  if (o.method === 'Wallet' || o.method === 'Gateway') refuse('An online or wallet payment is corrected through a refund, not here.');
  const partnerHeld = o.collectorType === 'driver' || o.collectorType === 'vendor';
  if (['recorded_in_error', 'paid_to_company', 'method_changed'].includes(i.kind) && !partnerHeld) {
    refuse('That correction is for money a driver or partner recorded. For an office receipt use "Wrong amount" or "Duplicate entry".');
  }

  let add: NewReceipt | null = null;
  const when = i.newPaymentDate ?? o.paymentDate ?? i.nowMs;
  if (i.kind === 'paid_to_company') {
    const method = i.newMethod || '';
    if (!(COMPANY_METHODS as readonly string[]).includes(method)) refuse('Choose how NESAM received the money: UPI, Bank Transfer or Cash.');
    if (method !== 'Cash' && (i.newReference || '').trim().length < 4) refuse(`Enter the ${method === 'UPI' ? 'UPI transaction' : 'bank'} reference.`);
    add = { amount: r2(i.newAmount ?? o.amount), method, reference: (i.newReference || '').trim(), paymentDateMs: when, collector: 'company' };
  } else if (i.kind === 'method_changed') {
    const method = i.newMethod || '';
    if (!method || method === o.method) refuse('Choose the method the customer really used.');
    if (!['Cash', 'UPI', 'Bank Transfer'].includes(method)) refuse('Choose Cash, UPI or Bank Transfer.');
    if (method !== 'Cash' && (i.newReference || '').trim().length < 4) refuse(`Enter the ${method === 'UPI' ? 'UPI transaction' : 'bank'} reference.`);
    add = { amount: o.amount, method, reference: (i.newReference || '').trim(), paymentDateMs: o.paymentDate ?? when, collector: 'original' };
  } else if (i.kind === 'amount_corrected') {
    const amount = r2(Number(i.newAmount));
    if (!(amount > 0)) refuse('Enter the amount that was really received. If nothing was received, use "Recorded in error".');
    if (amount === r2(o.amount)) refuse('The amount is the same as recorded.');
    add = { amount, method: o.method, reference: '', paymentDateMs: o.paymentDate ?? when, collector: 'original' };
  } else if (i.kind === 'duplicate_entry') {
    const twin = i.receipts.find((r) => r.id === i.duplicateOfId);
    if (!twin || twin.id === o.id) refuse('Choose the receipt this one duplicates.');
    if (!live(twin!)) refuse('The other receipt is not a recorded payment.');
    if (r2(twin!.amount) !== r2(o.amount)) refuse('The two receipts are for different amounts: use "Wrong amount" instead.');
  }

  if (add) {
    if (add.paymentDateMs > i.nowMs + 5 * 60000) refuse('The payment date cannot be in the future.');
    // The new receipt goes into an open period: closed books are never written into.
    if (i.lockedThrough && istDay(add.paymentDateMs) <= i.lockedThrough) {
      if (add.collector === 'company') refuse(`The books are closed through ${i.lockedThrough}: enter the date the money reached NESAM, after that day.`);
      add = { ...add, paymentDateMs: i.nowMs };
    }
    // The customer cannot have paid more than they owed once the wrong receipt is taken away.
    const room = r2(i.balanceDueBefore + o.amount);
    if (add.amount > room + 0.005) refuse(`The amount is more than the customer owes once the wrong receipt is removed (₹${room.toLocaleString('en-IN')}).`);
  }

  const afterPeriodClose = !!i.lockedThrough && o.paymentDate != null && istDay(o.paymentDate) <= i.lockedThrough;
  const moved = Math.max(o.amount, add?.amount ?? 0);
  const overLimit = moved > i.approvalAbove;
  // Money already in the partner's ledger (their cash debit or a settlement) changes their balance: a second person checks it.
  const affectsLedger = i.ledgerHoldsCash && partnerHeld && i.kind !== 'dispute';
  const reasons = [
    ...(affectsLedger ? ['changes a partner balance already settled in the ledger'] : []),
    ...(afterPeriodClose ? [`the receipt is in books closed through ${i.lockedThrough}`] : []),
    ...(overLimit ? [`more than ₹${i.approvalAbove.toLocaleString('en-IN')}`] : []),
  ];
  return {
    reverse: i.kind !== 'dispute',
    add,
    flagOnly: i.kind === 'dispute',
    risk: { affectsLedger, afterPeriodClose, overLimit, highRisk: reasons.length > 0, reasons },
  };
}

/** Signed cash the partner's ledger holds for one trip: the cash_ debit and every compensating entry after it. */
export function ledgerCash(cashEntry: { netAmount?: unknown; status?: unknown } | null | undefined, corrections: { netAmount?: unknown; direction?: unknown; status?: unknown }[]): number {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  let total = cashEntry && cashEntry.status !== 'cancelled' ? n(cashEntry.netAmount) : 0;
  for (const c of corrections) {
    if (c.status === 'cancelled') continue;
    total += (c.direction === 'debit' ? 1 : -1) * n(c.netAmount);
  }
  return r2(total);
}
