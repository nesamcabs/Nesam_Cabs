// The letterhead every office document starts with (letters, the blank letterhead, quotations): the NESAM CABS logo on the left,
// then the address, phone, email, website and GSTIN lined up on the right, and one red rule. Company details come from
// Settings → Company information, so a change there shows on the next document.
import type { jsPDF } from "jspdf";
import type { writer } from "./gstPdf";
import { doc as fsDoc, getDoc } from "firebase/firestore";
import { db } from "./firebase";

export interface LetterheadCompany { name: string; address: string; phone: string; email: string; gstin?: string; website?: string }

type Writer = ReturnType<typeof writer>;
type RGB = [number, number, number];
const RED: RGB = [214, 22, 42];
const GREY: RGB = [71, 84, 103];

// ── The logo ──
const LOGO = { src: "/brand/nesam-logo-line.png", width: 1100 };
const DEFAULT_RATIO = 232 / 960; // height / width of the built-in artwork
let logoRatio = DEFAULT_RATIO;
let logoData: string | undefined;
let loading: Promise<string | undefined> | null = null;

/** Forget the kept logo, so the next document picks up a logo changed in Settings → Company information. */
export function resetLetterheadLogo() { logoData = undefined; loading = null; logoRatio = DEFAULT_RATIO; }

const pictureOf = (src: string) => new Promise<HTMLImageElement | undefined>((done) => {
  const img = new Image();
  img.onload = () => done(img);
  img.onerror = () => done(undefined);
  img.src = src;
});

/** The company logo saved in Settings, else the built-in one, as a picture on white, kept after the first load.
 *  Documents drawn before it has loaded carry the company name in red instead. */
export function loadLetterheadLogo(): Promise<string | undefined> {
  if (logoData) return Promise.resolve(logoData);
  return (loading ??= (async () => {
    let img: HTMLImageElement | undefined;
    let width = LOGO.width;
    try {
      const saved = (await getDoc(fsDoc(db, "settings", "config"))).data()?.companyLogo;
      if (typeof saved === "string" && saved.startsWith("data:image/")) { img = await pictureOf(saved); width = Math.min(LOGO.width, img?.naturalWidth ?? LOGO.width); }
    } catch { /* the built-in logo is used */ }
    if (!img) { img = await pictureOf(LOGO.src); logoRatio = DEFAULT_RATIO; width = LOGO.width; }
    else logoRatio = img.naturalHeight / img.naturalWidth;
    if (!img) { loading = null; return undefined; }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.max(1, Math.round(width * logoRatio));
    const g = canvas.getContext("2d");
    if (!g) { loading = null; return undefined; }
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    logoData = canvas.toDataURL("image/jpeg", 0.92);
    return logoData;
  })());
}

export interface LetterheadOptions {
  /** Left and right margin in mm. */
  margin: number;
  /** Top of the head in mm. */
  top?: number;
  /** Another brand (One Way, People Taxi) has no NESAM logo: its name stands in red instead. */
  brandName?: string;
}

/** Draws the letterhead and returns the y (mm) where the page content may start. */
export function drawLetterhead(doc: jsPDF, w: Writer, c: LetterheadCompany, o: LetterheadOptions): number {
  const W = 210, M = o.margin, RIGHT = W - M, top = o.top ?? 12;
  const useLogo = !!logoData && !o.brandName;
  // 62 mm wide at most and 22 mm tall at most, so a square logo does not push the address off the page.
  const logoW = Math.min(62, 22 / logoRatio), logoH = logoW * logoRatio;
  let leftBottom = top;
  if (useLogo) {
    doc.addImage(logoData!, logoData!.startsWith("data:image/png") ? "PNG" : "JPEG", M, top, logoW, logoH);
    leftBottom = top + logoH;
  } else {
    doc.setTextColor(...RED);
    w.put((o.brandName || c.name || "NESAM CABS").toUpperCase(), M, top + 8, { size: 17, bold: true });
    leftBottom = top + 11;
  }

  // Right block: address, then phone / email, website, GSTIN, each on its own line.
  const textW = RIGHT - (M + logoW + 8);
  const lines: { text: string; bold?: boolean }[] = [];
  for (const row of w.wrap(c.address.split("\n").map((s) => s.trim()).filter(Boolean).join(", "), textW, 8.5)) if (row) lines.push({ text: row });
  if (c.phone) lines.push({ text: `Phone: ${c.phone}` });
  if (c.email) lines.push({ text: `Email: ${c.email}` });
  if (c.website) lines.push({ text: c.website });
  if (c.gstin) lines.push({ text: `GSTIN: ${c.gstin}`, bold: true });
  const step = 4.1;
  let y = top + Math.max(2.6, (logoH - lines.length * step) / 2 + 2.6);
  doc.setTextColor(...GREY);
  for (const l of lines) { w.put(l.text, RIGHT, y, { size: 8.5, bold: l.bold, align: "right" }); y += step; }
  const bottom = Math.max(leftBottom, y - step + 2);

  doc.setDrawColor(...RED);
  doc.setLineWidth(0.7);
  doc.line(M, bottom + 3, RIGHT, bottom + 3);
  doc.setLineWidth(0.2);
  doc.setTextColor(0, 0, 0);
  return bottom + 10;
}

/** A thin footer on every page: company name, phone and email in one grey line above a hairline. */
export function drawLetterFooter(doc: jsPDF, w: Writer, c: LetterheadCompany, margin: number, brandName?: string) {
  const W = 210, H = 297;
  const line = [brandName || c.name, c.phone && `Phone: ${c.phone}`, c.email].filter(Boolean).join("   |   ");
  if (!line) return;
  doc.setDrawColor(225, 228, 232);
  doc.line(margin, H - 14, W - margin, H - 14);
  doc.setTextColor(...GREY);
  w.put(line, W / 2, H - 9.5, { size: 8, align: "center" });
  doc.setTextColor(0, 0, 0);
}
