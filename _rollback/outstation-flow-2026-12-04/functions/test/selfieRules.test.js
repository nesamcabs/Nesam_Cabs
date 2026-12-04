// Driver verification (Admin): how long a duty selfie counts for each service, and who may change it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('./support/memoryDb');
const R = require('../lib/domain/selfieRules');
const { saveSelfieRules } = require('../lib/selfieRulesConfig');

const HOUR = 3600000;
const ist = (iso) => Date.parse(iso + '+05:30');

test('defaults: on, once a day for Local and Rental', () => {
  assert.deepEqual(R.selfieRulesOf({}), R.SELFIE_DEFAULTS);
  assert.deepEqual(R.selfieRulesOf({ driverSelfie: { enabled: false, perDay: { pickup_drop: 3, rental: 99 } } }).perDay, { pickup_drop: 3, rental: 1 });
});

test('once a day lasts to midnight in India; N a day lasts 24/N hours, never past midnight', () => {
  const at = ist('2026-12-01T09:00:00');
  assert.equal(R.selfieValidUntil(at, 1), ist('2026-12-02T00:00:00'));
  assert.equal(R.selfieValidUntil(at, 3), at + 8 * HOUR);
  assert.equal(R.selfieValidUntil(ist('2026-12-01T20:00:00'), 2), ist('2026-12-02T00:00:00'));
});

test('a driver is never asked more than N times in a day', () => {
  for (const n of [1, 2, 3, 4, 6]) {
    let at = ist('2026-12-01T00:00:00');
    let asked = 0;
    while (at < ist('2026-12-02T00:00:00')) { asked++; at = R.selfieValidUntil(at, n); }
    assert.equal(asked, n, `${n} a day`);
  }
});

test('the strictest service decides when a duty serving both needs a new selfie; off needs none', () => {
  const rules = { enabled: true, perDay: { pickup_drop: 4, rental: 1 }, version: 1 };
  const at = ist('2026-12-01T09:00:00');
  assert.equal(R.selfieDueAt(at, ['pickup_drop', 'rental'], rules), at + 6 * HOUR);
  assert.equal(R.selfieFresh(at, ['rental'], rules, at + 7 * HOUR), true);
  assert.equal(R.selfieFresh(at, ['pickup_drop'], rules, at + 7 * HOUR), false);
  assert.equal(R.selfieFresh(null, ['rental'], rules, at), false);
  assert.equal(R.selfieFresh(null, ['rental'], { ...rules, enabled: false }, at), true);
});

test('saving: admins with settings rights only, whole numbers 1 to 6, audited and versioned', async (t) => {
  const db = install(t, {
    'admins/a1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'drivers/d1': { status: 'Approved', name: 'Driver' },
  });
  const call = (uid, data) => saveSelfieRules.run({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
  await assert.rejects(call('d1', { enabled: true, perDay: { pickup_drop: 2, rental: 1 } }));
  await assert.rejects(call('a1', { enabled: true, perDay: { pickup_drop: 0, rental: 1 } }), /1 to 6/);
  await assert.rejects(call('a1', { enabled: 'yes', perDay: { pickup_drop: 1, rental: 1 } }));
  const r = await call('a1', { enabled: true, perDay: { pickup_drop: 3, rental: 1 }, expectedVersion: 0 });
  assert.equal(r.version, 1);
  assert.deepEqual(R.selfieRulesOf(db.get('settings/operations')).perDay, { pickup_drop: 3, rental: 1 });
  await assert.rejects(call('a1', { enabled: true, perDay: { pickup_drop: 2, rental: 1 }, expectedVersion: 0 }), /changed by someone else/);
  assert.ok(db.list('audit_logs').some((x) => x.action === 'driver_selfie_rules_saved'));
});

test('other duties: each has its own switch, and every duty or once a day', () => {
  assert.deepEqual(R.selfieRulesOf({ driverSelfie: { trip: { round_trip: { on: false }, airport: { mode: 'day' } } } }).trip, {
    one_way: { on: true, mode: 'duty' }, round_trip: { on: false, mode: 'duty' }, multicity: { on: true, mode: 'duty' }, airport: { on: true, mode: 'day' },
  });
  assert.equal(R.tripServiceOf({ tripType: 'One Way' }, false), 'one_way');
  assert.equal(R.tripServiceOf({ tripType: 'Round Trip' }, false), 'round_trip');
  assert.equal(R.tripServiceOf({ tripType: 'Round Trip', multicity: true }, false), 'multicity');
  assert.equal(R.tripServiceOf({ tripType: 'Airport Taxi' }, false), 'airport');
  assert.equal(R.tripServiceOf({ tripType: 'Local Rental' }, true), null);
  const rules = R.selfieRulesOf({ driverSelfie: { trip: { round_trip: { on: false }, airport: { mode: 'day' } } } });
  const at = ist('2026-12-01T09:00:00');
  assert.equal(R.tripSelfieNeeded('one_way', rules, at, at + HOUR), true);
  assert.equal(R.tripSelfieNeeded('round_trip', rules, null, at), false);
  assert.equal(R.tripSelfieNeeded('airport', rules, null, at), true);
  assert.equal(R.tripSelfieNeeded('airport', rules, at, at + 10 * HOUR), false);
  assert.equal(R.tripSelfieNeeded('airport', rules, at, ist('2026-12-02T00:01:00')), true);
  assert.equal(R.tripSelfieNeeded(null, rules, at, at), true);
});

test('saving the other duties: checked, and kept when an older admin page does not send them', async (t) => {
  const db = install(t, { 'admins/a1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' } });
  const call = (data) => saveSelfieRules.run({ auth: { uid: 'a1', token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
  const base = { enabled: true, perDay: { pickup_drop: 1, rental: 1 } };
  const trip = { one_way: { on: false, mode: 'duty' }, round_trip: { on: true, mode: 'day' }, multicity: { on: true, mode: 'duty' }, airport: { on: true, mode: 'duty' } };
  await assert.rejects(call({ ...base, trip: { ...trip, airport: { on: true, mode: 'weekly' } } }), /every duty or once a day/);
  await call({ ...base, trip });
  await call(base);
  assert.deepEqual(R.selfieRulesOf(db.get('settings/operations')).trip, trip);
});
