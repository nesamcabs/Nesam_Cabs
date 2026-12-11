// A quotation for a client, made from the fares on the Quick Fare screen: the company letterhead, the trip, one row for each cab
// with its fare, what the fare includes and what is paid extra, and the office's own note. Nothing is saved or sent.
// The look is one of the designs in QUOTATION_DESIGNS; the office picks it in Settings → Nesam Cabs → Quotation (settings/config
// quotationDesign). A new design is one more entry in that list and one more function in DRAWERS.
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
  /** The look. An unknown or missing id is the default design. */
  design?: string;
  /** "09 Dec 2026": printed as "Valid until" when set. */
  validUntil?: string;
  /** Which sections are printed; a missing key keeps the design's usual. */
  show?: Partial<QuotationShow>;
  /** The rule lists the office has rewritten; a missing list prints the standard one. */
  rules?: QuotationRules;
  /** The closing line; "" prints none, missing prints the standard one. A draft keeps its own warning. */
  footer?: string;
}

// ── The designs ──
export const QUOTATION_DESIGNS = [
  { id: "q1", name: "Fare cards", about: "The route is the heading and every cab is its own card. Rules in two columns. One page." },
  { id: "q2", name: "Left rail", about: "Quotation details sit in a narrow left column; the fares and rules fill the right." },
  { id: "q3", name: "Journey line", about: "A rose band carries the title. From and To are joined by a distance line." },
  { id: "q4", name: "Two pages", about: "Page 1 is only the quote with a Fares-from box. Page 2 holds the rules and an Accepted-by line." },
] as const;
export type QuotationDesignId = (typeof QUOTATION_DESIGNS)[number]["id"];
export const DEFAULT_QUOTATION_DESIGN: QuotationDesignId = "q1";
export const quotationDesignOf = (v: unknown): QuotationDesignId => QUOTATION_DESIGNS.find((d) => d.id === v)?.id ?? DEFAULT_QUOTATION_DESIGN;

// ── What the office can change (Settings → Nesam Cabs → Quotation), kept in settings/config ──
export const RULE_GROUPS = ["general", "One Way", "Round Trip", "Airport", "Rental", "Local", "Multicity"] as const;
export type RuleGroup = (typeof RULE_GROUPS)[number];
export type QuotationRules = Partial<Record<RuleGroup, string[]>>;
export const SHOW_KEYS = ["customer", "covers", "note", "rules", "sign", "accepted"] as const;
export type ShowKey = (typeof SHOW_KEYS)[number];
export type QuotationShow = Record<ShowKey, boolean>;
export const RULE_MAX = 400;
export const RULES_PER_GROUP = 25;
export const FOOTER_MAX = 220;
export const STANDARD_FOOTER = "This quotation is for the trip described above. Fares are as shown for the date and details given.";

/** Everything is printed unless switched off; only the Two pages design carries the customer's Accepted-by line by itself. */
export const showOf = (show: Partial<QuotationShow> | undefined, design: unknown): QuotationShow => ({
  customer: true, covers: true, note: true, rules: true, sign: true, accepted: quotationDesignOf(design) === "q4", ...show,
});

export interface QuotationOptions { design: QuotationDesignId; validDays: number; show: Partial<QuotationShow>; rules: QuotationRules; footer: string }

