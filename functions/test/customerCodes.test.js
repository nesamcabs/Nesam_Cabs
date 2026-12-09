const test = require('node:test');
const assert = require('node:assert/strict');
const { formatCustomerCode, hasCustomerCode } = require('../lib/customerCodes');

test('Customer ID is NSM- and six digits', () => {
  assert.equal(formatCustomerCode(100001), 'NSM-100001');
  assert.equal(formatCustomerCode(7), 'NSM-000007');
  assert.equal(formatCustomerCode(123456), 'NSM-123456');
});

test('only a six-digit NSM number counts as numbered', () => {
  assert.equal(hasCustomerCode('NSM-123456'), true);
  assert.equal(hasCustomerCode('NSM-CU-A1B2C3'), false);
  assert.equal(hasCustomerCode('NSM-12345'), false);
  assert.equal(hasCustomerCode(''), false);
  assert.equal(hasCustomerCode(undefined), false);
});
