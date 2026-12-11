// DVF-20 (11 Dec 2026): app errors are stored grouped, without personal data, and a crash loop cannot flood the database.
// Run: npm run build && node --test test/dvf20ClientErrors.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { install } = require('./support/memoryDb');
const C = require('../lib/clientErrors');

const request = (uid, data) => ({ auth: uid ? { uid, token: {} } : undefined, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
const report = (uid, data) => C.reportClientError.run(request(uid, { app: 'driver', appVersion: '1.0.4', platform: 'android', ...data }));

test('DVF-20: personal data is removed from what is stored', () => {
  assert.equal(C.scrubError('Call +91 98765 43210 failed'), 'Call <number> failed');
  assert.equal(C.scrubError('mail a.b@x.in bounced'), 'mail <email> bounced');
  assert.equal(C.scrubError('OTP 482913 wrong'), 'OTP <hidden> wrong');
  assert.equal(C.scrubError('Aadhaar 1234 5678 9012'), 'Aadhaar <number>');
  assert.equal(C.scrubError('Cannot read property name of undefined'), 'Cannot read property name of undefined');
});

test('DVF-20: the same error from two phones is one group with a count', async (t) => {
  const db = install(t, {});
  const stack = 'TypeError: x is undefined\n    at tripCard (index.bundle:120:44)';
  await report('d1', { message: 'x is undefined', stack, fatal: true, route: 'TripFlow' });
  await report('d2', { message: 'x is undefined', stack: 'TypeError: x is undefined\n    at tripCard (index.bundle:121:9)', route: 'Drive' });
  const groups = db.list('client_error_groups');
  assert.equal(groups.length, 1, 'line and column numbers do not split a group');
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].fatalCount, 1);
  assert.deepEqual(groups[0].users.sort(), ['d1', 'd2']);
  assert.equal(groups[0].lastRoute, 'Drive', 'the newest report’s page');
});

test('DVF-20: signed-out reports are refused and a crash loop is capped', async (t) => {
  const db = install(t, {});
  await assert.rejects(report(null, { message: 'boom' }));
  for (let i = 0; i < 40; i++) await report('loop', { message: `boom ${i}` });
  assert.equal(db.list('client_error_groups').length, 30, 'at most 30 reports an hour from one user');
});
