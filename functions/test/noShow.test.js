// Pickup buttons ("Customer not here" / "Driver is not here"): who they apply to, the vehicle-wise no-show charge, and what the
// lifecycle job may still close by itself.
const test = require('node:test');
const assert = require('node:assert');
const R = require('../lib/domain/bookingRules');

const MIN = 60000;
const pickup = Date.UTC(2026, 11, 10, 4, 30);
const ops = (extra = {}) => ({ bookingRules: { customerNoShowWaitMinutes: 15, graceMinutes: 30, ...extra } });
const reached = (over = {}) => ({
  status: 'Assigned', tripType: 'One Way', assignedDriverId: 'd1', tripSubStatus: 'Reached Pickup',
  pickupAt: pickup, reachedPickupAt: pickup - 5 * MIN, vehicleCategoryId: 'sedan', ...over,
});

test('the buttons are for every service except Local and Rental', () => {
  for (const tripType of ['One Way', 'Round Trip', 'Multicity', 'Airport Taxi']) assert.equal(R.pickupButtonsApply({ tripType }), true, tripType);
  for (const tripType of ['Local Rental', 'Local Pickup & Drop']) assert.equal(R.pickupButtonsApply({ tripType }), false, tripType);
});

test('the charge follows the booked vehicle category and only while switched on', () => {
  const rules = R.bookingRulesOf(ops({ customerNoShowCharge: { enabled: true, amounts: { sedan: 150, suv: 250, bad: -5 } } }));
  assert.deepEqual(rules.customerNoShowCharge, { enabled: true, amounts: { sedan: 150, suv: 250 } });
  assert.equal(R.customerNoShowChargeOf(reached(), rules), 150);
  assert.equal(R.customerNoShowChargeOf(reached({ vehicleCategoryId: 'suv' }), rules), 250);
  assert.equal(R.customerNoShowChargeOf(reached({ vehicleCategoryId: 'hatch' }), rules), 0);
  assert.equal(R.customerNoShowChargeOf(reached({ tripType: 'Local Rental' }), rules), 0);
  assert.equal(R.customerNoShowChargeOf(reached(), R.bookingRulesOf(ops({ customerNoShowCharge: { enabled: false, amounts: { sedan: 150 } } }))), 0);
  assert.equal(R.bookingRulesOf(ops({ customerNoShowCharge: { enabled: true, amounts: {} } })).customerNoShowCharge.enabled, false);
});

test('the wait starts from the later of arrival and pickup time', () => {
  const rules = R.bookingRulesOf(ops());
  assert.equal(R.customerWaitEndsMs(reached(), rules), pickup + 15 * MIN);
  assert.equal(R.customerWaitEndsMs(reached({ reachedPickupAt: pickup + 10 * MIN }), rules), pickup + 25 * MIN);
  assert.equal(R.customerWaitEndsMs(reached({ reachedPickupAt: null }), rules), null);
  assert.equal(R.customerWaitEndsMs(reached(), R.bookingRulesOf({})), null);
});

test('an outstation trip is never closed by itself: the office is told after the grace period', () => {
  const rules = R.bookingRulesOf(ops());
  assert.equal(R.lifecycleActionOf(reached(), rules, pickup + 20 * MIN), null);
  assert.deepEqual(R.lifecycleActionOf(reached(), rules, pickup + 45 * MIN), { kind: 'attention', reason: 'customer_not_boarded' });
});

test('a Local ride waits 5 minutes for the driver to cancel and is never closed by itself', () => {
  const rules = R.bookingRulesOf(ops());
  const local = reached({ tripType: 'Local Pickup & Drop' });
  assert.equal(R.customerWaitEndsMs(local, rules), pickup + 5 * MIN);
  assert.equal(R.customerWaitEndsMs(local, R.bookingRulesOf({})), pickup + 5 * MIN);
  assert.equal(R.lifecycleActionOf(local, rules, pickup + 20 * MIN), null);
  assert.deepEqual(R.lifecycleActionOf(local, rules, pickup + 35 * MIN), { kind: 'attention', reason: 'customer_not_boarded' });
});

test('Rental still closes as before', () => {
  const rules = R.bookingRulesOf(ops());
  assert.deepEqual(R.lifecycleActionOf(reached({ tripType: 'Local Rental' }), rules, pickup + 15 * MIN), { kind: 'customer_no_show' });
});

test("the customer's report holds the booking for the office, only against the driver it was made about", () => {
  const rules = R.bookingRulesOf(ops({ driverNoShowWaitMinutes: 15 }));
  const report = { status: 'Open', driverId: 'd1' };
  assert.deepEqual(R.lifecycleActionOf(reached({ driverMissingReport: report }), rules, pickup + MIN), { kind: 'attention', reason: 'driver_missing_report' });
  assert.deepEqual(R.lifecycleActionOf(reached({ tripSubStatus: 'Not Started', driverMissingReport: report }), rules, pickup + MIN), { kind: 'attention', reason: 'driver_missing_report' });
  assert.equal(R.driverMissingReported(reached({ assignedDriverId: 'd2', driverMissingReport: report })), false);
});

test('Local / Rental cancellation: the old charges until saved, then the office’s own by vehicle', () => {
  const C = require('../lib/domain/customerCancellation');
  const ride = (over = {}) => ({ tripType: 'Local Rental', assignedDriverId: 'd1', tripStage: 'Assigned', vehicleCategoryId: 'sedan', ...over });
  const fee = (b, saved) => C.customerCancellationFee(b, pickup, '', R.localCancellationRulesOf(saved)).fee;
  assert.equal(fee(ride()), 0);
  assert.equal(fee(ride({ tripStage: 'Reached Pickup' })), 50);
  const saved = { before: { enabled: true, amounts: { sedan: 20 } }, after: { enabled: true, amounts: { sedan: 80, suv: 120 } }, noShow: { enabled: false, amounts: { sedan: 90 } } };
  assert.equal(fee(ride(), saved), 20);
  assert.equal(fee(ride({ tripStage: 'Reached Pickup' }), saved), 80);
  assert.equal(fee(ride({ tripStage: 'Reached Pickup', vehicleCategoryId: 'suv' }), saved), 120);
  assert.equal(fee(ride({ assignedDriverId: '' }), saved), 0, 'no driver assigned is always free');
  assert.equal(fee(ride({ tripStage: 'Reached Pickup' }), { ...saved, after: { enabled: false, amounts: { sedan: 80 } } }), 0);
  assert.equal(R.localChargeOf(R.localCancellationRulesOf(saved), 'noShow', 'sedan'), 0);
  assert.equal(R.localChargeOf(R.localCancellationRulesOf({ noShow: { enabled: true, amounts: { sedan: 90 } } }), 'noShow', 'sedan'), 90);
});
