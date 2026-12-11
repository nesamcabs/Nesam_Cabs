// The admin "Updates" folder rules. Run: npm run build && node --test test/updates.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('../lib/domain/updates');

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 5);
const bad = (ago, stars = 1, service = 'one_way') => ({ stars, atMs: NOW - ago * DAY, service });

test('everything is off until the office switches it on', () => {
  // DVF-14 (11 Dec 2026): SOS is on unless the office switches it off.
  assert.deepEqual(U.sosRuleOf(undefined), { officeAlert: true, driverSos: true, skip: [] });
  assert.deepEqual(U.sosRuleOf({ sos: { officeAlert: false, driverSos: false } }), { officeAlert: false, driverSos: false, skip: [] });
  assert.equal(U.lowRatingRuleOf({}).on, false);
  assert.equal(U.lowRatingsReached(U.lowRatingRuleOf({}), [bad(1), bad(2), bad(3), bad(4)], NOW), 0);
});

test('only known services are skipped and numbers outside the limits fall back', () => {
  assert.deepEqual(U.sosRuleOf({ sos: { officeAlert: true, skip: ['airport', 'boat'] } }).skip, ['airport']);
  const r = U.lowRatingRuleOf({ lowRating: { on: true, stars: 5, count: 0, days: 9999, action: 'delete' } });
  assert.deepEqual([r.stars, r.count, r.days, r.action], [2, 3, 30, 'alert']);
});

test('low ratings count only within the days, the stars, the services and after the last action', () => {
  const rule = U.lowRatingRuleOf({ lowRating: { on: true, stars: 2, count: 3, days: 30, skip: ['airport'] } });
  assert.equal(U.lowRatingsReached(rule, [bad(1), bad(2, 2), bad(3)], NOW), 3);
  assert.equal(U.lowRatingsReached(rule, [bad(1), bad(2), bad(40)], NOW), 0);
  assert.equal(U.lowRatingsReached(rule, [bad(1), bad(2), bad(3, 3)], NOW), 0);
  assert.equal(U.lowRatingsReached(rule, [bad(1), bad(2), bad(3, 1, 'airport')], NOW), 0);
  assert.equal(U.lowRatingsReached(rule, [bad(1), bad(2), bad(3)], NOW, NOW - 1.5 * DAY), 0);
});

test('office contacts are cleaned: valid emails and Indian mobiles only', () => {
  const c = U.sosContactsOf({ emails: 'Office@Nesam.in, nope, office@nesam.in', phones: '90250 99990, +91 9025033330, 12345' });
  assert.deepEqual(c, { emails: ['office@nesam.in'], phones: ['+919025099990', '+919025033330'] });
});

test('support numbers: only the switched-on, valid ones; WhatsApp falls back to the call number', () => {
  const n = U.supportNumbersOf({ support: { nesam: { on: true, phone: '90250 99990' }, driver: { on: false, phone: '9025033330' }, vendor: { on: true, phone: '123' } } });
  assert.deepEqual(n, { nesam: { phone: '9025099990', whatsapp: '9025099990' } });
});

test('TDS: nothing until switched on; then the percentage rounded to the rupee', () => {
  assert.deepEqual(U.tdsFields({}, 'driver', 5000), {});
  assert.deepEqual(U.tdsFields({ tds: { driver: { on: false, percent: 1 } } }, 'driver', 5000), {});
  const s = { tds: { driver: { on: true, percent: 1 }, vendor: { on: true, percent: 45 } } };
  assert.deepEqual(U.tdsFields(s, 'driver', 4955), { tdsPercent: 1, tdsAmount: 50, payableAmount: 4905 });
  assert.deepEqual(U.tdsFields(s, 'vendor', 5000), {});
});

test('deposit: blocks only when switched on and the mandatory amount is short', () => {
  const on = { depositGate: { vendor: true } };
  const policy = { vendorRequired: true, vendorAmount: 5000 };
  assert.equal(U.depositShortfall({}, 'vendor', policy, undefined), 0);
  assert.equal(U.depositShortfall(on, 'vendor', policy, undefined), 5000);
  assert.equal(U.depositShortfall(on, 'vendor', policy, { status: 'Active', amount: 2000 }), 3000);
  assert.equal(U.depositShortfall(on, 'vendor', policy, { status: 'Active', amount: 5000 }), 0);
  assert.equal(U.depositShortfall(on, 'vendor', { vendorRequired: false, vendorAmount: 5000 }, undefined), 0);
  assert.equal(U.depositShortfall(on, 'driver', { driverRequired: true, driverAmount: 100 }, undefined), 0);
});

test('no-show share: only from money the customer actually paid', () => {
  const rule = U.noShowShareOf({ noShowShare: { on: true, mode: 'percent', driver: 50, vendor: 60, skip: ['rental'] } });
  assert.equal(U.noShowShareAmount(rule, 'driver', 200, 1000, 'local'), 100);
  assert.equal(U.noShowShareAmount(rule, 'vendor', 200, 150, 'local'), 90);
  assert.equal(U.noShowShareAmount(rule, 'driver', 200, 0, 'local'), 0);
  assert.equal(U.noShowShareAmount(rule, 'driver', 200, 200, 'rental'), 0);
  const fixed = U.noShowShareOf({ noShowShare: { on: true, mode: 'amount', driver: 500 } });
  assert.equal(U.noShowShareAmount(fixed, 'driver', 200, 1000, 'one_way'), 200);
  assert.equal(U.noShowShareAmount(U.noShowShareOf({}), 'driver', 200, 200, 'local'), 0);
});

test('photo cleanup can only ever match trip and duty camera photos', () => {
  assert.deepEqual(U.cleanupPhotoOf('drivers/d1/trips/b1/verification/s1/selfie-1.jpg'), { kind: 'trip', refId: 'b1' });
  assert.deepEqual(U.cleanupPhotoOf('drivers/d1/shifts/h1/verification/s1/front-2.jpg'), { kind: 'duty', refId: 'h1' });
  for (const keep of ['drivers/d1/kyc/licence.jpg', 'drivers/d1/vehicle/rc.jpg', 'drivers/d1/trips/b1/toll-1.jpg', 'vendors/v1/rc.jpg', 'bookings/b1/tolls/a.jpg', 'drivers/d1/kyc/trips/b/verification/s/x.jpg']) {
    assert.equal(U.cleanupPhotoOf(keep), null, keep);
  }
});
