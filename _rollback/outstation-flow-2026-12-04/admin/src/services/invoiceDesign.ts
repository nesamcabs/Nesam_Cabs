// The invoice design the office picks (Invoices → Invoice design), saved in settings/invoice_design.
// It changes only how a bill is drawn. Company, customer, tax and amounts always come from the issued document.
import { jsPDF } from "jspdf";
import { amountInWords } from "./invoiceService";
import { buildGstPdf, documentTitle, money, stateCodeOf, stateLabel, totalRows, writer, type PdfBuilder, type Signature } from "./gstPdf";
import type { Invoice } from "../types";

/** The ten designs, in the order the office sees them; "standard" is the layout bills had before. */
export const DESIGNS = ["classic", "band", "route", "centred", "side", "framed", "minimal", "bold", "soft", "ticket"] as const;
export type InvoiceTemplate = (typeof DESIGNS)[number] | "standard";
export type InvoiceLogo = "both" | "wordmark" | "emblem" | "none";
export type InvoiceColour = "logo" | "deep";

export interface InvoiceDesign {
  template: InvoiceTemplate;
  colour: InvoiceColour;
  logo: InvoiceLogo;
  website: string;
  /** Footer lines under the totals (cancellation rules, bill queries). */
  note: string;
  showDriver: boolean;
  showVehicleNumber: boolean;
  showDistance: boolean;
  computerNote: boolean;
}

export const TEMPLATE_NAMES: Record<InvoiceTemplate, string> = {
  classic: "1 · Classic ledger", band: "2 · Red header", route: "3 · Route timeline", centred: "4 · Centred", side: "5 · Side strip",
  framed: "6 · Boxed form", minimal: "7 · Minimal", bold: "8 · Big title", soft: "9 · Soft panels", ticket: "10 · Summary tiles", standard: "Old design",
};

/** Until the office saves a choice, bills keep the old design. */
export const DEFAULT_DESIGN: InvoiceDesign = {
  template: "standard", colour: "logo", logo: "both", website: "www.nesamcabs.com",
  note: "Cancellation and refund rules: www.nesamcabs.com/legal\nBill queries: contact us with your invoice number.",
  showDriver: true, showVehicleNumber: true, showDistance: true, computerNote: true,
};

export function readDesign(saved: Record<string, unknown> | null | undefined): InvoiceDesign {
  const s = saved ?? {};
  const one = <T extends string>(v: unknown, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or);
  const text = (v: unknown, or: string, max: number) => (typeof v === "string" ? v.slice(0, max) : or);
  const flag = (v: unknown, or: boolean) => (typeof v === "boolean" ? v : or);
  const d = DEFAULT_DESIGN;
  return {
    template: one(s.template, [...DESIGNS, "standard"] as const, d.template),
    colour: one(s.colour, ["logo", "deep"] as const, d.colour),
    logo: one(s.logo, ["both", "wordmark", "emblem", "none"] as const, d.logo),
    website: text(s.website, d.website, 80),
    note: text(s.note, d.note, 500),
    showDriver: flag(s.showDriver, d.showDriver),
    showVehicleNumber: flag(s.showVehicleNumber, d.showVehicleNumber),
    showDistance: flag(s.showDistance, d.showDistance),
    computerNote: flag(s.computerNote, d.computerNote),
  };
}

// ── Logos ──
export interface Art { emblem?: string; wordmark?: string }
const EMBLEM = { src: "/brand/nesam-emblem.png", width: 320 };
const WORDMARK = { src: "/brand/nesam-wordmark.png", width: 900 };
const WORDMARK_RATIO = 232 / 1444;

/** A logo as a small JPEG on white, so each PDF stays light. */
const picture = ({ src, width }: { src: string; width: number }) => new Promise<string | undefined>((done) => {
  const img = new Image();
  img.onload = () => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.round((width * img.naturalHeight) / img.naturalWidth);
    const g = canvas.getContext("2d");
    if (!g) return done(undefined);
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    done(canvas.toDataURL("image/jpeg", 0.92));
  };
  img.onerror = () => done(undefined);
  img.src = src;
});

