// The full ledger statement (domain/ledgerReport.ts): pure, no emulator.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ledgerReportOf, ledgerCsv } = require('../lib/domain/ledgerReport');
const { walletTotals } = require('../lib/domain/finance');

const e = (id, type, direction, amount, status, day, bookingId = '', over = {}) => ({ id, type, direction, amount, status, at: new Date(`2026-12-0${day}T10:00:00+05:30`), bookingId, bookingCode: bookingId.toUpperCase(), note: '', tds: 0, ...over });
const entries = [
  e('r1', 'wallet_recharge', 'credit', 500, 'available', 1),
  e('t1', 'trip_earning', 'credit', 1500, 'available', 2, 'b1'),
  e('c1', 'cash_collected', 'debit', 2000, 'completed', 2, 'b1'),
  e('p1', 'penalty_deduction', 'debit', 100, 'completed', 3, 'b1'),
  e('t2', 'trip_earning', 'credit', 900, 'pending', 4, 'b2'),
  e('t3', 'trip_earning', 'credit', 2000, 'available', 4, 'b3'),
  e('o1', 'payout', 'debit', 600, 'reserved', 5, '', { tds: 6 }),
  e('x', 'payout', 'debit', 999, 'cancelled', 5),
  e('a1', 'office_adjustment', 'debit', 50, 'completed', 5, '', { note: '=1+1' }),
];

test('one line per trip, each kind of money in its own column, and the wallet’s own balance', () => {
  const r = ledgerReportOf(entries, new Map());
  assert.deepEqual(r.rows.map((x) => [x.entry, x.net, x.balance]), [
    ['Wallet payment', 500, 500], ['Trip', -500, 0], ['Penalty', -100, -100], ['Trip', 0, -100], ['Trip', 2000, 1900], ['NESAM office adjustment', -50, 1850], ['Bank payout', -600, 1250],
  ]);
  assert.deepEqual([r.rows[1].trip, r.rows[1].cash], [1500, 2000]);
  assert.match(r.rows[3].remarks, /awaiting customer payment/);
  assert.deepEqual([r.rows[6].paidOut, r.rows[6].tds], [600, 6]);
  // The same figure the wallet shows.
  const wallet = walletTotals(entries.map((x) => ({ schema: 2, type: x.type, direction: x.direction, netAmount: x.amount, status: x.status })));
  assert.equal(r.closing, wallet.available);
});

test('a period carries its opening balance', () => {
  const r = ledgerReportOf(entries, new Map(), '2026-12-03', '2026-12-04');
  assert.deepEqual([r.opening, r.rows.length, r.closing], [0, 3, 1900]);
  const empty = ledgerReportOf(entries, new Map(), '2026-12-09', '');
  assert.deepEqual([empty.opening, empty.closing, empty.rows.length], [1250, 1250, 0]);
});

test('the CSV does not run a note as a formula and carries no customer fare', () => {
  const csv = ledgerCsv('A Partner', ledgerReportOf(entries, new Map([['b1', { tripDate: '2026-12-02', tripType: 'One Way', customer: 'C', route: 'Theni → Madurai', driver: 'D', vehicle: 'TN00', fare: 2000 }]])));
  assert.match(csv, /"'=1\+1"/);
  assert.match(csv, /Theni → Madurai/);
  assert.doesNotMatch(csv, /fare/i);
});
