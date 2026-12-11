// POST /api/call/:name — the HTTP twin of a Firebase callable.
//
// The browser / app sends `{ data }` with `Authorization: Bearer <Firebase ID token>`.
// The token is verified with the Admin SDK, and the *same* server function the callable
// would run is invoked with `{ data, auth }`, so every authorisation, validation and
// idempotency check (requireAdmin, ownership, state machine…) is exactly the one that
// ships in functions/src. Nothing is decided by the client.
import { getAuth } from 'firebase-admin/auth';
import { HttpsError } from 'firebase-functions/v2/https';
import { CALLABLES, PUBLIC_CALLABLES, RECONCILES_BOOKING, RECONCILES_PAYOUT } from '../registry';
import { reconcileBooking, reconcilePayout } from '../reconcile';
import { kickHeartbeat } from '../heartbeat';
import { runLeadHook } from '../leadHooks';
import { sessionEnded } from '../deviceControl';
import { PUBLIC_DEFAULT, PUBLIC_LIMITS, overDistributedLimit } from '../distributedLimit';
import { ApiRequest, ApiResponse, apiHeaders, applyCors, header, rateLimited, sendError, sendJson } from './util';

const MAX_BODY_BYTES = 1_000_000;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const ID_FIELDS = ['bookingId', 'requestId', 'tripId', 'id'];

/** HttpsError codes → HTTP status (same table the Firebase callable protocol uses). */
function statusOf(code: string): number {
  switch (code) {
    case 'invalid-argument': case 'failed-precondition': case 'out-of-range': return 400;
    case 'unauthenticated': return 401;
    case 'permission-denied': return 403;
    case 'not-found': return 404;
    case 'already-exists': case 'aborted': return 409;
    case 'resource-exhausted': return 429;
    case 'unimplemented': return 501;
    case 'unavailable': return 503;
    case 'deadline-exceeded': return 504;
    default: return 500;
  }
}

function collectIds(...sources: unknown[]): string[] {
  const out = new Set<string>();
  for (const s of sources) {
    if (!s || typeof s !== 'object') continue;
    for (const f of ID_FIELDS) {
      const v = (s as Record<string, unknown>)[f];
      if (typeof v === 'string' && ID.test(v)) out.add(v);
    }
  }
  return [...out].slice(0, 3);
}

/**
 * Why Firebase refused a sign-in token, in words a partner can act on. Each reason is a coarse, safe label:
 *   token-expired     the token is out of date: sign in again (the app also retries once with a fresh token)
 *   token-revoked     the account's sign-in was revoked
 *   project-mismatch  the token belongs to a different Firebase project than this API's service account (a deployment setting)
 *   no-credentials    this API has no service account to verify tokens with (a deployment setting)
 *   token-rejected    anything else
 */
function tokenRejection(err: unknown): { message: string; reason: string } {
  const code = String((err as { code?: string })?.code ?? '');
  const detail = String((err as Error)?.message ?? '');
  if (code === 'auth/id-token-expired') return { reason: 'token-expired', message: 'Your session has expired. Please sign in again.' };
  if (code === 'auth/id-token-revoked' || code === 'auth/user-disabled') return { reason: 'token-revoked', message: 'This sign-in is no longer valid. Please sign in again.' };
  if (/incorrect "aud"|incorrect "iss"|issued for a different/i.test(detail)) {
    return { reason: 'project-mismatch', message: 'The server is set up for a different NESAM project than this app. Please tell NESAM support. (Reference: project-mismatch)' };
  }
  if (/credential|project id|GOOGLE_CLOUD_PROJECT/i.test(detail)) {
    return { reason: 'no-credentials', message: 'The server could not verify your sign-in because it is not fully set up. Please tell NESAM support. (Reference: no-credentials)' };
  }
  return { reason: 'token-rejected', message: 'The server could not verify your sign-in. Please sign out and sign in again. (Reference: token-rejected)' };
}

