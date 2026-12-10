// The full ledger statement of one partner: one line per trip (earning, toll, extras and the cash collected together), one
// line for everything else (penalty, top-up, bank payout, refund, office adjustment), each kind of money in its own column,
// and a running balance counted exactly as the wallet counts it (domain/finance.ts walletTotals). Pure.
import { isoDateIST } from './time';

export interface ReportEntry {
  id: string; type: string; direction: 'credit' | 'debit'; status: string; amount: number; at: Date;
  bookingId: string; bookingCode: string; note: string; tds: number;
}

export interface ReportTrip { tripDate: string; tripType: string; customer: string; route: string; driver: string; vehicle: string; fare: number }

export interface ReportRow extends ReportTrip {
  date: string; entry: string; bookingId: string; bookingCode: string;
  trip: number; cash: number; penalty: number; paidIn: number; paidOut: number; tds: number; adjustment: number;
  /** What this line did to the wallet balance. */
  net: number;
  balance: number;
  remarks: string;
}

export interface LedgerReport { from: string; to: string; opening: number; closing: number; rows: ReportRow[] }

const TRIP_TYPES = ['trip_earning', 'toll_reimbursement', 'extra_charge', 'cash_collected'];
const LABEL: Record<string, string> = {
  penalty_deduction: 'Penalty', wallet_recharge: 'Wallet payment', due_payment: 'Dues paid', due_payment_held: 'Payment held for review',
  payout: 'Bank payout', duty_refund: 'Duty payment refunded', office_adjustment: 'NESAM office adjustment',
  deposit_transfer: 'Moved to security deposit', cash_correction: 'Cash record corrected by NESAM',
};
const EMPTY_TRIP: ReportTrip = { tripDate: '', tripType: '', customer: '', route: '', driver: '', vehicle: '', fare: 0 };
const r2 = (n: number) => Math.round(n * 100) / 100;

/** What the wallet counts: an available credit adds, a reserved or completed debit takes away, nothing else moves it. */
const counted = (e: ReportEntry): number =>
  e.direction === 'credit' ? (e.status === 'available' ? e.amount : 0) : e.status === 'reserved' || e.status === 'completed' ? -e.amount : 0;

type Draft = Omit<ReportRow, 'balance'> & { at: number };

export function ledgerReportOf(entries: readonly ReportEntry[], trips: ReadonlyMap<string, ReportTrip>, from = '', to = ''): LedgerReport {
  const drafts: Draft[] = [];
  const byTrip = new Map<string, Draft>();
  const live = entries.filter((e) => e.status !== 'cancelled').slice().sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
  for (const e of live) {
    const isTrip = !!e.bookingId && TRIP_TYPES.includes(e.type);
    let row = isTrip ? byTrip.get(e.bookingId) : undefined;
    if (!row) {
      row = {
        ...(trips.get(e.bookingId) ?? EMPTY_TRIP), at: e.at.getTime(), date: isoDateIST(e.at), bookingId: e.bookingId, bookingCode: e.bookingCode,
        entry: isTrip ? 'Trip' : LABEL[e.type] ?? e.type.replace(/_/g, ' '),
        trip: 0, cash: 0, penalty: 0, paidIn: 0, paidOut: 0, tds: 0, adjustment: 0, net: 0, remarks: '',
      };
      drafts.push(row);
      if (isTrip) byTrip.set(e.bookingId, row);
    }
    const net = counted(e);
    const notes: string[] = [];
    if (e.type === 'cash_collected') row.cash = r2(row.cash + e.amount);
    else if (isTrip) row.trip = r2(row.trip + e.amount);
    else if (e.type === 'penalty_deduction') row.penalty = r2(row.penalty + e.amount);
    else if (e.type === 'wallet_recharge' || e.type === 'due_payment' || e.type === 'due_payment_held') row.paidIn = r2(row.paidIn + e.amount);
    else if (e.type === 'payout' || e.type === 'duty_refund') row.paidOut = r2(row.paidOut + e.amount);
    else row.adjustment = r2(row.adjustment + (e.direction === 'credit' ? e.amount : -e.amount));
    row.tds = r2(row.tds + e.tds);
    row.net = r2(row.net + net);
    if (e.direction === 'credit' && e.status === 'pending') notes.push(`₹${e.amount} awaiting customer payment`);
    if (e.status === 'held') notes.push('Held by NESAM for review');
    if (e.status === 'reserved') notes.push('Bank transfer not made yet');
    if (e.note) notes.push(e.note);
    row.remarks = [row.remarks, ...notes].filter(Boolean).join(' · ');
  }

  let balance = 0;
  let opening = 0;
  const rows: ReportRow[] = [];
  for (const { at: _at, ...d } of drafts) {
    balance = r2(balance + d.net);
    if (from && d.date < from) { opening = balance; continue; }
    if (to && d.date > to) continue;
    rows.push({ ...d, balance });
  }
  return { from, to, opening, closing: rows.length ? rows[rows.length - 1]!.balance : opening, rows };
}

const cell = (v: string | number): string => {
  // A spreadsheet must not run a typed name or note as a formula.
  const s = typeof v === 'number' ? String(v) : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return `"${s.replace(/"/g, '""')}"`;
};

/** The statement as a CSV a phone or Excel opens. The customer fare is left out: it is for the office only. */
export function ledgerCsv(name: string, report: LedgerReport): string {
  const period = report.from || report.to ? `${report.from || 'Start'} to ${report.to || 'Today'}` : 'All entries';
  const head = ['Date', 'Entry', 'Booking ID', 'Trip date', 'Trip type', 'Customer', 'Route', 'Driver', 'Car', 'Trip amount', 'Cash collected', 'Penalty', 'Paid in', 'Paid out', 'TDS', 'Adjustment', 'Balance', 'Remarks'];
  const money = (n: number) => (n ? n : '');
  const lines: (string | number)[][] = [
    ['NESAM ledger statement', name], ['Period', period], ['Opening balance', report.opening], ['Closing balance', report.closing],
    ['Balance: plus is money NESAM holds for you, minus is money you owe NESAM.'], [], head,
    ...report.rows.map((r) => [r.date, r.entry, r.bookingCode, r.tripDate, r.tripType, r.customer, r.route, r.driver, r.vehicle, money(r.trip), money(r.cash), money(r.penalty), money(r.paidIn), money(r.paidOut), money(r.tds), money(r.adjustment), r.balance, r.remarks]),
  ];
  return `﻿${lines.map((l) => l.map(cell).join(',')).join('\r\n')}`;
}
