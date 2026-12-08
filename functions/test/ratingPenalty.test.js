// Rating penalty rules: off until switched on, a fixed amount per service and star, never for 4 or 5 stars.
const test = require('node:test');
const assert = require('node:assert');
const { ratingPenaltyRulesOf, ratingPenaltyFor, MAX_RATING_PENALTY } = require('../lib/domain/ratingPenalty');

test('nothing is charged until a service is switched on', () => {
  const rules = ratingPenaltyRulesOf(undefined);
  assert.strictEqual(rules.mode, 'office');
  for (const service of Object.keys(rules.services)) assert.strictEqual(ratingPenaltyFor(rules, service, 1), 0);
});

test('each service charges its own fixed amount', () => {
  const rules = ratingPenaltyRulesOf({ ratingPenalty: { mode: 'auto', services: { local: { on: true, one: 120, two: 60, three: 0 }, rental: { on: false, one: 500, two: 500, three: 500 } } } });
  assert.strictEqual(rules.mode, 'auto');
  assert.deepStrictEqual([1, 2, 3, 4, 5].map((s) => ratingPenaltyFor(rules, 'local', s)), [120, 60, 0, 0, 0]);
  assert.strictEqual(ratingPenaltyFor(rules, 'rental', 1), 0);
  assert.strictEqual(ratingPenaltyFor(rules, 'one_way', 1), 0);
});

test('a bad saved amount falls back to the starting amount', () => {
  const rules = ratingPenaltyRulesOf({ ratingPenalty: { services: { local: { on: true, one: -5, two: 1.5, three: MAX_RATING_PENALTY + 1 } } } });
  assert.deepStrictEqual(rules.services.local, { on: true, one: 100, two: 50, three: 0 });
});
