// Admin → Connections: sign in with Meta to connect the brand's Facebook Page and Instagram account.
//   startMetaConnect  (admin, System access) → the Meta sign-in address, with a signed state naming the admin and the way back.
//   /api/meta-callback (Meta sends the browser here) → the code is exchanged on the server for a long-lived Page token, kept in
//     meta_connections (no client may read it); settings/updates.connections gets only the public status (connected, account).
//   disconnectMeta    (admin) → forgets the token and marks both as not connected.
// Needs META_APP_ID, META_APP_SECRET and META_REDIRECT_URI on the server (never in the app or the chat).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { audit } from './audit';
import { originIsAllowed, type ApiRequest, type ApiResponse, apiHeaders } from './http/util';
import { META_GRAPH, linkOf, loginUrl, metaEnvOf, metaProblem, missingMetaEnv, readState, safeReturn, signState, type MetaEnv, type MetaLink } from './domain/metaConnect';
import { requirePermission } from './shared';

const CONNECTION = 'meta_connections/main';
type Fetch = (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export const startMetaConnect = onCall({ timeoutSeconds: 30 }, async (request) => {
  const admin = await requirePermission(request.auth, 'system');
  const env = metaEnvOf();
  const missing = missingMetaEnv(env);
  if (missing.length) throw new HttpsError('failed-precondition', `The Meta sign-in is not set up on the server yet: ${missing.join(', ')}.`, { code: 'not-configured', missing });
  const returnTo = safeReturn(request.data?.returnTo, originIsAllowed);
  if (!returnTo) throw new HttpsError('invalid-argument', 'This address cannot be used to come back to.');
  const state = signState({ uid: admin.uid, returnTo, at: Date.now() }, env.appSecret);
  return { url: loginUrl(env, state) };
});

export const disconnectMeta = onCall({ timeoutSeconds: 30 }, async (request) => {
  const admin = await requirePermission(request.auth, 'system');
  await db.doc(CONNECTION).delete();
  const off = { connected: false, account: FieldValue.delete(), lastSync: FieldValue.delete(), error: FieldValue.delete() };
  await db.doc('settings/updates').set({ connections: { facebook: off, instagram: off }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await audit({ action: 'meta_disconnected', entity: 'settings', entityId: 'connections', performedBy: admin.uid, performedByName: admin.name, role: 'admin' });
  return { ok: true };
});

/** The code Meta returned, exchanged for a Page token that does not expire. Throws a plain sentence when Meta refuses. */
export async function exchangeMetaCode(code: string, env: MetaEnv, get: Fetch): Promise<MetaLink> {
  const call = async (path: string, params: Record<string, string>) => {
    const res = await get(`${META_GRAPH}${path}?${new URLSearchParams(params).toString()}`);
    const body = await res.json();
    if (!res.ok) throw new Error(metaProblem(body));
    return body as Record<string, unknown>;
  };
  const short = await call('/oauth/access_token', { client_id: env.appId, redirect_uri: env.redirectUri, client_secret: env.appSecret, code });
  const long = await call('/oauth/access_token', { grant_type: 'fb_exchange_token', client_id: env.appId, client_secret: env.appSecret, fb_exchange_token: String(short.access_token ?? '') });
  const accounts = await call('/me/accounts', { fields: 'id,name,access_token,instagram_business_account{id,username}', limit: '25', access_token: String(long.access_token ?? '') });
  const link = linkOf(accounts.data);
  if (!link) throw new Error('No Facebook Page was found for this Facebook account. Sign in with the account that manages the Page.');
  return link;
}

/** Keeps the token on the server and the public status where the Connections page reads it. */
async function saveConnection(link: MetaLink, uid: string): Promise<void> {
  await db.doc(CONNECTION).set({ ...link, connectedBy: uid, connectedAt: FieldValue.serverTimestamp() });
  const stamp = FieldValue.serverTimestamp();
  const facebook = { connected: true, account: link.pageName, lastSync: stamp, error: FieldValue.delete() };
  const instagram = link.igId
    ? { connected: true, account: link.igName ? `@${link.igName}` : link.pageName, lastSync: stamp, error: FieldValue.delete() }
    : { connected: false, error: 'No Instagram account is linked to this Facebook Page. Link it in the Page settings, then connect again.' };
  await db.doc('settings/updates').set({ connections: { facebook, instagram }, updatedAt: stamp }, { merge: true });
  await audit({ action: 'meta_connected', entity: 'settings', entityId: 'connections', performedBy: uid, performedByName: uid, role: 'admin', next: { page: link.pageName, instagram: !!link.igId } });
}

/** Meta sends the browser here after sign-in (GET ?code=…&state=…). The browser is sent back to the admin either way. */
export async function metaCallback(req: ApiRequest, res: ApiResponse, get: Fetch = (url) => fetch(url)): Promise<void> {
  apiHeaders(res);
  const env = metaEnvOf();
  const query = req.query as Record<string, string | string[] | undefined>;
  const one = (k: string) => { const v = query[k]; return Array.isArray(v) ? String(v[0] ?? '') : String(v ?? ''); };
  const state = readState(one('state'), env.appSecret);
  if (!state) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('This sign-in link is not valid or has expired. Go back to the admin and press Connect again.');
    return;
  }
  const back = (): void => { res.statusCode = 302; res.setHeader('Location', state.returnTo); res.end(); };
  const fail = async (why: string): Promise<void> => {
    await db.doc('settings/updates').set({ connections: { facebook: { connected: false, error: why }, instagram: { connected: false, error: why } }, updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined);
    back();
  };
  // Only a signed-in admin that still holds System access may finish it.
  try { await requirePermission({ uid: state.uid }, 'system'); } catch { return fail('This account no longer has access to connect.'); }
  if (one('error')) return fail(one('error_description').slice(0, 200) || 'The sign-in was cancelled.');
  try {
    await saveConnection(await exchangeMetaCode(one('code'), env, get), state.uid);
  } catch (err) {
    return fail(err instanceof Error ? err.message.slice(0, 220) : 'The connection could not be finished.');
  }
  back();
}
