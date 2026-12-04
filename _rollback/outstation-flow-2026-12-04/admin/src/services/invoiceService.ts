import { splitGst, type GstSplit } from "../domain/gstStates";
import { isValidGstin } from "../domain/gstin";
import { passThroughTax } from "../domain/passThrough";
import { parseAmount } from "../utils/analytics";
import type { Booking, CompanySnapshot, CustomerSnapshot, Invoice, InvoiceItem } from "../types";

export class InvoiceActionError extends Error {}

/** SAC for passenger transport by motor vehicle (rented / contract carriage). */
export const PASSENGER_TRANSPORT_SAC = "9964";

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Company identity from settings/config; null fields mean "not configured". */
export function companyFromSettings(s: Record<string, unknown>): CompanySnapshot {
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return {
    name: str(s.companyName),
    gstin: str(s.gst).toUpperCase(),
    address: str(s.address),
    phone: str(s.phone),
    email: str(s.email),
    sacCode: PASSENGER_TRANSPORT_SAC,
  };
}

/** What is missing before a legally valid tax invoice can be issued. */
export function companyProblems(c: CompanySnapshot): string[] {
  const out: string[] = [];
  if (!c.name) out.push("company name");
  if (!isValidGstin(c.gstin)) out.push("a valid GSTIN (check the number)");
  if (!c.address) out.push("registered address");
  return out;
}

/** The trip's own bill: a pro forma and the notes against a bill are not one. */
export const isTripBill = (i: Pick<Invoice, "documentType">) => !["Pro forma", "Debit note", "Credit note"].includes(i.documentType ?? "");

/** Only completed trips can be invoiced, once each. */
export function invoiceBlocker(b: Booking & { invoiceId?: string }, invoices: Invoice[]): string {
  if (b.status !== "Completed") return "Only completed trips can be invoiced.";
  if (!(parseAmount(b.fare) > 0)) return "The booking has no fare.";
  const active = invoices.find(
    (i) => i.invoiceStatus !== "Cancelled" && isTripBill(i) && (i.bookingDocumentId === b.id || (!i.bookingDocumentId && i.bookingId === b.id)),
  );
  if (active) return `Invoice ${active.invoiceNumber} already exists for this trip.`;
  return "";
}

export interface InvoiceLines {
  items: InvoiceItem[];
  subtotal: number;
  discount: number;
  taxableAmount: number;
  gstRate: number;
  cgst: number;
  sgst: number;
  igst: number;
  utgst: number;
  totalTax: number;
  tolls: number;
  grandTotal: number;
}

/**
 * A preview of a trip's bill lines, from the booking's saved figures only (the server builds the real document). A booking
 * with no saved GST amount or split shows none: nothing is assumed.
 */
