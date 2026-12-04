// The GST breakdown a customer sees. Every number comes from the booking server (a quote or booking's fareBreakdown.gstDetails,
// or the issued invoice); nothing is calculated here, so Fare details, Checkout and Invoice can never disagree.
import type { FareBreakdown, GstDetails } from '../types';
import { escapeHtml, num, str } from './format';

const STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
  '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana',
  '37': 'Andhra Pradesh', '38': 'Ladakh',
};

/** "Tamil Nadu (33)" for a GST state code or name; '' when it is neither. */
export function gstStateLabel(value: unknown): string {
  const v = str(value).trim();
  const code = STATES[v] ? v : Object.keys(STATES).find((c) => STATES[c]!.toLowerCase() === v.toLowerCase()) ?? '';
  return code ? `${STATES[code]} (${code})` : '';
}

/** The fare breakup lines this breakdown replaces. */
export const GST_LINE_KEYS: readonly string[] = ['gst', 'cgst', 'sgst', 'utgst', 'igst'];

/** Always to the paisa: "₹174.29", so the parts visibly add up to the total. */
export const gstMoney = (n: number): string => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface GstView {
  rows: { key: string; label: string; percent: number; amount: number }[];
  taxableAmount: number;
  total: number;
  /** '' while the server has not determined it. */
  placeOfSupply: string;
  supplierState: string;
  /** Set when the figures are an issued invoice's. */
  invoiceNumber?: string;
}

type Amounts = { cgst: number; sgst: number; utgst: number; igst: number };

function rowsOf(split: string, rate: number, a: Amounts, total: number): GstView['rows'] {
  const percent = Math.round(rate * 10000) / 100;
  const row = (key: keyof Amounts | 'gst', p: number, amount: number) => ({ key, label: key.toUpperCase(), percent: p, amount });
  if (split === 'IGST') return [row('igst', percent, a.igst)];
  if (split === 'CGST + SGST') return [row('cgst', percent / 2, a.cgst), row('sgst', percent / 2, a.sgst)];
  if (split === 'CGST + UTGST') return [row('cgst', percent / 2, a.cgst), row('utgst', percent / 2, a.utgst)];
  return [row('gst', percent, total)];
}

/** The breakdown of a quoted or booked fare; null when the fare carries no GST determination (older records). */
export function gstViewOfFare(fare: FareBreakdown | null | undefined): GstView | null {
  const g = fare?.gstDetails;
  // An exempt or non-GST supply shows no tax block.
  if (!fare || !g || (!!g.supplyType && g.supplyType !== 'taxable')) return null;
  return {
    rows: rowsOf(g.split, g.rate, g, fare.gst),
    taxableAmount: fare.taxableAmount,
    total: fare.gst,
    placeOfSupply: gstStateLabel(g.placeOfSupply),
    supplierState: gstStateLabel(g.supplierState),
  };
}

/** The breakdown printed on an issued invoice; null when it was voided or shows no GST. */
export function gstViewOfInvoice(d: Record<string, unknown> | undefined): GstView | null {
  // A pro forma is not a tax document and a bill of supply carries no GST: neither shows a GST split.
  if (!d || d.invoiceStatus === 'Cancelled' || d.documentType === 'Pro forma' || d.documentType === 'Bill of supply' || typeof d.totalTax !== 'number') return null;
  const a: Amounts = { cgst: num(d.cgst), sgst: num(d.sgst), utgst: num(d.utgst), igst: num(d.igst) };
  const split = str(d.taxSplit) || (a.igst ? 'IGST' : a.utgst ? 'CGST + UTGST' : a.cgst ? 'CGST + SGST' : '');
  const company = (d.companySnapshot ?? {}) as Record<string, unknown>;
  return {
    rows: rowsOf(split, num(d.gstRate), a, d.totalTax),
    taxableAmount: num(d.taxableAmount),
    total: d.totalTax,
    placeOfSupply: gstStateLabel(d.placeOfSupplyCode || d.placeOfSupply),
    supplierState: gstStateLabel(str(company.gstin).slice(0, 2)),
    invoiceNumber: str(d.invoiceNumber),
  };
}

/** The same block on a printed receipt; every value is escaped. */
export function gstReceiptHtml(view: GstView): string {
  const rows: [string, number][] = [
    ['Taxable value', view.taxableAmount],
    ...view.rows.map((r): [string, number] => [`${r.label} (${r.percent}%)`, r.amount]),
    ...(view.rows.length > 1 ? [['Total GST', view.total] as [string, number]] : []),
  ];
  const place = [
    view.placeOfSupply ? `Place of supply: ${view.placeOfSupply}` : 'Place of supply is confirmed before the invoice.',
    view.supplierState ? `Supplier state: ${view.supplierState}` : '',
  ].filter(Boolean).join(' · ');
  return `<div class="box"><b>GST details${view.invoiceNumber ? ` · Invoice ${escapeHtml(view.invoiceNumber)}` : ''}</b><table>${rows
    .map(([label, amount]) => `<tr><td>${escapeHtml(label)}</td><td class="r">${escapeHtml(gstMoney(amount))}</td></tr>`)
    .join('')}</table>${escapeHtml(place)}</div>`;
}

/** GST added on a booking's toll / parking receipts (the server's passThroughTax): 0 unless its GST rule adds it. */
export function tollGstAdded(booking: Record<string, unknown>): number {
  const g = ((booking.fareBreakdown ?? {}) as { gstDetails?: { rate?: number; split?: string; tollTax?: string; parkingTax?: string } }).gstDetails;
  const total = Math.round(Math.max(0, num(booking.tollCharges)) * 100);
  if (!total || !g || (g.tollTax !== 'taxable_added' && g.parkingTax !== 'taxable_added')) return 0;
  const receipts = Array.isArray(booking.tolls) ? (booking.tolls as { name?: string; amount?: number }[]) : [];
  const parking = Math.min(total, receipts.filter((r) => /park|entry|airport/i.test(r.name ?? '')).reduce((s, r) => s + Math.round(num(r.amount) * 100), 0));
  const bp = Math.round(num(g.rate) * 10000);
  const tax = (paise: number) => (g.split?.startsWith('CGST') ? 2 * Math.floor((paise * bp + 10000) / 20000) : Math.floor((paise * bp + 5000) / 10000));
  return ((g.tollTax === 'taxable_added' ? tax(total - parking) : 0) + (g.parkingTax === 'taxable_added' ? tax(parking) : 0)) / 100;
}

/** A booking's saved GST determination, read field by field. */
export function mapGstDetails(v: unknown): GstDetails | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const g = v as Record<string, unknown>;
  return {
    ...(g.supplyType === 'exempt' || g.supplyType === 'non_gst' ? { supplyType: g.supplyType } : {}),
    supplierState: str(g.supplierState), boardingState: str(g.boardingState), placeOfSupply: str(g.placeOfSupply),
    split: str(g.split) as GstDetails['split'], rate: num(g.rate), mode: g.mode === 'excluded' ? 'excluded' : 'included',
    cgst: num(g.cgst), sgst: num(g.sgst), utgst: num(g.utgst), igst: num(g.igst),
  };
}

/** The jurisdiction shown to the customer, sent back with a booking (the server's gstSignature): a change is reviewed first. */
export function gstSignature(fare: FareBreakdown): string {
  const g = fare.gstDetails;
  return g ? [g.supplierState, g.placeOfSupply, g.split, g.rate].join('|') : '';
}
