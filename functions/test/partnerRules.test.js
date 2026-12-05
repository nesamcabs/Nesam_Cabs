const test = require('node:test');
const assert = require('node:assert/strict');
const { PARTNER_RULE_LIMITS, partnerRulesOf } = require('../lib/domain/partnerRules');
const L = require('../lib/domain/localShift');
const { reliabilityOf } = require('../lib/domain/vendorReliability');
const { BID_CLOSE_BEFORE_PICKUP_MINUTES, BID_INTERVAL_MINUTES, BID_STEP_PERCENT } = require('../lib/domain/publishing');
const { RECHARGE_MIN, RECHARGE_MAX, DEPOSIT_TOPUP_MIN, DEPOSIT_TOPUP_MAX } = require('../lib/partnerOps');
const { REVEAL_WINDOW_MS } = require('../lib/contacts');

test('with nothing saved every rule is the number the code used before', () => {
  const r = partnerRulesOf(undefined);
  assert.equal(r.dutyRadiusKm, L.RADIUS_DEFAULT_KM);
  assert.equal(r.maxHeldOrders, L.MAX_HELD_ORDERS);
  assert.equal(r.maxHandBacks, L.MAX_RELEASES_PER_SHIFT);
  assert.equal(r.shiftMaxHours * 3600000, L.SHIFT_MAX_MS);
  assert.deepEqual([r.bidCloseMinutes, r.bidStepPercent, r.bidStepMinutes], [BID_CLOSE_BEFORE_PICKUP_MINUTES, BID_STEP_PERCENT, BID_INTERVAL_MINUTES]);
  assert.deepEqual([r.topupMin, r.topupMax], [RECHARGE_MIN, RECHARGE_MAX]);
  assert.deepEqual([r.topupMin, r.topupMax], [DEPOSIT_TOPUP_MIN, DEPOSIT_TOPUP_MAX]);
  assert.equal(r.phoneRevealHours * 3600000, REVEAL_WINDOW_MS);
  assert.deepEqual([r.minPayout, r.autoReleaseMinutes, r.ringNearKm, r.ringOthersAfterSeconds, r.requestScreenSeconds, r.expiryWarningDays], [500, 30, 5, 120, 30, 30]);
  assert.deepEqual([r.withdrawOn, r.minDutyWallet], [1, 0], 'withdrawals open and no wallet limit until the office sets them');
  assert.equal(r.showNearbyDrivers, 1, 'riders see nearby drivers until the office switches it off');
  assert.deepEqual([r.boardingAttempts, r.boardingLockMinutes, r.reliabilityDays, r.reliabilityMinRecords, r.reliabilityStartScore], [5, 10, 30, 5, 75]);
});

test('a saved value is used only inside its limits', () => {
  const saved = (partnerRules) => partnerRulesOf({ partnerRules });
  assert.equal(saved({ minPayout: 1000 }).minPayout, 1000);
  assert.equal(saved({ maxHandBacks: 0 }).maxHandBacks, 0);
  assert.equal(saved({ bidStepPercent: 8 }).bidStepPercent, 8);
  for (const bad of [{ minPayout: 5 }, { minPayout: '900' }, { minPayout: 600.5 }, { minPayout: NaN }, { minPayout: null }]) assert.equal(saved(bad).minPayout, 500, JSON.stringify(bad));
  assert.equal(saved({ shiftMaxHours: 24 }).shiftMaxHours, 16, 'a duty can never be allowed past 16 hours');
  assert.equal(saved({ maxHeldOrders: 5 }).maxHeldOrders, 2);
  for (const [key, l] of Object.entries(PARTNER_RULE_LIMITS)) assert.ok(l.def >= l.min && l.def <= l.max, key);
});

test('the held order and duty length limits follow the office', () => {
  const one = [{ mode: 'pickup_drop', status: 'Assigned', subStatus: 'Not Started' }];
  assert.equal(L.queueProblem(one, 'pickup_drop'), '');
  assert.match(L.queueProblem(one, 'pickup_drop', 1), /Finish your current order/);
  const now = Date.now();
  assert.equal(L.shiftWindowProblem(now, now + 10 * 3600000, now), '');
  assert.match(L.shiftWindowProblem(now, now + 10 * 3600000, now, true, 8 * 3600000), /at most 8 hours/);
});

test('vendor reliability uses the office record count and starting score', () => {
  const few = { good: 2, total: 2 };
  assert.equal(reliabilityOf(few, few).rankingScore, 75);
  assert.equal(reliabilityOf(few, few, { minRecords: 5, startScore: 60 }).rankingScore, 60);
  assert.equal(reliabilityOf(few, few, { minRecords: 2, startScore: 60 }).score, 100);
});
