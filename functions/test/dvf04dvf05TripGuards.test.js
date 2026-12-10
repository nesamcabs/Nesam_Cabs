// DVF-04 / DVF-05 (11 Dec 2026): device checks roll out off → monitor → enforce, the platform a request states is not
// trusted on its own, the office's minimum app version holds on the server, and a typed-kilometre trip is closed only
// through the closing screen (end odometer photo + kilometre check) unless the office allows the older way.
// Real callable over the in-memory database (test/support/memoryDb.js). No message is sent.
// Run: npm run build && node --test test/dvf04dvf05TripGuards.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const S = require('../lib/security');
const T = require('../lib/trips');

const HOUR = 3600000;
const FROM_APP = { headers: {}, ip: '127.0.0.1' };
const FROM_BROWSER = { headers: { origin: 'https://driver.nesamcabs.com' }, ip: '127.0.0.1' };
const request = (uid, data, raw = FROM_APP) => ({ auth: { uid, token: {} }, data, rawRequest: raw });
const code = (c) => (e) => { assert.equal(e?.details?.code ?? e?.details?.integrity, c, e?.message); return true; };

function world(t, { security, updates, booking = {}, driver = {} } = {}) {
  const now = Date.now();
  return install(t, {
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': {},
    ...(security ? { 'settings/security': security } : {}),
    ...(updates ? { 'settings/updates': updates } : {}),
    'drivers/d1': { status: 'Approved', name: 'Owner Driver', phone: '+919800000001', vendorId: '', licenseExpiry: '2031-01-01', docStatus: 'Approved', ...driver },
    'bookings/bk1': {
      bookingId: 'NSM500002', status: 'Ongoing', tripSubStatus: 'Trip Started', tripStage: 'Trip Started', assignedDriverId: 'd1', fareVerified: true,
      tripType: 'One Way', service: 'Outstation', distanceKm: 120, fare: 3000, paymentMethod: 'Cash', pickup: 'Theni', drop: 'Madurai',
      pickupAt: Timestamp.fromMillis(now - 3 * HOUR), tripStartedAt: Timestamp.fromMillis(now - 2 * HOUR), startOdometer: 1000,
      vehicleCategory: 'Sedan', dutyClass: 'sedan', ...booking,
    },
  });
}
const end = (data = {}, raw) => T.advanceTrip.run(request('d1', { bookingId: 'bk1', to: 'Trip Ended', requestId: `r_${Math.random()}`, platform: 'android', totalKm: 125, ...data }, raw));

// ── DVF-05 ───────────────────────────────────────────────────────────────────
test('DVF-05: an app that skips the closing screen cannot close a typed-kilometre trip', async (t) => {
  const db = world(t);
  await assert.rejects(end(), code('closing-check-required'));
  assert.equal(db.get('bookings/bk1').status, 'Ongoing');
});

test('DVF-05: the closing screen without the end odometer photo is still refused', async (t) => {
  world(t);
  await assert.rejects(end({ flow: 2 }), code('end-photo-required'));
});

test('DVF-05: with the end odometer photo the trip closes', async (t) => {
  const db = world(t, { booking: { endOdometerPhoto: 'drivers/d1/trip/bk1/end.jpg' } });
  await end({ flow: 2 });
  assert.equal(db.get('bookings/bk1').status, 'Completed');
});

test('DVF-05: the office can allow the older closing for a while (legacyTripClose)', async (t) => {
  const db = world(t, { security: { legacyTripClose: true } });
  await end();
  assert.equal(db.get('bookings/bk1').status, 'Completed');
});

test('DVF-05: the minimum app version is kept by the server while the office has it on', async (t) => {
  const updates = { appUpdate: { driver: { on: true, minVersion: '1.2.0', url: 'https://play.google.com/x' } } };
  world(t, { updates, booking: { endOdometerPhoto: 'drivers/d1/trip/bk1/end.jpg' } });
  await assert.rejects(end({ flow: 2, appVersion: '1.1.9' }), code('app-update-required'));
  await assert.rejects(end({ flow: 2 }), code('app-update-required'), 'an app that sends no version is an old one');
  // The web panel always runs the newest build (a browser sends Origin).
  await assert.doesNotReject(end({ flow: 2, platform: 'web' }, FROM_BROWSER));
});

