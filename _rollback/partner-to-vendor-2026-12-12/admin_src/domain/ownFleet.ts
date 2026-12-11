/**
 * Updates → NESAM Own Fleet: the company's own drivers and vehicles, kept as one vendor account (a "NESAM Partner")
 * whose Fleet Drivers draw a salary. Everything here is plain arithmetic on what the office typed (pay set-up,
 * advances, bonuses, handovers, expenses) and on trips the server already finished; nothing is sent to a driver.
 *
 * Kept free of imports so the sums can be checked on their own (scripts/own-fleet.test.cjs).
 */

export const OWN_FLEET_SETTINGS = "own_fleet";
export const ENTRIES = "own_fleet_entries";
export const PAY = "own_fleet_pay";

export const ENTRY_KINDS = ["advance", "deduction", "bonus", "salary_paid", "attendance", "handover", "expense"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export const PAY_MODES = ["fixed", "per_trip", "both"] as const;
export type PayMode = (typeof PAY_MODES)[number];
export const PAY_MODE_LABEL: Record<PayMode, string> = { fixed: "Monthly salary", per_trip: "Per trip", both: "Salary + per trip" };

export const MARKS = ["present", "absent", "leave"] as const;
export type Mark = (typeof MARKS)[number];
export const MARK_LABEL: Record<Mark, string> = { present: "Present", absent: "Absent (no pay)", leave: "Leave (paid)" };
export const MARK_LETTER: Record<Mark, string> = { present: "P", absent: "A", leave: "L" };

export const EXPENSE_CATEGORIES = ["Fuel", "Service", "EMI", "Insurance", "Toll", "Challan", "Other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/** The most one entry may hold, whole rupees. The security rules hold the same limit. */
export const ENTRY_MAX = 1_000_000;
/** A salary is divided into this many days to price one unpaid day. */
export const PAY_DAYS = 30;

export interface Entry {
  id: string;
  kind: EntryKind;
  /** "YYYY-MM" the entry belongs to. */
  month: string;
  /** "YYYY-MM-DD" it happened on. */
  date: string;
  driverId?: string;
  vehicleId?: string;
  amount: number;
  mark?: Mark;
  category?: ExpenseCategory;
  note: string;
  byName?: string;
  voided?: boolean;
}

export interface PaySetup {
  mode: PayMode;
  /** Whole rupees a month. */
  monthly: number;
  /** Whole rupees for each finished trip. */
  perTrip: number;
}

export const NO_PAY: PaySetup = { mode: "fixed", monthly: 0, perTrip: 0 };

export function paySetupOf(raw: unknown): PaySetup {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(ENTRY_MAX, Math.round(v)) : 0);
  return { mode: (PAY_MODES as readonly string[]).includes(String(r.mode)) ? (r.mode as PayMode) : "fixed", monthly: n(r.monthly), perTrip: n(r.perTrip) };
}

export interface Payslip {
  fixed: number;
  tripPay: number;
  trips: number;
  bonus: number;
  absentDays: number;
  absentCut: number;
  advance: number;
  deduction: number;
  gross: number;
  net: number;
  paid: number;
  /** What is still to be paid: negative when the driver was paid more than the net. */
  due: number;
}

const live = (e: Entry) => !e.voided;
const total = (list: Entry[], kind: EntryKind) => list.filter((e) => live(e) && e.kind === kind).reduce((s, e) => s + e.amount, 0);

/** A driver's month: `entries` are that driver's entries for that month; `trips` the trips finished in it. */
export function payslip(setup: PaySetup, trips: number, entries: Entry[]): Payslip {
  const fixed = setup.mode === "per_trip" ? 0 : setup.monthly;
  const tripPay = setup.mode === "fixed" ? 0 : trips * setup.perTrip;
  // One unpaid day costs a thirtieth of the salary; only days the office marked Absent count, never a guess.
  const absentDays = new Set(entries.filter((e) => live(e) && e.kind === "attendance" && e.mark === "absent").map((e) => e.date)).size;
  const absentCut = fixed ? Math.min(fixed, Math.round((fixed / PAY_DAYS) * absentDays)) : 0;
  const bonus = total(entries, "bonus");
  const advance = total(entries, "advance");
  const deduction = total(entries, "deduction");
  const gross = fixed - absentCut + tripPay + bonus;
  const net = gross - advance - deduction;
  const paid = total(entries, "salary_paid");
  return { fixed, tripPay, trips, bonus, absentDays, absentCut, advance, deduction, gross, net, paid, due: net - paid };
}

/** Cash a driver collected on trips against what they handed to the office; positive = still with the driver. */
export function cashBalance(collected: number, handed: number): number {
  return Math.round(collected - handed);
}

export interface CostLine { billed: number; spent: number; byCategory: Partial<Record<ExpenseCategory, number>>; profit: number }

/** A vehicle's month: what its trips billed customers, and what the office spent on it. */
export function vehicleCost(billed: number, entries: Entry[]): CostLine {
  const byCategory: Partial<Record<ExpenseCategory, number>> = {};
  let spent = 0;
  for (const e of entries) {
    if (!live(e) || e.kind !== "expense") continue;
    const c = e.category && (EXPENSE_CATEGORIES as readonly string[]).includes(e.category) ? e.category : "Other";
    byCategory[c] = (byCategory[c] ?? 0) + e.amount;
    spent += e.amount;
  }
  return { billed, spent, byCategory, profit: billed - spent };
}

/** "2026-12" for a "2026-12-07" day. */
export const monthOfDay = (day: string): string => day.slice(0, 7);

/** Whole days between today and a "YYYY-MM-DD" expiry; null when there is no date. */
export function daysLeft(expiry: string | undefined, today: string): number | null {
  if (!expiry || !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) return null;
  return Math.round((Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/** The days of a "YYYY-MM" month, as "YYYY-MM-DD". */
export function daysOfMonth(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return [];
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

/** The rupees in a booking's fare field, which is a number or text such as "₹1,250". */
export function rupeesOf(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v !== "string") return 0;
  const n = Number(v.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}
