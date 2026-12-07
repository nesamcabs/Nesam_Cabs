// Partner commission tax invoices. They are server-only records, so they are listed and changed through callables.
import { callFunction } from "./callables";
import { downloadGstPdf, type Signature } from "./gstPdf";
import type { Invoice } from "../types";

export interface CommissionInvoice {
  id: string; invoiceNumber: string; invoiceDate: string; invoiceStatus: "Issued" | "Cancelled"; month: string; voidReason?: string;
  walletId: string; partnerType: "vendor" | "driver"; partnerId: string;
  partnerSnapshot: { name: string; phone: string; address: string; gstin: string };
  companySnapshot: Invoice["companySnapshot"]; sac: string; placeOfSupply: string; placeBasis: string; taxSplit: Invoice["taxSplit"];
  taxableAmount: number; gstRate: number; cgst: number; sgst: number; utgst: number; igst: number; totalTax: number; grandTotal: number; trips: string[];
}
export interface PartnerGst { type: "vendor" | "driver"; partnerId: string; gstin: string; state: string }
export interface HeldPartner { type: "vendor" | "driver"; id: string; name: string; reason: string }
export interface GenerateReport { partners: number; issued: number; skipped: number; held: HeldPartner[]; done: boolean }

export const listCommissionInvoices = (months: string[], by: "service" | "issued" = "service") =>
  callFunction<{ months: string[]; by: string }, { invoices: CommissionInvoice[]; partners: PartnerGst[]; held?: HeldPartner[] }>("listCommissionInvoices", { months, by });
export const generateCommissionInvoices = (month: string) => callFunction<{ month: string }, GenerateReport>("generateCommissionInvoices", { month });
export const voidCommissionInvoice = (id: string, reason: string) => callFunction<{ id: string; reason: string }, { id: string }>("voidCommissionInvoice", { id, reason });
export const savePartnerGst = (input: { type: "vendor" | "driver"; id: string; gstin: string; state: string }) => callFunction<typeof input, { gstin: string; state: string }>("savePartnerGst", input);

/** The same A4 layout as every other tax invoice. The commission is already held by the company, so nothing is due. */
export function downloadCommissionPdf(inv: CommissionInvoice, signature?: Signature | null) {
  downloadGstPdf({
    id: inv.id, invoiceNumber: inv.invoiceNumber, bookingId: "", invoiceDate: inv.invoiceDate, invoiceStatus: inv.invoiceStatus, voidReason: inv.voidReason,
    documentType: "Tax invoice", companySnapshot: inv.companySnapshot, customerSnapshot: inv.partnerSnapshot, tripSnapshot: {},
    placeOfSupply: inv.placeOfSupply, taxSplit: inv.taxSplit,
    items: [{ description: `Platform commission, ${inv.month} (${inv.trips.length} trips)`, sacCode: inv.sac, quantity: 1, rate: inv.taxableAmount, amount: inv.taxableAmount }],
    subtotal: inv.taxableAmount, discount: 0, taxableAmount: inv.taxableAmount, gstRate: inv.gstRate, cgst: inv.cgst, sgst: inv.sgst, utgst: inv.utgst, igst: inv.igst,
    totalTax: inv.totalTax, grandTotal: inv.grandTotal, paidAmount: inv.grandTotal, balanceAmount: 0, paymentStatus: "Paid",
    terms: "Computer-generated tax invoice. The commission, including GST, was retained from trip earnings.",
  } as unknown as Invoice, signature);
}
