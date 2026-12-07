/**
 * GST on toll and parking receipts collected with a fare, exactly as the booking's own GST rule said when it was priced.
 * The default is "not taxable" (a reimbursement): which treatment applies is a CA decision saved on the GST screen.
 * Pure: the amount due, the invoice and the apps all use these figures.
 */
import { gstPaiseFor, inclusiveTaxable, isIntraState, type PassTax } from './gst';

export interface PassThrough {
  /** GST added on top of the receipts: part of what the customer owes. */
  added: number;
  /** Value of the receipts that joins the taxable value, and the GST on them. */
  taxable: number; gst: number;
  /** Receipts billed without GST. */
  untaxed: number;
}

const PARKING = /park|entry|airport/i;
type Doc = Record<string, any>;

export function passThroughTax(b: Doc): PassThrough {
  const money = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v * 100) : 0);
  const total = money(b.tollCharges);
  const g = (b.fareBreakdown as Doc | undefined)?.gstDetails as { rate?: number; split?: string; tollTax?: PassTax; parkingTax?: PassTax } | undefined;
  const receipts = Array.isArray(b.tolls) ? b.tolls as { name?: string; amount?: number }[] : [];
  const parking = Math.min(total, receipts.filter((r) => PARKING.test(r.name ?? '')).reduce((sum, r) => sum + money(r.amount), 0));
  let added = 0, taxable = 0, gst = 0, untaxed = 0;
  for (const [amount, treatment] of [[total - parking, g?.tollTax], [parking, g?.parkingTax]] as const) {
    if (!amount) continue;
    const rate = typeof g?.rate === 'number' ? g.rate : 0;
    if (treatment === 'taxable_added') {
      const tax = gstPaiseFor(amount, rate, g?.split);
      taxable += amount; gst += tax; added += tax;
    } else if (treatment === 'taxable_included') {
      let net = inclusiveTaxable(amount, rate);
      if (isIntraState(g?.split) && (amount - net) % 2) net += 1; // CGST equals SGST / UTGST; the receipt total is unchanged
      taxable += net; gst += amount - net;
    } else untaxed += amount;
  }
  return { added: added / 100, taxable: taxable / 100, gst: gst / 100, untaxed: untaxed / 100 };
}
