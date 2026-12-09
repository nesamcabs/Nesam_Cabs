// The customer's bill of a finished One Way, Round Trip, Multicity or Airport trip, line by line: the same parts the customer
// booking app shows, with the kilometres run beyond the booking on their own line. Kept on the booking (finalFare.bill) and
// shown by the Driver app when the trip is closed. Every line is before GST; the lines and the GST add up to the final fare.
import type { FareBreakdown } from './types';

export interface FinalBillLine { key: string; label: string; detail?: string; amount: number }
export interface FinalBill { lines: FinalBillLine[]; tax: { label: string; amount: number }[]; total: number }

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const plain = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

/** null when the stored breakdown does not belong to this fare (an older booking, a fare typed by the office). */
export function finalBillOf(breakdown: unknown, finalFare: number, extra: { km: number; amount: number }): FinalBill | null {
  const f = breakdown as Partial<FareBreakdown> | null | undefined;
  if (!f || typeof f.total !== 'number' || typeof f.taxableAmount !== 'number' || Math.abs(f.total - finalFare) > 0.01) return null;
  const taxable = f.taxableAmount;
  const gst = r2(f.total - taxable);
  const extraKm = Math.max(0, num(extra.km));
  const extraAmount = extraKm > 0 ? r2(Math.max(0, num(extra.amount))) : 0;
  const lines: FinalBillLine[] = [];
  const add = (key: string, label: string, amount: number, detail?: string) => {
    if (Math.abs(amount) >= 0.005) lines.push({ key, label, amount: r2(amount), ...(detail ? { detail } : {}) });
  };
  // The kilometres beyond the booking are inside the stored distance charge: they are taken out and shown on their own.
  add('distance', num(f.baseFare) > 0 ? 'Base fare' : 'Distance charge', num(f.baseFare) + num(f.distanceFare) + num(f.minimumFareAdjustment) - extraAmount);
  const rate = num(f.perKmRate);
  add('extraKm', 'Extra km', extraAmount, rate > 0 && Math.abs(rate * extraKm - extraAmount) <= 1 ? `${plain(extraKm)} km × ₹${plain(rate)}` : `${plain(extraKm)} km`);
  add('time', 'Extra time', num(f.timeFare));
  add('driverAllowance', 'Driver allowance', num(f.driverAllowance));
  add('night', 'Night allowance', num(f.nightCharge));
  add('peak', num(f.demandCharge) > 0 ? 'High demand charge' : 'Peak-hour charge', num(f.peakCharge));
  add('hill', 'Hill station charge', num(f.hillCharge));
  add('routeToll', 'Route toll', num(f.routeToll));
  add('airportEntry', 'Airport entry', num(f.airportEntry));
  add('carrier', 'Roof carrier', num(f.addOns?.carrierCharge));
  add('pet', 'Pet travel', num(f.addOns?.petCharge));
  add('platformFee', 'Platform fee', num(f.platformFee));
  add('adjustment', f.globalAdjustment?.name || 'Fare adjustment', num(f.globalAdjustment?.amount));
  add('agreed', 'Agreed fare adjustment', num(f.adminAdjustment));
  add('discount', 'Discount', -num(f.discount));
  // Whatever the named parts do not explain: paise of rounding go into the first line, anything larger is shown.
  const rest = r2(taxable - lines.reduce((s, l) => s + l.amount, 0));
  if (Math.abs(rest) >= 0.005) {
    if (Math.abs(rest) < 1 && lines[0]) lines[0] = { ...lines[0], amount: r2(lines[0].amount + rest) };
    else add('other', 'Other fare charges', rest);
  }

  const rateOf = num(f.gstRate);
  const pct = (share: number) => (rateOf > 0 ? ` (${plain(r2(rateOf * 100 * share))}%)` : '');
  const g = f.gstDetails;
  const split = g && g.split !== 'Pending verification' ? g.split : '';
  const tax: FinalBill['tax'] = [];
  if (gst > 0) {
    if (g && split === 'IGST') tax.push({ label: `IGST${pct(1)}`, amount: r2(g.igst) });
    else if (g && split.startsWith('CGST')) {
      const second = split === 'CGST + UTGST' ? 'UTGST' : 'SGST';
      tax.push({ label: `CGST${pct(0.5)}`, amount: r2(g.cgst) }, { label: `${second}${pct(0.5)}`, amount: r2(second === 'UTGST' ? g.utgst : g.sgst) });
    }
    // A split that does not add up to the GST charged is not shown in parts.
    if (!tax.length || Math.abs(tax.reduce((s, t) => s + t.amount, 0) - gst) > 0.01) tax.splice(0, tax.length, { label: `GST${pct(1)}`, amount: gst });
  }
  return { lines, tax, total: r2(f.total) };
}
