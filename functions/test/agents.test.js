// Agent accounts: link and form rules. Run: npm run build && node --test test/agents.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../lib/domain/agent');

const NOW = Date.UTC(2026, 11, 5);
const form = { name: 'Suresh Kumar', business: 'SK Travels', address: '12 Cherry Road, Salem', upi: 'suresh@upi', email: 'suresh@example.com', panNumber: 'ABCDE1234F', aadhaarFront: 'agents/u1/aadhaar-front-1.jpg', aadhaarBack: 'agents/u1/aadhaar-back-1.jpg', panPhoto: 'agents/u1/pan-1.jpg', selfie: 'agents/u1/selfie-1.jpg', termsVersion: A.AGENT_TERMS_VERSION };

test('agent booking is off until the office switches it on', () => {
  assert.equal(A.agentBookingOn(undefined), false);
  assert.equal(A.agentBookingOn({ agent: { on: 'yes' } }), false);
  assert.equal(A.agentBookingOn({ agent: { on: true } }), true);
});

test('a link works for 12 hours, once', () => {
  assert.equal(A.AGENT_INVITE_HOURS, 12);
  assert.equal(A.inviteStateOf(null, NOW), 'invalid');
  assert.equal(A.inviteStateOf({ status: 'Issued', expiresAtMs: NOW + 1 }, NOW), 'open');
  assert.equal(A.inviteStateOf({ status: 'Issued', expiresAtMs: NOW }, NOW), 'expired');
  assert.equal(A.inviteStateOf({ status: 'Used', expiresAtMs: NOW + 1 }, NOW), 'used');
  assert.equal(A.inviteStateOf({ status: 'Revoked', expiresAtMs: NOW + 1 }, NOW), 'cancelled');
});

test('the code is read from a pasted link and short input is refused', () => {
  const code = 'a'.repeat(32);
  assert.equal(A.agentTokenOf(`https://x.example/?agent=${code}`), code);
  assert.equal(A.agentTokenOf(code), code);
  assert.equal(A.agentTokenOf('abc'), '');
});

test('photos must be in the applicant’s own folder', () => {
  assert.ok('value' in A.agentApplicationOf(form, 'u1'));
  assert.ok('problem' in A.agentApplicationOf(form, 'u2'));
  assert.ok('problem' in A.agentApplicationOf({ ...form, selfie: 'agents/u1/../u2/x.jpg' }, 'u1'));
  assert.ok('problem' in A.agentApplicationOf({ ...form, upi: '98765' }, 'u1'));
  assert.ok('problem' in A.agentApplicationOf({ ...form, termsVersion: '' }, 'u1'));
});

test('the application needs both Aadhaar sides, the PAN card, a PAN number and a selfie', () => {
  assert.ok('value' in A.agentApplicationOf(form, 'u1'));
  for (const key of ['aadhaarFront', 'aadhaarBack', 'panPhoto', 'selfie']) {
    assert.match(A.agentApplicationOf({ ...form, [key]: '' }, 'u1').problem, /Add /, key);
  }
});

test('the e-mail is required and must look like an address', () => {
  assert.match(A.agentApplicationOf({ ...form, email: '' }, 'u1').problem, /e-mail/);
  assert.equal(A.agentApplicationOf({ ...form, email: ' Suresh@Example.COM ' }, 'u1').value.email, 'suresh@example.com');
  assert.match(A.agentApplicationOf({ ...form, email: 'suresh@' }, 'u1').problem, /e-mail/);
  assert.match(A.agentApplicationOf({ ...form, email: 'not an email' }, 'u1').problem, /e-mail/);
});

test('a PAN is ten characters and is stored in capitals', () => {
  assert.equal(A.panNumberOf(' abcde 1234f '), 'ABCDE1234F');
  assert.equal(A.panNumberOf('ABCDE12345'), '');
  assert.equal(A.panNumberOf('ABCD1234F'), '');
  assert.equal(A.panNumberOf(undefined), '');
  assert.equal(A.agentApplicationOf({ ...form, panNumber: 'abcde1234f' }, 'u1').value.panNumber, 'ABCDE1234F');
  assert.match(A.agentApplicationOf({ ...form, panNumber: '' }, 'u1').problem, /PAN number/);
});