export function buildInvoiceLines(b: Booking): InvoiceLines {
  const fare = parseAmount(b.fare);
  const fb = (b.fareBreakdown ?? {}) as Record<string, unknown>;
  const addons = fb.addOns && typeof fb.addOns === "object" ? fb.addOns as Record<string, unknown> : {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const gst = round2(num(fb.gst));
  const taxable = round2(fare - gst);
  const discount = round2(num(fb.discount) || Number(b.discount || 0));
  const subtotal = round2(taxable + discount);
  const trip = `${b.service || "Taxi service"} — ${b.pickup || "Pickup"} to ${b.drop || "Drop"}`;

  const components: [string, unknown][] = [
    ["Base fare", fb.baseFare],
    ["Roof carrier", addons.carrierCharge],
    ["Pet travel", addons.petCharge],
    ["Distance charge", fb.distanceFare],
    ["Time charge", fb.timeFare],
    ["Night charge", fb.nightCharge],
    ["Peak-hour charge", fb.peakCharge],
    ["Route toll", fb.routeToll],
    ["Airport entry charge", fb.airportEntry],
    ["Driver allowance", fb.driverAllowance],
    ["Minimum fare adjustment", fb.minimumFareAdjustment],
    // A global % adjustment can be negative; an agreed adjustment is the override's difference.
    [b.globalAdjustmentApplied?.name || "Fare adjustment", b.globalAdjustmentApplied?.amount],
    ["Agreed fare adjustment", fb.adminAdjustment],
  ];
  const detailed = components.filter(([, v]) => num(v) !== 0);
  const detailedSum = round2(detailed.reduce((s, [, v]) => s + num(v), 0));
  const items: InvoiceItem[] =
    detailed.length && Math.abs(detailedSum - subtotal) < 1
      ? detailed.map(([label, v]) => ({
          description: `${label} (${trip})`,
          sacCode: PASSENGER_TRANSPORT_SAC,
          quantity: 1,
          rate: num(v),
          amount: num(v),
        }))
      : [{ description: trip, sacCode: PASSENGER_TRANSPORT_SAC, quantity: 1, rate: subtotal, amount: subtotal }];

  const pass = passThroughTax(b as unknown as Record<string, unknown>);
  const tolls = pass.untaxed;
  if (tolls > 0) {
    items.push({ description: "Toll charges (reimbursement, not taxable)", quantity: 1, rate: tolls, amount: tolls });
  }
  if (pass.taxable > 0) items.push({ description: "Toll and parking recoveries", sacCode: PASSENGER_TRANSPORT_SAC, quantity: 1, rate: pass.taxable, amount: pass.taxable });
  // Extra usage the office approved (waiting / hill / roof carrier): the amounts are the server's, from the rates saved on this booking.
  // With GST the extras join the taxable value and the tax; without, they are a separate non-taxable line.
  const ec = b.extraCharges?.status === "approved" ? b.extraCharges : null;
  const extraNet = ec ? round2(ec.customer.subtotalPaise / 100) : 0;
  const extraGst = ec ? round2(ec.customer.gstPaise / 100) : 0;
  const taxableExtra = ec?.taxTreatment === 'tariff_gst';
  if (ec && extraNet > 0) {
    const parts = [["Waiting", ec.customer.waitingPaise], ["Hill travel", ec.customer.hillPaise], ["Roof carrier", ec.customer.carrierPaise]] as const;
    for (const [label, paise] of parts) if (paise > 0) items.push({ description: `${label} — approved extra charge${taxableExtra ? "" : " (not taxable)"}`, ...(taxableExtra ? { sacCode: PASSENGER_TRANSPORT_SAC } : {}), quantity: 1, rate: round2(paise / 100), amount: round2(paise / 100) });
  }
  // Charges outside the package are never hidden: say which ones are payable separately (approved extras are billed above).
  const extras = (b.fareBreakup?.lines ?? []).filter((l) => l.treatment === "extra" && !(ec && ["waiting", "hill", "carrier", "extraGst"].includes(l.key)));
  if (extras.length) {
    const list = extras.map((l) => l.label + (l.amount ? " ₹" + l.amount : " (at actuals)")).join(", ");
    items.push({ description: "Not included in this invoice — payable separately: " + list, quantity: 1, rate: 0, amount: 0 });
  }
  const taxableExtras = taxableExtra ? extraNet : 0;
  const nonTaxableExtras = taxableExtra ? 0 : extraNet;
  const totalGst = round2(gst + extraGst + pass.gst);
  const split = (fb.gstDetails as { split?: string } | undefined)?.split;
  const taxes = split === "IGST" || split === "CGST + SGST" || split === "CGST + UTGST" ? splitGst(totalGst, split as GstSplit) : { cgst: 0, sgst: 0, utgst: 0, igst: 0 };
  return {
    items,
    subtotal: round2(subtotal + taxableExtras + pass.taxable),
    discount,
    taxableAmount: round2(taxable + taxableExtras + pass.taxable),
    gstRate: num(fb.gstRate),
    ...taxes,
    totalTax: totalGst,
    tolls,
    grandTotal: round2(fare + tolls + pass.taxable + pass.gst + taxableExtras + extraGst + nonTaxableExtras),
  };
}

export const isBookingPaid = (b?: Booking) => !!b && (b.payment === "Paid" || b.paymentStatus === "Paid");

/** Payment status of an invoice, read live from its booking when available. */
export function livePaymentStatus(inv: Invoice, booking?: Booking): Invoice["paymentStatus"] {
  if (booking) return isBookingPaid(booking) ? "Paid" : "Pending";
  return inv.paymentStatus;
}

export interface BillingDetails {
  name: string;
  gstin: string;
  address: string;
  email: string;
}

export function validateBilling(d: BillingDetails): string {
  if (d.gstin && !isValidGstin(d.gstin)) return "Customer GSTIN is not valid. Check the number (for example 33ABCDE1234F1Z7).";
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) return "Customer email is not valid.";
  return "";
}

