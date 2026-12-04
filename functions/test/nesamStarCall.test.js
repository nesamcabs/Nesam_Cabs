// getNesamStar over the in-memory database (test/support/memoryDb.js): what it reads and who may ask. Indexes and rules
// need the emulator. Run: npm run build && node --test test/nesamStarCall.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const { getNesamStar, getNesamStarBoard, getNesamStarSettings, saveNesamStarSettings } = require('../lib/nesamStar');

const HOUR = 3600000;
const stamp = (ms) => Timestamp.fromMillis(ms);
const ask = (uid, data = {}) => getNesamStar.run({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });

function seed() {
  const now = Date.now();
  const s = {
    'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'settings/operations': { bookingRules: {} },
    'drivers/own': { name: 'Own', vendorId: '' },
    'drivers/fleet': { name: 'Fleet', vendorId: 'v1' },
    'drivers/other': { name: 'Other', vendorId: 'v2' },
    'vendors/v1': { companyName: 'Fleet One' },
    'vendors/v2': { companyName: 'Fleet Two' },
    'vehicles/car': { vendorId: 'v1', docStatus: 'Approved' },
  };
  // Six completed duties of the fleet driver for v1: reached well before pickup, rated 5.
  for (let i = 0; i < 6; i++) {
    const pickup = now - (i + 2) * 24 * HOUR;
    s[`bookings/b${i}`] = { status: 'Completed', assignedDriverId: 'fleet', assignedVendorId: 'v1', completedAt: stamp(pickup + HOUR), pickupAt: stamp(pickup), reachedPickupAt: stamp(pickup - HOUR), vendorAssignmentAt: stamp(pickup - 5 * HOUR), vendorAssignmentDuty: { v1: { assignBy: stamp(pickup - 3 * HOUR), assignedAt: stamp(pickup - 4 * HOUR) } } };
    s[`driverRatings/b${i}`] = { driverId: 'fleet', vendorId: 'v1', stars: 5, createdAt: stamp(pickup + 2 * HOUR) };
  }
  // One duty cancelled inside the grace time: it must not count.
  s['bookings/g'] = { status: 'Approved', lastFailure: { at: stamp(now - HOUR) }, failures: [{ party: 'vendor', partyId: 'v1', kind: 'partner_cancelled', at: stamp(now - HOUR), commitmentId: 'c1' }] };
  s['partner_requests/cancel_g_vendor_v1'] = { type: 'cancellation', partyId: 'v1', bookingId: 'g', status: 'Approved', rule: 'grace' };
  return s;
}

test('driver and partner stars are worked out from their records', async (t) => {
  install(t, seed());
  const d = await ask('fleet');
  assert.equal(d.kind, 'driver');
  assert.equal(d.isNew, false);
  assert.deepEqual(d.measures.map((m) => [m.key, m.good, m.total]), [['customer', 6, 6], ['onTime', 6, 6], ['completion', 6, 6], ['activity', 6, 20]]);
  const v = await ask('v1');
  assert.equal(v.kind, 'vendor');
  assert.deepEqual(v.measures.map((m) => [m.key, m.good, m.total]), [['completion', 6, 6], ['customer', 6, 6], ['onTime', 6, 6], ['activity', 6, 20]]);
});

test('a duty cancelled outside the grace time counts against the partner', async (t) => {
  const s = seed();
  s['partner_requests/cancel_g_vendor_v1'].rule = 'after_grace';
  install(t, s);
  const completion = (await ask('v1')).measures.find((m) => m.key === 'completion');
  assert.deepEqual([completion.good, completion.total], [6, 7]);
});

test('who may ask', async (t) => {
  install(t, seed());
  assert.equal((await ask('v1', { driverId: 'fleet' })).kind, 'driver');
  assert.equal((await ask('admin1', { vendorId: 'v2' })).isNew, true);
  await assert.rejects(ask('v1', { driverId: 'other' }));
  await assert.rejects(ask('own', { driverId: 'fleet' }));
  await assert.rejects(ask('fleet', { vendorId: 'v1' }));
  await assert.rejects(ask('stranger'));
});

test('the office board agrees with each single star', async (t) => {
  install(t, { ...seed(), 'drivers/fleet': { name: 'Fleet', vendorId: 'v1', status: 'Approved' }, 'vendors/v1': { companyName: 'Fleet One', status: 'Approved' } });
  const board = await getNesamStarBoard.run({ auth: { uid: 'admin1', token: {} }, data: {}, rawRequest: { headers: {}, ip: '127.0.0.1' } });
  for (const [id, key] of [['fleet', 'driverId'], ['v1', 'vendorId']]) {
    const one = await ask('admin1', { [key]: id });
    const row = board.rows.find((r) => r.id === id);
    assert.deepEqual([row.stars, row.measures], [one.stars, one.measures]);
  }
  assert.equal(board.rows.find((r) => r.id === 'fleet').role, 'fleet');
  await assert.rejects(getNesamStarBoard.run({ auth: { uid: 'v1', token: {} }, data: {}, rawRequest: { headers: {}, ip: '127.0.0.1' } }));
});

test('settings: saved values change the star, bad ones are refused, hidden stars stay with the office', async (t) => {
  install(t, seed());
  const run = (fn, uid, data = {}) => fn.run({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
  const { settings } = await run(getNesamStarSettings, 'admin1');
  assert.equal(settings.workDays, 30);
  await assert.rejects(run(saveNesamStarSettings, 'admin1', { settings: { ...settings, weights: { ...settings.weights, driver: { customer: 50, onTime: 25, completion: 25, activity: 10 } } } }), /adding up to 100/);
  await assert.rejects(run(saveNesamStarSettings, 'v1', { settings }));
  await run(saveNesamStarSettings, 'admin1', { settings: { ...settings, minRecords: 10, showInApps: false }, expectedVersion: 0 });
  await assert.rejects(run(saveNesamStarSettings, 'admin1', { settings, expectedVersion: 0 }), /someone else/);
  assert.deepEqual(await ask('fleet'), { off: true });
  assert.equal((await ask('admin1', { driverId: 'fleet' })).isNew, true);
});
