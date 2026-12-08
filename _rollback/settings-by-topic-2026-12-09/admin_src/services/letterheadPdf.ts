// A page on the company letterhead: blank (to print and write on), or with a date, an address block, a subject and a message.
import { jsPDF } from "jspdf";
import { writer } from "./gstPdf";
import { drawLetterFooter, drawLetterhead, loadLetterheadLogo, type LetterheadCompany } from "./pdfLetterhead";

export interface LetterheadInput {
  company: LetterheadCompany;
  /** Shown as written, e.g. 07 Dec 2026. Empty = no date line. */
  date: string;
  /** Who the letter is for: name and address, one line each. */
  to: string;
  subject: string;
  body: string;
  /** Name under the signature space. */
  signatory: string;
}

const W = 210, H = 297, M = 20, RIGHT = W - M, CW = RIGHT - M;
const LINE = 5.4;

export const isBlankLetterhead = (i: LetterheadInput) => !i.to.trim() && !i.subject.trim() && !i.body.trim();

export function buildLetterheadPdf(i: LetterheadInput): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const w = writer(doc);
  let y = drawLetterhead(doc, w, i.company, { margin: M });
  drawLetterFooter(doc, w, i.company, M);
  if (isBlankLetterhead(i)) return doc;

  const ensure = (h: number) => {
    if (y + h <= H - 24) return;
    doc.addPage();
    drawLetterFooter(doc, w, i.company, M);
    y = 24;
  };
  doc.setTextColor(0, 0, 0);
  if (i.date.trim()) { w.put(`Date: ${i.date.trim()}`, RIGHT, y, { size: 10, align: "right" }); y += 8; }
  if (i.to.trim()) {
    w.put("To,", M, y, { size: 10.5 }); y += LINE;
    for (const row of i.to.split("\n")) for (const r of w.wrap(row.trim(), CW, 10.5)) { ensure(LINE); w.put(r, M, y, { size: 10.5 }); y += LINE; }
    y += 4;
  }
  if (i.subject.trim()) {
    for (const r of w.wrap(`Subject: ${i.subject.trim()}`, CW, 10.5, true)) { ensure(LINE); w.put(r, M, y, { size: 10.5, bold: true }); y += LINE; }
    y += 3;
  }
  for (const para of i.body.split("\n")) {
    if (!para.trim()) { y += LINE * 0.6; continue; }
    for (const r of w.wrap(para.trim(), CW, 10.5)) { ensure(LINE); w.put(r, M, y, { size: 10.5 }); y += LINE; }
    y += 1.2;
  }
  ensure(34);
  y += 8;
  w.put("Yours faithfully,", M, y, { size: 10.5 });
  y += 24;
  w.put(i.signatory.trim() || "Authorised signatory", M, y, { size: 10.5, bold: true });
  y += LINE;
  w.put(i.company.name || "NESAM CABS", M, y, { size: 10 });
  return doc;
}

export const letterheadFileName = (i: LetterheadInput) => (isBlankLetterhead(i) ? "Letterhead.pdf" : `Letter-${(i.subject.trim() || "letter").replace(/[\/:*?"<>|\s]+/g, "-").slice(0, 40)}.pdf`);

export async function downloadLetterheadPdf(i: LetterheadInput) {
  await loadLetterheadLogo();
  buildLetterheadPdf(i).save(letterheadFileName(i));
}

/** Opens the page in a new browser tab, for printing, without saving it. */
export async function previewLetterheadPdf(i: LetterheadInput) {
  await loadLetterheadLogo();
  const url = URL.createObjectURL(buildLetterheadPdf(i).output("blob"));
  window.open(url, "_blank", "noopener");
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
