// Auto Publish with one switch per trip type: saved through the real server call and read back. Emulators only.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, call } = H;
const P = require('../lib/domain/publishing');

const BOSS = 'apBoss';
const OPS = 'settings/operations';
const type = (enabled, mode = 'fixed', audience = 'drivers', driverGroup = '') => ({ enabled, mode, audience, driverGroup });
const services = (over = {}) => ({ local: type(false), rental: type(false), one_way: type(false), round_trip: type(false), multicity: type(false), airport: type(false), ...over });
const rules = (autoPublish) => ({
  autoApprove: false, autoCancelUnclaimed: true, graceMinutes: 120, republishOnFailure: true, vendorAssignment: null, driverNoShowWaitMinutes: null, customerNoShowWaitMinutes: null,
  penalties: { vendorAssignmentMissed: { enabled: false, amount: null }, driverNoShow: { enabled: false, amount: null }, vendorCancellation: { enabled: true, amount: null }, driverCancellation: { enabled: true, amount: null } },
  reason: 'test', autoPublish,
});
const saved = async () => (await db.doc(OPS).get()).data().bookingRules.autoPublish;

test.before(async () => {
  await db.doc(`admins/${BOSS}`).set({ name: 'AP Master', role: 'admin', status: 'active', staffRole: 'super_admin' });
});

test('each trip type is saved with its own switch, method and recipients', async () => {
  const next = services({ local: type(true), one_way: type(true, 'bid', 'all') });
  const r = await call(BOSS, 'saveBookingRules', rules({ enabled: true, tripTypes: ['all'], mode: 'fixed', audience: 'drivers', driverGroup: '', services: next }));
  assert.equal(r.ok, true, r.message);
  const a = await saved();
  assert.deepEqual(a.services, next);
  assert.deepEqual(a.tripTypes, ['local', 'one_way']);
  assert.equal(P.autoPublishApplies(P.autoPublishRuleOf(a), { tripType: 'Local Rental' }), false);
});

test('switched on with every type off is refused and nothing changes', async () => {
  const none = await call(BOSS, 'saveBookingRules', rules({ enabled: true, services: services() }));
  assert.equal(none.ok, false);
  assert.match(none.message, /at least one trip type/i);
  assert.deepEqual((await saved()).tripTypes, ['local', 'one_way'], 'nothing was changed');
});

test('an older admin that sends one choice for all types still saves', async () => {
  const r = await call(BOSS, 'saveBookingRules', rules({ enabled: true, tripTypes: ['rental'], mode: 'bid', audience: 'vendors', driverGroup: '' }));
  assert.equal(r.ok, true, r.message);
  const a = await saved();
  assert.deepEqual([a.services.rental.enabled, a.services.rental.mode, a.services.rental.audience, a.services.local.enabled], [true, 'bid', 'vendors', false]);
});