export async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  const incomingRequestId = header(req, 'x-client-request-id');
  const requestId = /^[A-Za-z0-9_-]{1,128}$/.test(incomingRequestId) ? incomingRequestId : `server-${Date.now().toString(36)}`;
  const startedAt = Date.now();
  apiHeaders(res);
  res.setHeader('X-Request-Id', requestId);
  applyCors(req, res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'POST') return sendError(res, 405, 'method-not-allowed', 'Use POST.');

  const name = String(Array.isArray(req.query.name) ? req.query.name[0] : req.query.name ?? '');
  if (name === 'chatWithBot') console.info('[api/chat] request', { requestId, origin: header(req, 'origin') || 'none' });
  const fn = Object.prototype.hasOwnProperty.call(CALLABLES, name) ? CALLABLES[name] : undefined;
  if (!fn) return sendError(res, 404, 'not-found', 'Unknown function.');

  const length = Number(header(req, 'content-length') || 0);
  if (length > MAX_BODY_BYTES) return sendError(res, 413, 'invalid-argument', 'Request is too large.');

  // Authentication: a valid Firebase ID token is mandatory for every function except the
  // read-only public ones, which a signed-out visitor may call (they rate-limit by IP themselves).
  const bearer = /^Bearer (.+)$/.exec(header(req, 'authorization'))?.[1];
  let decoded;
  if (bearer) {
    try {
      decoded = await getAuth().verifyIdToken(bearer);
    } catch (err) {
      const { message, reason } = tokenRejection(err);
      // The real cause goes to the server log (never the token itself); the client gets a coarse reason to act on.
      console.warn('[api] sign-in token rejected', { requestId, name, reason, code: (err as { code?: string })?.code, detail: String((err as Error)?.message ?? '').slice(0, 160) });
      return sendError(res, 401, 'unauthenticated', message, { reason });
    }
    if (rateLimited(decoded.uid)) { res.setHeader('Retry-After', '5'); return sendError(res, 429, 'resource-exhausted', 'Too many requests. Please wait a moment.'); }
  } else if (!PUBLIC_CALLABLES.has(name)) {
    return sendError(res, 401, 'unauthenticated', 'Sign in required.');
  } else {
    // SEC-02: a signed-out caller is limited by IP across every server instance (distributedLimit.ts). Vercel sets
    // x-real-ip / x-forwarded-for itself, so the client cannot choose the address.
    const ip = (header(req, 'x-real-ip') || header(req, 'x-forwarded-for').split(',')[0] || '').trim().slice(0, 64) || 'unknown';
    const limit = PUBLIC_LIMITS[name] ?? PUBLIC_DEFAULT;
    if (rateLimited(`pub:${name}:${ip}`, limit.max, limit.windowMs) || await overDistributedLimit(`pub:${name}:${ip}`, limit.max, limit.windowMs)) {
      res.setHeader('Retry-After', String(Math.ceil(limit.windowMs / 1000)));
      return sendError(res, 429, 'resource-exhausted', 'Too many requests. Please wait a moment.');
    }
  }

  // A partner phone that was logged out (Admin, its vendor, or a newer sign-in) may do nothing more. registerDevice
  // answers for itself, so the app can say why. A failed look-up never locks anyone out.
  const signedInAt = (decoded as { auth_time?: number } | undefined)?.auth_time;
  if (decoded?.phone_number && typeof signedInAt === 'number' && name !== 'registerDevice' && await sessionEnded(decoded.uid, signedInAt).catch(() => false)) {
    return sendError(res, 401, 'unauthenticated', 'You were signed out of this phone. Please sign in again.', { reason: 'device-signed-out' });
  }

  const body = req.body;
  if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body))) {
    return sendError(res, 400, 'invalid-argument', 'Body must be a JSON object.');
  }
  const data = (body as { data?: unknown } | undefined)?.data;

  try {
    const result = await fn.run({
      data,
      auth: decoded ? { uid: decoded.uid, token: decoded as unknown as Record<string, unknown> } : undefined,
      rawRequest: req,
      acceptsStreaming: false,
    });

    if (name === 'chatWithBot') {
      const diagnostic = (result ?? {}) as { provider?: string; model?: string; reason?: string; language?: string };
      console.info('[api/chat] success', { requestId, durationMs: Date.now() - startedAt, provider: diagnostic.provider, model: diagnostic.model, reason: diagnostic.reason, language: diagnostic.language });
    }

    // Firestore triggers do not exist off Firebase: settle derived money state right away.
    // (Best effort: the callable already succeeded, and the cron sweep repeats this.)
    try {
      if (RECONCILES_BOOKING.has(name)) for (const id of collectIds(data, result)) await reconcileBooking(id);
      if (RECONCILES_PAYOUT.has(name)) for (const id of collectIds(data)) await reconcilePayout(id);
    } catch (err) {
      console.warn(`[api] reconcile after ${name} failed`, err);
    }

    // Customer Leads notes the server's own fare or booking. Time limited and silent: it never changes this answer.
    await runLeadHook(name, { data, uid: decoded?.uid, rawRequest: req }, result);

    sendJson(res, 200, { data: result ?? null });
    // The answer is out: if the server's clock has stopped (no periodic run for 10 minutes), this call restarts it.
    kickHeartbeat(startedAt);
  } catch (err) {
    kickHeartbeat(startedAt);
    if (name === 'quoteBooking') await runLeadHook(name, { data, uid: decoded?.uid, rawRequest: req }, null, true);
    if (err instanceof HttpsError) {
      if (name === 'chatWithBot') console.warn('[api/chat] callable error', { requestId, durationMs: Date.now() - startedAt, code: err.code, message: err.message });
      sendError(res, statusOf(err.code), err.code, err.message, err.details);
      return;
    }
    // Never leak internals; the stack goes to the server log only.
    console.error(`[api] ${name} failed`, { requestId, durationMs: Date.now() - startedAt, error: err });
    sendError(res, 500, 'internal', 'The server could not complete the request.');
  }
}
