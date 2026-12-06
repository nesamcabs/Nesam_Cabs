const test = require('node:test');
const assert = require('node:assert/strict');
const { pauseRuleOf, PAUSED_CALLABLES, PAUSE_DEFAULT_MESSAGE, PAUSE_MESSAGE_MAX } = require('../lib/domain/updates');

test('pause is off until switched on, with the built-in words', () => {
  for (const key of ['customer', 'partner']) {
    assert.deepEqual(pauseRuleOf(undefined, key), { on: false, message: PAUSE_DEFAULT_MESSAGE[key] });
    assert.deepEqual(pauseRuleOf({ pause: { [key]: { on: 'yes' } } }, key).on, false);
  }
});

test('the office words are kept, trimmed and capped', () => {
  const r = pauseRuleOf({ pause: { customer: { on: true, message: `  Back at 6 pm ${'x'.repeat(400)}` } } }, 'customer');
  assert.equal(r.on, true);
  assert.ok(r.message.startsWith('Back at 6 pm'));
  assert.ok(r.message.length <= PAUSE_MESSAGE_MAX);
  assert.equal(pauseRuleOf({ pause: { customer: { on: true, message: '   ' } } }, 'customer').message, PAUSE_DEFAULT_MESSAGE.customer);
});

test('only functions that start new work can be paused', () => {
  assert.deepEqual(Object.keys(PAUSED_CALLABLES).sort(), ['claimMarketplaceDuty', 'createBooking', 'createLocalShift', 'submitMarketplaceBid']);
  for (const stop of ['endTrip', 'requestPartnerPayout', 'cancelBooking', 'startTrip']) assert.equal(PAUSED_CALLABLES[stop], undefined);
});

test('shared phones: only a phone under two or more different IDs is listed', () => {
  const { sharedPhonesOf } = require('../lib/deviceControl');
  const dev = (id) => ({ id, name: 'Phone ' + id, platform: 'android', appVersion: '1', authTime: 1, firstAt: 1, lastAt: 5, pushToken: '' });
  const rows = [
    { role: 'driver', id: 'a', name: 'A', mobile: '1', devices: [dev('p1'), dev('p2')] },
    { role: 'driver', id: 'b', name: 'B', mobile: '2', devices: [dev('p1')] },
    { role: 'vendor', id: 'a', name: 'V', mobile: '3', devices: [dev('p2'), dev('p2')] },
    { role: 'driver', id: 'c', name: 'C', mobile: '4', devices: [dev('p9')] },
  ];
  const out = sharedPhonesOf(rows);
  assert.deepEqual(out.map((g) => g.deviceId).sort(), ['p1', 'p2']);
  assert.equal(out.find((g) => g.deviceId === 'p1').accounts.length, 2);
  assert.deepEqual(sharedPhonesOf([{ role: 'driver', id: 'a', name: '', mobile: '', devices: [dev('x'), dev('x')] }]), []);
});
