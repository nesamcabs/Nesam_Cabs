// Agent accounts: link and form rules. Run: npm run build && node --test test/agents.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../lib/domain/agent');

const NOW = Date.UTC(2026, 11, 5);
const form = { name: 'Suresh Kumar', business: 'SK Travels', address: '12 Cherry Road, Salem', idKind: 'PAN', upi: 'suresh@upi', idPhoto: 'agents/u1/id-1.jpg', selfie: 'agents/u1/selfie-1.jpg' };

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
  assert.ok('problem' in A.agentApplicationOf({ ...form, idKind: 'Passport' }, 'u1'));
});

test('only the allowed status changes exist', () => {
  assert.deepEqual(A.agentMove('approve'), { from: 'PENDING', to: 'APPROVED', needsReason: false });
  assert.equal(A.agentMove('reject').needsReason, true);
  assert.equal(A.agentMove('delete'), null);
  assert.equal(A.agentMove('toString'), null);
  assert.equal(A.agentCode(7), 'NAG-0007');
});