let art: Promise<Art> | null = null;
export const loadArt = (): Promise<Art> =>
  (art ??= Promise.all([picture(EMBLEM), picture(WORDMARK)]).then(([emblem, wordmark]) => {
    if (!emblem || !wordmark) art = null; // try again next time
    return { emblem, wordmark };
  }));

// ── Drawing ──
type RGB = [number, number, number];
const COLOURS: Record<InvoiceColour, RGB> = { logo: [229, 62, 47], deep: [200, 24, 31] };
const INK: RGB = [31, 36, 48], GREY: RGB = [95, 101, 114], WHITE: RGB = [255, 255, 255], LINE: RGB = [225, 228, 234];
const W = 210, H = 297, RIGHT = W - 14;

/** What sets one design apart. Every design prints the same details. */
interface Layout {
  head: "left" | "band" | "centred" | "title";
  edge?: "side" | "frame" | "top";
  /** A line closing the header. */
  rule?: "accent" | "thin";
  /** The amount shown large before the details. */
  hero?: "strip" | "tiles";
  parties: "boxes" | "cards" | "plain" | "route" | "tinted" | "rows";
  table: "tint" | "line" | "solid" | "grid" | "zebra" | "quiet";
  total: "bar" | "lines" | "box";
}
const LAYOUTS: Record<(typeof DESIGNS)[number], Layout> = {
  classic: { head: "left", rule: "accent", parties: "boxes", table: "tint", total: "bar" },
  band: { head: "band", hero: "strip", parties: "cards", table: "tint", total: "bar" },
  route: { head: "left", rule: "thin", parties: "route", table: "line", total: "bar" },
  centred: { head: "centred", parties: "plain", table: "line", total: "lines" },
  side: { head: "left", edge: "side", rule: "thin", parties: "plain", table: "zebra", total: "bar" },
  framed: { head: "left", edge: "frame", rule: "accent", parties: "boxes", table: "grid", total: "box" },
  minimal: { head: "left", parties: "plain", table: "quiet", total: "lines" },
  bold: { head: "title", rule: "accent", parties: "rows", table: "solid", total: "bar" },
  soft: { head: "left", edge: "top", parties: "tinted", table: "zebra", total: "box" },
  ticket: { head: "left", rule: "thin", hero: "tiles", parties: "route", table: "solid", total: "box" },
};

