const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../lib/domain/incentivePlans');

const END = Date.UTC(2026, 11, 6, 18, 30); // Monday 7 Dec 00:00 IST
const facts = (over = {}) => ({ ...I.noFacts(), ...over });
const trips = (n, service = 'one_way', onTime = true) => Array.from({ length: n }, () => ({ service, onTime }));
const stars = (...list) => list.map((s) => ({ service: 'one_way', stars: s }));
const rule = (incentive) => I.incentiveSettingsOf({ incentive });
const driver = (partnerId, f) => ({ role: 'driver', partnerId, facts: f });
const vendor = (partnerId, f) => ({ role: 'vendor', partnerId, facts: f });

test('nothing is on until the office switches it on; safety stops are on', () => {
  const s = rule(undefined);
  assert.ok(I.INCENTIVE_KINDS.every((k) => !s.plans[k].on));
  assert.equal(s.stopOnPenalty, true);
  assert.equal(s.stopOnComplaint, true);
  assert.equal(s.stack, 'all');
  assert.equal(s.cap, 0);
  assert.deepEqual(I.awardsFor(s, I.INCENTIVE_KINDS, END, [driver('a', facts({ trips: trips(50), score: 99 }))]).awards, []);
});

test('the old single weekly rule is read as the trips bonus', () => {
  const s = rule({ on: true, trips: 8, bonus: 400, drivers: true, vendors: true });
  assert.equal(s.plans.trips.on, true);
  assert.equal(s.plans.trips.vendors, true);
  assert.deepEqual(s.plans.trips.tiers, [{ at: 8, bonus: 400 }]);
  assert.equal(s.plans.star.on, false);
});

test('trips bonus pays the highest slab reached, counting only the chosen services', () => {
  const s = rule({ plans: { trips: { on: true, skip: ['local'], tiers: [{ at: 20, bonus: 1200 }, { at: 10, bonus: 500 }, { at: 0, bonus: 9 }] } } });
  const p = s.plans.trips;
  assert.deepEqual(p.tiers, [{ at: 10, bonus: 500 }, { at: 20, bonus: 1200 }]);
  assert.equal(I.earned('trips', p, facts({ trips: trips(9) })), null);
  assert.equal(I.earned('trips', p, facts({ trips: trips(19) })).bonus, 500);
  assert.equal(I.earned('trips', p, facts({ trips: trips(20) })).bonus, 1200);
  assert.equal(I.earned('trips', p, facts({ trips: [...trips(9), ...trips(30, 'local')] })), null);
});

test('star bonus needs enough ratings and the average', () => {
  const p = rule({ plans: { star: { on: true, minStars: 4.8, minRated: 5, bonus: 300 } } }).plans.star;
  assert.equal(I.earned('star', p, facts({ ratings: stars(5, 5, 5, 5) })), null);
  assert.equal(I.earned('star', p, facts({ ratings: stars(5, 5, 5, 5, 4) })).bonus, 300); // 4.8
  assert.equal(I.earned('star', p, facts({ ratings: stars(5, 5, 5, 4, 4) })), null);
});

test('on time: one late arrival ends it, and unrecorded arrivals do not count', () => {
  const p = rule({ plans: { onTime: { on: true, minTrips: 5, bonus: 300 } } }).plans.onTime;
  assert.equal(I.earned('onTime', p, facts({ trips: trips(5) })).bonus, 300);
  assert.equal(I.earned('onTime', p, facts({ trips: [...trips(9), ...trips(1, 'one_way', false)] })), null);
  assert.equal(I.earned('onTime', p, facts({ trips: [...trips(4), ...trips(6, 'one_way', null)] })), null);
});

test('no cancel and monthly score', () => {
  const s = rule({ plans: { noCancel: { on: true, minTrips: 3 }, score: { on: true, minTrips: 2 } } });
  assert.equal(I.earned('noCancel', s.plans.noCancel, facts({ trips: trips(3) })).bonus, 200);
  assert.equal(I.earned('noCancel', s.plans.noCancel, facts({ trips: trips(3), failures: [{ service: 'airport' }] })), null);
  assert.equal(I.earned('score', s.plans.score, facts({ trips: trips(2), score: 92 })).bonus, 1000);
  assert.equal(I.earned('score', s.plans.score, facts({ trips: trips(2), score: 85 })).bonus, 500);
  assert.equal(I.earned('score', s.plans.score, facts({ trips: trips(2), score: null })), null);
  assert.equal(I.earned('score', s.plans.score, facts({ trips: trips(1), score: 99 })), null);
});

