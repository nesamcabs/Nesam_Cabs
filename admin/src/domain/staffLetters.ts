/**
 * Office staff letters and forms (Administration → Staff Letters, owner only).
 * Each kind is data: the fields the owner fills and how they become the letter. Nothing here talks to
 * the server or draws the PDF, so it can be tested alone.
 */

export type FieldKind = "text" | "textarea" | "date" | "number" | "select";

export interface LetterField {
  key: string;
  label: string;
  kind: FieldKind;
  options?: string[];
  /** Short help shown under the box. */
  hint?: string;
  optional?: boolean;
  /** Fills the whole row of the form. */
  wide?: boolean;
  /** Pre-filled value for a new letter. */
  initial?: string;
}

export type Block =
  | { t: "p"; text: string; bold?: boolean }
  | { t: "h"; text: string }
  | { t: "rows"; rows: [string, string][] }
  | { t: "table"; head: string[]; rows: string[][]; right?: number[]; foot?: boolean; widths?: number[] }
  | { t: "list"; items: string[] }
  | { t: "space"; mm: number };

export interface Company { name: string; address: string; phone: string; email: string; gstin?: string; website?: string }

export interface BuildContext { company: Company; ownerName: string }

export type LetterGroup = "Joining" | "During work" | "Exit";

export interface Built {
  /** Heading printed in the middle of the page. */
  title: string;
  /** "Dear …," line; empty for forms and statements. */
  salutation?: string;
  blocks: Block[];
  /** Words above the employee's own signature line; empty when only the company signs. */
  employeeSign?: string;
  /** Closing line before the company signature ("Yours faithfully,"). */
  closing?: string;
  /** Print a small ID card instead of a page of text. */
  card?: { name: string; staffCode: string; designation: string; phone: string; blood: string; validTill: string };
}

export interface LetterDef {
  id: string;
  /** Three letters used in the reference number, e.g. OFR → NESAM/HR/OFR/2026/0001. */
  code: string;
  group: LetterGroup;
  title: string;
  about: string;
  fields: LetterField[];
  build: (v: Values, c: BuildContext) => Built;
}

export type Values = Record<string, string>;

// ── helpers ──────────────────────────────────────────────────────────────

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "07 December 2026" from "2026-12-07"; empty when the value is not a date. */
export function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) return "";
  return `${m[3]} ${MONTHS[Number(m[2]) - 1] ?? ""} ${m[1]}`;
}

/** Money in Indian grouping, no symbol (the PDF prints "Rs."). */
export const inr = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const rs = (n: number) => `Rs. ${inr(n)}`;

