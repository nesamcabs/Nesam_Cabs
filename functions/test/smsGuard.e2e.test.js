// SEC-02 / COM-01 / COM-02 on local emulators (Firestore, demo project, made-up numbers; no SMS is sent: smsGate only
// decides and counts). Limits held in the database, the daily cap, consent and DLT enforcement.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) throw new Error('Run inside local emulators only.');
if (!/^demo-/.test(process.env.GCLOUD_PROJECT || '')) throw new Error('A demo- project is required.');
if (process.env.NESAM_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT || process.env.GOOGLE_APPLICATION_CREDENTIALS) throw new Error('No service credentials may be set.');

const lib = path.resolve(__dirname, process.env.CORRECTIONS_LIB || '../lib');
const { db } = require(path.join(lib, 'admin.js'));
const G = require(path.join(lib, 'smsGuard.js'));
const { overDistributedLimit } = require(path.join(lib, 'distributedLimit.js'));
const as = (uid, data, token = {}) => ({ data, auth: { uid, token } });

test.before(async () => {
  await db.doc('admins/master').set({ role: 'admin', status: 'active', name: 'Master', staffRole: 'super_admin' });
  await db.doc('admins/comm').set({ role: 'admin', status: 'active', name: 'Comms', staffRole: 'comm_desk', permissions: ['engagement'] });
  await db.doc('admins/ops').set({ role: 'admin', status: 'active', name: 'Ops', staffRole: 'ops_desk', permissions: ['operations'] });
});

test('per-number limits hold in the database (every server instance sees the same count)', async () => {
  await db.doc(G.SMS_CONFIG_DOC).set({ perNumberHour: 3, perNumberDay: 5, dailyCap: 1000 });
  const phone = '+919800000001';
  for (let i = 0; i < 3; i++) assert.equal((await G.smsGate(phone, 'booking_approved')).ok, true, `message ${i + 1}`);
  const fourth = await G.smsGate(phone, 'booking_approved');
  assert.deepEqual([fourth.ok, fourth.reason], [false, 'Too many messages to this number in the last hour.']);
  assert.equal((await G.smsGate('+919800000002', 'booking_approved')).ok, true, 'another number is not affected');
  const q = (await db.doc(`sms_quota/${G.phoneKey(phone)}`).get()).data();
  assert.equal(q.hourCount, 3);
  assert.equal(JSON.stringify(q).includes('9800000001'), false, 'the number itself is never stored');
});

test('the daily cap stops SMS for everyone and tells the office once', async () => {
  const day = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  await new Promise((r) => setTimeout(r, 1100)); // the gate reads its settings at most once a minute per instance
  await db.doc(G.SMS_CONFIG_DOC).set({ perNumberHour: 50, perNumberDay: 50, dailyCap: 1 });
  await db.doc(`sms_usage/${day}`).set({ day, sent: 5 });
  // A fresh settings read: the cache holds a minute, so the test reaches past it.
  const fresh = require(path.join(lib, 'smsGuard.js'));
  await fresh.saveCommConfig.run(as('master', { config: { perNumberHour: 50, perNumberDay: 50, dailyCap: 1 }, reason: 'test cap' }));
  const r = await fresh.smsGate('+919800000003', 'driver_assigned');
  assert.deepEqual([r.ok, r.reason], [false, 'The daily SMS limit is reached.']);
  await fresh.smsGate('+919800000004', 'driver_assigned');
  const told = (await db.collection('admin_notifications').where('title', '==', 'Daily SMS limit reached').get()).size;
  assert.equal(told, 1, 'the office is told once a day');
  await fresh.saveCommConfig.run(as('master', { config: { perNumberHour: 10, perNumberDay: 30, dailyCap: 1000 }, reason: 'test reset' }));
});

test('consent: a person opts out of promotional SMS; service messages still reach them', async () => {
  await G.setMessageConsent.run(as('cust1', { marketingOptOut: true }, { phone_number: '+919800000005' }));
  assert.equal((await G.smsGate('+919800000005', 'marketing', { offer: 'x' })).ok, false);
  assert.equal((await G.smsGate('+919800000005', 'booking_approved')).ok, true);
  await assert.rejects(G.setMessageConsent.run(as('ops', { phone: '+919800000006', marketingOptOut: true, reason: 'asked by phone' })), /Communication/);
  await G.setMessageConsent.run(as('comm', { phone: '+919800000006', noticesOptOut: true, reason: 'asked by phone' }));
  assert.equal((await G.smsGate('+919800000006', 'notice')).reason, 'This number has opted out of notices.');
});

test('DLT: only the Master switches it on, and only with the registration details and the key templates approved', async () => {
  await assert.rejects(G.saveCommConfig.run(as('comm', { config: { dltEnforced: true }, reason: 'trying DLT' })), /Master/);
  await assert.rejects(G.saveCommConfig.run(as('master', { config: { dltEnforced: true }, reason: 'trying DLT' })), /Principal Entity ID/);
  const reg = { dltEnforced: true, principalEntityId: '1101234567890123456', headers: ['NESAMC'], telemarketer: 'Test TM', chainBound: true };
  await assert.rejects(G.saveCommConfig.run(as('master', { config: reg, reason: 'trying DLT' })), /Approve the templates for otp, booking_approved, driver_assigned/);
  await assert.rejects(G.saveCommTemplate.run(as('comm', { purpose: 'otp', template: { dltTemplateId: '1107000000000000001', providerTemplateId: 'f1', header: 'NESAMC', body: 'OTP {#var#}', variables: ['otp'], approved: true } })), /Only the Master/);
  await assert.rejects(G.saveCommTemplate.run(as('master', { purpose: 'otp', template: { dltTemplateId: '1107000000000000001', providerTemplateId: 'f1', header: 'NESAMC', body: 'OTP {#var#} {#var#}', variables: ['otp'], approved: true } })), /2 \{#var#\}/);
  for (const [purpose, vars] of [['otp', ['otp']], ['booking_approved', ['bookingId', 'otp']], ['driver_assigned', ['bookingId', 'driverName']]]) {
    await G.saveCommTemplate.run(as('master', { purpose, template: { dltTemplateId: '1107000000000000001', providerTemplateId: `flow_${purpose}`, header: 'NESAMC', body: vars.map(() => '{#var#}').join(' '), variables: vars, approved: true } }));
  }
  await G.saveCommConfig.run(as('master', { config: reg, reason: 'DLT approved (test)' }));
  await new Promise((r) => setTimeout(r, 10));
  const fresh = require(path.join(lib, 'smsGuard.js'));
  const otp = await fresh.smsGate('+919800000007', 'otp', { otp: '123456' });
  assert.deepEqual([otp.ok, otp.templateId, otp.variables], [true, 'flow_otp', { otp: '123456' }]);
  const refund = await fresh.smsGate('+919800000007', 'refund_update', {});
  assert.deepEqual([refund.ok, refund.status], [false, 'not_configured'], 'a purpose without an approved template is not sent');
  await G.saveCommConfig.run(as('master', { config: { dltEnforced: false }, reason: 'back off after the test' }));
});

test('the distributed limiter refuses past the limit in one window', async () => {
  const key = `test:${Date.now()}`;
  const t = Date.now();
  assert.equal(await overDistributedLimit(key, 2, 60_000, t), false);
  assert.equal(await overDistributedLimit(key, 2, 60_000, t), false);
  assert.equal(await overDistributedLimit(key, 2, 60_000, t), true);
});

test.after(async () => { await db.terminate(); });