test('DVF-05: an up-to-date app passes the version rule', async (t) => {
  const updates = { appUpdate: { driver: { on: true, minVersion: '1.2.0', url: 'https://play.google.com/x' } } };
  const db = world(t, { updates, booking: { endOdometerPhoto: 'drivers/d1/trip/bk1/end.jpg' } });
  await end({ flow: 2, appVersion: '1.2.0' });
  assert.equal(db.get('bookings/bk1').status, 'Completed');
});

test('DVF-05: Local / Rental rides keep using the trip meter (no change)', () => {
  assert.equal(S.olderVersion('1.0.10', '1.0.9'), false);
  assert.equal(S.olderVersion('1.0.9', '1.0.10'), true);
});

// ── DVF-04 ───────────────────────────────────────────────────────────────────
test('DVF-04: a request that says "web" without a browser Origin is treated as the Android app', () => {
  assert.equal(S.effectivePlatform('web', FROM_APP), 'android');
  assert.equal(S.effectivePlatform('web', FROM_BROWSER), 'web');
  assert.equal(S.effectivePlatform('android', FROM_APP), 'android');
  assert.equal(S.effectivePlatform('web', undefined), 'web', 'no request at hand: unchanged');
});

test('DVF-04: settings default to off; the old enforce switch still means enforce', () => {
  assert.equal(S.securitySettingsOf(undefined).integrityMode, 'off');
  assert.equal(S.securitySettingsOf({ enforceIntegrity: true }).integrityMode, 'enforce');
  assert.equal(S.securitySettingsOf({ integrityMode: 'monitor' }).integrityMode, 'monitor');
  assert.equal(S.securitySettingsOf({ integrityMode: 'nonsense' }).integrityMode, 'off');
});

test('DVF-04: enforce — claiming "web" from the app no longer skips the device check', async (t) => {
  world(t, { security: { integrityMode: 'enforce' } });
  await assert.rejects(S.assertDeviceTrusted('d1', 'web', FROM_APP), code('required'));
  await assert.doesNotReject(S.assertDeviceTrusted('d1', 'web', FROM_BROWSER), 'a real browser is still allowed while web trips are allowed');
});

test('DVF-04: enforce — a fresh passing verdict lets the driver through', async (t) => {
  const db = world(t, { security: { integrityMode: 'enforce' } });
  await assert.rejects(S.assertDeviceTrusted('d1', 'android', FROM_APP), code('required'));
  db.store.set('device_integrity/d1', { status: 'passed', expiresAt: Timestamp.fromMillis(Date.now() + HOUR) });
  await assert.doesNotReject(S.assertDeviceTrusted('d1', 'android', FROM_APP));
});

test('DVF-04: monitor — nothing is refused, the failure is logged once', async (t) => {
  const db = world(t, { security: { integrityMode: 'monitor' } });
  await assert.doesNotReject(S.assertDeviceTrusted('d1', 'android', FROM_APP));
  await assert.doesNotReject(S.assertDeviceTrusted('d1', 'android', FROM_APP));
  const logged = db.list('security_events').filter((e) => e.type === 'integrity_missing' && e.userId === 'd1');
  assert.equal(logged.length, 1, 'one log line an hour per driver and reason');
  assert.equal(logged[0].details.mode, 'monitor');
});

test('DVF-04: off — nothing is checked or logged (today’s behaviour)', async (t) => {
  const db = world(t);
  await assert.doesNotReject(S.assertDeviceTrusted('d1', 'web', FROM_APP));
  assert.equal(db.list('security_events').length, 0);
});

test('DVF-04: App Check in enforce mode refuses a request without a token; monitor only logs', async (t) => {
  world(t, { security: { appCheck: 'enforce' } });
  await assert.rejects(S.assertDeviceTrusted('d1', 'android', FROM_APP), (e) => { assert.equal(e?.details?.appCheck, 'missing', e?.message); return true; });
  const db = world(t, { security: { appCheck: 'monitor' } });
  await assert.doesNotReject(S.assertDeviceTrusted('d2', 'android', FROM_APP));
  assert.equal(db.list('security_events').filter((e) => e.type === 'app_check_missing').length, 1);
});
