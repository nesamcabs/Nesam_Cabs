// Driver verification (Admin): how long a duty selfie counts for each service, and who may change it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('./support/memoryDb');
const R = require('../lib/domain/selfieRules');
const { saveSelfieRules } = require('../lib/selfieRulesConfig');

const HOUR = 3600000;
const ist = (iso) => Date.parse(iso + '+05:30');

test('defaults: on, once a day for Local and Rental; the old count a day is no longer read', () => {
  assert.deepEqual(R.selfieRulesOf({}), R.SELFIE_DEFAULTS);
  assert.deepEqual(R.selfieRulesOf({ driverSelfie: { enabled: true, perDay: { pickup_drop: 3, rental: 2 } } }).local, { pickup_drop: { on: true, mode: 'day' }, rental: { on: true, mode: 'day' } });
});

test('once a day lasts to midnight in India', () => {
  assert.equal(R.selfieValidUntil(ist('2026-12-01T09:00:00')), ist('2026-12-02T00:00:00'));
  assert.equal(R.selfieValidUntil(ist('2026-12-01T23:59:00')), ist('2026-12-02T00:00:00'));
});

test('every duty: one selfie covers one ride; once a day is not touched by a ride; off needs none', () => {
  const rules = R.selfieRulesOf({ driverSelfie: { local: { pickup_drop: { on: true, mode: 'duty' }, rental: { on: true, mode: 'day' } } } });
  const at = ist('2026-12-01T09:00:00');
  const ride = at + HOUR;
  assert.equal(R.selfieFresh(at, ['pickup_drop'], rules, at + 2 * HOUR), true);
  assert.equal(R.selfieFresh(at, ['pickup_drop'], rules, at + 2 * HOUR, ride), false);
  assert.equal(R.selfieDueAt(at, ['pickup_drop', 'rental'], rules, ride), at);
  assert.equal(R.selfieFresh(at, ['rental'], rules, at + 2 * HOUR, ride), true);
  // A selfie taken after that ride counts again.
  assert.equal(R.selfieFresh(ride + 60000, ['pickup_drop'], rules, at + 2 * HOUR, ride), true);
  assert.equal(R.selfieFresh(null, ['pickup_drop'], rules, at), false);
  assert.equal(R.selfieFresh(null, ['pickup_drop'], { ...rules, enabled: false }, at), true);
  const off = R.selfieRulesOf({ driverSelfie: { local: { pickup_drop: { on: false, mode: 'duty' } } } });
  assert.equal(R.selfieDueAt(null, ['pickup_drop'], off), null);
  assert.equal(R.selfieDueAt(null, ['pickup_drop', 'rental'], off), 0);
});

test('a Local or Rental trip check follows its own rule', () => {
  const rules = R.selfieRulesOf({ driverSelfie: { local: { pickup_drop: { on: false, mode: 'day' }, rental: { on: true, mode: 'day' } } } });
  const at = ist('2026-12-01T09:00:00');
  assert.equal(R.tripSelfieNeeded('pickup_drop', rules, null, at), false);
  assert.equal(R.tripSelfieNeeded('rental', rules, null, at), true);
  assert.equal(R.tripSelfieNeeded('rental', rules, at, at + HOUR), false);
  assert.equal(R.tripSelfieNeeded('rental', { ...rules, enabled: false }, null, at), false);
});

test('saving: admins with settings rights only, every duty or once a day, audited and versioned', async (t) => {
  const db = install(t, {
    'admins/a1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'drivers/d1': { status: 'Approved', name: 'Driver' },
  });
  const call = (uid, data) => saveSelfieRules.run({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
  const local = { pickup_drop: { on: true, mode: 'duty' }, rental: { on: false, mode: 'day' } };
  await assert.rejects(call('d1', { enabled: true, local }));
  await assert.rejects(call('a1', { enabled: true, local: { ...local, rental: { on: true, mode: 'weekly' } } }), /every duty or once a day/);
  await assert.rejects(call('a1', { enabled: 'yes', local }));
  const r = await call('a1', { enabled: true, local, expectedVersion: 0 });
  assert.equal(r.version, 1);
  assert.deepEqual(R.selfieRulesOf(db.get('settings/operations')).local, local);
  await assert.rejects(call('a1', { enabled: true, local, expectedVersion: 0 }), /changed by someone else/);
  // An older admin page (a count a day) leaves the saved Local and Rental rules as they are.
  await call('a1', { enabled: true, perDay: { pickup_drop: 1, rental: 1 } });
  assert.deepEqual(R.selfieRulesOf(db.get('settings/operations')).local, local);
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
  const base = { enabled: true };
  const trip = { one_way: { on: false, mode: 'duty' }, round_trip: { on: true, mode: 'day' }, multicity: { on: true, mode: 'duty' }, airport: { on: true, mode: 'duty' } };
  await assert.rejects(call({ ...base, trip: { ...trip, airport: { on: true, mode: 'weekly' } } }), /every duty or once a day/);
  await call({ ...base, trip });
  await call(base);
  assert.deepEqual(R.selfieRulesOf(db.get('settings/operations')).trip, trip);
});
