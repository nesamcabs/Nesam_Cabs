// NESAM Own Fleet sums: salary, unpaid days, cash held, vehicle cost.
// Run: node --test scripts/own-fleet.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../admin/node_modules/typescript');

const file = path.resolve(__dirname, '../admin/src/domain/ownFleet.ts');
const module_ = { exports: {} };
const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
new Function('module', 'exports', code)(module_, module_.exports);
const own = module_.exports;

const e = (kind, amount, extra = {}) => ({ id: Math.random().toString(36), kind, amount, month: '2026-12', date: '2026-12-05', note: '', ...extra });

test('monthly salary only ignores trips', () => {
  const p = own.payslip({ mode: 'fixed', monthly: 15000, perTrip: 100 }, 40, []);
  assert.equal(p.fixed, 15000);
  assert.equal(p.tripPay, 0);
  assert.equal(p.net, 15000);
});

test('per trip only pays no salary', () => {
  const p = own.payslip({ mode: 'per_trip', monthly: 15000, perTrip: 250 }, 12, []);
  assert.equal(p.fixed, 0);
  assert.equal(p.tripPay, 3000);
  assert.equal(p.net, 3000);
});

test('salary + per trip, bonus, advance and deduction', () => {
  const p = own.payslip({ mode: 'both', monthly: 10000, perTrip: 50 }, 20, [e('bonus', 500), e('advance', 2000), e('deduction', 300)]);
  assert.equal(p.gross, 10000 + 1000 + 500);
  assert.equal(p.net, 11500 - 2300);
  assert.equal(p.due, p.net);
});

test('only days marked Absent cost a thirtieth of the salary, and a day counts once', () => {
  const marks = [e('attendance', 0, { mark: 'absent', date: '2026-12-02' }), e('attendance', 0, { mark: 'absent', date: '2026-12-02' }),
    e('attendance', 0, { mark: 'leave', date: '2026-12-03' }), e('attendance', 0, { mark: 'present', date: '2026-12-04' })];
  const p = own.payslip({ mode: 'fixed', monthly: 15000, perTrip: 0 }, 0, marks);
  assert.equal(p.absentDays, 1);
  assert.equal(p.absentCut, 500);
  assert.equal(p.net, 14500);
});

test('absent days never cut below zero salary', () => {
  const marks = Array.from({ length: 31 }, (_, i) => e('attendance', 0, { mark: 'absent', date: `2026-12-${String(i + 1).padStart(2, '0')}` }));
  assert.equal(own.payslip({ mode: 'fixed', monthly: 9000, perTrip: 0 }, 0, marks).absentCut, 9000);
});

test('voided entries are ignored and salary paid reduces what is due', () => {
  const p = own.payslip({ mode: 'fixed', monthly: 12000, perTrip: 0 }, 0, [e('advance', 5000, { voided: true }), e('salary_paid', 4000), e('salary_paid', 3000, { voided: true })]);
  assert.equal(p.advance, 0);
  assert.equal(p.paid, 4000);
  assert.equal(p.due, 8000);
});

test('cash balance is what was collected less what was handed over', () => {
  assert.equal(own.cashBalance(7500, 5000), 2500);
  assert.equal(own.cashBalance(1000, 1500), -500);
});

test('vehicle cost groups by category and ignores voided lines', () => {
  const c = own.vehicleCost(20000, [e('expense', 3000, { category: 'Fuel' }), e('expense', 1000, { category: 'Fuel' }), e('expense', 800, { category: 'Toll' }), e('expense', 900, { category: 'Service', voided: true }), e('expense', 200, { category: 'Weird' })]);
  assert.equal(c.spent, 5000);
  assert.equal(c.byCategory.Fuel, 4000);
  assert.equal(c.byCategory.Other, 200);
  assert.equal(c.profit, 15000);
});

test('pay set-up from stored data repairs bad values', () => {
  assert.deepEqual({ ...own.paySetupOf({ mode: 'x', monthly: -5, perTrip: 'a' }) }, { mode: 'fixed', monthly: 0, perTrip: 0 });
  assert.deepEqual({ ...own.paySetupOf({ mode: 'both', monthly: 8000.4, perTrip: 75 }) }, { mode: 'both', monthly: 8000, perTrip: 75 });
});

test('days left, month days and fare text', () => {
  assert.equal(own.daysLeft('2026-12-20', '2026-12-07'), 13);
  assert.equal(own.daysLeft('2026-12-01', '2026-12-07'), -6);
  assert.equal(own.daysLeft('', '2026-12-07'), null);
  assert.equal(own.daysOfMonth('2026-02').length, 28);
  assert.equal(own.daysOfMonth('2028-02').length, 29);
  assert.equal(own.rupeesOf('₹1,250'), 1250);
  assert.equal(own.rupeesOf(980), 980);
  assert.equal(own.rupeesOf(undefined), 0);
});
