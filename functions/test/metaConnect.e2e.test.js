// Connecting Facebook and Instagram: the signed state, the answer from Meta, what is stored and what is shown. Emulators only;
// Meta itself is a fake answering the three calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, call } = H;

process.env.META_APP_ID = '1234567890';
process.env.META_APP_SECRET = 'test-app-secret-for-emulator-only';
process.env.META_REDIRECT_URI = 'https://api.example.test/api/meta-callback';
const M = require('../lib/domain/metaConnect');
const { metaCallback, exchangeMetaCode } = require('../lib/metaConnect');

const BOSS = 'mcBoss', STAFF = 'mcStaff';
const RETURN = 'https://admin.example.test/#/hub-nesam-cabs?tab=connections';
const env = M.metaEnvOf();
const settings = async () => (await db.doc('settings/updates').get()).data()?.connections ?? {};
const stored = async () => (await db.doc('meta_connections/main').get()).data();

/** Meta's three answers. `pages` is what /me/accounts returns. */
const fakeMeta = (pages, refuse = '') => async (url) => {
  const path = new URL(url).pathname;
  if (refuse) return { ok: false, json: async () => ({ error: { message: refuse } }) };
  if (path.endsWith('/oauth/access_token')) return { ok: true, json: async () => ({ access_token: new URL(url).searchParams.get('code') ? 'short-token' : 'long-token' }) };
  if (path.endsWith('/me/accounts')) return { ok: true, json: async () => ({ data: pages }) };
  return { ok: false, json: async () => ({ error: { message: 'unexpected call ' + path } }) };
};
const reply = () => { const r = { code: 0, headers: {}, text: '' }; return Object.assign(r, { statusCode: 0, setHeader(k, v) { r.headers[k] = v; }, end(t) { r.text = t ?? ''; r.code = r.statusCode; } }); };
const comeBack = async (query, get) => { const res = reply(); await metaCallback({ query }, res, get); return res; };
const state = (uid = BOSS, at = Date.now(), returnTo = RETURN) => M.signState({ uid, returnTo, at }, env.appSecret);

test.before(async () => {
  await db.doc(`admins/${BOSS}`).set({ name: 'MC Master', role: 'admin', status: 'active', staffRole: 'super_admin' });
  await db.doc(`admins/${STAFF}`).set({ name: 'MC Staff', role: 'admin', status: 'active', permissions: ['operations'] });
});

