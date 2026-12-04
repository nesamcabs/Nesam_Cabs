// Reporting time, the reminder before it and "Trip not started" can each be switched off for single services.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Timestamp } = require('firebase-admin/firestore');
const R = require('../lib/domain/bookingRules');
const D = require('../lib/domain/driverReporting');

const PICKUP = Date.parse('2026-12-10T10:00:00+05:30');
const MIN = 60000;
const rules = (extra = {}) => R.bookingRulesOf({ bookingRules: {
  reportingMinutesBefore: 15,
  lateArrival: { enabled: true, amount: 100, tripTypes: ['all'] },
  startAlert: { enabled: true, afterMinutes: 5 },
  preAlert: { enabled: true, beforeMinutes: 60 },
  ...extra,
} });
const duty = (tripType, extra = {}) => ({ tripType, status: 'Assigned', assignedDriverId: 'd1', pickupAt: Timestamp.fromMillis(PICKUP), ...extra });

test('nothing saved means every service is on', () => {
  const r = rules();
  assert.deepEqual([r.reportingOff, r.preAlertOff, r.startAlertOff], [[], [], []]);
  assert.equal(R.reportingMsOf(duty('One Way'), r), PICKUP - 15 * MIN);
});

test('a service with reporting off reports at the pickup time and carries no Late Arrival', () => {
  const r = rules({ reportingOff: ['one_way'] });
  assert.equal(R.reportingMsOf(duty('One Way'), r), PICKUP);
  assert.equal(R.reportingMsOf(duty('Round Trip'), r), PICKUP - 15 * MIN);
  assert.equal(D.driverReportingMs(duty('One Way'), r, PICKUP - 3600 * 1000), PICKUP);
  const off = R.commitmentFor('driver', 'd1', 'D', 'accepted', r, null, PICKUP - 3600 * 1000, duty('One Way'));
  assert.equal(off.terms.reportingMinutesBefore, 0);
  assert.equal(off.terms.lateArrival, null);
  const on = R.commitmentFor('driver', 'd1', 'D', 'accepted', r, null, PICKUP - 3600 * 1000, duty('Round Trip'));
  assert.equal(on.terms.reportingMinutesBefore, 15);
  assert.equal(on.terms.lateArrival.amount, 100);
});

test('the two alerts are sent only for the services switched on', () => {
  const r = rules({ preAlertOff: ['one_way'], startAlertOff: ['round_trip'] });
  const before = PICKUP - 45 * MIN, after = PICKUP;
  assert.equal(R.preAlertDue(duty('One Way'), r, before), false);
  assert.equal(R.preAlertDue(duty('Round Trip'), r, before), true);
  assert.equal(R.startAlertDue(duty('One Way'), r, after), true);
  assert.equal(R.startAlertDue(duty('Round Trip'), r, after), false);
});
