// NESAM Star rules (src/domain/nesamStar.ts). Runs on the built lib, like the other unit tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../lib/domain/nesamStar');

const at = (ms) => ({ toMillis: () => ms });
const base = () => ({ rating: { sum: 46, count: 10 }, onTime: { good: 9, total: 10 }, completion: { good: 24, total: 25 }, activity: { done: 14, target: 20 } });

test('driver star: weights 40 / 25 / 25 / 10, out of 100, divided by 20', () => {
  const r = S.nesamStarOf('driver', base());
  // customer (46 + 22.5) / 15 / 5 → 36.53, on time 22.5, completion 24, activity 7 → 90.03 → 4.5
  assert.equal(r.stars, 4.5);
  assert.equal(r.level, 'gold');
  assert.equal(r.measures.find((m) => m.key === 'customer').average, 4.6);
});

test('under 5 duty outcomes there is no star yet', () => {
  const r = S.nesamStarOf('driver', { ...base(), completion: { good: 4, total: 4 } });
  assert.equal(r.isNew, true);
  assert.equal(r.stars, null);
  assert.equal(r.level, null);
  assert.equal(r.next, null);
});

test('a measure with too few records is left out, not scored as zero', () => {
  const perfect = { rating: { sum: 0, count: 0 }, onTime: { good: 0, total: 3 }, completion: { good: 20, total: 20 }, activity: { done: 20, target: 20 } };
  const r = S.nesamStarOf('driver', perfect);
  assert.equal(r.stars, 5);
  assert.equal(r.level, 'diamond');
  assert.equal(r.measures.find((m) => m.key === 'onTime').percent, null);
  assert.equal(r.next, null);
});

test('one early low rating cannot sink a star', () => {
  const r = S.nesamStarOf('driver', { rating: { sum: 1, count: 1 }, onTime: { good: 10, total: 10 }, completion: { good: 20, total: 20 }, activity: { done: 20, target: 20 } });
  assert.ok(r.stars >= 4.5, String(r.stars));
});

test('next: the fewest clean duties that raise the star', () => {
  const r = S.nesamStarOf('driver', base());
  assert.ok(r.next && r.next.duties >= 1 && r.next.stars > r.stars);
});

test('level borders', () => {
  assert.deepEqual([4.8, 4.5, 4.0, 3.9].map((n) => S.starLevelOf(n)), ['diamond', 'gold', 'silver', 'watch']);
});

test('driver completion: own failures count; a partner’s own failure does not land on the Fleet Driver', () => {
  const b = (failures, extra = {}) => ({ status: 'Approved', failures, ...extra });
  const rows = (x) => S.driverCompletionRecordsOf('b1', x, 'd1', 0);
  assert.equal(rows(b([{ party: 'driver', partyId: 'd1', kind: 'partner_cancelled', at: at(5), commitmentId: 'c' }])).length, 1);
  assert.equal(rows(b([{ party: 'vendor', partyId: 'v1', driverId: 'd1', kind: 'driver_no_show', at: at(5) }])).length, 1);
  assert.equal(rows(b([{ party: 'vendor', partyId: 'v1', driverId: 'd1', kind: 'partner_cancelled', at: at(5) }])).length, 0);
  assert.equal(rows({ status: 'Completed', assignedDriverId: 'd1', completedAt: at(5) })[0].completed, true);
  assert.equal(rows({ status: 'Cancelled', assignedDriverId: 'd1', cancellation: { fault: 'customer', at: at(5) } }).length, 0);
  assert.equal(rows({ status: 'Cancelled', assignedDriverId: 'd1', cancellation: { fault: 'driver', at: at(5) } })[0].completed, false);
});

test('a cancellation inside the grace time is not counted', () => {
  const b = { failures: [{ partyId: 'd1', kind: 'partner_cancelled' }, { partyId: 'd1', kind: 'driver_no_show' }] };
  assert.equal(S.withoutGraceCancellations('b1', b, 'd1', new Set(['b1'])).failures.length, 1);
  assert.equal(S.withoutGraceCancellations('b2', b, 'd1', new Set(['b1'])).failures.length, 2);
});

test('on time is read to the minute', () => {
  const due = 600000;
  assert.equal(S.arrivedOnTime({ reachedPickupAt: at(due + 59999) }, due), true);
  assert.equal(S.arrivedOnTime({ reachedPickupAt: at(due + 60000) }, due), false);
  assert.equal(S.arrivedOnTime({}, due), null);
  assert.equal(S.arrivedOnTime({ reachedPickupAt: at(due) }, null), null);
});