/** A typed amount; anything that is not a plain non-negative number counts as 0. */
export function num(s: string | undefined): number {
  const n = Number(String(s ?? "").replace(/[,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : 0;
}
export const isAmount = (s: string | undefined) => /^\s*\d[\d,]*(\.\d{1,2})?\s*$/.test(s ?? "");

export const todayIso = () => {
  const d = new Date(Date.now() + 5.5 * 3600_000);
  return d.toISOString().slice(0, 10);
};

/** Month choices for pay slips and statements: the last 18 months and the next one, newest first. */
export function monthOptions(): string[] {
  const now = new Date(Date.now() + 5.5 * 3600_000);
  const out: string[] = [];
  for (let i = -1; i < 18; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(`${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`);
  }
  return out;
}
export function daysInMonthOf(label: string): number {
  const m = /^(\w+) (\d{4})$/.exec(label || "");
  const idx = m ? MONTHS.indexOf(m[1]) : -1;
  return idx < 0 ? 30 : new Date(Date.UTC(Number(m![2]), idx + 1, 0)).getUTCDate();
}

const yearOf = (iso: string) => (/^\d{4}/.test(iso) ? iso.slice(0, 4) : String(new Date().getFullYear()));

/** NESAM/HR/OFR/2026/0007 — the next number for this kind in this year. */
export function nextRefNo(code: string, year: string, existing: string[]): string {
  const prefix = `NESAM/HR/${code}/${year}/`;
  const used = existing.filter((r) => r.startsWith(prefix)).map((r) => Number(r.slice(prefix.length))).filter(Number.isFinite);
  return `${prefix}${String((used.length ? Math.max(...used) : 0) + 1).padStart(4, "0")}`;
}
export const refYear = (v: Values) => yearOf(v.date || todayIso());

const D = (v: Values, k: string, fallback = "—") => fmtDate(v[k]) || fallback;
const T = (v: Values, k: string, fallback = "—") => (v[k] || "").trim() || fallback;
const A = (v: Values, k: string) => num(v[k]);

// ── shared fields ────────────────────────────────────────────────────────

const nameF: LetterField = { key: "name", label: "Staff name", kind: "text" };
const codeF: LetterField = { key: "staffCode", label: "Staff ID (if any)", kind: "text", optional: true };
const dateF: LetterField = { key: "date", label: "Letter date", kind: "date" };
const desigF: LetterField = { key: "designation", label: "Designation", kind: "text", hint: "e.g. Booking Executive" };
const addressF: LetterField = { key: "address", label: "Address", kind: "textarea", optional: true, wide: true };
const joinF: LetterField = { key: "joinDate", label: "Date of joining", kind: "date" };

const salaryFields: LetterField[] = [
  { key: "basic", label: "Basic (per month)", kind: "number" },
  { key: "hra", label: "House rent allowance", kind: "number", optional: true },
  { key: "allowance", label: "Other allowance", kind: "number", optional: true },
];
const gross = (v: Values) => A(v, "basic") + A(v, "hra") + A(v, "allowance");
const salaryTable = (v: Values): Block => ({
  t: "table",
  head: ["Component", "Per month", "Per year"],
  right: [1, 2],
  foot: true,
  rows: [
    ["Basic", inr(A(v, "basic")), inr(A(v, "basic") * 12)],
    ["House rent allowance", inr(A(v, "hra")), inr(A(v, "hra") * 12)],
    ["Other allowance", inr(A(v, "allowance")), inr(A(v, "allowance") * 12)],
    ["Gross salary", inr(gross(v)), inr(gross(v) * 12)],
  ],
});

// ── pay slip figures (also used for the on-screen total) ─────────────────

export interface PaySlipFigures {
  gross: number;
  lop: number;
  deductions: number;
  net: number;
  earnings: [string, number][];
  cuts: [string, number][];
}

export function paySlipFigures(v: Values): PaySlipFigures {
  const days = Math.max(1, num(v.workingDays) || daysInMonthOf(v.month));
  const g = gross(v) + A(v, "bonus");
  const lop = Math.round(((gross(v) / days) * A(v, "lopDays")) * 100) / 100;
  const cuts: [string, number][] = [
    ["Loss of pay", lop], ["Provident fund", A(v, "pf")], ["ESI", A(v, "esi")], ["Professional tax", A(v, "pt")],
    ["Advance recovery", A(v, "advance")], ["Other deduction", A(v, "otherCut")],
  ];
  const deductions = cuts.reduce((s, [, n]) => s + n, 0);
  return {
    gross: g, lop, deductions, net: Math.max(0, Math.round((g - deductions) * 100) / 100),
    earnings: [["Basic", A(v, "basic")], ["House rent allowance", A(v, "hra")], ["Other allowance", A(v, "allowance")], ["Bonus / incentive", A(v, "bonus")]],
    cuts,
  };
}

/** Amount in words, Indian style, for the pay slip and settlement. */
export function rupeesInWords(amount: number): string {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (n: number) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ""}`);
  const three = (n: number) => `${n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? " " : ""}` : ""}${two(n % 100)}`;
  const rupees = Math.floor(amount);
  const paise = Math.round((amount - rupees) * 100);
  if (!rupees && !paise) return "Zero Rupees Only";
  const parts: string[] = [];
  const crore = Math.floor(rupees / 1e7), lakh = Math.floor((rupees % 1e7) / 1e5), thousand = Math.floor((rupees % 1e5) / 1e3), rest = rupees % 1e3;
  if (crore) parts.push(`${two(crore)} Crore`);
  if (lakh) parts.push(`${two(lakh)} Lakh`);
  if (thousand) parts.push(`${two(thousand)} Thousand`);
  if (rest) parts.push(three(rest));
  const r = rupees ? `${parts.join(" ")} Rupees` : "";
  return `${r}${paise ? `${r ? " and " : ""}${two(paise)} Paise` : ""} Only`;
}

const RECEIVED = ["Received", "Pending", "Not needed"];

export interface InstalmentRow { no: number; month: string; deduct: number; balance: number }
/** Advance repayment plan: equal monthly deductions, the last one takes the remainder. */
export function instalments(amount: number, monthly: number, startMonth: string): InstalmentRow[] {
  const rows: InstalmentRow[] = [];
  const m = /^(\w+) (\d{4})$/.exec(startMonth || "");
  let idx = m ? MONTHS.indexOf(m[1]) : -1;
  let year = m ? Number(m[2]) : 0;
  if (!(amount > 0) || !(monthly > 0) || idx < 0 || amount / monthly > 120) return rows;
  let balance = amount;
  for (let i = 1; balance > 0.004; i++) {
    const cut = Math.min(monthly, balance);
    balance = Math.round((balance - cut) * 100) / 100;
    rows.push({ no: i, month: `${MONTHS[idx]} ${year}`, deduct: cut, balance });
    idx++; if (idx > 11) { idx = 0; year++; }
  }
  return rows;
}

const probation = (v: Values) => `${T(v, "probation", "3")} months`;
const notice = (v: Values) => `${T(v, "noticeDays", "30")} days`;

// ── the 18 kinds ─────────────────────────────────────────────────────────

export const LETTERS: LetterDef[] = [
  // ───────── Joining ─────────
  {
    id: "offer", code: "OFR", group: "Joining", title: "Offer Letter", about: "Job offer sent to a selected candidate, with salary and a reply date.",
    fields: [nameF, addressF, dateF, desigF, { key: "department", label: "Department", kind: "text", optional: true }, joinF, { key: "location", label: "Work location", kind: "text" },
      ...salaryFields, { key: "probation", label: "Probation (months)", kind: "number", initial: "3" }, { key: "reportTo", label: "Reports to", kind: "text", optional: true },
      { key: "replyBy", label: "Reply by", kind: "date" }],
    build: (v, c) => ({
      title: "OFFER OF EMPLOYMENT", salutation: `Dear ${T(v, "name")},`, closing: "Yours sincerely,", employeeSign: "I accept this offer",
      blocks: [
        { t: "p", text: `We are pleased to offer you the position of ${T(v, "designation")}${v.department ? ` in the ${v.department} department` : ""} at ${c.company.name || "NESAM CABS"}, based at ${T(v, "location")}.` },
        { t: "rows", rows: [["Position", T(v, "designation")], ["Date of joining", D(v, "joinDate")], ["Place of work", T(v, "location")], ["Reporting to", T(v, "reportTo")], ["Probation", probation(v)], ["Gross salary", `${rs(gross(v))} per month`]] },
        salaryTable(v),
        { t: "p", text: `Please confirm your acceptance by signing below and returning a copy on or before ${D(v, "replyBy")}. A formal appointment letter will be given on the day you join, after your documents are verified.` },
        { t: "p", text: "This offer depends on satisfactory verification of your identity, education and previous employment details. We look forward to working with you." },
      ],
    }),
  },
  {
    id: "appointment", code: "APT", group: "Joining", title: "Appointment Letter", about: "Confirms the job, pay, probation and notice terms on the day of joining.",
    fields: [nameF, codeF, addressF, dateF, desigF, joinF, { key: "location", label: "Work location", kind: "text" }, ...salaryFields,
      { key: "probation", label: "Probation (months)", kind: "number", initial: "3" }, { key: "noticeDays", label: "Notice period (days)", kind: "number", initial: "30" },
      { key: "hours", label: "Working hours", kind: "text", initial: "9:30 AM to 6:30 PM, Monday to Saturday", wide: true }],
    build: (v, c) => ({
      title: "APPOINTMENT LETTER", salutation: `Dear ${T(v, "name")},`, closing: "Yours sincerely,", employeeSign: "I accept these terms",
      blocks: [
        { t: "p", text: `With reference to your application and interview, you are appointed as ${T(v, "designation")} at ${c.company.name || "NESAM CABS"} with effect from ${D(v, "joinDate")}. Your terms of employment are:` },
        { t: "rows", rows: [["Staff ID", T(v, "staffCode")], ["Designation", T(v, "designation")], ["Place of work", T(v, "location")], ["Working hours", T(v, "hours")], ["Probation", probation(v)], ["Notice period", notice(v)]] },
        salaryTable(v),
        { t: "list", items: [
          `You will be on probation for ${probation(v)}. The company may confirm, extend or end the probation after reviewing your work.`,
          `After confirmation, either side may end the employment by giving ${notice(v)} written notice, or pay in place of notice.`,
          "You will keep customer, driver, partner and company information confidential during and after your employment.",
          "You will follow the company's rules, attendance and conduct policies as told to you from time to time.",
          "Company property, documents and logins must be returned when your employment ends.",
        ] },
        { t: "p", text: "Please sign the copy of this letter to confirm that you accept these terms." },
      ],
    }),
  },
  {
    id: "joining-form", code: "JNF", group: "Joining", title: "Joining / Staff Details Form", about: "Personal, emergency and bank details taken from the new staff member.",
    fields: [nameF, codeF, dateF, desigF, joinF, { key: "dob", label: "Date of birth", kind: "date" }, { key: "phone", label: "Mobile", kind: "text" },
      { key: "blood", label: "Blood group", kind: "text", optional: true }, { key: "fatherName", label: "Father / spouse name", kind: "text", optional: true },
      { key: "address", label: "Address", kind: "textarea", wide: true }, { key: "emergencyName", label: "Emergency contact name", kind: "text" },
      { key: "emergencyPhone", label: "Emergency contact mobile", kind: "text" }, { key: "bank", label: "Bank name", kind: "text", optional: true },
      { key: "accountLast4", label: "Account number (last 4 digits only)", kind: "text", optional: true, hint: "Keep the full number in the bank file, not here." },
      { key: "aadhaarLast4", label: "Aadhaar (last 4 digits only)", kind: "text", optional: true }],
    build: (v) => ({
      title: "JOINING / STAFF DETAILS FORM", employeeSign: "Staff signature",
      blocks: [
        { t: "rows", rows: [["Name", T(v, "name")], ["Staff ID", T(v, "staffCode")], ["Designation", T(v, "designation")], ["Date of joining", D(v, "joinDate")], ["Date of birth", D(v, "dob")],
          ["Father / spouse", T(v, "fatherName")], ["Mobile", T(v, "phone")], ["Blood group", T(v, "blood")], ["Address", T(v, "address")],
          ["Emergency contact", `${T(v, "emergencyName")} · ${T(v, "emergencyPhone")}`], ["Bank", T(v, "bank")], ["Account (last 4)", T(v, "accountLast4")], ["Aadhaar (last 4)", T(v, "aadhaarLast4")]] },
        { t: "p", text: "I declare that the details given above are true. I will tell the office if any of them change." },
      ],
    }),
  },
  {
    id: "id-card", code: "IDC", group: "Joining", title: "ID Card", about: "Staff identity card, printed at card size with a box for the photo.",
    fields: [nameF, { ...codeF, optional: false, label: "Staff ID" }, dateF, desigF, { key: "phone", label: "Mobile", kind: "text" }, { key: "blood", label: "Blood group", kind: "text", optional: true },
      { key: "validTill", label: "Valid till", kind: "date" }],
    build: (v) => ({
      title: "STAFF IDENTITY CARD", blocks: [],
      card: { name: T(v, "name"), staffCode: T(v, "staffCode"), designation: T(v, "designation"), phone: T(v, "phone"), blood: T(v, "blood"), validTill: D(v, "validTill") },
    }),
  },
  {
    id: "doc-checklist", code: "DCL", group: "Joining", title: "Document Checklist", about: "Tick sheet of papers received from the new staff member.",
    fields: [nameF, codeF, dateF, desigF,
      ...["Aadhaar card", "PAN card", "Passport-size photos", "Education certificates", "Previous relieving letter", "Bank passbook copy", "Address proof", "Police verification"].map((l) => ({ key: `doc_${l}`, label: l, kind: "select" as const, options: RECEIVED, initial: "Pending" })),
      { key: "remarks", label: "Remarks", kind: "textarea", optional: true, wide: true }],
    build: (v) => ({
      title: "DOCUMENT CHECKLIST", employeeSign: "Staff signature",
      blocks: [
        { t: "rows", rows: [["Name", T(v, "name")], ["Staff ID", T(v, "staffCode")], ["Designation", T(v, "designation")]] },
        { t: "table", head: ["Document", "Status"], widths: [110, 72], rows: Object.keys(v).filter((k) => k.startsWith("doc_")).map((k) => [k.slice(4), v[k]]) },
        ...(v.remarks ? [{ t: "p", text: `Remarks: ${v.remarks}` } as Block] : []),
      ],
    }),
  },
  {
    id: "nda", code: "NDA", group: "Joining", title: "Confidentiality Agreement", about: "Staff promise not to share customer, driver, partner or company information.",
    fields: [nameF, codeF, addressF, dateF, desigF],
    build: (v, c) => ({
      title: "CONFIDENTIALITY AGREEMENT", employeeSign: "Staff signature", closing: "For the company,",
      blocks: [
        { t: "p", text: `This agreement is made on ${D(v, "date")} between ${c.company.name || "NESAM CABS"} ("the company") and ${T(v, "name")}, ${T(v, "designation")} ("the staff member").` },
        { t: "list", items: [
          "The staff member will see customer phone numbers, booking details, driver and partner records, fares, payments and business plans. All of this is confidential.",
          "It must be used only for the company's work. It must not be copied, photographed, forwarded, sold or told to anyone outside the company, including after the employment ends.",
          "Customer and driver phone numbers may be viewed only as the company's access rules allow, and every view is recorded.",
          "Login IDs and passwords are personal and must not be shared.",
          "On leaving, the staff member will return or delete all company information held on any device or paper.",
          "Breaking this agreement can lead to disciplinary action and, where the law allows, legal action.",
        ] },
      ],
    }),
  },

  // ───────── During work ─────────
  {
    id: "payslip", code: "PSL", group: "During work", title: "Pay Slip", about: "Monthly salary slip with earnings, deductions and net pay.",
    fields: [nameF, codeF, desigF, { key: "month", label: "Month", kind: "select", options: monthOptions(), initial: monthOptions()[1] }, dateF,
      { key: "workingDays", label: "Days in month", kind: "number", optional: true, hint: "Leave empty to use the calendar days." }, { key: "lopDays", label: "Loss-of-pay days", kind: "number", optional: true },
      ...salaryFields, { key: "bonus", label: "Bonus / incentive", kind: "number", optional: true },
      { key: "pf", label: "Provident fund", kind: "number", optional: true }, { key: "esi", label: "ESI", kind: "number", optional: true }, { key: "pt", label: "Professional tax", kind: "number", optional: true },
      { key: "advance", label: "Advance recovery", kind: "number", optional: true }, { key: "otherCut", label: "Other deduction", kind: "number", optional: true },
      { key: "payMode", label: "Paid by", kind: "select", options: ["Bank transfer", "Cash", "UPI"], initial: "Bank transfer" }, { key: "paidOn", label: "Paid on", kind: "date", optional: true }],
    build: (v) => {
      const f = paySlipFigures(v);
      return {
        title: `PAY SLIP · ${T(v, "month").toUpperCase()}`,
        blocks: [
          { t: "rows", rows: [["Name", T(v, "name")], ["Staff ID", T(v, "staffCode")], ["Designation", T(v, "designation")], ["Days in month", `${num(v.workingDays) || daysInMonthOf(v.month)}`], ["Loss-of-pay days", `${num(v.lopDays)}`], ["Paid by", `${T(v, "payMode")}${v.paidOn ? ` on ${D(v, "paidOn")}` : ""}`]] },
          { t: "table", head: ["Earnings", "Amount (Rs.)"], right: [1], rows: [...f.earnings.filter(([, n]) => n > 0).map(([l, n]) => [l, inr(n)]), ["Total earnings", inr(f.gross)]], foot: true },
          { t: "table", head: ["Deductions", "Amount (Rs.)"], right: [1], rows: [...f.cuts.filter(([, n]) => n > 0).map(([l, n]) => [l, inr(n)]), ["Total deductions", inr(f.deductions)]], foot: true },
          { t: "table", head: ["Net pay", "Amount (Rs.)"], right: [1], rows: [["Net salary payable", inr(f.net)]], foot: true },
          { t: "p", text: `In words: ${rupeesInWords(f.net)}` },
          { t: "p", text: "This pay slip is computer generated and valid once approved by the company." },
        ],
      };
    },
  },
  {
    id: "attendance", code: "ATT", group: "During work", title: "Attendance & Leave Statement", about: "Month's days worked, leave taken and leave balance.",
    fields: [nameF, codeF, desigF, { key: "month", label: "Month", kind: "select", options: monthOptions(), initial: monthOptions()[1] }, dateF,
      { key: "workDays", label: "Working days in month", kind: "number" }, { key: "present", label: "Days present", kind: "number" }, { key: "weekOff", label: "Week-off / holidays", kind: "number", optional: true },
      { key: "casual", label: "Casual leave taken", kind: "number", optional: true }, { key: "sick", label: "Sick leave taken", kind: "number", optional: true },
      { key: "lop", label: "Loss-of-pay days", kind: "number", optional: true }, { key: "balCasual", label: "Casual leave balance", kind: "number", optional: true }, { key: "balSick", label: "Sick leave balance", kind: "number", optional: true },
      { key: "remarks", label: "Remarks", kind: "textarea", optional: true, wide: true }],
    build: (v) => ({
      title: `ATTENDANCE & LEAVE · ${T(v, "month").toUpperCase()}`,
      blocks: [
        { t: "rows", rows: [["Name", T(v, "name")], ["Staff ID", T(v, "staffCode")], ["Designation", T(v, "designation")]] },
        { t: "table", head: ["Item", "Days"], right: [1], rows: [["Working days in month", `${num(v.workDays)}`], ["Days present", `${num(v.present)}`], ["Week-off / holidays", `${num(v.weekOff)}`],
          ["Casual leave taken", `${num(v.casual)}`], ["Sick leave taken", `${num(v.sick)}`], ["Loss-of-pay days", `${num(v.lop)}`]] },
        { t: "table", head: ["Leave balance", "Days"], right: [1], rows: [["Casual leave", `${num(v.balCasual)}`], ["Sick leave", `${num(v.balSick)}`]] },
        ...(v.remarks ? [{ t: "p", text: `Remarks: ${v.remarks}` } as Block] : []),
      ],
    }),
  },
  {
    id: "salary-structure", code: "SAL", group: "During work", title: "Salary Structure", about: "Monthly and yearly breakup of a staff member's pay and what is deducted.",
    fields: [nameF, codeF, desigF, dateF, { key: "effective", label: "Applicable from", kind: "date" }, ...salaryFields,
      { key: "pfRule", label: "Provident fund", kind: "text", optional: true, hint: "e.g. 12% of basic" }, { key: "esiRule", label: "ESI", kind: "text", optional: true }, { key: "ptRule", label: "Professional tax", kind: "text", optional: true }],
    build: (v) => ({
      title: "SALARY STRUCTURE",
      blocks: [
        { t: "rows", rows: [["Name", T(v, "name")], ["Staff ID", T(v, "staffCode")], ["Designation", T(v, "designation")], ["Applicable from", D(v, "effective")]] },
        salaryTable(v),
        { t: "rows", rows: [["Provident fund", T(v, "pfRule", "Not applicable")], ["ESI", T(v, "esiRule", "Not applicable")], ["Professional tax", T(v, "ptRule", "As per rules")]] },
        { t: "p", text: "Any change to this structure will be given in writing." },
      ],
    }),
  },
  {
    id: "increment", code: "INC", group: "During work", title: "Salary Revision (Increment) Letter", about: "Tells a staff member the new salary and from when it applies.",
    fields: [nameF, codeF, desigF, dateF, { key: "effective", label: "New salary from", kind: "date" }, { key: "oldGross", label: "Old gross (per month)", kind: "number" }, ...salaryFields,
      { key: "note", label: "Note (optional)", kind: "textarea", optional: true, wide: true }],
    build: (v) => {
      const old = A(v, "oldGross"), now = gross(v);
      return {
        title: "SALARY REVISION LETTER", salutation: `Dear ${T(v, "name")},`, closing: "Yours sincerely,",
        blocks: [
          { t: "p", text: `We are happy to inform you that, in recognition of your work as ${T(v, "designation")}, your salary is revised with effect from ${D(v, "effective")}.` },
          { t: "rows", rows: [["Old gross salary", `${rs(old)} per month`], ["New gross salary", `${rs(now)} per month`], ["Increase", now >= old ? `${rs(now - old)} per month${old > 0 ? ` (${((now - old) / old * 100).toFixed(1)}%)` : ""}` : "—"]] },
          salaryTable(v),
          { t: "p", text: v.note || "All other terms of your employment stay the same. Please keep up the good work." },
        ],
      };
    },
  },
  {
    id: "promotion", code: "PRM", group: "During work", title: "Promotion Letter", about: "Moves a staff member to a higher position, with or without a pay change.",
    fields: [nameF, codeF, dateF, { key: "oldDesignation", label: "Present designation", kind: "text" }, { key: "designation", label: "New designation", kind: "text" }, { key: "effective", label: "Effective from", kind: "date" },
      { key: "newGross", label: "New gross (per month)", kind: "number", optional: true }, { key: "note", label: "Note (optional)", kind: "textarea", optional: true, wide: true }],
    build: (v) => ({
      title: "PROMOTION LETTER", salutation: `Dear ${T(v, "name")},`, closing: "Yours sincerely,",
      blocks: [
        { t: "p", text: `In recognition of your performance and commitment, you are promoted from ${T(v, "oldDesignation")} to ${T(v, "designation")} with effect from ${D(v, "effective")}.` },
        { t: "rows", rows: [["Staff ID", T(v, "staffCode")], ["Present designation", T(v, "oldDesignation")], ["New designation", T(v, "designation")], ["Effective from", D(v, "effective")], ["New gross salary", v.newGross ? `${rs(A(v, "newGross"))} per month` : "No change"]] },
        { t: "p", text: v.note || "Your new duties will be explained by your reporting manager. All other terms of your employment stay the same. Congratulations." },
      ],
    }),
  },
  {
    id: "warning", code: "WRN", group: "During work", title: "Warning / Memo", about: "Written record of a problem and what must change.",
    fields: [nameF, codeF, desigF, dateF, { key: "level", label: "Type", kind: "select", options: ["Memo (note on file)", "First written warning", "Final written warning"], initial: "First written warning" },
      { key: "incidentDate", label: "Date of incident", kind: "date" }, { key: "incident", label: "What happened", kind: "textarea", wide: true }, { key: "expected", label: "What is expected now", kind: "textarea", wide: true }],
    build: (v) => ({
      title: (v.level || "Warning").toUpperCase(), salutation: `To ${T(v, "name")}${v.designation ? `, ${v.designation}` : ""},`, closing: "Issued by,", employeeSign: "Received by staff member",
      blocks: [
        { t: "rows", rows: [["Staff ID", T(v, "staffCode")], ["Date of incident", D(v, "incidentDate")], ["Type", T(v, "level")]] },
        { t: "h", text: "What happened" }, { t: "p", text: T(v, "incident") },
        { t: "h", text: "What is expected" }, { t: "p", text: T(v, "expected") },
        { t: "p", text: "If this is repeated, further action may be taken as per company policy, which can include ending the employment. Your signature shows that you have received this letter, not that you agree with it." },
      ],
    }),
  },
  {
    id: "emp-cert", code: "CRT", group: "During work", title: "Employment / Salary Certificate", about: "Proof of job for a bank, visa or rent, with salary if you choose.",
    fields: [nameF, codeF, addressF, dateF, desigF, joinF, { key: "withSalary", label: "Show salary", kind: "select", options: ["Yes", "No"], initial: "No" }, { ...salaryFields[0], optional: true }, { ...salaryFields[1] }, { ...salaryFields[2] },
      { key: "purpose", label: "Given for", kind: "text", hint: "e.g. bank loan, passport, visa" }],
    build: (v, c) => ({
      title: "EMPLOYMENT CERTIFICATE", closing: "For the company,",
      blocks: [
        { t: "p", text: "TO WHOMSOEVER IT MAY CONCERN", bold: true },
        { t: "p", text: `This is to certify that ${T(v, "name")}${v.staffCode ? ` (Staff ID ${v.staffCode})` : ""} is working with ${c.company.name || "NESAM CABS"} as ${T(v, "designation")} since ${D(v, "joinDate")}.` },
        ...(v.withSalary === "Yes" ? [{ t: "p", text: `${T(v, "name")} is paid a gross salary of ${rs(gross(v))} per month (${rs(gross(v) * 12)} per year).` } as Block] : []),
        { t: "p", text: `This certificate is issued at the request of the staff member for ${T(v, "purpose")} and carries no other responsibility for the company.` },
      ],
    }),
  },
  {
    id: "advance", code: "ADV", group: "During work", title: "Advance / Loan Record", about: "Money given in advance and how it is taken back each month.",
    fields: [nameF, codeF, desigF, dateF, { key: "amount", label: "Amount given", kind: "number" }, { key: "purpose", label: "Purpose", kind: "text" }, { key: "monthly", label: "Deduct per month", kind: "number" },
      { key: "startMonth", label: "First deduction month", kind: "select", options: monthOptions(), initial: monthOptions()[0] }],
    build: (v) => {
      const rows = instalments(A(v, "amount"), A(v, "monthly"), v.startMonth);
      return {
        title: "ADVANCE / LOAN RECORD", employeeSign: "Staff signature", closing: "Given by,",
        blocks: [
          { t: "rows", rows: [["Name", T(v, "name")], ["Staff ID", T(v, "staffCode")], ["Amount given", rs(A(v, "amount"))], ["Given on", D(v, "date")], ["Purpose", T(v, "purpose")], ["Recovery", `${rs(A(v, "monthly"))} per month from ${T(v, "startMonth")}`]] },
          rows.length
            ? { t: "table", head: ["No.", "Month", "Deduction (Rs.)", "Balance (Rs.)"], right: [2, 3], widths: [16, 66, 50, 50], rows: rows.map((r) => [String(r.no), r.month, inr(r.deduct), inr(r.balance)]) }
            : { t: "p", text: "Repayment schedule will be added once the monthly deduction is entered." },
          { t: "p", text: "I confirm that I received the amount above and agree to the deductions from my salary. If I leave before it is repaid, the balance will be taken from my final settlement." },
        ],
      };
    },
  },

  // ───────── Exit ─────────
  {
    id: "resign-accept", code: "RSA", group: "Exit", title: "Resignation Acceptance Letter", about: "Accepts a resignation and sets the last working day and handover.",
    fields: [nameF, codeF, desigF, dateF, { key: "resignDate", label: "Resignation received on", kind: "date" }, { key: "lastDay", label: "Last working day", kind: "date" },
      { key: "handover", label: "Handover to complete", kind: "textarea", optional: true, wide: true, initial: "Hand over all work, customer files, logins, keys and company property to the reporting manager." }],
    build: (v, c) => ({
      title: "RESIGNATION ACCEPTANCE", salutation: `Dear ${T(v, "name")},`, closing: "Yours sincerely,",
      blocks: [
        { t: "p", text: `We acknowledge your resignation letter dated ${D(v, "resignDate")} from the position of ${T(v, "designation")} at ${c.company.name || "NESAM CABS"}. Your resignation is accepted and your last working day will be ${D(v, "lastDay")}.` },
        { t: "h", text: "Before you leave" }, { t: "p", text: T(v, "handover") },
        { t: "p", text: "Your final settlement will be prepared after the handover is complete. Your relieving and experience letter will be issued with it. Thank you for your service; we wish you well." },
      ],
    }),
  },
  {
    id: "relieving", code: "REL", group: "Exit", title: "Relieving & Experience Letter", about: "Confirms the staff member is relieved and states the period and role served.",
    fields: [nameF, codeF, addressF, dateF, desigF, joinF, { key: "lastDay", label: "Last working day", kind: "date" },
      { key: "conduct", label: "Conduct", kind: "select", options: ["good", "satisfactory"], initial: "good" }],
    build: (v, c) => ({
      title: "RELIEVING & EXPERIENCE LETTER", closing: "For the company,",
      blocks: [
        { t: "p", text: "TO WHOMSOEVER IT MAY CONCERN", bold: true },
        { t: "p", text: `This is to certify that ${T(v, "name")}${v.staffCode ? ` (Staff ID ${v.staffCode})` : ""} worked with ${c.company.name || "NESAM CABS"} as ${T(v, "designation")} from ${D(v, "joinDate")} to ${D(v, "lastDay")}.` },
        { t: "p", text: `${T(v, "name")} has been relieved from duties at the close of ${D(v, "lastDay")}. During this period the conduct and work were ${T(v, "conduct", "good")}. All company property and dues have been settled.` },
        { t: "p", text: "We wish them success in future work." },
      ],
    }),
  },
  {
    id: "fnf", code: "FNF", group: "Exit", title: "Full & Final Settlement", about: "Everything owed to and by the staff member on the last day.",
    fields: [nameF, codeF, desigF, dateF, joinF, { key: "lastDay", label: "Last working day", kind: "date" },
      { key: "salaryDue", label: "Pending salary", kind: "number", optional: true }, { key: "leaveCash", label: "Leave pay", kind: "number", optional: true }, { key: "bonusDue", label: "Bonus / incentive", kind: "number", optional: true }, { key: "otherDue", label: "Other payment", kind: "number", optional: true },
      { key: "advanceCut", label: "Advance recovery", kind: "number", optional: true }, { key: "noticeCut", label: "Notice shortfall", kind: "number", optional: true }, { key: "assetCut", label: "Company property not returned", kind: "number", optional: true }, { key: "otherCut", label: "Other deduction", kind: "number", optional: true }],
    build: (v) => {
      const pay = A(v, "salaryDue") + A(v, "leaveCash") + A(v, "bonusDue") + A(v, "otherDue");
      const cut = A(v, "advanceCut") + A(v, "noticeCut") + A(v, "assetCut") + A(v, "otherCut");
      const net = pay - cut;
      return {
        title: "FULL & FINAL SETTLEMENT", employeeSign: "Staff signature", closing: "Prepared by,",
        blocks: [
          { t: "rows", rows: [["Name", T(v, "name")], ["Staff ID", T(v, "staffCode")], ["Designation", T(v, "designation")], ["Date of joining", D(v, "joinDate")], ["Last working day", D(v, "lastDay")]] },
          { t: "table", head: ["Payable to staff", "Amount (Rs.)"], right: [1], foot: true, rows: [["Pending salary", inr(A(v, "salaryDue"))], ["Leave pay", inr(A(v, "leaveCash"))], ["Bonus / incentive", inr(A(v, "bonusDue"))], ["Other payment", inr(A(v, "otherDue"))], ["Total payable", inr(pay)]] },
          { t: "table", head: ["Recoverable from staff", "Amount (Rs.)"], right: [1], foot: true, rows: [["Advance recovery", inr(A(v, "advanceCut"))], ["Notice shortfall", inr(A(v, "noticeCut"))], ["Company property not returned", inr(A(v, "assetCut"))], ["Other deduction", inr(A(v, "otherCut"))], ["Total recoverable", inr(cut)]] },
          { t: "table", head: [net >= 0 ? "Net amount payable to staff" : "Net amount recoverable from staff", "Amount (Rs.)"], right: [1], foot: true, rows: [["Settlement", inr(Math.abs(net))]] },
          { t: "p", text: `In words: ${rupeesInWords(Math.abs(net))}` },
          { t: "p", text: "I confirm that this is the full and final settlement of all my dues from the company and I have no further claim." },
        ],
      };
    },
  },
  {
    id: "termination", code: "TRM", group: "Exit", title: "Termination Letter", about: "Ends employment with a reason, last day and what happens next.",
    fields: [nameF, codeF, desigF, dateF, { key: "lastDay", label: "Employment ends on", kind: "date" }, { key: "reason", label: "Reason", kind: "textarea", wide: true },
      { key: "noticePay", label: "Pay in place of notice", kind: "select", options: ["Not given", "Given"], initial: "Not given" }, { key: "handover", label: "Handover / return of property", kind: "textarea", optional: true, wide: true, initial: "Return all company property, documents and logins on or before the last day." }],
    build: (v, c) => ({
      title: "TERMINATION OF EMPLOYMENT", salutation: `Dear ${T(v, "name")},`, closing: "Yours faithfully,", employeeSign: "Received by staff member",
      blocks: [
        { t: "p", text: `This letter is to inform you that your employment as ${T(v, "designation")} with ${c.company.name || "NESAM CABS"} ends with effect from ${D(v, "lastDay")}.` },
        { t: "h", text: "Reason" }, { t: "p", text: T(v, "reason") },
        { t: "rows", rows: [["Pay in place of notice", T(v, "noticePay")], ["Final settlement", "Prepared after handover and given within the time the company policy allows"]] },
        { t: "p", text: T(v, "handover") },
      ],
    }),
  },
];

export const LETTER_BY_ID: Record<string, LetterDef> = Object.fromEntries(LETTERS.map((l) => [l.id, l]));
export const LETTER_GROUPS: LetterGroup[] = ["Joining", "During work", "Exit"];

/** Starting values for a new letter: today's date and each field's own default. */
export function blankValues(def: LetterDef): Values {
  const out: Values = {};
  for (const f of def.fields) out[f.key] = f.kind === "date" && f.key === "date" ? todayIso() : f.initial ?? "";
  return out;
}

/** What is still missing or wrong before the letter can be saved. */
export function letterProblems(def: LetterDef, v: Values): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of def.fields) {
    const val = (v[f.key] ?? "").trim();
    if (!val) { if (!f.optional) out[f.key] = "Required."; continue; }
    if (f.kind === "number" && !isAmount(val)) out[f.key] = "Enter a number such as 15000 or 15000.50.";
  }
  if (def.id === "id-card" && v.date && v.validTill && v.validTill < v.date) out.validTill = "Must be after the letter date.";
  if (def.id === "relieving" && v.joinDate && v.lastDay && v.lastDay < v.joinDate) out.lastDay = "Cannot be before the joining date.";
  return out;
}
