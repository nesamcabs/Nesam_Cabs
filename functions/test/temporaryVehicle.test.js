// Temporary vehicle IDs: the number and the validity rule. Run: npm run build && node --test test/temporaryVehicle.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../lib/domain/temporaryVehicle');
const K = require('../lib/domain/identityKeys');

test('a temporary ID is a valid registration pattern that no real plate can have', () => {
  assert.equal(T.formatTemporaryId(1), 'TN 00 TR 0001');
  assert.equal(T.formatTemporaryId(42), 'TN 00 TR 0042');
  assert.equal(K.isVehicleNumber(T.formatTemporaryId(7)), true);
  assert.equal(T.isTemporaryId('tn00tr0007'), true);
  assert.equal(T.isTemporaryId('TN 00 TR 0007'), true);
  assert.equal(T.isTemporaryId('TN 01 AB 1234'), false);
  assert.equal(T.isTemporaryId('TN 01 TR 1234'), false);
  assert.equal(T.isTemporaryId(undefined), false);
});

test('the office fixes a validity that ends after today and within the limit', () => {
  const today = '2026-12-06';
  assert.equal(T.temporaryValidityProblem('2026-12-07', today), '');
  assert.equal(T.temporaryValidityProblem('2027-06-04', today), '');
  assert.notEqual(T.temporaryValidityProblem('2026-12-06', today), '');
  assert.notEqual(T.temporaryValidityProblem('2026-12-01', today), '');
  assert.notEqual(T.temporaryValidityProblem('', today), '');
  assert.notEqual(T.temporaryValidityProblem('06-12-2027', today), '');
  assert.match(T.temporaryValidityProblem('2027-06-05', today), /at most 180 days/);
  assert.notEqual(T.temporaryValidityProblem('2026-13-40', today), '');
});