function drawDesign(inv: Invoice, signature: Signature | null | undefined, d: InvoiceDesign, pictures: Art, brandLogo: boolean): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const { wrap, put, block } = writer(doc);
  const look = LAYOUTS[d.template === "standard" ? "classic" : d.template];
  const M = look.edge === "side" ? 19 : 14, FULL = RIGHT - M;
  const accent = COLOURS[d.colour];
  const tint = accent.map((v) => Math.round(255 - (255 - v) * 0.09)) as RGB;
  const ink = (c: RGB) => doc.setTextColor(c[0], c[1], c[2]);
  const fill = (c: RGB) => doc.setFillColor(c[0], c[1], c[2]);
  const stroke = (c: RGB, width = 0.2) => { doc.setDrawColor(c[0], c[1], c[2]); doc.setLineWidth(width); };
  const c = inv.companySnapshot ?? { name: "", gstin: "", address: "", phone: "", email: "" };
  const r = inv.customerSnapshot ?? { name: "" };
  const t = inv.tripSnapshot ?? {};
  const isPaymentReceipt = inv.documentType === "Payment receipt";
  const isVoucher = inv.documentType === "Receipt voucher" || inv.documentType === "Refund voucher";
  const band = look.head === "band";

  const emblem = brandLogo && (d.logo === "both" || d.logo === "emblem") ? pictures.emblem : undefined;
  const wordmark = brandLogo && (d.logo === "both" || d.logo === "wordmark") ? pictures.wordmark : undefined;

  // ── Header: logos, company, document ──
  const address = (c.address || "").split("\n").map((x) => x.trim().replace(/,$/, "")).filter(Boolean).join(", ");
  const contact = [c.phone && `Phone: ${c.phone}`, c.email].filter(Boolean).join("   ");
  const state = stateLabel((c.gstin || "").slice(0, 2));
  const gstinLine = `GSTIN: ${c.gstin}${state ? `   State: ${state}` : ""}`;
  const companyLines = (width: number) => [address, contact, d.website.trim(), gstinLine]
    .filter((x): x is string => !!x).flatMap((line) => wrap(line, width, 8.5));
  const markH = 60 * WORDMARK_RATIO;
  const status = isPaymentReceipt || isVoucher || inv.documentType === "Pro forma" ? ""
    : inv.paymentStatus === "Paid" || (Number(inv.grandTotal) > 0 && Number(inv.balanceAmount) === 0) ? `PAID${inv.payment?.method ? ` - ${inv.payment.method}` : ""}` : "PAYMENT PENDING";
  const meta = [`No: ${inv.invoiceNumber}`, `Date: ${inv.invoiceDate}`, `Booking: ${inv.bookingId}`];
  const title = (width: number, size: number) => wrap(documentTitle(inv), width, size, true);
  let y = look.edge === "top" || look.edge === "frame" ? 15 : 12;

  if (look.head === "centred") {
    const logosW = (emblem ? 17 : 0) + (wordmark ? 60 : 0) + (emblem && wordmark ? 3 : 0);
    let x = (W - logosW) / 2;
    if (emblem) { doc.addImage(emblem, "JPEG", x, y - 3, 17, 17, "emblem"); x += 20; }
    if (wordmark) doc.addImage(wordmark, "JPEG", x, y + (emblem ? 0.7 : 0), 60, markH, "wordmark");
    y += emblem ? 19 : wordmark ? markH + 4 : 2;
    ink(INK);
    for (const line of wrap(c.name || "", FULL, 12, true)) { put(line, W / 2, y, { size: 12, bold: true, align: "center" }); y += 5.2; }
    ink(GREY);
    for (const line of companyLines(150)) { put(line, W / 2, y, { size: 8.5, align: "center" }); y += 3.9; }
    stroke(accent, 0.6);
    doc.line(M, y, RIGHT, y);
    y += 6.5;
    ink(accent);
    for (const line of title(FULL, 13)) { put(line, W / 2, y, { size: 13, bold: true, align: "center" }); y += 5.4; }
    ink(INK);
    y = block(meta.join("     "), W / 2 - Math.min(FULL, 150) / 2, y, 150, { size: 9 });
    ink(GREY);
    put("Original for recipient", W / 2, y + 0.6, { size: 7.5, align: "center" });
    y += 3;
    stroke(accent, 0.6);
    doc.line(M, y, RIGHT, y);
    y += 1;
  } else if (look.head === "title") {
    let left = y + 8;
    ink(accent);
    for (const line of title(80, 22)) { put(line, M, left, { size: 22, bold: true }); left += 9; }
    ink(GREY);
    put("Original for recipient", M, left - 2.5, { size: 8 });
    ink(INK);
    meta.forEach((line, i) => put(line, M, left + 3 + i * 4.6, { size: i ? 9 : 10.5, bold: !i }));
    left += 3 + meta.length * 4.6;
    let right = y;
    const wide = wordmark ? 56 : 0;
    if (wordmark) doc.addImage(wordmark, "JPEG", RIGHT - wide, right + (emblem ? 1.5 : 0), wide, wide * WORDMARK_RATIO, "wordmark");
    if (emblem) doc.addImage(emblem, "JPEG", RIGHT - wide - (wordmark ? 16 : 13), right - 1, 13, 13, "emblem");
    right += wordmark || emblem ? 17 : 4;
    ink(INK);
    for (const line of wrap(c.name || "", 90, 11, true)) { put(line, RIGHT, right, { size: 11, bold: true, align: "right" }); right += 4.8; }
    ink(GREY);
    for (const line of companyLines(90)) { put(line, RIGHT, right, { size: 8.5, align: "right" }); right += 3.9; }
    y = Math.max(left, right) + 1;
  } else {
    const textX = M + (emblem ? 26 : 0);
    const textW = 134 - textX;
    const details = companyLines(textW);
    const nameLines = wrap(c.name || "", textW, 11.5, true);
    const top = band ? 9 : y;
    const headH = Math.max((wordmark ? markH + 3 : 0) + nameLines.length * 5 + details.length * 3.9 + 3, emblem ? 25 : 18);
    const titleLines = title(58, 14);
    if (band) {
      fill(accent);
      doc.rect(0, 0, W, top + Math.max(headH, titleLines.length * 6 + 21) + 6, "F");
    }
    if (emblem) {
      if (band) { fill(WHITE); doc.circle(M + 11, top + 11, 12.5, "F"); }
      doc.addImage(emblem, "JPEG", M + (band ? 2 : 0), top + (band ? 2 : 0), band ? 18 : 22, band ? 18 : 22, "emblem");
    }
    let at = top;
    if (wordmark) {
      doc.addImage(wordmark, "JPEG", textX, at, 60, markH, "wordmark");
      at += markH + 3;
    }
    at += 3.6;
    ink(band ? WHITE : INK);
    for (const line of nameLines) { put(line, textX, at, { size: 11.5, bold: true }); at += 5; }
    ink(band ? WHITE : GREY);
    for (const line of details) { put(line, textX, at, { size: 8.5 }); at += 3.9; }

    let side = top + 6;
    ink(band ? WHITE : accent);
    for (const line of titleLines) { put(line, RIGHT, side, { size: 14, bold: true, align: "right" }); side += 6; }
    ink(band ? WHITE : GREY);
    put("Original for recipient", RIGHT, side - 1, { size: 8, align: "right" });
    ink(band ? WHITE : INK);
    put(meta[0], RIGHT, side + 5, { size: 10, bold: true, align: "right" });
    put(meta[1], RIGHT, side + 10, { size: 9, align: "right" });
    put(meta[2], RIGHT, side + 14.5, { size: 9, align: "right" });
    y = Math.max(top + headH, side + 17) + (band ? 6 : 1);
  }
  ink(INK);

  if (inv.invoiceStatus === "Cancelled") {
    ink(accent);
    y = block(`CANCELLED / VOID${inv.voidReason ? ` - ${inv.voidReason}` : ""}`, M, y + 7, FULL, { size: 12, bold: true }) - 1;
    ink(INK);
  }
  if (look.rule) {
    stroke(look.rule === "accent" ? accent : LINE, look.rule === "accent" ? 0.8 : 0.3);
    doc.line(M, y + 1, RIGHT, y + 1);
  }
  y += 6;

  if (look.hero === "strip") {
    fill(tint);
    doc.roundedRect(M, y - 2, FULL, 17, 2.5, 2.5, "F");
    ink(GREY);
    put(isPaymentReceipt || isVoucher ? "Amount" : "Grand total", M + 5, y + 3.5, { size: 8 });
    ink(accent);
    put(money(inv.grandTotal), M + 5, y + 11.5, { size: 18, bold: true });
    if (status) put(status, RIGHT - 5, y + 8, { size: 9.5, bold: true, align: "right" });
    y += 23;
  } else if (look.hero === "tiles") {
    const tiles: [string, string][] = [
      [isPaymentReceipt || isVoucher ? "Amount" : "Grand total", money(inv.grandTotal)],
      ["Payment", status || "-"],
      Number(t.distanceKm) > 0 && d.showDistance ? ["Distance", `${t.distanceKm} km`] : ["Travel date", t.travelDate || "-"],
    ];
    const width = (FULL - 8) / 3;
    tiles.forEach(([label, value], i) => {
      const x = M + i * (width + 4);
      fill(i ? tint : accent);
      doc.roundedRect(x, y - 2, width, 17, 2.5, 2.5, "F");
      ink(i ? GREY : WHITE);
      put(label, x + width / 2, y + 3.5, { size: 8, align: "center" });
      ink(i ? INK : WHITE);
      put(wrap(value, width - 6, 12, true)[0] ?? "", x + width / 2, y + 11, { size: 12, bold: true, align: "center" });
    });
    ink(INK);
    y += 23;
  }

  // ── Parties, supply and trip ──
  const place = inv.placeOfSupply ? `${inv.placeOfSupply}${stateCodeOf(inv.placeOfSupply) ? ` (${stateCodeOf(inv.placeOfSupply)})` : ""}` : "";
  const billed = [
    r.name, r.phone && `Phone: ${r.phone}`, r.email, r.address,
    r.gstin ? `GSTIN: ${r.gstin}` : "GSTIN: Unregistered", r.gstin && stateLabel(r.gstin.slice(0, 2)) && `State: ${stateLabel(r.gstin.slice(0, 2))}`,
  ];
  const supply = [
    place && `Place of supply: ${place}`,
    !isPaymentReceipt && inv.documentType !== "Bill of supply" && `Tax payable on reverse charge: ${(inv as Invoice & { reverseCharge?: string }).reverseCharge || "No"}`,
    inv.documentType === "Pro forma" && "Pro forma only: not a tax invoice.",
    inv.originalInvoiceNumber && `Against: ${inv.originalInvoiceNumber}${inv.originalInvoiceDate ? ` dated ${inv.originalInvoiceDate}` : ""}`,
    inv.payment?.method && `Payment: ${[inv.payment.method, inv.payment.reference, inv.payment.date].filter(Boolean).join(" / ")}`,
    inv.payment?.collectedBy && `Collected by: ${inv.payment.collectedBy}`,
  ];
  const service = t.service && `${t.service}${t.vehicle ? ` (${t.vehicle})` : ""}`;
  const vehicle = d.showVehicleNumber && t.vehicleNumber && `Vehicle no: ${t.vehicleNumber}`;
  const driver = d.showDriver && t.driverName && `Driver: ${t.driverName}`;
  const distance = d.showDistance && Number(t.distanceKm) > 0 && `Distance: ${t.distanceKm} km`;
  const travel = t.travelDate && `Travel: ${t.travelDate} ${t.travelTime || ""}`.trim();
  const trip = [service, (t.pickup || t.drop) && `Route: ${t.pickup || "-"} -> ${t.drop || "-"}`, travel, vehicle, driver, distance];
  const billedHeading = isPaymentReceipt ? "RECEIVED FROM" : "BILLED TO";

  type Rows = (string | false | undefined)[];
  /** A heading and its lines; returns where it ends. */
  const column = (x: number, yTop: number, width: number, heading: string, rows: Rows) => {
    ink(accent);
    put(heading, x, yTop, { size: 7.5, bold: true });
    ink(INK);
    let end = yTop + 4.6;
    for (const row of rows) if (row) end = block(row, x, end, width, { size: 8.5 }) + 0.4;
    return end;
  };

  if (look.parties === "route") {
    const left = column(M, y, 100, billedHeading, billed);
    let side = y;
    if (!look.hero) {
      ink(GREY);
      put("Amount", RIGHT, side, { size: 8, align: "right" });
      ink(accent);
      put(money(inv.grandTotal), RIGHT, side + 9, { size: 20, bold: true, align: "right" });
      side += 14;
      if (status) { put(status, RIGHT, side, { size: 8.5, bold: true, align: "right" }); side += 5; }
    }
    ink(INK);
    for (const row of supply) if (row) for (const line of wrap(row, 70, 8.5)) { put(line, RIGHT, side, { size: 8.5, align: "right" }); side += 4.2; }
    y = Math.max(left, side) + 3;
    if (t.pickup || t.drop) {
      const stop = (name: string, note: string, end: boolean) => {
        const startY = y;
        stroke(accent, 0.8);
        fill(end ? accent : WHITE);
        doc.circle(M + 2, y - 1.1, 1.5, "FD");
        ink(INK);
        y = block(name, M + 8, y, FULL - 8, { size: 9.5, bold: true });
        if (note) { ink(GREY); y = block(note, M + 8, y, FULL - 8, { size: 8 }); ink(INK); }
        return startY;
      };
      const first = stop(t.pickup || "-", travel || "", false);
      y += 3;
      const second = y;
      stroke(accent, 0.5);
      doc.setLineDashPattern([1, 1], 0);
      doc.line(M + 2, first + 0.8, M + 2, second - 3);
      doc.setLineDashPattern([], 0);
      stop(t.drop || "-", "", true);
      y += 1;
    }
    const summary = [service, vehicle, driver, distance].filter(Boolean).join("   |   ");
    if (summary) { y += 2; ink(INK); y = block(summary, M, y, FULL, { size: 8.5 }) + 1; }
    y += 2;
  } else if (look.parties === "rows") {
    for (const [heading, rows] of [[billedHeading, billed], ["SUPPLY DETAILS", supply], ["TRIP", trip]] as [string, Rows][]) {
      ink(accent);
      put(heading, M, y, { size: 8, bold: true });
      ink(INK);
      y = block(rows.filter(Boolean).join("   |   "), M + 36, y, FULL - 36, { size: 8.5 }) + 1;
      stroke(LINE);
      doc.line(M, y - 1.5, RIGHT, y - 1.5);
      y += 3.5;
    }
    y += 1;
  } else {
    const gap = look.parties === "boxes" ? 0 : 4;
    const width = (FULL - gap * 2) / 3;
    const boxes: [string, Rows][] = [[billedHeading, billed], ["SUPPLY DETAILS", supply], ["TRIP", trip]];
    const draw = () => Math.max(...boxes.map(([heading, rows], i) => column(M + i * (width + gap) + (look.parties === "plain" && !i ? 0 : 3), y + 2, width - 6, heading, rows))) + 1;
    let end: number;
    if (look.parties === "tinted") {
      // The fill goes under the words: measure with the same wrapping, then paint and write.
      const tall = Math.max(...boxes.map(([, rows]) => rows.reduce<number>((h, row) => (row ? h + wrap(row, width - 6, 8.5).length * 8.5 * 0.45 + 0.4 : h), 4.6))) + y + 3;
      fill(tint);
      boxes.forEach((_, i) => doc.roundedRect(M + i * (width + gap), y - 3, width, tall - y + 3, 2.5, 2.5, "F"));
      draw();
      end = tall;
    } else {
      end = draw();
      stroke(LINE);
      boxes.forEach((_, i) => {
        const x = M + i * (width + gap);
        if (look.parties === "cards") doc.roundedRect(x, y - 3, width, end - y + 3, 2.5, 2.5, "S");
        else if (look.parties === "boxes") doc.rect(x, y - 3, width, end - y + 3, "S");
        else if (i) doc.line(x - 2, y - 2, x - 2, end - 1);
      });
    }
    y = end + 4;
  }

  // ── Lines ──
  const head = () => {
    if (look.table === "tint" || look.table === "zebra") { fill(tint); doc.rect(M, y, FULL, 7, "F"); }
    if (look.table === "solid") { fill(accent); doc.rect(M, y, FULL, 7, "F"); }
    if (look.table === "grid") { fill(tint); stroke(accent, 0.3); doc.rect(M, y, FULL, 7, "FD"); }
    ink(look.table === "solid" ? WHITE : look.table === "quiet" ? GREY : accent);
    put("#", M + 2, y + 4.8, { size: 8, bold: true });
    put("DESCRIPTION", M + 10, y + 4.8, { size: 8, bold: true });
    put("SAC", 150, y + 4.8, { size: 8, bold: true, align: "center" });
    put("AMOUNT", RIGHT - 2, y + 4.8, { size: 8, bold: true, align: "right" });
    if (look.table === "line" || look.table === "quiet") {
      stroke(look.table === "line" ? accent : INK, look.table === "line" ? 0.5 : 0.3);
      doc.line(M, y + 7, RIGHT, y + 7);
    }
    ink(INK);
    y += 11.5;
  };
  const room = (needed: number, table = false) => { if (y + needed > H - 18) { doc.addPage(); y = 18; if (table) head(); } };
  room(24);
  head();
  (inv.items || []).forEach((item, i) => {
    const lines = wrap(item.description, 136 - M - 10, 9);
    const rowH = lines.length * 4.1 + 2.7;
    room(rowH + 0.3, true);
    const rowTop = y - 4.5;
    if (look.table === "zebra" && i % 2) { fill([248, 249, 251]); doc.rect(M, rowTop, FULL, rowH, "F"); }
    put(String(i + 1), M + 2, y);
    lines.forEach((line, n) => put(line, M + 10, y + n * 4.1));
    put(item.sacCode || "-", 150, y, { align: "center" });
    put(money(item.amount), RIGHT - 2, y, { align: "right" });
    stroke(LINE);
    if (look.table === "grid") {
      for (const x of [M, M + 8, 138, 162, RIGHT]) doc.line(x, rowTop, x, rowTop + rowH);
      doc.line(M, rowTop + rowH, RIGHT, rowTop + rowH);
    } else if (look.table !== "zebra") doc.line(M, rowTop + rowH, RIGHT, rowTop + rowH);
    y += rowH;
  });

  // ── Totals ──
  const rows = totalRows(inv);
  room(rows.length * 5 + 32);
  y += 2;
  let right = y;
  for (const [label, value] of rows) { put(label, 124, right); put(value, RIGHT - 2, right, { align: "right" }); right += 5; }
  if (look.total === "bar") {
    fill(accent);
    doc.roundedRect(121, right - 2, RIGHT - 121, 10, 2, 2, "F");
    ink(WHITE);
  } else {
    stroke(accent, 0.6);
    if (look.total === "box") doc.roundedRect(121, right - 2, RIGHT - 121, 10, 2, 2, "S");
    else { doc.line(121, right - 2, RIGHT, right - 2); doc.line(121, right + 8, RIGHT, right + 8); }
    ink(accent);
  }
  put(isPaymentReceipt || isVoucher ? "Amount" : "Grand total", 124, right + 4.4, { size: 10.5, bold: true });
  put(money(inv.grandTotal), RIGHT - 3, right + 4.4, { size: 12, bold: true, align: "right" });
  ink(INK);
  right += 13;
  if (!isPaymentReceipt && !isVoucher) {
    put("Paid", 124, right); put(money(inv.paidAmount), RIGHT - 2, right, { align: "right" });
    right += 5;
    put("Balance due", 124, right); put(money(inv.balanceAmount), RIGHT - 2, right, { align: "right" });
    right += 2;
  }
  ink(accent);
  put("AMOUNT IN WORDS", M, y, { size: 7.5, bold: true });
  ink(INK);
  let words = block(amountInWords(inv.grandTotal), M, y + 4.6, 100);
  if (status && !look.hero && look.parties !== "route") { words += 3; ink(accent); put(status, M, words, { size: 10, bold: true }); ink(INK); words += 3; }
  y = Math.max(right, words) + 6;

  // ── Terms ──
  const automatic = isPaymentReceipt ? `This receipt is not a tax invoice.${inv.originalInvoiceNumber ? ` Tax is shown on invoice ${inv.originalInvoiceNumber}.` : ""}`
    : isVoucher ? "The amount shown includes GST." : inv.terms || "";
  const notes = [automatic, ...(isPaymentReceipt || isVoucher ? [] : d.note.split("\n")),
    d.computerNote ? "This is a computer-generated document and does not require a physical signature." : ""]
    .map((x) => x.trim()).filter(Boolean).flatMap((x) => wrap(x, 112, 8));
  room(Math.max(notes.length * 3.8 + 10, 36));
  stroke(LINE);
  doc.line(M, y - 2, RIGHT, y - 2);
  y += 3;
  let end = y;
  ink(GREY);
  for (const line of notes) { put(line, M, end, { size: 8 }); end += 3.8; }
  ink(INK);

  // ── Signature (Rule 46(q) / 50(h) / 51) ──
  const signer = wrap(`For ${c.name}`, 62, 9, true);
  signer.forEach((line, n) => put(line, RIGHT, y + n * 4.2, { bold: true, align: "right" }));
  const below = y + (signer.length - 1) * 4.2;
  if (signature?.image) {
    try {
      const p = doc.getImageProperties(signature.image);
      const scale = Math.min(45 / p.width, 17 / p.height);
      doc.addImage(signature.image, p.fileType, RIGHT - p.width * scale, below + 2, p.width * scale, p.height * scale);
    } catch { /* an unreadable image leaves the space for a hand signature */ }
  }
  if (signature?.name) put(signature.name, RIGHT, below + 23, { align: "right" });
  put("Authorised Signatory", RIGHT, below + 27.5, { size: 8, align: "right" });

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    fill(accent);
    if (look.edge === "side") doc.rect(0, 0, 7, H, "F");
    if (look.edge === "top") doc.rect(0, 0, W, 5, "F");
    if (look.edge === "frame") { stroke(accent, 0.7); doc.rect(7, 7, W - 14, H - 14, "S"); }
    ink(GREY);
    put(`${inv.invoiceNumber}  -  Page ${i} of ${pages}`, W / 2, H - 9, { size: 7, align: "center" });
  }
  return doc;
}

