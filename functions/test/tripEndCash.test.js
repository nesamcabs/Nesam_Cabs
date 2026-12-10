// When a cash trip's money is recorded by itself at Trip End, and when it is left alone (domain/tripEndCash.ts).
const test = require('node:test');
const assert = require('node:assert/strict');
const { tripEndCash } = require('../lib/domain/tripEndCash');

const trip = (over = {}) => ({ status: 'Completed', paymentMethod: 'Cash', fareVerified: true, fare: 1000, tollCharges: 0, ...over });
const paid = (amount, over = {}) => ({ amount, method: 'UPI', collectorType: 'admin', status: 'Success', ...over });

test('a finished cash trip records the whole fare with the tolls', () => {
  assert.deepEqual(tripEndCash(trip({ tollCharges: 120 }), []), { amount: 1120, skip: '' });
});

test('only the balance is recorded after an advance; a voided receipt does not count', () => {
  assert.equal(tripEndCash(trip(), [paid(250)]).amount, 750);
  assert.equal(tripEndCash(trip(), [paid(250, { status: 'Voided' })]).amount, 1000);
});

test('nothing is recorded when the money is not the driver’s or the bill is not final', () => {
  const skips = [
    [{ status: 'Ongoing' }, 'not-completed'],
    [{ paymentMethod: 'UPI' }, 'not-cash'],
    [{ paymentMethod: undefined }, 'not-cash'],
    [{ businessAccountId: 'acme', businessBilledTo: 'Company pays' }, 'company-pays'],
    [{ businessAccountId: 'acme' }, 'company-pays'],
    [{ fareVerified: false }, 'fare-unverified'],
    [{ extraUsage: { status: 'submitted' } }, 'extras-waiting'],
    [{ refund: { status: 'Pending', amount: 100 } }, 'refund'],
    [{ payment: 'Paid' }, 'already-paid'],
  ];
  for (const [over, why] of skips) assert.deepEqual(tripEndCash(trip(over), []), { amount: 0, skip: why }, why);
  assert.equal(tripEndCash(trip(), [paid(1000)]).skip, 'nothing-due');
});

test('the pickup wait the server records by itself does not hold the cash, even at 0 minutes', () => {
  const { pickupWaitFields } = require('../lib/domain/pickupWaiting');
  for (const waited of [0, 12]) {
    const reached = Date.now() - waited * 60000;
    const fields = pickupWaitFields({ reachedPickupAt: { toMillis: () => reached } }, Date.now(), null);
    assert.equal(fields.extraUsage.status, 'submitted');
    assert.deepEqual(tripEndCash(trip(fields), []), { amount: 1000, skip: '' }, `${waited} min`);
  }
  // Usage a person recorded still waits for the office.
  assert.equal(tripEndCash(trip({ extraUsage: { status: 'submitted', submittedRole: 'driver' } }), []).skip, 'extras-waiting');
});

test('a fare flagged for the office to check is still recorded', () => {
  assert.equal(tripEndCash(trip({ fareReview: { required: true } }), []).amount, 1000);
});

test('with the office switch off nothing is recorded', () => {
  assert.deepEqual(tripEndCash(trip(), [], true, false), { amount: 0, skip: 'switched-off' });
  // The other answers do not change with the switch.
  assert.equal(tripEndCash(trip({ businessAccountId: 'acme' }), [], true, false).skip, 'company-pays');
});

test('a company booking the passenger pays is still a cash trip', () => {
  assert.equal(tripEndCash(trip({ businessAccountId: 'acme', businessBilledTo: 'Passenger pays' }), []).amount, 1000);
});
