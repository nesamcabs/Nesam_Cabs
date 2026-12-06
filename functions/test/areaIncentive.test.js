const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('../lib/domain/updates');

test('service area: off, empty or unknown state never refuses', () => {
  const on = U.serviceAreaOf({ serviceArea: { on: true, states: ['33', '32', 'bad', '33'] } });
  assert.deepEqual(on.states, ['33', '32']);
  assert.equal(U.pickupAllowed(on, '33'), true);
  assert.equal(U.pickupAllowed(on, '29'), false);
  assert.equal(U.pickupAllowed(on, ''), true);
  assert.equal(U.pickupAllowed(U.serviceAreaOf({}), '29'), true);
  assert.equal(U.pickupAllowed(U.serviceAreaOf({ serviceArea: { on: true, states: [] } }), '29'), true);
  assert.equal(U.serviceAreaOf({}).message, U.SERVICE_AREA_DEFAULT_MESSAGE);
});

test('incentive: off by default, limits kept, drivers on and vendors off unless chosen', () => {
  assert.deepEqual(U.incentiveOf({}), { on: false, trips: 10, bonus: 500, drivers: true, vendors: false, who: 'all', driverIds: [] });
  const r = U.incentiveOf({ incentive: { on: true, trips: 0, bonus: 999999999, vendors: true } });
  assert.equal(r.trips, 10); assert.equal(r.bonus, 500); assert.equal(r.vendors, true);
  assert.deepEqual(U.incentiveWinners({ ...r, on: false }, new Map([['a', 50]])), []);
  assert.deepEqual(U.incentiveWinners({ ...r, on: true, trips: 5 }, new Map([['b', 5], ['a', 4], ['c', 9]])), ['b', 'c']);
});

test('incentive: a chosen list limits who gets it, and a driver blocked for the week is skipped', () => {
  const rule = U.incentiveOf({ incentive: { on: true, trips: 5, who: 'selected', driverIds: ['a', 'b', 'a', 7, 'bad id!'] } });
  assert.equal(rule.who, 'selected'); assert.deepEqual(rule.driverIds, ['a', 'b']);
  const counts = new Map([['a', 6], ['b', 9], ['c', 9], ['d', 1]]);
  assert.deepEqual(U.incentiveWinners(rule, counts), ['a', 'b', 'c']);                          // no limit given: everyone who reached it
  assert.deepEqual(U.incentiveWinners(rule, counts, { only: rule.driverIds }), ['a', 'b']);            // chosen list only
  assert.deepEqual(U.incentiveWinners(rule, counts, { only: rule.driverIds, blocked: ['b'] }), ['a']); // b blocked this week
  assert.deepEqual(U.incentiveBlocksOf({ incentiveBlocks: { '2026-12-07': ['b', 3] } }, '2026-12-07'), ['b']);
  assert.deepEqual(U.incentiveBlocksOf({}, '2026-12-07'), []);
  // the week running now, India time: Monday 7 Dec 00:10 IST starts 2026-12-07; Sunday 6 Dec 23:50 IST is still 2026-11-30
  assert.equal(U.thisWeekIST(Date.UTC(2026, 11, 6, 18, 40)).key, '2026-12-07');
  assert.equal(U.thisWeekIST(Date.UTC(2026, 11, 6, 18, 20)).key, '2026-11-30');
});

test('the incentive week is the Monday-to-Sunday week that just ended, India time', () => {
  // Wednesday 9 Dec 2026, 10:00 IST -> last week is Mon 30 Nov .. Sun 6 Dec
  const w = U.lastWeekIST(Date.UTC(2026, 11, 9, 4, 30));
  assert.equal(w.key, '2026-11-30');
  assert.equal(w.endMs - w.startMs, 7 * 86400000);
  assert.equal(new Date(w.endMs + 19800000).toISOString().slice(0, 10), '2026-12-07');
  // Monday 00:10 IST on 7 Dec is already the next week
  assert.equal(U.lastWeekIST(Date.UTC(2026, 11, 6, 18, 40)).key, '2026-11-30');
  // Sunday 23:50 IST on 6 Dec still belongs to the week that has not ended
  assert.equal(U.lastWeekIST(Date.UTC(2026, 11, 6, 18, 20)).key, '2026-11-23');
});

test('shared phones rule: off by default, limit 1 to 10, passed only when one more would exceed it', () => {
  assert.deepEqual(U.sharedPhoneRuleOf({}), { on: false, maxIds: 2, action: 'alert' });
  assert.equal(U.sharedPhoneRuleOf({ sharedPhones: { on: true, maxIds: 99 } }).maxIds, 2);
  const r = U.sharedPhoneRuleOf({ sharedPhones: { on: true, maxIds: 3, action: 'block' } });
  assert.equal(r.action, 'block');
  assert.equal(U.sharedPhoneOver(r, 1), false); // this ID would be the 2nd
  assert.equal(U.sharedPhoneOver(r, 2), false); // the 3rd is still allowed
  assert.equal(U.sharedPhoneOver(r, 3), true);  // the 4th is over
  assert.equal(U.sharedPhoneOver({ ...r, on: false }, 50), false);
  // one rule for each kind of ID; the old single rule applies to all until saved again
  const split = { sharedPhones: { driver: { on: true, maxIds: 3 }, vendor: { on: false } } };
  assert.deepEqual(U.sharedPhoneRuleOf(split, 'driver'), { on: true, maxIds: 3, action: 'alert' });
  assert.equal(U.sharedPhoneRuleOf(split, 'fleet').on, false);
  assert.equal(U.sharedPhoneRuleOf({ sharedPhones: { on: true, maxIds: 3 } }, 'vendor').maxIds, 3);
  assert.equal(U.sharedPhoneWhoOf('driver', 'v1'), 'fleet');
  assert.equal(U.sharedPhoneWhoOf('driver', ''), 'driver');
  assert.equal(U.sharedPhoneWhoOf('vendor', undefined), 'vendor');
});

test('commission fallback: only switched-on services with a valid percentage, and always last in the order', () => {
  const F = require('../lib/domain/finance');
  assert.deepEqual(U.commissionFallbackOf({}), {});
  const s = { commission: { local: { on: true, percent: 10 }, rental: { on: true, percent: 0 }, airport: { on: false, percent: 9 }, one_way: { on: true, percent: 12.5 }, round_trip: { on: true, percent: 12.55 }, multicity: { on: true, percent: 80 } } };
  assert.deepEqual(U.commissionFallbackOf(s), { local: { rate: 10 }, one_way: { rate: 12.5 } });
  const policy = { base: 'taxable', global: null, services: {}, categories: {}, tripTypes: U.commissionFallbackOf(s), version: 0 };
  const c = F.resolveCommission(policy, { tripType: 'local' });
  assert.equal(c.rate, 10); assert.equal(c.source, 'updates:local');
  assert.equal(F.resolveCommission(policy, { tripType: 'airport' }), null);
  assert.equal(F.resolveCommission(policy, {}), null);
  assert.equal(F.resolveCommission({ ...policy, global: { rate: 5 } }, { tripType: 'local' }).rate, 5);
  assert.equal(F.partnerPayoutFor({ taxableAmount: 10000, total: 11200 }, c), 9000);
});