/** The PDF drawer for the chosen design. `brandLogo` says whether a bill may carry the NESAM CABS logos. */
export function designedBuilder(design: InvoiceDesign, pictures: Art, brandLogo: (inv: Invoice) => boolean = () => true): PdfBuilder {
  if (design.template === "standard") return buildGstPdf;
  return (inv, signature) => drawDesign(inv, signature, design, pictures, brandLogo(inv));
}

/** A made-up bill for the preview; the company block is the office's own. */
export function sampleInvoice(company: Invoice["companySnapshot"]): Invoice {
  const item = (description: string, amount: number, sacCode?: string) => ({ description, amount, sacCode });
  return {
    id: "sample", invoiceNumber: "SAMPLE-0000", bookingId: "SAMPLE-BOOKING", invoiceDate: "2026-12-02",
    companySnapshot: {
      ...company,
      name: company.name || "[Company name]", gstin: company.gstin || "[GSTIN]", address: company.address || "[Registered address]",
    },
    customerSnapshot: { name: "Sample Customer", phone: "XXXXX XXXXX", address: "[Customer address]" },
    tripSnapshot: { service: "Round Trip", pickup: "Theni", drop: "Rameswaram", travelDate: "2026-12-01", travelTime: "06:00", vehicle: "Sedan", vehicleNumber: "TN 60 XX 0000", driverName: "Sample Driver", distanceKm: 560 },
    items: [item("Base fare", 6500, "996412"), item("Extra km charge", 780, "996412"), item("Waiting charge", 150, "996412"), item("Driver allowance", 800, "996412"), item("Toll and parking (reimbursement, not taxable)", 740)],
    subtotal: 8230, discount: 200, taxableAmount: 8030, gstRate: 0.05, cgst: 200.75, sgst: 200.75, taxSplit: "CGST + SGST", totalTax: 401.5,
    grandTotal: 9171.5, paidAmount: 9171.5, balanceAmount: 0, paymentStatus: "Paid", invoiceStatus: "Issued", documentType: "Tax invoice",
    placeOfSupply: "Tamil Nadu", payment: { method: "UPI" }, terms: "Computer-generated tax invoice. Passenger transportation under SAC 996412.",
  };
}
