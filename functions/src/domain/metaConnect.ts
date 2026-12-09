// Connecting the brand's Facebook Page and its Instagram account (Admin → Connections). Pure helpers: the signed "state" that
// carries the signed-in admin through Meta's sign-in page and back, the sign-in address, and reading Meta's answers.
// Nothing here calls Meta or the database.
import { createHmac, timingSafeEqual } from 'crypto';

/** The Graph API version this was written for. */
export const META_VERSION = 'v21.0';
export const META_GRAPH = `https://graph.facebook.com/${META_VERSION}`;
export const META_DIALOG = `https://www.facebook.com/${META_VERSION}/dialog/oauth`;

/** What the office switches need: posting, reading page and Instagram messages. Meta must approve these for the app. */
export const META_SCOPES = [
  'pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_messaging', 'business_management',
  'instagram_basic', 'instagram_content_publish', 'instagram_manage_messages',
];

/** How long the sign-in may take from pressing Connect. */
export const STATE_MINUTES = 10;

export interface MetaEnv { appId: string; appSecret: string; redirectUri: string }

const clean = (v: string | undefined) => (v ?? '').trim();

export function metaEnvOf(env: Record<string, string | undefined> = process.env): MetaEnv {
  return { appId: clean(env.META_APP_ID), appSecret: clean(env.META_APP_SECRET), redirectUri: clean(env.META_REDIRECT_URI) };
}

/** The server values still missing (names only, never values). */
export const missingMetaEnv = (e: MetaEnv): string[] =>
  [['META_APP_ID', e.appId], ['META_APP_SECRET', e.appSecret], ['META_REDIRECT_URI', e.redirectUri]].filter(([, v]) => !v).map(([k]) => k);

export interface StatePayload { uid: string; returnTo: string; at: number }

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const sign = (body: string, secret: string) => createHmac('sha256', `meta-state:${secret}`).update(body).digest('base64url');

export function signState(p: StatePayload, secret: string): string {
  const body = b64(JSON.stringify(p));
  return `${body}.${sign(body, secret)}`;
}

/** The payload of a state this server signed, no older than STATE_MINUTES; null for anything else. */
export function readState(state: unknown, secret: string, now = Date.now()): StatePayload | null {
  if (typeof state !== 'string' || !secret) return null;
  const [body, mac, extra] = state.split('.');
  if (!body || !mac || extra !== undefined) return null;
  const want = Buffer.from(sign(body, secret));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<StatePayload>;
    if (typeof p.uid !== 'string' || typeof p.returnTo !== 'string' || typeof p.at !== 'number') return null;
    if (now - p.at > STATE_MINUTES * 60000 || p.at > now + 60000) return null;
    return { uid: p.uid, returnTo: p.returnTo, at: p.at };
  } catch {
    return null;
  }
}

export function loginUrl(env: MetaEnv, state: string): string {
  const q = new URLSearchParams({ client_id: env.appId, redirect_uri: env.redirectUri, state, response_type: 'code', scope: META_SCOPES.join(',') });
  return `${META_DIALOG}?${q.toString()}`;
}

/** Where the browser goes back to: an https address of one of our own sites (or a local one while testing), never anywhere else. */
export function safeReturn(raw: unknown, allowed: (origin: string) => boolean): string | null {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  try {
    const u = new URL(raw);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    return allowed(u.origin) || local ? u.toString() : null;
  } catch {
    return null;
  }
}

export interface MetaPage { id: string; name: string; access_token: string; instagram_business_account?: { id?: string; username?: string } }

/** The Page to connect: the one named, else the first. */
export function pickPage(pages: unknown, wanted = ''): MetaPage | null {
  const list = (Array.isArray(pages) ? pages : []).filter((p): p is MetaPage => !!p && typeof p.id === 'string' && typeof p.access_token === 'string' && typeof p.name === 'string');
  return list.find((p) => p.id === wanted) ?? list[0] ?? null;
}

export interface MetaLink { pageId: string; pageName: string; pageToken: string; igId: string; igName: string; pages: number }

/** The values to keep from the Pages Meta returned. */
export function linkOf(pages: unknown, wanted = ''): MetaLink | null {
  const page = pickPage(pages, wanted);
  if (!page) return null;
  const count = Array.isArray(pages) ? pages.length : 0;
  return {
    pageId: page.id, pageName: page.name.slice(0, 120), pageToken: page.access_token,
    igId: String(page.instagram_business_account?.id ?? ''), igName: String(page.instagram_business_account?.username ?? '').slice(0, 120), pages: count,
  };
}

/** A short reason for the office from Meta's error body, without any token in it. */
export function metaProblem(body: unknown): string {
  const e = (body && typeof body === 'object' ? (body as { error?: { message?: unknown } }).error : null);
  const m = typeof e?.message === 'string' ? e.message : '';
  return m.replace(/(access_token|client_secret|code)=[^&\s]+/gi, '$1=…').slice(0, 200) || 'Meta did not accept the sign-in.';
}
