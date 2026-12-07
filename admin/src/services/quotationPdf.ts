// A quotation for a client, made from the fares on the Quick Fare screen: the company letterhead, the trip, one row for each cab
// with its fare, what the fare includes and what is paid extra, and the office's own note. Nothing is saved or sent.
import { jsPDF } from "jspdf";
import { writer } from "./gstPdf";
import { drawLetterFooter, drawLetterhead, loadLetterheadLogo, type LetterheadCompany } from "./pdfLetterhead";

export interface QuotationInput {
  company: LetterheadCompany;
  /** Another brand than Nesam Cabs shows its name in place of the NESAM logo. */
  brandName?: string;
  quoteNo: string;
  /** e.g. 07 Dec 2026 */
  date: string;
  customerName: string;
  customerPhone: string;
  /** Which service: One Way, Round Trip, Local, Rental, Multicity or Airport. */
  service: string;
  route: string;
  /** "08 Dec 2026 • 6:00 AM" */
  when: string;
  /** "Est. 120 km • ~2 hr" or "8h / 80 km" */
  distance: string;
  fuel: string;
  addOns: string[];
  /** extraKm: "Rs. 14/km", or "" when the pricing carries no rate. */
  lines: { vehicle: string; seats: string; extraKm: string; fare: string; note: string }[];
  includes: string[];
  excludes: string[];
  /** The office's own words (validity, payment terms…), as typed. */
  note: string;
  /** A draft quote typed by staff when pricing was not available. */
  draft: boolean;
}

const W = 210, H = 297, M = 18, RIGHT = W - M, CW = RIGHT - M;
const RED: [number, number, number] = [214, 22, 42];
const TINT: [number, number, number] = [253, 236, 238];
const GREY: [number, number, number] = [102, 112, 133];
const RULE: [number, number, number] = [225, 228, 232];