test('only the allowed status changes exist', () => {
  assert.deepEqual(A.agentMove('approve'), { from: 'PENDING', to: 'APPROVED', needsReason: false });
  assert.equal(A.agentMove('reject').needsReason, true);
  assert.equal(A.agentMove('delete'), null);
  assert.equal(A.agentMove('toString'), null);
  assert.equal(A.agentCode(7), 'NAG-0007');
});

test('no booking rule is assumed: the company percent must be saved', () => {
  const r = A.agentRulesOf({ agent: { on: true, companyPercent: 140, maxExtra: -5 } });
  assert.equal(r.companyPercent, null);
  assert.equal(r.maxExtra, 0);
  assert.equal(r.priceRule, 'fare');
  assert.equal(A.agentRulesOf({ agent: { companyPercent: 0 } }).companyPercent, 0);
});

test('the margin is split by the company percent and never goes below zero', () => {
  assert.deepEqual(A.agentSplit({ quotedTaxable: 2000, finalTaxable: 2000, payout: 1700, companyPercent: 40 }), { margin: 300, company: 120, agent: 180 });
  assert.deepEqual(A.agentSplit({ quotedTaxable: 2000, finalTaxable: 2000, payout: 2100, companyPercent: 40 }), { margin: 0, company: 0, agent: 0 });
  const odd = A.agentSplit({ quotedTaxable: 1904.76, finalTaxable: 1904.76, payout: 1700, companyPercent: 33 });
  assert.equal(Math.round((odd.company + odd.agent) * 100), Math.round(odd.margin * 100));
});

test('extra kilometres at the end add nothing; a reduced fare reduces the share', () => {
  assert.equal(A.agentSplit({ quotedTaxable: 2000, finalTaxable: 2600, payout: 1700, companyPercent: 0 }).agent, 300);
  assert.equal(A.agentSplit({ quotedTaxable: 2000, finalTaxable: 1800, payout: 1700, companyPercent: 0 }).agent, 100);
});

test('the agent fixes the fare, km limit, extra km rate and the bidding range; the closing bid stays inside the fare without GST', () => {
  const ok = { fare: 3000, kmLimit: 180, extraKmRate: 14, bidStart: 2200, bidClose: 2500 };
  assert.deepEqual(A.agentOfferOf(ok, 2857), { value: ok });
  assert.deepEqual(A.agentOfferOf({ ...ok, bidStart: 2500 }, 2857), { value: { ...ok, bidStart: 2500 } }, 'start may equal close');
  for (const bad of [{ fare: 0 }, { fare: 99.5 }, { kmLimit: 0 }, { extraKmRate: '14' }, { bidStart: 0 }, { bidClose: 0 }, { bidStart: 2600 }, { bidClose: 2858 }]) {
    assert.ok('problem' in A.agentOfferOf({ ...ok, ...bad }, 2857), JSON.stringify(bad));
  }
  assert.ok('problem' in A.agentOfferOf(undefined, 2857));
});

test('TDS comes off a withdrawal only when the office set a percent', () => {
  assert.deepEqual(A.agentTds(0, 500), {});
  assert.deepEqual(A.agentTds(5, 999), { tdsPercent: 5, tdsAmount: 50, payableAmount: 949 });
  assert.equal(A.agentRulesOf({ agent: { tdsPercent: 45 } }).tdsPercent, 0);
});

test('wallet: pending is not withdrawable, requests are held, charges can go negative', () => {
  const t = A.agentWalletTotals([
    { type: 'share', direction: 'credit', amount: 180, status: 'available' },
    { type: 'share', direction: 'credit', amount: 90, status: 'pending' },
    { type: 'payout', direction: 'debit', amount: 100, status: 'reserved' },
    { type: 'payout', direction: 'debit', amount: 50, status: 'cancelled' },
    { type: 'cancel_charge', direction: 'debit', amount: 200, status: 'completed' },
  ]);
  assert.deepEqual(t, { available: -120, pending: 90, reserved: 100, paidOut: 0, earned: 270 });
});
