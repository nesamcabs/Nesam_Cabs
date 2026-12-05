// Which phone stays signed in.
const test = require('node:test');
const assert = require('node:assert/strict');
const { planRegister, planLogout, deviceStateOf, deviceRulesOf, limitOf, limitApplies } = require('../lib/domain/deviceControl');

const phone = (id, authTime) => ({ id, name: id, platform: 'android', appVersion: '1', authTime, pushToken: '' });
const state = (...devices) => ({ ...deviceStateOf(undefined), devices: devices.map((d) => ({ ...d, firstAt: 0, lastAt: 0 })) });
const on = { on: true, limit: 1, busy: false, now: 5000 };

test('over the limit the newest sign-in wins and the old one is logged out', () => {
  const p = planRegister(state(phone('old', 100)), phone('new', 200), on);
  assert.equal(p.result, 'ok');
  assert.deepEqual(p.devices.map((d) => d.id), ['new']);
  assert.deepEqual(p.loggedOut.map((d) => d.id), ['old']);
  assert.equal(p.ended[0].why, 'new-login');
});

test('the logged-out sign-in stays out; a fresh OTP sign-in on that phone gets back in', () => {
  const after = planRegister(state(phone('old', 100)), phone('new', 200), on);
  const s = { ...deviceStateOf(undefined), devices: after.devices, ended: after.ended };
  assert.equal(planRegister(s, phone('old', 100), on).result, 'ended');
  const again = planRegister(s, phone('old', 300), on);
  assert.equal(again.result, 'ok');
  assert.deepEqual(again.devices.map((d) => d.id), ['old']);
});

test('an older sign-in never pushes out a newer one', () => {
  const p = planRegister(state(phone('new', 200)), phone('old', 100), on);
  assert.equal(p.result, 'ended');
  assert.deepEqual(p.devices.map((d) => d.id), ['new']);
});

test('a running trip is not moved to another phone, and no phone is logged out during it', () => {
  assert.equal(planRegister(state(phone('a', 100)), phone('b', 200), { ...on, busy: true }).result, 'busy');
  const p = planRegister(state(phone('a', 100), phone('b', 200)), phone('a', 100), { ...on, busy: true });
  assert.equal(p.result, 'ok');
  assert.equal(p.devices.length, 2);
});

test('switched off nobody is logged out; blocked stays blocked either way', () => {
  const p = planRegister(state(phone('a', 100)), phone('b', 200), { ...on, on: false });
  assert.equal(p.devices.length, 2);
  assert.equal(p.loggedOut.length, 0);
  assert.equal(planRegister({ ...state(), blocked: ['x'] }, phone('x', 900), { ...on, on: false }).result, 'blocked');
});

test('log out one, all, or all but the phone in hand', () => {
  const s = state(phone('a', 100), phone('b', 200));
  assert.deepEqual(planLogout(s, { deviceId: 'a', why: 'office', by: 'M', now: 1 }).devices.map((d) => d.id), ['b']);
  assert.equal(planLogout(s, { why: 'office', by: 'M', now: 1 }).devices.length, 0);
  assert.deepEqual(planLogout(s, { keepAuthTime: 200, why: 'vendor', by: 'V', now: 1 }).devices.map((d) => d.id), ['b']);
});

test('one person’s own number wins over the office-wide one, and the feature starts switched off', () => {
  const rules = deviceRulesOf(undefined);
  assert.equal(rules.driverOn, false);
  assert.equal(rules.vendorOn, false);
  // Drivers and partners are switched separately; the earlier single switch still counts for both.
  assert.equal(limitApplies(deviceRulesOf({ driverOn: true }), 'driver', deviceStateOf(undefined)), true);
  assert.equal(limitApplies(deviceRulesOf({ driverOn: true }), 'vendor', deviceStateOf(undefined)), false);
  assert.equal(limitApplies(deviceRulesOf({ on: true }), 'vendor', deviceStateOf(undefined)), true);
  assert.equal(limitApplies(deviceRulesOf({ on: true, vendorOn: false }), 'vendor', deviceStateOf(undefined)), false);
  assert.equal(limitOf(rules, 'driver', deviceStateOf(undefined)), 1);
  assert.equal(limitOf(rules, 'vendor', deviceStateOf(undefined)), 2);
  assert.equal(limitOf(rules, 'vendor', deviceStateOf({ limit: 5 })), 5);
});
