// DVF-03 (11 Dec 2026): after another account signs in on the same phone, the earlier account's notifications no longer go
// to that phone. In-memory database (test/support/memoryDb.js); no message is sent.
// Run: npm run build && node --test test/dvf03PushHandover.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const { db } = require('../lib/admin');
const N = require('../lib/notify');

const at = (ms) => Timestamp.fromMillis(ms);
const mineOf = async (uid) => (await db.collection('device_tokens').where('ownerId', '==', uid).get()).docs;

test('DVF-03: the phone goes to the account that signed in on it last', async (t) => {
  const store = install(t, {
    'device_tokens/A_driver_x': { ownerId: 'A', token: 'PHONE1', role: 'driver', createdAt: at(1000) },
    'device_tokens/B_driver_x': { ownerId: 'B', token: 'PHONE1', role: 'driver', createdAt: at(2000) },
    'device_tokens/A_driver_y': { ownerId: 'A', token: 'PHONE2', role: 'driver', createdAt: at(1500) },
  });
  const skippedA = await N.handedOverTokens(await mineOf('A'), 'A');
  assert.deepEqual([...skippedA], ['A_driver_x'], 'A keeps PHONE2 only');
  assert.equal(store.get('device_tokens/A_driver_x'), undefined, 'the stale record is removed');
  assert.ok(store.get('device_tokens/A_driver_y'), 'A’s own phone is kept');
  const skippedB = await N.handedOverTokens(await mineOf('B'), 'B');
  assert.equal(skippedB.size, 0, 'B (newest on PHONE1) still gets its notifications');
});

test('DVF-03: one person on one phone in two apps is not affected', async (t) => {
  install(t, {
    'device_tokens/A_driver_x': { ownerId: 'A', token: 'PHONE1', role: 'driver', createdAt: at(1000) },
    'device_tokens/A_vendor_x': { ownerId: 'A', token: 'PHONE1', role: 'vendor', createdAt: at(3000) },
  });
  assert.equal((await N.handedOverTokens(await mineOf('A'), 'A')).size, 0);
});

test('DVF-03: a record from an older app (no time) loses to a newer sign-in', async (t) => {
  install(t, {
    'device_tokens/A_driver_x': { ownerId: 'A', token: 'PHONE1', role: 'driver' },
    'device_tokens/B_driver_x': { ownerId: 'B', token: 'PHONE1', role: 'driver', createdAt: at(10) },
  });
  assert.deepEqual([...(await N.handedOverTokens(await mineOf('A'), 'A'))], ['A_driver_x']);
});