test('penalty or complaint stops it unless the office allows it', () => {
  const base = { plans: { trips: { on: true, tiers: [{ at: 1, bonus: 100 }] } } };
  const list = [driver('a', facts({ trips: trips(1), penalised: true })), driver('b', facts({ trips: trips(1), complained: true })), driver('c', facts({ trips: trips(1) }))];
  assert.deepEqual(I.awardsFor(rule(base), ['trips'], END, list).awards.map((a) => a.partnerId), ['c']);
  const open = rule({ ...base, stopOnPenalty: false, stopOnComplaint: false });
  assert.deepEqual(I.awardsFor(open, ['trips'], END, list).awards.map((a) => a.partnerId), ['a', 'b', 'c']);
});

test('chosen drivers, blocks, partners, best only and the money limit', () => {
  const base = { plans: { trips: { on: true, vendors: true, tiers: [{ at: 1, bonus: 500 }] }, noCancel: { on: true, vendors: true, minTrips: 1, bonus: 200 }, star: { on: true, vendors: true, minRated: 1 } } };
  const f = (n) => facts({ trips: trips(n), ratings: stars(5) });
  const list = [driver('a', f(3)), driver('b', f(5)), vendor('v', f(9))];
  const all = I.awardsFor(rule(base), I.WEEKLY_KINDS, END, list).awards;
  assert.equal(all.length, 8); // two drivers x 3, the partner x 2 (no star bonus for a partner)
  const best = I.awardsFor(rule({ ...base, stack: 'best' }), I.WEEKLY_KINDS, END, list).awards;
  assert.deepEqual(best.map((a) => [a.partnerId, a.kind, a.bonus]), [['v', 'trips', 500], ['b', 'trips', 500], ['a', 'trips', 500]]);
  const chosen = I.awardsFor(rule({ ...base, who: 'selected', driverIds: ['a', 'b'], stack: 'best' }), I.WEEKLY_KINDS, END, list, ['b']); // a list saved before the split covers every incentive
  assert.deepEqual(chosen.awards.map((a) => a.partnerId), ['v', 'a']);
  assert.equal(chosen.blockedCount, 1);
  const capped = I.awardsFor(rule({ ...base, stack: 'best', cap: 1000 }), I.WEEKLY_KINDS, END, list);
  assert.deepEqual(capped.awards.map((a) => a.partnerId), ['v', 'b']);
  assert.deepEqual(capped.capped.map((a) => a.partnerId), ['a']);
});

test('switching on never pays a period that had already ended', () => {
  const on = (since) => rule({ plans: { trips: { on: true, since, tiers: [{ at: 1, bonus: 100 }] } } });
  const list = [driver('a', facts({ trips: trips(2) }))];
  assert.equal(I.awardsFor(on(END + 1000), ['trips'], END, list).awards.length, 0);
  assert.equal(I.awardsFor(on(END - 1000), ['trips'], END, list).awards.length, 1);
});

test('the last calendar month in India time', () => {
  const m = I.lastMonthIST(Date.UTC(2026, 11, 7, 6, 0));
  assert.equal(m.key, '2026-11');
  assert.equal(new Date(m.startMs + 19800000).toISOString().slice(0, 10), '2026-11-01');
  assert.equal(new Date(m.endMs + 19800000).toISOString().slice(0, 10), '2026-12-01');
  assert.equal(I.lastMonthIST(Date.UTC(2026, 11, 31, 18, 40)).key, '2026-12'); // 1 Jan 00:10 IST
});

test('each incentive has its own chosen drivers; partners are not limited by it', () => {
  const s = rule({ plans: {
    trips: { on: true, vendors: true, who: 'selected', driverIds: ['a'], tiers: [{ at: 1, bonus: 500 }] },
    noCancel: { on: true, who: 'all', minTrips: 1, bonus: 200 },
  } });
  const f = () => facts({ trips: trips(2) });
  const got = I.awardsFor(s, I.WEEKLY_KINDS, END, [driver('a', f()), driver('b', f()), vendor('v', f())]).awards;
  assert.deepEqual(got.map((a) => `${a.partnerId}:${a.kind}`), ['a:trips', 'a:noCancel', 'b:noCancel', 'v:trips']);
});

test('the driver app view: slabs, progress and what would be paid', () => {
  const s = rule({ plans: { trips: { on: true, skip: ['local'], tiers: [{ at: 10, bonus: 500 }, { at: 20, bonus: 1200 }] }, onTime: { on: true } } });
  const t = I.driverIncentive('trips', s.plans.trips, facts({ trips: [...trips(12), ...trips(3, 'local')] }));
  assert.equal(t.done, 12);
  assert.equal(t.earned, 500);
  assert.equal(t.tiers.length, 2);
  assert.equal(t.services, 'Rental, One Way, Round Trip, Multicity, Airport');
  const late = I.driverIncentive('onTime', s.plans.onTime, facts({ trips: [...trips(6), ...trips(1, 'one_way', false)] }));
  assert.equal(late.earned, 0);
  assert.match(late.note, /late arrival/);
  assert.equal(I.thisMonthIST(Date.UTC(2026, 11, 7, 6, 0)).key, '2026-12');
});
