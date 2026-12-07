// What the issued GST documents say, for the dashboard and reports. Figures are the stored ones on each document; no tax is
// ever worked out again here. Tax invoices, bills of supply and debit notes add; credit notes subtract; pro formas, receipt
// vouchers and cancelled documents are not sales.
import type { Invoice } from "../types";

export type DocumentKind = "Tax invoice" | "Bill of supply" | "Debit note" | "Credit note" | "Pro forma" | "Bill (older, unclassified)";

export function documentKind(inv: Pick<Invoice, "documentType">): DocumentKind {
  const t = inv.documentType || "Tax invoice";
  // Earlier versions let the office pick "Bill": it stays visible as its own kind for the accountant to classify.
  if (t === "Bill") return "Bill (older, unclassified)";
  return t === "Bill of supply" || t === "Debit note" || t === "Credit note" || t === "Pro forma" ? t : "Tax invoice";
}
export const isSalesDocument = (inv: Pick<Invoice, "documentType" | "invoiceStatus">) => inv.invoiceStatus === "Issued" && documentKind(inv) !== "Pro forma";
export const signOf = (inv: Pick<Invoice, "documentType">) => (documentKind(inv) === "Credit note" ? -1 : 1);

export interface GstTotals {
  documents: number;
  taxable: number; cgst: number; sgst: number; utgst: number; igst: number;
  totalTax: number;
  /** Tax recorded with no CGST / SGST / UTGST / IGST split on the document. */
  unsplitTax: number;
  /** Everything billed, including tax and untaxed recoveries. */
  gross: number;
  /** Gross less GST. */
  net: number;
}

const paise = (v: unknown) => Math.round((Number(v) || 0) * 100);

export function gstTotals(invoices: Invoice[], include: (inv: Invoice) => boolean = () => true): GstTotals {
  const sum = { documents: 0, taxable: 0, cgst: 0, sgst: 0, utgst: 0, igst: 0, totalTax: 0, unsplitTax: 0, gross: 0, net: 0 };
  for (const inv of invoices) {
    if (!isSalesDocument(inv) || !include(inv)) continue;
    const sign = signOf(inv);
    sum.documents += 1;
    sum.taxable += sign * paise(inv.taxableAmount);
    sum.cgst += sign * paise(inv.cgst);
    sum.sgst += sign * paise(inv.sgst);
    sum.utgst += sign * paise(inv.utgst);
    sum.igst += sign * paise(inv.igst);
    const tax = paise(inv.totalTax);
    sum.totalTax += sign * tax;
    sum.unsplitTax += sign * (tax - paise(inv.cgst) - paise(inv.sgst) - paise(inv.utgst) - paise(inv.igst));
    sum.gross += sign * paise(inv.grandTotal);
  }
  sum.net = sum.gross - sum.totalTax;
  return Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, k === "documents" ? v : v / 100])) as unknown as GstTotals;
}

/** How many documents of each kind there are, with cancelled ones counted apart. */
export function documentCounts(invoices: Invoice[], include: (inv: Invoice) => boolean = () => true): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const inv of invoices) {
    if (!include(inv)) continue;
    const label = inv.invoiceStatus === "Cancelled" ? "Cancelled" : documentKind(inv);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => a.label.localeCompare(b.label));
}

export interface GstMonth extends GstTotals { key: string; month: string }
/** Month-wise totals by the document's date, newest first. */
export function monthlyGst(invoices: Invoice[]): GstMonth[] {
  const keys = [...new Set(invoices.filter(isSalesDocument).map((i) => (i.invoiceDate || "").slice(0, 7)).filter(Boolean))].sort().reverse();
  return keys.map((key) => ({
    key,
    month: new Date(`${key}-01T00:00:00Z`).toLocaleString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }),
    ...gstTotals(invoices, (i) => (i.invoiceDate || "").startsWith(key)),
  }));
}

/** A document to a customer with a GSTIN is business-to-business; the rest are to consumers. */
export const supplyOf = (inv: Pick<Invoice, "customerSnapshot">): "B2B" | "B2C" => (inv.customerSnapshot?.gstin ? "B2B" : "B2C");

export interface PlaceRow extends GstTotals { supply: "B2B" | "B2C"; place: string }
/** Totals by B2B / B2C and place of supply, as GSTR-1 asks for them. */
export function placeSummary(invoices: Invoice[]): PlaceRow[] {
  const groups = new Map<string, Invoice[]>();
  for (const inv of invoices.filter(isSalesDocument)) {
    const key = `${supplyOf(inv)}|${inv.placeOfSupply || "Not recorded"}`;
    groups.set(key, [...(groups.get(key) ?? []), inv]);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([key, list]) => {
    const [supply, place] = key.split("|") as ["B2B" | "B2C", string];
    return { supply, place, ...gstTotals(list) };
  });
}
