const test = require('node:test');
const assert = require('node:assert');
const { partnerRulesOf } = require('../lib/domain/partnerRules');
const { stopLimitOf, stopProblem, STOP_CEILING } = require('../lib/domain/stopLimits');

const rules = (partnerRules) => partnerRulesOf({ partnerRules });

test('3 stops a day for every kind of trip until the office saves other numbers', () => {
  const r = rules(undefined);
  for (const trip of ['One Way', 'Round Trip', 'Multicity']) assert.equal(stopLimitOf(r, trip, 1), 3);
});

test('a longer Round Trip gets that many for each day, up to the ceiling', () => {
  const r = rules(undefined);
  assert.equal(stopLimitOf(r, 'Round Trip', 2), 6);
  assert.equal(stopLimitOf(r, 'Round Trip', 3), STOP_CEILING);
});

test('0 switches stops off, and Local Rental or Airport never take any', () => {
  assert.equal(stopProblem(rules({ stopsPerDayOneWay: 0 }), 'One Way', 1, 1), 'Stops cannot be added to this trip.');
  assert.equal(stopProblem(rules(undefined), 'Airport Taxi', 1, 1), 'Stops cannot be added to this trip.');
  assert.equal(stopProblem(rules(undefined), 'Local Rental', 0, 1), '');
});

test('over the limit is refused with the number', () => {
  assert.equal(stopProblem(rules(undefined), 'Multicity', 3, 1), '');
  assert.equal(stopProblem(rules(undefined), 'Multicity', 4, 1), 'Add no more than 3 stops for this trip.');
  assert.equal(stopProblem(rules({ stopsPerDayOneWay: 1 }), 'One Way', 2, 1), 'Add no more than 1 stop for this trip.');
});

test('Multicity cannot be set to 0: the saved 0 falls back to the usual number', () => {
  assert.equal(rules({ stopsPerDayMulticity: 0 }).stopsPerDayMulticity, 3);
});
