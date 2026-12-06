// Draws an office letter or form as one A4 PDF from the saved values only, so a download always
// matches what was approved. Plain red and white; no logo, no black fills.
import { jsPDF } from "jspdf";
import { writer } from "./gstPdf";
import { fmtDate, type Block, type Built, type Company, type LetterDef, type Values } from "../domain/staffLetters";

export interface LetterPdfInput {
  def: LetterDef;
  values: Values;
  refNo: string;
  approved: boolean;
  approvedByName?: string;
  approvedOn?: string;
  company: Company;
  ownerName: string;
}

const W = 210, H = 297, M = 18, RIGHT = W - M, CW = RIGHT - M;
const RED: [number, number, number] = [214, 22, 42];
const TINT: [number, number, number] = [253, 236, 238];
const GREY: [number, number, number] = [102, 112, 133];
const RULE: [number, number, number] = [225, 228, 232];
const LINE = 5.2;

export function buildLetterPdf(i: LetterPdfInput): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const w = writer(doc);
  const built: Built = i.def.build(i.values, { company: i.company, ownerName: i.ownerName });
  const text = (c: [number, number, number] | [number]) => (c.length === 1 ? doc.setTextColor(c[0]) : doc.setTextColor(c[0], c[1], c[2]));
  const letterDate = fmtDate(i.values.date);
  let y = 0;

  const head = (first: boolean) => {
    text(RED);
    w.put((i.company.name || "NESAM CABS").toUpperCase(), M, 20, { size: first ? 16 : 11, bold: true });
    y = first ? 25.5 : 25;
    if (first) {
      text(GREY);
      const lines = [i.company.address.split("\n").map((s) => s.trim()).filter(Boolean).join(", "), [i.company.phone && `Phone: ${i.company.phone}`, i.company.email].filter(Boolean).join("   ")].filter(Boolean);
      for (const l of lines) for (const row of w.wrap(l, CW, 8.5)) { w.put(row, M, y, { size: 8.5 }); y += 4; }
    }
    doc.setDrawColor(...RED); doc.setLineWidth(0.6); doc.line(M, y + 1, RIGHT, y + 1);
    y += 8;
    text([0]);
  };
  const ensure = (h: number) => { if (y + h > H - 24) { doc.addPage(); head(false); } };

  head(true);

  // Title, reference and date
  text(RED);
  w.put(built.title, W / 2, y + 2, { size: 12.5, bold: true, align: "center" });
  y += 9;
  text(GREY);
  w.put(`Ref: ${i.refNo}`, M, y, { size: 9 });
  if (letterDate) w.put(`Date: ${letterDate}`, RIGHT, y, { size: 9, align: "right" });
  y += 8;
  text([0]);

  if (built.card) {
    drawCard(doc, w, built.card, i.company, y);
    y += 62;
    text(GREY);
    w.put("Front on the left, back on the right. Print at 100% and cut along the border.", M, y, { size: 8.5 });
    text([0]);
  } else {
    if (built.salutation) { y = para(built.salutation, true); }
    for (const b of built.blocks) y = drawBlock(b);
    y = signatures();
  }

  // Page numbers, the draft mark
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    if (!i.approved) {
      const g = doc as unknown as { GState: new (o: { opacity: number }) => unknown; setGState: (s: unknown) => void };
      g.setGState(new g.GState({ opacity: 0.09 }));
      doc.setTextColor(...RED); doc.setFont("helvetica", "bold"); doc.setFontSize(96);
      doc.text("DRAFT", W / 2, H / 2 + 20, { align: "center", angle: 40 });
      g.setGState(new g.GState({ opacity: 1 }));
    }
    doc.setDrawColor(...RULE); doc.setLineWidth(0.25); doc.line(M, H - 16, RIGHT, H - 16);
    text(GREY);
    w.put(i.refNo, M, H - 11, { size: 8 });
    w.put(`Page ${p} of ${pages}`, RIGHT, H - 11, { size: 8, align: "right" });
  }
  return doc;

  // ── blocks ──
  function para(t: string, bold = false, size = 10) {
    for (const row of w.wrap(t, CW, size, bold)) { ensure(LINE); w.put(row, M, y, { size, bold }); y += LINE; }
    return y + 2.2;
  }
  function drawBlock(b: Block): number {
    switch (b.t) {
      case "space": return y + b.mm;
      case "p": return para(b.text, !!b.bold);
      case "h": { ensure(10); text(RED); w.put(b.text, M, y + 1, { size: 10, bold: true }); text([0]); return y + 6; }
      case "list": {
        b.items.forEach((it, n) => {
          const rows = w.wrap(it, CW - 8, 10);
          ensure(rows.length * LINE + 1);
          w.put(`${n + 1}.`, M, y, { size: 10 });
          for (const r of rows) { w.put(r, M + 8, y, { size: 10 }); y += LINE; }
          y += 1;
        });
        return y + 1.5;
      }
      case "rows": {
        const lw = 54;
        for (const [k, val] of b.rows) {
          const vr = w.wrap(val, CW - lw - 4, 10);
          const h = Math.max(vr.length, 1) * 4.8 + 2.2;
          ensure(h);
          text(GREY); w.put(k, M + 2, y + 1, { size: 9, bold: true }); text([0]);
          vr.forEach((r, n) => w.put(r, M + lw, y + 1 + n * LINE, { size: 10 }));
          doc.setDrawColor(...RULE); doc.setLineWidth(0.2); doc.line(M, y + h - 3, RIGHT, y + h - 3);
          y += h;
        }
        return y + 3;
      }
      case "table": return table(b);
    }
  }
  function table(b: Extract<Block, { t: "table" }>): number {
    const n = b.head.length;
    let widths = b.widths ?? [];
    if (widths.length !== n) { const other = n === 2 ? 52 : 36; widths = [CW - other * (n - 1), ...Array(n - 1).fill(other)]; }
    const k = CW / widths.reduce((s, x) => s + x, 0);
    widths = widths.map((x) => x * k);
    const xs = widths.reduce<number[]>((a, x, idx) => (a.push(idx ? a[idx - 1] + widths[idx - 1] : M), a), []);
    const cell = (t: string, c: number, yy: number, bold: boolean, size = 9.5) => {
      const right = b.right?.includes(c);
      const rows = w.wrap(t, widths[c] - 5, size, bold);
      rows.forEach((r, j) => w.put(r, right ? xs[c] + widths[c] - 2.5 : xs[c] + 2.5, yy + j * 4.5, { size, bold, align: right ? "right" : "left" }));
      return rows.length;
    };
    ensure(20);
    doc.setFillColor(...TINT); doc.rect(M, y - 4, CW, 8, "F");
    text(RED); b.head.forEach((h, c) => cell(h, c, y + 1, true, 9)); text([0]);
    y += 8;
    b.rows.forEach((row, ri) => {
      const last = !!b.foot && ri === b.rows.length - 1;
      const lines = Math.max(...row.map((t, c) => w.wrap(t, widths[c] - 5, 9.5, !!last).length));
      const h = lines * 4.5 + 2.6;
      ensure(h);
      if (last) { doc.setDrawColor(...RED); doc.setLineWidth(0.5); doc.line(M, y - 3, RIGHT, y - 3); }
      row.forEach((t, c) => cell(t, c, y + 0.5, last));
      doc.setDrawColor(...RULE); doc.setLineWidth(0.2); doc.line(M, y + h - 3.4, RIGHT, y + h - 3.4);
      y += h;
    });
    return y + 3;
  }

  // ── signatures ──
  function signatures(): number {
    const formal = !!(built.closing || built.employeeSign);
    ensure(formal ? 52 : 26);
    y += formal ? 4 : 2;
    if (built.closing) { w.put(built.closing, RIGHT - 70, y, { size: 10 }); }
    y += formal ? 18 : 4;
    doc.setDrawColor(...GREY); doc.setLineWidth(0.3);
    if (built.employeeSign) { doc.line(M, y, M + 66, y); text(GREY); w.put(built.employeeSign, M, y + 5, { size: 8.5 }); w.put("Date:", M, y + 11, { size: 8.5 }); text([0]); }
    if (formal) doc.line(RIGHT - 70, y, RIGHT, y);
    text([0]);
    w.put("Authorised Signatory", RIGHT - 70, y + 5, { size: 9.5, bold: true });
    w.put(i.company.name || "NESAM CABS", RIGHT - 70, y + 10, { size: 9 });
    text(i.approved ? RED : GREY);
    w.put(i.approved ? `Approved by ${i.approvedByName || i.ownerName} on ${i.approvedOn || ""}` : "Draft: not yet approved by the owner", RIGHT - 70, y + 15, { size: 8 });
    text([0]);
    return y + 18;
  }
}

