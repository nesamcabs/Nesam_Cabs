// The one spelling of a driving licence number and a registration number, the keys of their claims, and the strict
// rules built from the current firestore.rules. Pure: no emulator.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const keys = require('../lib/domain/identityKeys');
const { identitySecret } = require('../lib/identityClaims');
const { buildIdentityRules } = require('../scripts/build-identity-rules.cjs');
const vectors = require('../../shared/ocr/test/id-vectors.json');

test('numbers are read the same way as the apps and the document reader', () => {
  for (const [raw, normal, ok] of vectors.licence) { assert.equal(keys.normalizeLicenceNumber(raw), normal, raw); assert.equal(keys.isLicenceNumber(raw), ok, raw); }
  for (const [raw, normal, ok] of vectors.vehicle) { assert.equal(keys.normalizeVehicleNumber(raw), normal, raw); assert.equal(keys.isVehicleNumber(raw), ok, raw); }
});

test('one number has one claim id, which needs the server key and hides the number', () => {
  const secret = 'k'.repeat(32);
  const id = keys.claimId('plate', 'TN 1 AB 12', secret);
  assert.equal(id, keys.claimId('plate', 'tn-01-ab-0012', secret));
  assert.notEqual(id, keys.claimId('plate', 'TN 1 AB 12', 'j'.repeat(32)));
  assert.notEqual(id, keys.claimId('licence', 'TN 1 AB 12', secret));
  assert.match(id, /^plate_[0-9a-f]{64}$/);
});

test('without a long enough server key nothing can be claimed', () => {
  for (const value of [undefined, '', 'short', ' '.repeat(40)]) assert.throws(() => identitySecret({ IDENTITY_HMAC_KEY: value }), /IDENTITY_HMAC_KEY_MISSING/);
  assert.equal(identitySecret({ IDENTITY_HMAC_KEY: 'k'.repeat(32) }), 'k'.repeat(32));
});

test('the old spellings of a number include how it was typed', () => {
  assert.ok(keys.storedSpellings('plate', 'TN01AB0012').includes('TN 01 AB 0012'));
  assert.ok(keys.storedSpellings('licence', 'tn01-20190000070').includes('TN01 20190000070'));
});

test('the strict identity rules still build from the current firestore.rules', () => {
  const rules = buildIdentityRules(fs.readFileSync(path.join(__dirname, '..', '..', 'firestore.rules'), 'utf8'));
  for (const closed of ['allow create: if false; // submitDriverRegistration', 'allow create: if false; // registerVehicle', 'allow create: if false; // createDriverInvite', 'match /identity_claims/{claim}']) {
    assert.ok(rules.includes(closed), closed);
  }
});
