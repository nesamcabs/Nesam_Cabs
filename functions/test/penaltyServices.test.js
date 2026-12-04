// Services switched off under Unclaimed bookings and Partner penalties. Pure rules.
// Run: npm run build && node --test test/penaltyServices.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../lib/domain/bookingRules');

const PICKUP = Date.parse('2026-12-10T10:00:00+05:30');
const oneWay = { status: 'Approved', tripType: 'One Way', pickupAt: new Date(PICKUP) };
const rental = { ...oneWay, tripType: 'Local Rental' };

const rules = (extra = {}) => R.bookingRulesOf({
  vendorAssignmentWindowHours: 2,
  bookingRules: {
    graceMinutes: 15, driverNoShowWaitMinutes: 30,
    penalties: { vendorAssignmentMissed: { enabled: true, amount: 200 }, driverNoShow: { enabled: true, amount: 1000 } },
    ...extra,
  },
});

test('nothing saved: every service is on', () => {
  const r = rules();
  for (const k of ['autoCancelOff', 'graceOff', 'republishOff', 'assignmentPenaltyOff', 'noShowPenaltyOff', 'vendorCancelOff', 'driverCancelOff']) assert.deepEqual(r[k], [], k);
  assert.equal(R.claimCutoffMs(rental, r), PICKUP + 15 * 60000);
});

test('unclaimed bookings: only the switched-off service loses Auto Cancel, grace and republish', () => {
  const r = rules({ autoCancelOff: ['rental'], graceOff: ['rental'], republishOff: ['rental'] });
  assert.deepEqual([R.rulesFor(r, rental).autoCancelUnclaimed, R.rulesFor(r, rental).republishOnFailure], [false, false]);
  assert.deepEqual([R.rulesFor(r, oneWay).autoCancelUnclaimed, R.rulesFor(r, oneWay).republishOnFailure], [true, true]);
  assert.equal(R.claimCutoffMs(rental, r), PICKUP);
  assert.equal(R.claimCutoffMs(oneWay, r), PICKUP + 15 * 60000);
  assert.match(R.cutoffBlocker(rental, r, PICKUP, 'accept'), /\(0 minutes after pickup\)/);
  assert.equal(R.attentionOf(rental, r, PICKUP + 60000), 'unclaimed_past_cutoff');
  assert.equal(R.attentionOf(oneWay, r, PICKUP + 3600000), 'past_cutoff');
});

test('a cutoff fixed at publication stays, whatever the grace switches say', () => {
  const r = rules({ graceOff: ['rental'] });
  assert.equal(R.claimCutoffMs({ ...rental, claimCutoffAt: new Date(PICKUP + 600000) }, r), PICKUP + 600000);
});

test('partner penalties: a switched-off service is not priced on a new commitment, the deadline itself stays', () => {
  const r = rules({ assignmentPenaltyOff: ['rental'], noShowPenaltyOff: ['rental'], vendorCancelOff: ['rental'] });
  const terms = (party, b) => R.commitmentFor(party, 'x', 'X', 'accepted', R.rulesFor(r, b), null, PICKUP - 86400000, b).terms;
  const off = terms('vendor', rental);
  assert.deepEqual([off.assignmentMissedPenalty, off.noShowPenalty, off.cancellationCharges], [0, 0, false]);
  assert.deepEqual([off.vendorDeadlineConfigured, off.driverNoShowWaitMinutes], [true, 30]);
  const on = terms('vendor', oneWay);
  assert.deepEqual([on.assignmentMissedPenalty, on.noShowPenalty, on.cancellationCharges], [200, 1000, true]);
  // The two cancellation lines are separate.
  assert.equal(terms('driver', rental).cancellationCharges, true);
  assert.equal(R.rulesFor(rules({ driverCancelOff: ['rental'] }), rental).penalties.driverCancellation.enabled, false);
});