/** Loaded when first used, so the line-building helpers stay usable without the server client. */
const callFunction = async <Req, Res>(name: string, data: Req): Promise<Res> => (await import("./callables")).callFunction<Req, Res>(name, data);
const serverError = (e: unknown) => (e instanceof InvoiceActionError ? e : new InvoiceActionError(e instanceof Error ? e.message : "The server could not complete the request."));

export interface IssueOptions {
  documentType?: "Tax invoice" | "Pro forma";
  billing?: BillingDetails;
  /** The staff member checked the entered customer GSTIN. */
  gstinConfirmed?: boolean;
  /** Bill an unverified GSTIN's customer as unregistered. */
  billWithoutGstin?: boolean;
  /** Only where the booking saved no place of supply. */
  confirmedPlaceOfSupply?: string;
  confirmationReason?: string;
}

/** Asks the server to issue the bill: it takes every amount from the booking's saved fare and numbers it. */
export async function createInvoice(params: { booking: Booking } & IssueOptions): Promise<{ id: string; invoiceNumber: string; documentType: string }> {
  const { booking, billing, ...options } = params;
  const billingError = billing ? validateBilling(billing) : "";
  if (billingError) throw new InvoiceActionError(billingError);
  try {
    return await callFunction<unknown, { id: string; invoiceNumber: string; documentType: string }>("issueGstInvoice", { bookingId: booking.id, ...options, ...(billing ? { billing } : {}) });
  } catch (e) { throw serverError(e); }
}

/** Issues an invoice from anywhere (e.g. booking details). */
export const issueInvoiceForBooking = (booking: Booking) => createInvoice({ booking });

/** Voids an invoice on the server (kept for tax records; its number is never reused). */
export async function voidInvoice(inv: Invoice, reason: string): Promise<void> {
  if (reason.trim().length < 5) throw new InvoiceActionError("Enter the reason for voiding this invoice (at least 5 characters).");
  try { await callFunction("voidGstInvoice", { invoiceId: inv.id, reason: reason.trim() }); } catch (e) { throw serverError(e); }
}

/** A credit note for the whole invoice, or for part of its taxable supply. */
export async function issueCreditNote(inv: Invoice, input: { full: boolean; amount?: number; reason: string }): Promise<{ invoiceNumber: string }> {
  if (input.reason.trim().length < 5) throw new InvoiceActionError("Enter the reason for the credit note (at least 5 characters).");
  try { return await callFunction<unknown, { invoiceNumber: string }>("issueGstCreditNote", { invoiceId: inv.id, ...input, reason: input.reason.trim() }); } catch (e) { throw serverError(e); }
}

/** Indian-English amount in words, e.g. "Rupees One Thousand Two Hundred Only". */
export function amountInWords(amount: number): string {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (n: number) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ""}`);
  const words = (n: number): string => {
    if (n === 0) return "";
    const parts: string[] = [];
    const crore = Math.floor(n / 10000000);
    const lakh = Math.floor((n % 10000000) / 100000);
    const thousand = Math.floor((n % 100000) / 1000);
    const hundred = Math.floor((n % 1000) / 100);
    const rest = n % 100;
    if (crore) parts.push(`${words(crore)} Crore`);
    if (lakh) parts.push(`${two(lakh)} Lakh`);
    if (thousand) parts.push(`${two(thousand)} Thousand`);
    if (hundred) parts.push(`${ones[hundred]} Hundred`);
    if (rest) parts.push(`${parts.length ? "and " : ""}${two(rest)}`);
    return parts.join(" ");
  };
  const rupees = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - rupees) * 100);
  const r = words(rupees) || "Zero";
  return `Rupees ${r}${paise ? ` and ${two(paise)} Paise` : ""} Only`;
}