test('the signed state is accepted once, not when changed, expired or signed with another secret', () => {
  const s = state();
  assert.equal(M.readState(s, env.appSecret)?.uid, BOSS);
  assert.equal(M.readState(s.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')), env.appSecret), null, 'a changed signature');
  assert.equal(M.readState(`${Buffer.from(JSON.stringify({ uid: STAFF, returnTo: RETURN, at: Date.now() })).toString('base64url')}.${s.split('.')[1]}`, env.appSecret), null, 'a changed name');
  assert.equal(M.readState(state(BOSS, Date.now() - 11 * 60000), env.appSecret), null, 'too old');
  assert.equal(M.readState(s, 'another secret'), null);
  assert.equal(M.readState('nonsense', env.appSecret), null);
});

test('only our own sites (or this PC) are a way back; the sign-in address names the app and every permission', () => {
  const ok = (o) => o === 'https://admin.example.test';
  assert.equal(M.safeReturn(RETURN, ok), RETURN);
  assert.equal(M.safeReturn('https://evil.example.test/', ok), null);
  assert.equal(M.safeReturn('http://admin.example.test/', ok), null, 'plain http is for this PC only');
  assert.equal(M.safeReturn('http://localhost:8443/#/x', ok), 'http://localhost:8443/#/x');
  assert.equal(M.safeReturn('javascript:alert(1)', ok), null);
  const u = new URL(M.loginUrl(env, 'S'));
  assert.deepEqual([u.searchParams.get('client_id'), u.searchParams.get('redirect_uri'), u.searchParams.get('state'), u.searchParams.get('scope').includes('instagram_content_publish')], ['1234567890', env.redirectUri, 'S', true]);
});

test('starting is for an admin with System access, and says what is missing on the server', async () => {
  assert.equal((await call(STAFF, 'startMetaConnect', { returnTo: RETURN })).ok, false, 'no System access');
  const r = await call(BOSS, 'startMetaConnect', { returnTo: RETURN });
  // The emulator's functions have no Meta values: the answer names them and no address is given.
  assert.equal(r.ok, false);
  assert.equal(r.details?.code, 'not-configured');
  assert.deepEqual(r.details?.missing, ['META_APP_ID', 'META_APP_SECRET', 'META_REDIRECT_URI']);
});

test('a good sign-in keeps the Page token on the server and shows only the status', async () => {
  const pages = [{ id: 'P1', name: 'Nesam Cabs', access_token: 'PAGE-SECRET-TOKEN', instagram_business_account: { id: 'I1', username: 'nesamcabs' } }];
  const res = await comeBack({ code: 'abc', state: state() }, fakeMeta(pages));
  assert.deepEqual([res.code, res.headers.Location], [302, RETURN]);
  const kept = await stored();
  assert.deepEqual([kept.pageId, kept.pageToken, kept.igId, kept.connectedBy], ['P1', 'PAGE-SECRET-TOKEN', 'I1', BOSS]);
  const shown = await settings();
  assert.deepEqual([shown.facebook.connected, shown.facebook.account, shown.instagram.connected, shown.instagram.account], [true, 'Nesam Cabs', true, '@nesamcabs']);
  assert.ok(!JSON.stringify((await db.doc('settings/updates').get()).data()).includes('PAGE-SECRET-TOKEN'), 'no token in the public settings');
  assert.equal((await H.rest(BOSS, 'meta_connections/main')).status, 403, 'no signed-in user can read the token');
});

test('a Page with no Instagram account connects Facebook only and says why', async () => {
  await comeBack({ code: 'abc', state: state() }, fakeMeta([{ id: 'P2', name: 'Only Page', access_token: 't' }]));
  const shown = await settings();
  assert.deepEqual([shown.facebook.connected, shown.instagram.connected], [true, false]);
  assert.match(shown.instagram.error, /No Instagram account is linked/);
});

test('a refusal from Meta, a wrong state or a cancelled sign-in stores nothing and tells the office', async () => {
  await db.doc('meta_connections/main').delete();
  const bad = await comeBack({ code: 'abc', state: 'forged.state' }, fakeMeta([]));
  assert.equal(bad.code, 400);
  const refused = await comeBack({ code: 'abc', state: state() }, fakeMeta([], 'Invalid verification code (code=SECRETCODE)'));
  assert.equal(refused.code, 302);
  assert.equal((await stored()), undefined);
  const shown = await settings();
  assert.equal(shown.facebook.connected, false);
  assert.ok(shown.facebook.error.includes('Invalid verification code'));
  assert.ok(!shown.facebook.error.includes('SECRETCODE'), 'a code from Meta is never shown');
  await comeBack({ error: 'access_denied', error_description: 'The user denied the request', state: state() }, fakeMeta([]));
  assert.match((await settings()).facebook.error, /denied/);
  const nobody = await comeBack({ code: 'abc', state: state(STAFF) }, fakeMeta([{ id: 'P3', name: 'X', access_token: 't' }]));
  assert.equal(nobody.code, 302);
  assert.equal(await stored(), undefined, 'a state naming an admin without System access connects nothing');
});

test('no Page at all is explained, and disconnecting forgets the token', async () => {
  await assert.rejects(exchangeMetaCode('abc', env, fakeMeta([])), /No Facebook Page was found/);
  await comeBack({ code: 'abc', state: state() }, fakeMeta([{ id: 'P1', name: 'Nesam Cabs', access_token: 'T', instagram_business_account: { id: 'I1', username: 'n' } }]));
  assert.ok(await stored());
  const r = await call(BOSS, 'disconnectMeta', {});
  assert.equal(r.ok, true, r.message);
  assert.equal(await stored(), undefined);
  const shown = await settings();
  assert.deepEqual([shown.facebook.connected, shown.instagram.connected], [false, false]);
});
