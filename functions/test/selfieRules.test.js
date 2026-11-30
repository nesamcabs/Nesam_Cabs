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
