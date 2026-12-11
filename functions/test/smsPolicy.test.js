// SEC-02 / COM-01 / COM-02 (Phase 0): SMS limits, DLT template rules and the distributed limiter's counter. Pure functions.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../lib/domain/smsPolicy');
const { countWindow, PUBLIC_LIMITS } = require('../lib/distributedLimit');

const IST = (h) => Date.parse(`2026-12-11T${String(h).padStart(2, '0')}:30:00+05:30`);
const cfgOn = { ...P.DEFAULT_SMS_CONFIG, dltEnforced: true, principalEntityId: '1101234567890123456', headers: ['NESAMC'], chainBound: true };
const tpl = (o = {}) => P.templateOf('booking_approved', { dltTemplateId: '1107123456789012345', providerTemplateId: 'flow_abc', header: 'NESAMC', body: 'Booking {#var#} approved. OTP {#var#} - NESAMC', variables: ['bookingId', 'otp'], approved: true, ...o });

test('DLT off (today): service SMS keep working as before; promotional SMS is never sent', () => {
  assert.deepEqual(P.dltVerdict('booking_approved', P.DEFAULT_SMS_CONFIG, null, {}, IST(12)), { ok: true });
  assert.deepEqual(P.dltVerdict('otp', P.DEFAULT_SMS_CONFIG, null, {}, IST(3)), { ok: true });
  assert.equal(P.dltVerdict('marketing', P.DEFAULT_SMS_CONFIG, null, {}, IST(12)).ok, false);
});

test('DLT on: only an approved template under a registered header and bound chain, with every variable filled and short', () => {
  const ok = P.dltVerdict('booking_approved', cfgOn, tpl(), { bookingId: 'NSM-500123', otp: '4321' }, IST(12));
  assert.deepEqual(ok, { ok: true, templateId: 'flow_abc', variables: { bookingId: 'NSM-500123', otp: '4321' } });
  assert.match(P.dltVerdict('booking_approved', cfgOn, null, {}, IST(12)).reason, /No approved DLT template/);
  assert.match(P.dltVerdict('booking_approved', cfgOn, tpl({ approved: false }), {}, IST(12)).reason, /No approved DLT template/);
  assert.match(P.dltVerdict('booking_approved', cfgOn, tpl({ header: 'OTHERS' }), {}, IST(12)).reason, /not registered/);
  assert.match(P.dltVerdict('booking_approved', { ...cfgOn, chainBound: false }, tpl(), {}, IST(12)).reason, /telemarketer chain/);
  assert.match(P.dltVerdict('booking_approved', cfgOn, tpl(), { bookingId: 'NSM-500123' }, IST(12)).reason, /needs a value for otp/);
  assert.match(P.dltVerdict('booking_approved', cfgOn, tpl(), { bookingId: 'x'.repeat(31), otp: '1' }, IST(12)).reason, /longer than 30/);
});

test('promotional SMS: DLT on, approved, and only between 10 am and 9 pm India time', () => {
  const promo = P.templateOf('marketing', { dltTemplateId: '1107000000000000001', providerTemplateId: 'f', header: 'NESAMC', body: 'Offer {#var#}', variables: ['offer'], approved: true });
  assert.equal(P.dltVerdict('marketing', cfgOn, promo, { offer: '10% off' }, IST(12)).ok, true);
  assert.match(P.dltVerdict('marketing', cfgOn, promo, { offer: '10% off' }, IST(22)).reason, /10 am and 9 pm/);
  assert.match(P.dltVerdict('marketing', cfgOn, promo, { offer: '10% off' }, IST(8)).reason, /10 am and 9 pm/);
});

test('per-number limits: hourly and daily windows; settings are bounded', () => {
  const cfg = { perNumberHour: 2, perNumberDay: 3 };
  const t = IST(12);
  let s = P.countSms(undefined, t, cfg);
  assert.equal(s.over, null);
  s = P.countSms(s.next, t + 1000, cfg);
  assert.equal(s.over, null);
  assert.equal(P.countSms(s.next, t + 2000, cfg).over, 'hour');
  const nextHour = P.countSms(s.next, t + 3600_000, cfg);
  assert.equal(nextHour.over, null);
  assert.equal(P.countSms(nextHour.next, t + 3600_000 + 1, cfg).over, 'day');
  const c = P.smsConfigOf({ perNumberHour: 0, dailyCap: -5, headers: ['NESAMC', 'bad', 'ABCDEFG'], dltEnforced: 'yes' });
  assert.deepEqual([c.perNumberHour, c.dailyCap, c.headers, c.dltEnforced], [10, 1000, ['NESAMC'], false]);
});

test('the distributed limiter counts in fixed windows; costly signed-out calls have their own limits', () => {
  let w = countWindow(undefined, 120_500, 60_000, 2);
  assert.deepEqual(w, { next: { start: 120_000, count: 1 }, over: false });
  w = countWindow(w.next, 121_000, 60_000, 2);
  assert.equal(w.over, false);
  assert.equal(countWindow(w.next, 122_000, 60_000, 2).over, true);
  assert.equal(countWindow(w.next, 180_000, 60_000, 2).over, false, 'a new window starts again');
  assert.ok(PUBLIC_LIMITS.chatWithBot.max <= 20 && PUBLIC_LIMITS.submitSupportRequest.windowMs >= 600_000);
});
