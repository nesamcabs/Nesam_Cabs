// Services of the assignment deadline and the two no-show waits (Rules & penalties): a service switched off behaves as if
// that rule were off.
const test = require('node:test');
const assert = require('node:assert');
const R = require('../lib/domain/bookingRules');
const { assignByFor } = require('../lib/partnerOps');

const PICKUP = Date.parse('2026-12-10T12:30:00Z');
const ops = (over = {}) => ({
  vendorAssignmentWindowHours: 2, vendorAssignBeforePickupHours: 1,
  bookingRules: {
    driverNoShowWaitMinutes: 15, customerNoShowWaitMinutes: 15,
    penalties: { vendorAssignmentMissed: { enabled: true, amount: 300 }, driverNoShow: { enabled: true, amount: 200 } },
    ...over,
  },
});
const duty = (tripType) => ({ tripType, status: 'Assigned', tripSubStatus: 'Not Started', assignedDriverId: 'd1', pickupAt: PICKUP });
const terms = (saved, b) => R.commitmentFor('vendor', 'v1', 'V', 'accepted', R.rulesFor(R.bookingRulesOf(saved), b), null, PICKUP - 5 * 3600000, b).terms;

test('never saved: every service', () => {
  const r = R.bookingRulesOf(ops());
  assert.deepStrictEqual([r.assignmentOff, r.driverNoShowOff, r.customerNoShowOff], [[], [], []]);
  assert.strictEqual(terms(ops(), duty('One Way')).noShowPenalty, 200);
});

test('a service switched off keeps no wait and no penalty; the others are unchanged', () => {
  const saved = ops({ assignmentOff: ['one_way'], driverNoShowOff: ['one_way'], customerNoShowOff: ['one_way'] });
  const off = terms(saved, duty('One Way'));
  assert.deepStrictEqual([off.assignmentMissedPenalty, off.noShowPenalty, off.driverNoShowWaitMinutes, off.customerNoShowWaitMinutes, off.vendorDeadlineConfigured], [0, 0, null, null, false]);
  const on = terms(saved, duty('Round Trip'));
  assert.deepStrictEqual([on.assignmentMissedPenalty, on.noShowPenalty, on.driverNoShowWaitMinutes, on.customerNoShowWaitMinutes, on.vendorDeadlineConfigured], [300, 200, 15, 15, true]);
});

test('assignment deadline switched off for a service: only the pickup limits it', () => {
  const saved = ops({ assignmentOff: ['airport'] });
  const accepted = PICKUP - 10 * 3600000;
  assert.strictEqual(assignByFor(accepted, PICKUP, saved, duty('Airport')), PICKUP);
  assert.strictEqual(assignByFor(accepted, PICKUP, saved, duty('One Way')), accepted + 2 * 3600000);
});

test('no automatic no-show or customer wait for a service switched off', () => {
  const rules = R.bookingRulesOf(ops({ driverNoShowOff: ['one_way'], customerNoShowOff: ['one_way'] }));
  const late = PICKUP + 20 * 60000;
  assert.strictEqual(R.lifecycleActionOf(duty('One Way'), rules, late), null);
  assert.notStrictEqual(R.lifecycleActionOf(duty('Round Trip'), rules, late), null);
  const waiting = { ...duty('One Way'), status: 'Ongoing', tripSubStatus: 'Reached Pickup', reachedPickupAt: PICKUP };
  assert.strictEqual(R.customerWaitEndsMs(waiting, rules), null);
  assert.strictEqual(R.customerWaitEndsMs({ ...waiting, tripType: 'Airport' }, rules), PICKUP + 15 * 60000);
});