export function buildQuotationPdf(q: QuotationInput): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const w = writer(doc);
  const ink = (c: [number, number, number] | null) => (c ? doc.setTextColor(...c) : doc.setTextColor(0, 0, 0));
  let y = drawLetterhead(doc, w, q.company, { margin: M, brandName: q.brandName });
  drawLetterFooter(doc, w, q.company, M, q.brandName);
  const ensure = (h: number) => {
    if (y + h <= H - 24) return;
    doc.addPage();
    drawLetterFooter(doc, w, q.company, M, q.brandName);
    y = 22;
  };

  // Title, number and date
  ink(RED);
  w.put(q.draft ? "ESTIMATE" : "QUOTATION", W / 2, y, { size: 15, bold: true, align: "center" });
  y += 8;
  ink(GREY);
  w.put(`Quotation no.: ${q.quoteNo}`, M, y, { size: 9.5 });
  w.put(`Date: ${q.date}`, RIGHT, y, { size: 9.5, align: "right" });
  y += 8;

  // Prepared for
  if (q.customerName.trim() || q.customerPhone.trim()) {
    ink(GREY); w.put("Prepared for", M, y, { size: 8.5, bold: true }); y += 5;
    ink(null);
    if (q.customerName.trim()) { w.put(q.customerName.trim(), M, y, { size: 11, bold: true }); y += 5.2; }
    if (q.customerPhone.trim()) { w.put(`Phone: ${q.customerPhone.trim()}`, M, y, { size: 10 }); y += 5.2; }
    y += 3;
  }

  // Trip: one boxed list, label on the left, value on the right, one thin line between rows
  const rows: [string, string][] = [["Service", q.service], ["Route", q.route], ["Date and time", q.when]];
  if (q.distance) rows.push(["Distance", q.distance]);
  if (q.fuel) rows.push(["Fuel", q.fuel]);
  if (q.addOns.length) rows.push(["Add-ons", q.addOns.join(", ")]);
  const LABEL_W = 36;
  const sized = rows.map(([k, v]) => ({ k, rows: w.wrap(v, CW - LABEL_W - 6, 10.5, true) }));
  const boxH = sized.reduce((n, r) => n + r.rows.length * 5.2 + 2.4, 0) + 0.9;
  ensure(boxH + 6);
  doc.setDrawColor(...RULE); doc.setLineWidth(0.3);
  doc.roundedRect(M, y - 3, CW, boxH, 2, 2, "S");
  let ty = y + 2;
  sized.forEach((r, n) => {
    ink(GREY); w.put(r.k, M + 4, ty, { size: 9 });
    ink(n === 0 ? RED : null);
    for (const row of r.rows) { w.put(row, M + 4 + LABEL_W, ty, { size: n === 0 ? 11.5 : 10.5, bold: true }); ty += 5.2; }
    if (n < sized.length - 1) { doc.setDrawColor(...RULE); doc.line(M + 4, ty - 2.4, RIGHT - 4, ty - 2.4); }
    ty += 2.4;
  });
  y += boxH + 6;

  // Fares: Cab on the left, Seats in the middle, Fare on the right
  const SEATS_X = M + CW * 0.52;
  const EXTRA_X = M + CW * 0.72;
  ensure(18);
  doc.setFillColor(...TINT); doc.rect(M, y - 5, CW, 8.4, "F");
  ink(RED);
  w.put("Cab", M + 4, y, { size: 9.5, bold: true });
  w.put("Seats", SEATS_X, y, { size: 9.5, bold: true, align: "center" });
  w.put("Extra km", EXTRA_X, y, { size: 9.5, bold: true, align: "center" });
  w.put("Fare", RIGHT - 4, y, { size: 9.5, bold: true, align: "right" });
  y += 8;
  doc.setDrawColor(...RULE);
  for (const l of q.lines) {
    const name = w.wrap(l.vehicle, CW * 0.42, 10.5, true);
    const note = l.note ? w.wrap(l.note, CW * 0.42, 8.5) : [];
    const h = name.length * 5.2 + note.length * 4;
    ensure(h + 6);
    const mid = y + (h - 5.2) / 2; // Seats and Fare sit level with the middle of the cab's lines
    ink(null);
    let cy = y;
    for (const r of name) { w.put(r, M + 4, cy, { size: 10.5, bold: true }); cy += 5.2; }
    ink(GREY);
    for (const r of note) { w.put(r, M + 4, cy, { size: 8.5 }); cy += 4; }
    ink(null);
    w.put(l.seats || "-", SEATS_X, mid, { size: 10, align: "center" });
    w.put(l.extraKm || "-", EXTRA_X, mid, { size: 10, align: "center" });
    ink(RED);
    w.put(l.fare, RIGHT - 4, mid, { size: 12, bold: true, align: "right" });
    y = cy + 1.6;
    doc.line(M, y, RIGHT, y);
    y += 6;
  }

  // What the fare covers
  const terms = [q.includes.length ? `Includes: ${q.includes.join(", ")}.` : "", q.excludes.length ? `Paid separately, as actuals: ${q.excludes.join(", ")}.` : ""].filter(Boolean);
  if (terms.length) {
    y += 2;
    ink(RED); w.put("What the fare covers", M, y, { size: 9.5, bold: true }); y += 5.2;
    ink(null);
    for (const t of terms) for (const r of w.wrap(t, CW, 9.5)) { ensure(5); w.put(r, M, y, { size: 9.5 }); y += 4.8; }
  }
  if (q.note.trim()) {
    y += 4;
    ink(RED); w.put("Note", M, y, { size: 9.5, bold: true }); y += 5.2;
    ink(null);
    for (const para of q.note.split("\n")) for (const r of w.wrap(para.trim() || " ", CW, 9.5)) { ensure(5); w.put(r, M, y, { size: 9.5 }); y += 4.8; }
  }
  y += 6;
  ink(GREY);
  for (const r of w.wrap(q.draft ? "This is a draft estimate and is not yet confirmed." : "This quotation is for the trip described above. Fares are as shown for the date and details given.", CW, 8.5)) { ensure(5); w.put(r, M, y, { size: 8.5 }); y += 4.2; }
  ink(null);
  return doc;
}

export const quotationFileName = (q: QuotationInput) => `${q.quoteNo.replace(/[\\/:*?"<>|]+/g, "-")}.pdf`;

export async function downloadQuotationPdf(q: QuotationInput) {
  await loadLetterheadLogo();
  buildQuotationPdf(q).save(quotationFileName(q));
}

export async function previewQuotationPdf(q: QuotationInput) {
  await loadLetterheadLogo();
  const url = URL.createObjectURL(buildQuotationPdf(q).output("blob"));
  window.open(url, "_blank", "noopener");
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
