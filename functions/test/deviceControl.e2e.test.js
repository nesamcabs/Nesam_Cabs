// Login devices end to end. Emulator only (demo project).
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, call } = require('./helpers.e2e');

const stamp = Date.now().toString(36);
const master = `dev_master_${stamp}`;
const vendor = `dev_vendor_${stamp}`;
const other = `dev_other_${stamp}`;
const driver = `dev_driver_${stamp}`;
const register = (uid, role, deviceId) => call(uid, 'registerDevice', { role, deviceId, name: deviceId, platform: 'android', appVersion: '1' });
const state = async (role, uid) => (await db.doc(`login_devices/${role}_${uid}`).get()).data();

test.before(async () => {
  await db.doc(`admins/${master}`).set({ role: 'admin', status: 'active', name: 'Master' });
  await db.doc(`vendors/${vendor}`).set({ status: 'APPROVED', companyName: 'Fleet' });
  await db.doc(`vendors/${other}`).set({ status: 'APPROVED', companyName: 'Other' });
  await db.doc(`drivers/${driver}`).set({ status: 'Approved', vendorId: vendor, name: 'Ravi' });
});

test('only the Master sets the rules', async () => {
  assert.equal((await call(vendor, 'saveDeviceRules', { on: true, driverLimit: 1, vendorLimit: 2 })).ok, false);
  const r = await call(master, 'saveDeviceRules', { on: true, driverLimit: 1, vendorLimit: 2, vendorLogout: true });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('a driver keeps one phone; the office sees it', async () => {
  const first = await register(driver, 'driver', 'phone-aaaaaa');
  assert.equal(first.data.result, 'ok', JSON.stringify(first));
  const second = await register(driver, 'driver', 'phone-bbbbbb');
  assert.equal(second.data.result, 'ok', JSON.stringify(second));
  assert.deepEqual((await state('driver', driver)).deviceIds, ['phone-bbbbbb']);
  const list = await call(master, 'listDevices', { role: 'driver', accountId: driver });
  assert.equal(list.ok, true, JSON.stringify(list));
  assert.equal(list.data.devices.length, 1);
  assert.equal(list.data.devices[0].pushToken, undefined);
});

test('the fleet that owns the driver may log the phone out, another fleet may not, and nobody but the office blocks', async () => {
  const stranger = await call(other, 'logoutDevices', { role: 'driver', accountId: driver, all: true });
  assert.equal(stranger.ok, false);
  const blockTry = await call(vendor, 'logoutDevices', { role: 'driver', accountId: driver, deviceId: 'phone-bbbbbb', block: true });
  assert.equal(blockTry.ok, false);
  const r = await call(vendor, 'logoutDevices', { role: 'driver', accountId: driver, deviceId: 'phone-bbbbbb' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.loggedOut, 1);
  assert.equal((await register(driver, 'driver', 'phone-bbbbbb')).data.result, 'ended');
});

test('switched off for vendors, the vendor is refused', async () => {
  await call(master, 'saveDeviceRules', { on: true, driverLimit: 1, vendorLimit: 2, vendorLogout: false });
  assert.equal((await call(vendor, 'listDevices', { role: 'driver', accountId: driver })).ok, false);
});

test('a blocked phone cannot come back until unblocked', async () => {
  await call(master, 'logoutDevices', { role: 'driver', accountId: driver, deviceId: 'phone-cccccc', block: true });
  assert.equal((await register(driver, 'driver', 'phone-cccccc')).data.result, 'blocked');
  await call(master, 'logoutDevices', { role: 'driver', accountId: driver, deviceId: 'phone-cccccc', unblock: true });
  assert.equal((await register(driver, 'driver', 'phone-cccccc')).data.result, 'ok');
});

test('one person can be given more phones', async () => {
  const r = await call(master, 'setAccountDeviceRule', { role: 'driver', accountId: driver, limit: 2, off: false });
  assert.equal(r.ok, true, JSON.stringify(r));
  await register(driver, 'driver', 'phone-dddddd');
  assert.equal((await state('driver', driver)).devices.length, 2);
});