/** The saved choices, read safely: anything missing or of the wrong kind falls back to the standard. */
export function quotationOptionsOf(d: Record<string, unknown> | null | undefined): QuotationOptions {
  const days = Number(d?.quotationValidDays ?? 2);
  const savedShow = (d?.quotationShow ?? {}) as Record<string, unknown>;
  const show: Partial<QuotationShow> = {};
  for (const k of SHOW_KEYS) if (typeof savedShow[k] === "boolean") show[k] = savedShow[k] as boolean;
  const savedRules = (d?.quotationRules ?? {}) as Record<string, unknown>;
  const rules: QuotationRules = {};
  for (const g of RULE_GROUPS) { const list = savedRules[g]; if (Array.isArray(list)) rules[g] = list.filter((t): t is string => typeof t === "string"); }
  return {
    design: quotationDesignOf(d?.quotationDesign),
    validDays: Number.isFinite(days) && days >= 0 && days <= 365 ? Math.round(days) : 2,
    show, rules,
    footer: typeof d?.quotationFooter === "string" ? d.quotationFooter : STANDARD_FOOTER,
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "09 Dec 2026": today in India, or so many days after it. */
export function indiaDateText(afterDays = 0): string {
  const d = new Date(Date.now() + 5.5 * 3600_000 + afterDays * 86_400_000);
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * Rules and regulations printed on every quotation: the ones for the service quoted, then the ones for every trip. The standard text
 * follows the customer website's "Trip Rules & Charges" (user/web PolicySections.tsx), without its app-only wording. The office may
 * rewrite any list in admin; that changes the quotation only, not the website.
 */
const GENERAL_RULES = [
  "Tolls, parking, state entry taxes and permits are not included in the fare. They are paid at actual cost, directly or against the receipt.",
  "Driver allowance (bata) covers the driver's food and stay. You do not need to arrange or pay for them.",
  "Waiting: a free waiting period applies at the pickup point and at each stop. After it, waiting is charged per hour at the rate for the vehicle.",
  "Hill stations and ghat roads (for example Ooty, Kodaikanal, Yercaud, Munnar, Valparai) carry a fixed hill station charge per trip. A roof carrier, if needed, is charged per trip.",
  "Extra kilometres, hours, days, waiting, hill station and roof carrier charges apply only when they happen.",
  "Detours, extra stops or sightseeing you ask for are charged at the extra-km rate. Distance is counted from the pickup point to the drop point.",
  "All vehicles are air-conditioned. On steep ghat climbs the driver may switch the AC off for a short time to protect the engine.",
  "Cancellation and refunds follow the NESAM Cabs Cancellation Policy.",
];
const SERVICE_RULES: Record<string, string[]> = {
  "One Way": [
    "You pay for the road distance of the route, or the minimum kilometres for one-way trips, whichever is more. The driver allowance is included.",
    "One pickup point and one drop point are included. Extra pickup or drop points are charged for the extra distance.",
    "Kilometres driven beyond the included distance, at your request, are charged at the extra-km rate.",
  ],
  "Round Trip": [
    "A round trip starts and ends at the pickup point, and can include stops on the way.",
    "It is charged by calendar day (Indian time), counting both the start date and the return date. Returning after midnight adds one more day.",
    "You pay for the actual distance (out, through the stops and back), or the minimum km per day multiplied by the number of days, whichever is more.",
    "A driver allowance is charged for each day. Kilometres beyond the included distance are charged at the extra-km rate.",
  ],
  Airport: [
    "Airport fares are fixed packages with a set number of included kilometres. Extra kilometres are charged at the extra-km rate.",
    "Airport parking and entry fees are not included. They are paid at actual cost.",
    "For airport pickups, share the flight number so we can plan for delays. Waiting after the free period is charged at the waiting rate.",
    "Please allow plenty of time to reach the airport. We are not responsible for missed flights caused by traffic or delays outside our control.",
  ],
  Rental: [
    "Choose a package of hours. Each package includes a set number of kilometres.",
    "Rental cars are for use within the city. For trips to another city, book a One Way or Round Trip.",
    "Time is counted from the pickup to the end of the trip. Extra hours and extra kilometres beyond the package are charged at the rates for the booking.",
    "Unused hours or kilometres are not refunded.",
  ],
  Local: [
    "For trips of 40 km or less inside one city.",
    "You pay for the road distance, or the city's minimum kilometres, whichever is more, at the city rate.",
    "Waiting after the free period is charged at the waiting rate.",
  ],
  Multicity: [
    "A multicity tour visits several cities on one trip. It is priced on the whole itinerary, with a minimum km per day and a driver allowance per day.",
    "Our travel desk reviews and confirms every multicity tour before it is accepted. The fare is confirmed before the trip.",
  ],
};

export const STANDARD_RULES: Record<RuleGroup, string[]> = {
  general: GENERAL_RULES,
  "One Way": SERVICE_RULES["One Way"], "Round Trip": SERVICE_RULES["Round Trip"], Airport: SERVICE_RULES.Airport,
  Rental: SERVICE_RULES.Rental, Local: SERVICE_RULES.Local, Multicity: SERVICE_RULES.Multicity,
};

type RGB = [number, number, number];
const W = 210, H = 297, M = 18, RIGHT = W - M, CW = RIGHT - M;
const RED: RGB = [214, 22, 42];
const TINT: RGB = [253, 236, 238];
const GREY: RGB = [102, 112, 133];
const RULE: RGB = [225, 228, 232];

/** The page being drawn: the helpers every design shares. A design moves `y` down and may narrow the column (`x0`, `cw`). */
interface Ctx {
  doc: jsPDF;
  w: ReturnType<typeof writer>;
  q: QuotationInput;
  show: QuotationShow;
  y: number;
  x0: number;
  cw: number;
  ink: (c: RGB | null) => void;
  /** Starts a new page (with the footer) when `h` mm do not fit; the column is full width from then on. */
  ensure: (h: number) => void;
  newPage: () => void;
}

const parts = (route: string) => route.split(/\s*→\s*/).filter(Boolean);
const tripKind = (q: QuotationInput) => (q.draft ? "ESTIMATE" : "QUOTATION");
/** Width in mm of `text` at a size, so a neighbour can be placed after it. */
const tw = (doc: jsPDF, text: string, size: number, bold = false) => { doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(size); return doc.getTextWidth(text); };
const fareNumber = (s: string) => Number((/\d[\d,]*(?:\.\d+)?/.exec(s)?.[0] ?? "").replace(/,/g, "")) || 0;

// ── Sections shared by the designs ──
function covers(c: Ctx, twoColumns: boolean) {
  const inc = c.q.includes.length ? c.q.includes.join(", ") : "";
  const exc = c.q.excludes.length ? c.q.excludes.join(", ") : "";
  if (!inc && !exc) return;
  c.ensure(18);
  c.y += 1;
  if (twoColumns) {
    const half = (c.cw - 8) / 2;
    const col = (x: number, head: string, text: string) => {
      if (!text) return 0;
      c.ink(RED); c.w.put(head, x, c.y, { size: 9, bold: true });
      c.ink(null);
      const rows = c.w.wrap(text, half, 9.5);
      rows.forEach((r, i) => c.w.put(r, x, c.y + 5 + i * 4.6, { size: 9.5 }));
      return 5 + rows.length * 4.6;
    };
    const a = col(c.x0, "Fare includes", inc);
    const b = col(c.x0 + half + 8, "Paid separately, as actuals", exc);
    c.y += Math.max(a, b) + 3;
    return;
  }
  c.ink(RED); c.w.put("What the fare covers", c.x0, c.y, { size: 9.5, bold: true }); c.y += 5.2;
  c.ink(null);
  for (const t of [inc ? `Includes: ${inc}.` : "", exc ? `Paid separately, as actuals: ${exc}.` : ""].filter(Boolean)) {
    for (const r of c.w.wrap(t, c.cw, 9.5)) { c.ensure(5); c.w.put(r, c.x0, c.y, { size: 9.5 }); c.y += 4.8; }
  }
}

function note(c: Ctx) {
  if (!c.q.note.trim()) return;
  c.y += 4;
  c.ink(RED); c.w.put("Note", c.x0, c.y, { size: 9.5, bold: true }); c.y += 5.2;
  c.ink(null);
  for (const para of c.q.note.split("\n")) for (const r of c.w.wrap(para.trim() || " ", c.cw, 9.5)) { c.ensure(5); c.w.put(r, c.x0, c.y, { size: 9.5 }); c.y += 4.8; }
}

const serviceRulesOf = (q: QuotationInput) => (RULE_GROUPS as readonly string[]).includes(q.service) ? q.rules?.[q.service as RuleGroup] ?? STANDARD_RULES[q.service as RuleGroup] : [];
const rulesOf = (q: QuotationInput) => [...serviceRulesOf(q), ...(q.rules?.general ?? STANDARD_RULES.general)].map((t) => t.trim()).filter(Boolean);
const rulesHeading = (q: QuotationInput) => `Rules and regulations${serviceRulesOf(q).some((t) => t.trim()) ? ` · ${q.service}` : ""}`;

/** The rules, numbered. `columns: 2` sets them in two even columns (falls back to one when they do not fit on the page). */
function rules(c: Ctx, o: { columns?: 1 | 2; size?: number; heading?: boolean } = {}) {
  const size = o.size ?? 8.8, step = size * 0.49, list = rulesOf(c.q);
  if (!c.show.rules || !list.length) return;
  c.y += 5;
  c.ensure(16);
  if (o.heading !== false) { c.ink(RED); c.w.put(rulesHeading(c.q), c.x0, c.y, { size: 9.5, bold: true }); c.y += 5.4; }
  const flow = (items: { n: number; t: string }[], x: number, width: number, y0: number) => {
    let y = y0;
    for (const it of items) {
      const rows = c.w.wrap(it.t, width - 8, size);
      c.ink(GREY); c.w.put(`${it.n}.`, x, y, { size });
      c.ink(null);
      for (const r of rows) { c.w.put(r, x + 6, y, { size }); y += step; }
      y += 0.9;
    }
    return y;
  };
  const numbered = list.map((t, i) => ({ n: i + 1, t }));
  if (o.columns === 2) {
    const colW = (c.cw - 8) / 2;
    const heights = numbered.map((it) => c.w.wrap(it.t, colW - 8, size).length * step + 0.9);
    const total = heights.reduce((a, b) => a + b, 0);
    let acc = 0, cut = numbered.length;
    for (let i = 0; i < heights.length; i++) { acc += heights[i]; if (acc >= total / 2) { cut = i + 1; break; } }
    const need = Math.max(heights.slice(0, cut).reduce((a, b) => a + b, 0), heights.slice(cut).reduce((a, b) => a + b, 0));
    if (c.y + need <= H - 24) {
      const a = flow(numbered.slice(0, cut), c.x0, colW, c.y);
      const b = flow(numbered.slice(cut), c.x0 + colW + 8, colW, c.y);
      c.y = Math.max(a, b);
      return;
    }
  }
  for (const it of numbered) {
    const rows = c.w.wrap(it.t, c.cw - 9, size);
    c.ensure(rows.length * step + 1);
    c.ink(GREY); c.w.put(`${it.n}.`, c.x0, c.y, { size });
    c.ink(null);
    for (const r of rows) { c.w.put(r, c.x0 + 7, c.y, { size }); c.y += step; }
    c.y += 0.9;
  }
}

/** The table of cabs: Cab on the left, Seats and Extra km in the middle, Fare on the right. */
function fareTable(c: Ctx) {
  const { doc, w } = c;
  const seatsX = c.x0 + c.cw * 0.52, extraX = c.x0 + c.cw * 0.72, right = c.x0 + c.cw;
  c.ensure(18);
  doc.setFillColor(...TINT); doc.rect(c.x0, c.y - 5, c.cw, 8.4, "F");
  c.ink(RED);
  w.put("Cab", c.x0 + 4, c.y, { size: 9.5, bold: true });
  w.put("Seats", seatsX, c.y, { size: 9.5, bold: true, align: "center" });
  w.put("Extra km", extraX, c.y, { size: 9.5, bold: true, align: "center" });
  w.put("Fare", right - 4, c.y, { size: 9.5, bold: true, align: "right" });
  c.y += 8;
  doc.setDrawColor(...RULE); doc.setLineWidth(0.3);
  for (const l of c.q.lines) {
    const name = w.wrap(l.vehicle, c.cw * 0.42, 10.5, true);
    const sub = l.note ? w.wrap(l.note, c.cw * 0.42, 8.5) : [];
    const h = name.length * 5.2 + sub.length * 4;
    c.ensure(h + 6);
    const mid = c.y + (h - 5.2) / 2;
    c.ink(null);
    let cy = c.y;
    for (const r of name) { w.put(r, c.x0 + 4, cy, { size: 10.5, bold: true }); cy += 5.2; }
    c.ink(GREY);
    for (const r of sub) { w.put(r, c.x0 + 4, cy, { size: 8.5 }); cy += 4; }
    c.ink(null);
    w.put(l.seats || "-", seatsX, mid, { size: 10, align: "center" });
    w.put(l.extraKm || "-", extraX, mid, { size: 10, align: "center" });
    c.ink(RED);
    w.put(l.fare, right - 4, mid, { size: 12, bold: true, align: "right" });
    c.y = cy + 1.6;
    doc.line(c.x0, c.y, right, c.y);
    c.y += 6;
  }
}

/** Valid-until (or the customer's Accepted-by line) on the left, the company signature on the right. */
function signRow(c: Ctx, o: { valid?: boolean } = {}) {
  const { accepted, sign } = c.show;
  const valid = o.valid !== false ? c.q.validUntil : undefined;
  if (!accepted && !sign && !valid) return;
  const { doc, w } = c;
  c.ensure((accepted || sign ? 24 : 12) + (accepted && valid ? 6 : 0));
  c.y += 4;
  const right = c.x0 + c.cw;
  // With an Accepted-by line on the left, the validity moves to its own line above.
  if (accepted && valid) { c.ink(GREY); w.put(`Valid until ${valid}`, c.x0, c.y, { size: 9 }); c.y += 7; }
  if (accepted) {
    c.ink(GREY); w.put("Accepted by (customer)", c.x0, c.y, { size: 8.5 });
    doc.setDrawColor(...GREY); doc.setLineWidth(0.25); doc.line(c.x0, c.y + 12, c.x0 + Math.min(70, c.cw - 62), c.y + 12);
    c.ink(null); w.put("Name and signature", c.x0, c.y + 16.5, { size: 8.5, bold: true });
  } else if (valid) {
    c.ink(GREY); w.put("Valid until", c.x0, c.y, { size: 8.5 });
    c.ink(null); w.put(valid, c.x0, c.y + 5, { size: 10.5, bold: true });
  }
  if (sign) {
    c.ink(GREY); w.put(`For ${c.q.company.name || "Nesam Tours & Travels"}`, right, c.y, { size: 8.5, align: "right" });
    c.ink(null); w.put("Authorised Signatory", right, c.y + 16.5, { size: 8.5, bold: true, align: "right" });
    doc.setDrawColor(...GREY); doc.setLineWidth(0.25); doc.line(right - 56, c.y + 12, right, c.y + 12);
  }
  c.y += accepted || sign ? 20 : 8;
}

/** The one grey closing line sits just above the footer, so it never pushes a page break by itself. */
function closing(c: Ctx) {
  const text = (c.q.draft ? "This is a draft estimate and is not yet confirmed." : c.q.footer ?? STANDARD_FOOTER).trim();
  if (!text) return;
  const rows = c.w.wrap(text, c.cw, 8.5);
  let y = H - 19 - (rows.length - 1) * 4.2;
  if (c.y + 2 > y) { c.newPage(); y = c.y; }
  c.ink(GREY);
  for (const r of rows) { c.w.put(r, c.x0, y, { size: 8.5 }); y += 4.2; }
  c.ink(null);
}

const titleAndMeta = (c: Ctx, title = tripKind(c.q)) => {
  c.ink(RED); c.w.put(title, c.x0, c.y + 2, { size: 18, bold: true });
  c.ink(GREY);
  c.w.put(`No. ${c.q.quoteNo}`, c.x0 + c.cw, c.y - 1, { size: 9, align: "right" });
  c.w.put(`Date ${c.q.date}`, c.x0 + c.cw, c.y + 3.8, { size: 9, align: "right" });
  c.y += 11;
};

const preparedLine = (c: Ctx) => {
  const name = c.q.customerName.trim(), phone = c.q.customerPhone.trim();
  if (!name && !phone) return;
  c.ink(GREY); c.w.put("Prepared for", c.x0, c.y, { size: 9 });
  c.ink(null);
  c.w.put(name, c.x0 + 24, c.y, { size: 11, bold: true });
  if (phone) c.w.put(phone, c.x0 + 24 + (name ? tw(c.doc, name, 11, true) + 6 : 0), c.y, { size: 10 });
  c.y += 8;
};

/** Three labelled facts between two thin rules. */
function factsRow(c: Ctx, items: [string, string, boolean?][]) {
  const colW = c.cw / items.length;
  const wrapped = items.map(([, v]) => c.w.wrap(v, colW - 3, 10.5, true));
  const h = 6 + Math.max(...wrapped.map((r) => r.length)) * 5 + 2;
  c.ensure(h + 4);
  c.doc.setDrawColor(...RULE); c.doc.setLineWidth(0.3);
  c.doc.line(c.x0, c.y, c.x0 + c.cw, c.y);
  items.forEach(([k, , red], i) => {
    c.ink(GREY); c.w.put(k, c.x0 + i * colW, c.y + 5, { size: 8.5 });
    c.ink(red ? RED : null);
    wrapped[i].forEach((r, n) => c.w.put(r, c.x0 + i * colW, c.y + 10.2 + n * 5, { size: 10.5, bold: true }));
  });
  c.y += h;
  c.doc.line(c.x0, c.y, c.x0 + c.cw, c.y);
  c.y += 7;
}

const tripFacts = (q: QuotationInput): [string, string, boolean?][] => {
  const items: [string, string, boolean?][] = [["Date and time", q.when]];
  if (q.distance) items.push(["Distance", q.distance]);
  if (q.fuel) items.push(["Fuel", q.fuel]);
  if (q.addOns.length) items.push(["Add-ons", q.addOns.join(", ")]);
  return items;
};

// ── Q1 Fare cards ──
function drawQ1(c: Ctx) {
  const { doc, w } = c;
  titleAndMeta(c);
  preparedLine(c);
  // Service pill, then the route as the heading
  const svcW = tw(doc, c.q.service.toUpperCase(), 7.5, true) + 8;
  doc.setDrawColor(...RED); doc.setLineWidth(0.3); doc.roundedRect(c.x0, c.y - 3.8, svcW, 5.6, 2.8, 2.8, "S");
  c.ink(RED); w.put(c.q.service.toUpperCase(), c.x0 + svcW / 2, c.y, { size: 7.5, bold: true, align: "center" });
  c.y += 9;
  c.ink(null);
  for (const r of w.wrap(c.q.route, c.cw, 17, true)) { c.ensure(9); w.put(r, c.x0, c.y, { size: 17, bold: true }); c.y += 8; }
  c.y += 1;
  factsRow(c, tripFacts(c.q));
  // One card for each cab, up to three in a row
  const gap = 6, cardW = (c.cw - gap * 2) / 3;
  for (let i = 0; i < c.q.lines.length; i += 3) {
    const row = c.q.lines.slice(i, i + 3);
    const names = row.map((l) => w.wrap(l.vehicle, cardW - 8, 10, true).slice(0, 2));
    const cardH = 28 + (Math.max(...names.map((n) => n.length)) - 1) * 4.6;
    c.ensure(cardH + 6);
    const startX = c.x0 + (c.cw - (row.length * cardW + (row.length - 1) * gap)) / 2;
    row.forEach((l, n) => {
      const x = startX + n * (cardW + gap), mid = x + cardW / 2;
      doc.setDrawColor(...RULE); doc.setLineWidth(0.3); doc.roundedRect(x, c.y - 4, cardW, cardH, 1.8, 1.8, "S");
      doc.setFillColor(...RED); doc.rect(x + 0.2, c.y - 4, cardW - 0.4, 1.1, "F");
      c.ink(null);
      names[n].forEach((r, k) => w.put(r, mid, c.y + 2.5 + k * 4.6, { size: 10, bold: true, align: "center" }));
      const base = c.y + 2.5 + (names[n].length - 1) * 4.6;
      c.ink(GREY);
      w.put([l.seats, l.extraKm && `Extra ${l.extraKm}`].filter(Boolean).join("  ·  ") || "-", mid, base + 5.4, { size: 8, align: "center" });
      c.ink(RED); w.put(l.fare, mid, base + 13.5, { size: 15, bold: true, align: "center" });
      if (l.note) { c.ink(GREY); w.put(l.note, mid, base + 18.2, { size: 7.5, align: "center" }); }
    });
    c.y += cardH + 4;
  }
  covers(c, true);
  note(c);
  rules(c, { columns: 2, size: 7.8 });
  signRow(c);
  closing(c);
}

// ── Q2 Left rail ──
function drawQ2(c: Ctx) {
  const { doc, w } = c;
  const railW = 44, top = c.y - 4;
  const pairs: [string, string, boolean?][] = [["Quotation no.", c.q.quoteNo], ["Date", c.q.date]];
  if (c.q.validUntil) pairs.push(["Valid until", c.q.validUntil]);
  if (c.q.customerName.trim() || c.q.customerPhone.trim()) pairs.push(["Prepared for", [c.q.customerName.trim(), c.q.customerPhone.trim()].filter(Boolean).join("\n")]);
  pairs.push(["Service", c.q.service, true], ["Date and time", c.q.when.replace(/\s*•\s*/, "\n")]);
  if (c.q.distance) pairs.push(["Distance", c.q.distance.replace(/\s*•\s*/, "\n")]);
  if (c.q.fuel) pairs.push(["Fuel", c.q.fuel]);
  if (c.q.addOns.length) pairs.push(["Add-ons", c.q.addOns.join("\n")]);
  c.ink(RED); w.put(tripKind(c.q), c.x0, c.y + 1, { size: 16, bold: true });
  let ry = c.y + 10;
  for (const [k, v, red] of pairs) {
    c.ink(GREY); w.put(k.toUpperCase(), c.x0, ry, { size: 6.8 });
    ry += 4.6;
    c.ink(red ? RED : null);
    for (const part of v.split("\n")) for (const r of w.wrap(part, railW - 5, 9, true)) { w.put(r, c.x0, ry, { size: 9, bold: true }); ry += 4.4; }
    ry += 3.2;
  }
  // The right column
  c.x0 = M + railW + 8; c.cw = RIGHT - c.x0;
  c.ink(null);
  for (const r of w.wrap(c.q.route, c.cw, 15, true)) { w.put(r, c.x0, c.y + 1, { size: 15, bold: true }); c.y += 8; }
  c.y += 4;
  fareTable(c);
  covers(c, false);
  note(c);
  rules(c, { size: 7.8 });
  signRow(c);
  closing(c);
  // The line between the rail and the right column, drawn on the first page only
  if (doc.getCurrentPageInfo().pageNumber === 1) { doc.setDrawColor(...RULE); doc.setLineWidth(0.3); doc.line(M + railW + 3.5, top, M + railW + 3.5, Math.max(ry, Math.min(c.y, H - 24))); }
}

// ── Q3 Journey line ──
function drawQ3(c: Ctx) {
  const { doc, w } = c;
  // A rose band, edge to edge, under the red rule
  const bandH = 13;
  doc.setFillColor(...TINT); doc.rect(0, c.y - 6.4, W, bandH, "F");
  c.ink(RED); w.put(tripKind(c.q), M, c.y + 2, { size: 15, bold: true });
  c.ink(GREY); w.put([`No. ${c.q.quoteNo}`, `Date ${c.q.date}`, c.q.validUntil && `Valid until ${c.q.validUntil}`].filter(Boolean).join("   ·   "), RIGHT, c.y + 1.6, { size: 8.5, align: "right" });
  c.y += bandH + 3;
  preparedLine(c);
  const stops = parts(c.q.route);
  if (stops.length === 2 && !c.q.route.includes("⇄")) {
    const [from, to] = stops;
    c.ink(GREY); w.put("FROM", c.x0, c.y, { size: 7 }); w.put("TO", RIGHT, c.y, { size: 7, align: "right" });
    c.ink(null); w.put(from, c.x0, c.y + 8, { size: 18, bold: true }); w.put(to, RIGHT, c.y + 8, { size: 18, bold: true, align: "right" });
    const fromW = tw(doc, from, 18, true) + 6, toW = tw(doc, to, 18, true) + 6;
    const label = c.q.distance.replace(/^Est\.\s*/, "");
    const lx1 = c.x0 + fromW, lx2 = RIGHT - toW, labelW = label ? tw(doc, label, 8.5, true) + 6 : 0;
    doc.setDrawColor(231, 160, 168); doc.setLineWidth(0.5); doc.setLineDashPattern([1.6, 1.4], 0);
    if (lx2 - lx1 > labelW + 8) {
      const mid = (lx1 + lx2) / 2;
      doc.line(lx1, c.y + 6, mid - labelW / 2, c.y + 6); doc.line(mid + labelW / 2, c.y + 6, lx2, c.y + 6);
      doc.setLineDashPattern([], 0);
      c.ink(RED); w.put(label, mid, c.y + 7, { size: 8.5, bold: true, align: "center" });
    } else { doc.line(lx1, c.y + 6, lx2, c.y + 6); doc.setLineDashPattern([], 0); }
    doc.setLineDashPattern([], 0);
    c.y += 14;
    const when = /^(.*?)\s*•\s*(.*)$/.exec(c.q.when);
    const items: [string, string, boolean?][] = [["Service", c.q.service, true], ...(when ? ([["Date", when[1]], ["Pickup time", when[2]]] as [string, string][]) : ([["Date and time", c.q.when]] as [string, string][]))];
    if (c.q.fuel) items.push(["Fuel", c.q.fuel]);
    if (c.q.addOns.length) items.push(["Add-ons", c.q.addOns.join(", ")]);
    factsRow(c, items);
  } else {
    c.ink(RED); w.put(c.q.service.toUpperCase(), c.x0, c.y, { size: 8, bold: true });
    c.y += 7;
    c.ink(null);
    for (const r of w.wrap(c.q.route, c.cw, 16, true)) { c.ensure(9); w.put(r, c.x0, c.y, { size: 16, bold: true }); c.y += 8; }
    c.y += 2;
    factsRow(c, tripFacts(c.q));
  }
  fareTable(c);
  covers(c, true);
  note(c);
  rules(c, { columns: 2, size: 7.8 });
  signRow(c);
  closing(c);
}

// ── Q4 Two pages: the quote, then the rules ──
function drawQ4(c: Ctx) {
  const { doc, w } = c;
  titleAndMeta(c);
  // Left: customer, route and facts. Right: the lowest fare in a box.
  const boxW = 52, leftW = c.cw - boxW - 8;
  const y0 = c.y;
  const name = c.q.customerName.trim(), phone = c.q.customerPhone.trim();
  let ly = y0;
  if (name || phone) {
    c.ink(GREY); w.put("PREPARED FOR", c.x0, ly, { size: 7 }); ly += 5;
    c.ink(null); if (name) { w.put(name, c.x0, ly, { size: 11, bold: true }); ly += 5; }
    if (phone) { w.put(phone, c.x0, ly, { size: 9.5 }); ly += 5; }
    ly += 2;
  }
  c.ink(null);
  for (const r of w.wrap(c.q.route, leftW, 15, true)) { w.put(r, c.x0, ly + 2, { size: 15, bold: true }); ly += 7.6; }
  ly += 4;
  const kv: [string, string, boolean?][] = [["Service", c.q.service, true], ["Date and time", c.q.when]];
  if (c.q.distance) kv.push(["Distance", c.q.distance]);
  if (c.q.fuel) kv.push(["Fuel", c.q.fuel]);
  if (c.q.addOns.length) kv.push(["Add-ons", c.q.addOns.join(", ")]);
  const colW = leftW / 2;
  let rowY = ly, maxRow = 0;
  kv.forEach(([k, v, red], i) => {
    const x = c.x0 + (i % 2) * colW;
    c.ink(GREY); w.put(k, x, rowY, { size: 8.5 });
    c.ink(red ? RED : null);
    const rows = w.wrap(v, colW - 3, 10, true);
    rows.forEach((r, n) => w.put(r, x, rowY + 4.8 + n * 4.8, { size: 10, bold: true }));
    maxRow = Math.max(maxRow, rows.length);
    if (i % 2 === 1 || i === kv.length - 1) { rowY += 6 + maxRow * 4.8 + 3; maxRow = 0; }
  });
  ly = rowY;
  // The box
  const lowest = c.q.lines.length ? c.q.lines.reduce((a, b) => (fareNumber(b.fare) && fareNumber(b.fare) < fareNumber(a.fare) ? b : a)) : null;
  if (lowest) {
    const bx = RIGHT - boxW;
    doc.setFillColor(...TINT); doc.setDrawColor(...RED); doc.setLineWidth(0.35);
    doc.roundedRect(bx, y0 - 3, boxW, 32, 2.5, 2.5, "FD");
    c.ink(GREY); w.put(c.q.lines.length > 1 ? "Fares from" : "Fare", bx + boxW / 2, y0 + 3.5, { size: 8.5, align: "center" });
    c.ink(RED); w.put(lowest.fare, bx + boxW / 2, y0 + 14, { size: 17, bold: true, align: "center" });
    c.ink(GREY); for (const [i, r] of w.wrap(lowest.vehicle, boxW - 8, 7.5).slice(0, 2).entries()) w.put(r, bx + boxW / 2, y0 + 20.5 + i * 3.8, { size: 7.5, align: "center" });
  }
  c.y = Math.max(ly, y0 + 32) + 3;
  fareTable(c);
  covers(c, true);
  note(c);
  const hasRules = c.show.rules && rulesOf(c.q).length > 0;
  const pointer = [hasRules ? "Rules and regulations are on page 2." : "", c.q.validUntil ? `Valid until ${c.q.validUntil}.` : ""].filter(Boolean).join("  ");
  if (pointer) {
    c.y += 4;
    c.ink(GREY);
    w.put(pointer, c.x0, c.y, { size: 9 });
    c.y += 8;
  }
  // Without rules there is no second page: the signature closes the first.
  if (!hasRules) { signRow(c, { valid: false }); closing(c); return; }
  closing(c);
  // Page 2
  c.newPage();
  c.ink(RED); w.put("Rules and regulations", M, c.y + 1, { size: 18, bold: true });
  c.ink(GREY); w.put(c.q.service, RIGHT, c.y - 3.5, { size: 9, align: "right" }); w.put(c.q.quoteNo, RIGHT, c.y + 1.5, { size: 9, align: "right" });
  c.y += 9;
  rules(c, { size: 9.6, heading: false });
  signRow(c, { valid: false });
}

const DRAWERS: Record<QuotationDesignId, (c: Ctx) => void> = { q1: drawQ1, q2: drawQ2, q3: drawQ3, q4: drawQ4 };

export function buildQuotationPdf(input: QuotationInput): jsPDF {
  // A section switched off is simply left empty, so no design has to know about it.
  const show = showOf(input.show, input.design);
  const q: QuotationInput = {
    ...input,
    ...(show.customer ? {} : { customerName: "", customerPhone: "" }),
    ...(show.covers ? {} : { includes: [], excludes: [] }),
    ...(show.note ? {} : { note: "" }),
  };
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const w = writer(doc);
  const ink = (col: RGB | null) => (col ? doc.setTextColor(...col) : doc.setTextColor(0, 0, 0));
  const y0 = drawLetterhead(doc, w, q.company, { margin: M, brandName: q.brandName });
  drawLetterFooter(doc, w, q.company, M, q.brandName);
  const c: Ctx = {
    doc, w, q, show, y: y0, x0: M, cw: CW, ink,
    newPage: () => { doc.addPage(); drawLetterFooter(doc, w, q.company, M, q.brandName); c.y = 22; c.x0 = M; c.cw = CW; },
    ensure: (h) => { if (c.y + h > H - 24) c.newPage(); },
  };
  DRAWERS[quotationDesignOf(q.design)](c);
  return doc;
}

/** Made-up details for the admin's preview of a design with the choices on screen: no real customer or fare. */
export const sampleQuotation = (company: LetterheadCompany, o: QuotationOptions, service: string = "One Way"): QuotationInput => ({
  company, quoteNo: "QT-SAMPLE-0000", date: indiaDateText(), customerName: "Suresh", customerPhone: "+91 98765 43210",
  service, route: "Theni → Chennai", when: "08-12-2026 • 8:00 AM", distance: "Est. 505 km • ~8h 53m", fuel: "Diesel", addOns: [],
  lines: [
    { vehicle: "Wagon R Or Similar", seats: "4 Seats", extraKm: "Rs. 13/km", fare: "Rs. 7,664", note: "Includes 505.2 km" },
    { vehicle: "Dzire Or Similar", seats: "4 Seats", extraKm: "Rs. 14/km", fare: "Rs. 8,230", note: "Includes 505.2 km" },
    { vehicle: "Innova Or Similar", seats: "7 Seats", extraKm: "Rs. 20/km", fare: "Rs. 11,480", note: "Includes 505.2 km" },
  ],
  includes: ["Driver Bata"], excludes: ["Toll", "Parking", "State Permit Tax"], note: "", draft: false,
  design: o.design, show: o.show, rules: o.rules, footer: o.footer, validUntil: o.validDays > 0 ? indiaDateText(o.validDays) : undefined,
});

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