/** Front and back of the card side by side at 85.6 × 54 mm. */
function drawCard(doc: jsPDF, w: ReturnType<typeof writer>, c: NonNullable<Built["card"]>, company: Company, y: number) {
  const cw = 85.6, ch = 54, gap = CW - cw * 2;
  const fx = M, bx = M + cw + gap;
  doc.setLineWidth(0.4); doc.setDrawColor(...RED);
  doc.roundedRect(fx, y, cw, ch, 3, 3, "S");
  doc.roundedRect(bx, y, cw, ch, 3, 3, "S");
  // front
  doc.setFillColor(...RED); doc.roundedRect(fx, y, cw, 11, 3, 3, "F"); doc.rect(fx, y + 6, cw, 5, "F");
  doc.setTextColor(255, 255, 255);
  w.put((company.name || "NESAM CABS").toUpperCase(), fx + cw / 2, y + 7.2, { size: 10.5, bold: true, align: "center" });
  doc.setDrawColor(...RULE); doc.setLineWidth(0.3); doc.rect(fx + 5, y + 16, 24, 30);
  doc.setTextColor(...GREY); w.put("PHOTO", fx + 17, y + 32, { size: 8, align: "center" });
  doc.setTextColor(0);
  w.put(c.name, fx + 33, y + 20, { size: 11, bold: true });
  doc.setTextColor(...RED); w.put(c.designation, fx + 33, y + 26, { size: 9, bold: true });
  doc.setTextColor(...GREY);
  [["Staff ID", c.staffCode], ["Mobile", c.phone], ["Blood", c.blood], ["Valid till", c.validTill]].forEach(([k, v], n) => {
    w.put(`${k}:`, fx + 33, y + 33 + n * 4.6, { size: 8 });
    doc.setTextColor(0); w.put(v, fx + 50, y + 33 + n * 4.6, { size: 8.5 }); doc.setTextColor(...GREY);
  });
  // back
  doc.setTextColor(...RED); w.put("If found, please return to", bx + cw / 2, y + 12, { size: 9, bold: true, align: "center" });
  doc.setTextColor(0);
  let by = y + 19;
  for (const l of [company.name, ...w.wrap(company.address.replace(/\n/g, ", "), cw - 14, 8.5), company.phone && `Phone: ${company.phone}`, company.email]) {
    if (!l) continue;
    w.put(String(l), bx + cw / 2, by, { size: 8.5, align: "center" }); by += 4.6;
  }
  doc.setTextColor(...GREY);
  w.put("This card is company property and must be returned on leaving.", bx + cw / 2, y + ch - 5, { size: 7, align: "center" });
  doc.setTextColor(0);
}

export const letterFileName = (refNo: string) => `${refNo.replace(/[\\/:*?"<>|]+/g, "-")}.pdf`;
export const downloadLetterPdf = (i: LetterPdfInput) => buildLetterPdf(i).save(letterFileName(i.refNo));
/** Opens the PDF in a new browser tab without saving it. */
export function previewLetterPdf(i: LetterPdfInput) {
  const url = URL.createObjectURL(buildLetterPdf(i).output("blob"));
  window.open(url, "_blank", "noopener");
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
