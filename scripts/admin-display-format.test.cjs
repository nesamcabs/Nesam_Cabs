// Display formatting of the admin panel (admin/src/utils/displayFormat.ts): names, labels and money as SHOWN on screen.
// Run: node --test ../scripts/admin-display-format.test.cjs   (from admin/, after npm install)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const admin = path.join(__dirname, '..', 'admin');
const ts = require(require.resolve('typescript', { paths: [admin] }));
const source = fs.readFileSync(path.join(admin, 'src', 'utils', 'displayFormat.ts'), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const D = {};
new Function('exports', js)(D);

test('names typed in small letters get capitals', () => {
  assert.equal(D.displayName('suresh'), 'Suresh');
  assert.equal(D.displayName('nesam travels'), 'Nesam Travels');
  assert.equal(D.displayName('k.r. suresh kumar'), 'K.R. Suresh Kumar');
  assert.equal(D.displayName('mary-jane'), 'Mary-Jane');
  assert.equal(D.displayName('theni bus stand → Madurai'), 'Theni Bus Stand → Madurai');
});

test('intentional capitals, initials and brand spellings are kept', () => {
  for (const v of ['KPN Travels', 'McDonald', 'SRS TRAVELS', 'ARUN KUMAR', 'iCRM', 'PeopleTaxi.in', 'One Way Car Rentals']) assert.equal(D.displayName(v), v);
});

test('emails, links, numbers, IDs and registrations are never changed', () => {
  for (const v of ['suresh@example.com', 'https://nesamcabs.com/x', 'www.nesamcabs.com', 'peopletaxi.in', '9842144510', 'nsm-cu-a1b2c3', 'tn58ab1200', '@staff01']) assert.equal(D.displayName(v), v);
});

test('Tamil text and empty values are untouched', () => {
  assert.equal(D.displayName('முருகன் கே'), 'முருகன் கே');
  assert.equal(D.displayName(''), '');
  assert.equal(D.displayName(null), '');
  assert.equal(D.displayName(undefined), '');
});

test('labels and descriptions: only the first letter', () => {
  assert.equal(D.displayLabel('cash'), 'Cash');
  assert.equal(D.displayLabel('upi'), 'UPI');
  assert.equal(D.displayLabel('reached pickup 25 minutes late'), 'Reached pickup 25 minutes late');
  assert.equal(D.displayLabel('in_progress'), 'In progress');
  assert.equal(D.displayLabel('suresh@example.com paid'), 'suresh@example.com paid');
  assert.equal(D.displayLabel('eKYC pending'), 'eKYC pending');
});

test('money: Indian grouping, two decimals', () => {
  assert.equal(D.money(1234567.5), '₹12,34,567.50');
  assert.equal(D.money(800), '₹800.00');
  assert.equal(D.money(0), '₹0.00');
  assert.equal(D.money(-500), '-₹500.00');
  assert.equal(D.money(5338.019999), '₹5,338.02');
  assert.equal(D.money(NaN), '—');
  assert.equal(D.money(null), '—');
});
