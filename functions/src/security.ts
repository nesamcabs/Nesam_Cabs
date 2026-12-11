// Security events and device integrity.
//
// Anything the app itself reports (developer options on, root detected…) comes
// from a device the user controls, so it is logged as a signal but never
// trusted as proof. The check that matters is the Google Play Integrity
// verdict, decoded and judged here on the server: the token is bound to a
// one-time nonce issued to that user, so it cannot be replayed from another
// device or session.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { randomBytes } from 'crypto';
import { GoogleAuth } from 'google-auth-library';
import { db } from './admin';
import { notify } from './notify';
import { IntegrityVerdictInput, evaluateIntegrity } from './domain/verification';
import { text } from './shared';

export type SecuritySeverity = 'low' | 'medium' | 'high';

export interface SecurityEventInput {
  type: string;
  severity: SecuritySeverity;
  userId: string;
  role: string;
  bookingId?: string;
  platform?: string;
  source: 'client' | 'server';
  details?: Record<string, unknown>;
  ip?: string;
}

/** Details are small, flat and capped: a security log must not become a data dump. */
function cleanDetails(d: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(d ?? {}).slice(0, 20)) {
    if (typeof v === 'string') out[k] = v.slice(0, 200);
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (Array.isArray(v)) out[k] = v.slice(0, 10).map((x) => String(x).slice(0, 80));
  }
  return out;
}

export async function logSecurityEvent(e: SecurityEventInput): Promise<void> {
  await db.collection('security_events').add({
    type: e.type, severity: e.severity, userId: e.userId, role: e.role, bookingId: e.bookingId ?? '', platform: e.platform ?? '',
    source: e.source, details: cleanDetails(e.details), ip: e.ip ?? '', resolved: false, at: FieldValue.serverTimestamp(),
  });
  if (e.severity === 'high') {
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'general', severity: 'critical', sound: 'general', title: 'Security alert',
      message: `${e.type.replace(/_/g, ' ')} (${e.role} ${e.userId.slice(0, 6)}…)${e.bookingId ? ` on a trip` : ''}`,
      bookingId: e.bookingId, cta: { label: 'View security events', page: 'security' },
      dedupeKey: `security_${e.type}_${e.userId}_${new Date().toISOString().slice(0, 13)}`, push: true,
    }).catch(() => null);
  }
}

export const requestIp = (request: { rawRequest?: { headers?: Record<string, unknown>; ip?: string } }): string =>
  String(request.rawRequest?.headers?.['x-forwarded-for'] ?? request.rawRequest?.ip ?? '').split(',')[0].trim().slice(0, 64);

// ── Settings ──────────────────────────────────────────────────────────────

/**
 * How device checks apply to trip actions (DVF-04, 11 Dec 2026). Rolled out in steps so no honest driver is stopped:
 *   off      nothing is checked (the default, as before)
 *   monitor  every check runs and a failure is only logged in security_events (no driver is stopped)
 *   enforce  a failure refuses the trip action (the older switch enforceIntegrity: true means this)
 */
export type IntegrityMode = 'off' | 'monitor' | 'enforce';

export interface SecuritySettings {
  /** Refuse trip actions from an Android device without a fresh passing integrity verdict (mode 'enforce'). */
  enforceIntegrity: boolean;
  integrityMode: IntegrityMode;
  /** Web browsers cannot attest; allow them to run trips while integrity is enforced for Android. */
  allowWebDriverTrips: boolean;
  /** How long a passing verdict stays valid. */
  integrityTtlHours: number;
  /** Firebase App Check on trip actions: 'off' (default), 'monitor' (verify a token when sent, log a bad one), 'enforce'. */
  appCheck: IntegrityMode;
  /**
   * DVF-05 escape hatch for the office: while true, a typed-kilometre trip may still be closed without the end odometer
   * photo and kilometre check (an app older than that screen). Off by default.
   */
  legacyTripClose: boolean;
}

const modeOf = (v: unknown, fallback: IntegrityMode): IntegrityMode => (v === 'off' || v === 'monitor' || v === 'enforce' ? v : fallback);

export function securitySettingsOf(d: Record<string, unknown> | undefined): SecuritySettings {
  const x = d ?? {};
  const integrityMode = x.enforceIntegrity === true ? 'enforce' : modeOf(x.integrityMode, 'off');
  return {
    enforceIntegrity: integrityMode === 'enforce',
    integrityMode,
    allowWebDriverTrips: x.allowWebDriverTrips !== false,
    integrityTtlHours: typeof x.integrityTtlHours === 'number' && x.integrityTtlHours > 0 && x.integrityTtlHours <= 72 ? x.integrityTtlHours : 24,
    appCheck: modeOf(x.appCheck, 'off'),
    legacyTripClose: x.legacyTripClose === true,
  };
}

export async function securitySettings(): Promise<SecuritySettings> {
  return securitySettingsOf((await db.doc('settings/security').get()).data());
}

type RawRequest = { headers?: Record<string, unknown>; ip?: string } | undefined;
const header = (raw: RawRequest, name: string): string => {
  const v = raw?.headers?.[name] ?? raw?.headers?.[name.toLowerCase()];
  return typeof v === 'string' ? v : Array.isArray(v) && typeof v[0] === 'string' ? v[0] : '';
};

/**
 * The platform a trip request really came from. The app states it, but a statement is not proof (DVF-04): a browser
 * always sends an Origin header with these POST calls and the Android app does not. A request that says 'web' with no
 * Origin is not a browser, so it is treated as the Android app (and must pass the device check like one).
 */
export function effectivePlatform(claimed: string, raw: RawRequest): string {
  if (!raw) return claimed;
  const browser = !!(header(raw, 'origin') || header(raw, 'Origin'));
  if (claimed === 'web' && !browser) return 'android';
  return claimed || (browser ? 'web' : 'android');
}

/** One log line per driver and reason an hour from each server instance: monitor mode must not flood the log. */
const monitorSeen = new Map<string, number>();
async function monitorLog(uid: string, type: string, platform: string, raw: RawRequest, details: Record<string, unknown> = {}): Promise<void> {
  const key = `${uid}|${type}`;
  const now = Date.now();
  if ((monitorSeen.get(key) ?? 0) > now - 3600000) return;
  monitorSeen.set(key, now);
  if (monitorSeen.size > 5000) monitorSeen.clear();
  await logSecurityEvent({ type, severity: 'medium', userId: uid, role: 'driver', platform, source: 'server', details: { mode: 'monitor', ...details }, ip: header(raw, 'x-forwarded-for').split(',')[0]?.trim() || raw?.ip || '' }).catch(() => undefined);
}

/** Verifies a Firebase App Check token when the app sends one (header X-Firebase-AppCheck). */
async function appCheckOk(raw: RawRequest): Promise<'ok' | 'missing' | 'bad'> {
  const token = header(raw, 'x-firebase-appcheck') || header(raw, 'X-Firebase-AppCheck');
  if (!token) return 'missing';
  try {
    const { getAppCheck } = await import('firebase-admin/app-check');
    await getAppCheck().verifyToken(token);
    return 'ok';
  } catch {
    return 'bad';
  }
}

/**
 * Throws unless the device may run a sensitive trip action. With the mode 'off' (the default until Play Integrity is
 * configured) nothing is blocked; 'monitor' only logs. `raw` is the HTTP request, used to tell a browser from the app.
 */
export async function assertDeviceTrusted(uid: string, claimedPlatform: string, raw?: RawRequest): Promise<void> {
  const s = await securitySettings();
  if (s.integrityMode === 'off' && s.appCheck === 'off') return;
  const platform = effectivePlatform(claimedPlatform, raw);
  const refuseOrLog = async (type: string, message: string, details: Record<string, unknown>, mode: IntegrityMode) => {
    if (mode === 'enforce') throw new HttpsError('failed-precondition', message, details);
    await monitorLog(uid, type, platform, raw, details);
  };
  if (platform !== claimedPlatform && claimedPlatform) await monitorLog(uid, 'platform_mismatch', platform, raw, { claimed: claimedPlatform });
  if (s.appCheck !== 'off') {
    const check = await appCheckOk(raw);
    if (check !== 'ok') await refuseOrLog(`app_check_${check}`, 'This request did not come from the NESAM app. Update the app from Google Play and try again.', { appCheck: check }, s.appCheck);
  }
  if (s.integrityMode === 'off') return;
  if (platform === 'web') {
    if (s.allowWebDriverTrips) return;
    return refuseOrLog('web_trip_refused', 'Trips must be run from the NESAM driver app on a verified Android device.', { integrity: 'web_not_allowed' }, s.integrityMode);
  }
  const snap = await db.doc(`device_integrity/${uid}`).get();
  const d = snap.data();
  const passed = d?.status === 'passed' && d.expiresAt instanceof Timestamp && d.expiresAt.toMillis() > Date.now();
  if (!passed) {
    await refuseOrLog('integrity_missing', 'This device could not be verified as secure. Update the app from Google Play on an unmodified device, then try again.', { integrity: 'required', last: String(d?.status ?? 'none') }, s.integrityMode);
  }
}

/** Whether `current` is an older version than `minimum` ("1.0.10" is newer than "1.0.9"). Mirrors driver/src/utils/appUpdate.ts. */
export function olderVersion(current: string, minimum: string): boolean {
  const parts = (v: string) => v.trim().split('.').map((x) => Number.parseInt(x, 10) || 0);
  const a = parts(current), b = parts(minimum);
  for (let i = 0; i < 3; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff) return diff < 0;
  }
  return false;
}

/**
 * DVF-05: the forced-update rule (settings/updates.appUpdate.driver, admin Updates → App Update) is also kept by the
 * server for trip actions, so an old or modified app cannot step round it. Only while the office has the rule on. The
 * Android app sends its version; a browser (driver web panel) has none and is let through, as the web always runs the
 * newest build.
 */
export async function assertDriverAppVersion(appVersion: unknown, platform: string): Promise<void> {
  if (platform === 'web') return;
  const rule = ((await db.doc('settings/updates').get()).data()?.appUpdate as Record<string, { on?: unknown; minVersion?: unknown }> | undefined)?.driver;
  const minimum = typeof rule?.minVersion === 'string' ? rule.minVersion.trim() : '';
  if (rule?.on !== true || !/^\d+(\.\d+){0,2}$/.test(minimum)) return;
  const current = typeof appVersion === 'string' ? appVersion.trim() : '';
  if (!current || olderVersion(current, minimum)) {
    throw new HttpsError('failed-precondition', `Update the NESAM Driver app (version ${minimum} or newer) from Google Play to continue this trip. If you cannot update now, call the NESAM office.`, { code: 'app-update-required', minVersion: minimum });
  }
}

// ── Callables ─────────────────────────────────────────────────────────────

const CLIENT_EVENT_TYPES: Record<string, SecuritySeverity> = {
  developer_options_enabled: 'medium',
  usb_debugging_enabled: 'medium',
  root_detected: 'high',
  emulator_detected: 'high',
  app_tampered: 'high',
  debuggable_build: 'high',
  mock_location_detected: 'medium',
  gallery_capture_attempt: 'low',
  screen_capture_detected: 'low',
};

export const reportSecurityEvent = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const type = text(request.data?.type, 40);
  const severity = CLIENT_EVENT_TYPES[type];
  if (!severity) throw new HttpsError('invalid-argument', 'Unknown security event.');
  const role = ['driver', 'vendor', 'customer'].includes(request.data?.role) ? request.data.role : 'driver';
  // Cap per user per hour so a modified client cannot flood the log.
  const recent = await db.collection('security_events').where('userId', '==', uid).where('at', '>', Timestamp.fromMillis(Date.now() - 3600000)).limit(21).get();
  if (recent.size > 20) return { ok: true, throttled: true };
  await logSecurityEvent({
    type, severity, userId: uid, role, bookingId: text(request.data?.bookingId, 128), platform: text(request.data?.platform, 12), source: 'client',
    details: { appVersion: text(request.data?.appVersion, 20), detail: text(request.data?.detail, 120) }, ip: requestIp(request),
  });
  return { ok: true };
});

export const getIntegrityNonce = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const nonce = randomBytes(24).toString('base64url');
  await db.doc(`integrity_nonces/${nonce}`).create({ uid, used: false, createdAt: FieldValue.serverTimestamp(), expiresAt: Timestamp.fromMillis(Date.now() + 5 * 60000) });
  return { nonce };
});

async function decodeToken(packageName: string, token: string): Promise<IntegrityVerdictInput> {
  const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/playintegrity'] });
  const client = await auth.getClient();
  const res = await client.request<any>({
    url: `https://playintegrity.googleapis.com/v1/${encodeURIComponent(packageName)}:decodeIntegrityToken`,
    method: 'POST', data: { integrity_token: token },
  });
  const p = res.data?.tokenPayloadExternal ?? {};
  return {
    appRecognitionVerdict: p.appIntegrity?.appRecognitionVerdict,
    deviceRecognitionVerdict: p.deviceIntegrity?.deviceRecognitionVerdict,
    appLicensingVerdict: p.accountDetails?.appLicensingVerdict,
    packageName: p.requestDetails?.requestPackageName,
    // Classic requests carry a nonce, standard requests (the apps use these) a requestHash; both hold our one-time value.
    nonce: p.requestDetails?.nonce ?? p.requestDetails?.requestHash,
  };
}

export const verifyDeviceIntegrity = onCall({ timeoutSeconds: 30 }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const packageName = (process.env.PLAY_INTEGRITY_PACKAGE_NAME ?? '').trim();
  if (!packageName) return { status: 'not_configured' as const, message: 'Device verification is not configured on the server yet.' };
  const token = typeof request.data?.token === 'string' ? request.data.token : '';
  const nonce = text(request.data?.nonce, 100);
  if (!token || !nonce) throw new HttpsError('invalid-argument', 'Missing verification data.');
  const nonceRef = db.doc(`integrity_nonces/${nonce}`);
  const n = await nonceRef.get();
  // One use, this user only, five minutes.
  if (!n.exists || n.data()!.uid !== uid || n.data()!.used === true || n.data()!.expiresAt.toMillis() < Date.now()) {
    await logSecurityEvent({ type: 'integrity_nonce_invalid', severity: 'medium', userId: uid, role: 'driver', platform: 'android', source: 'server', ip: requestIp(request) });
    throw new HttpsError('failed-precondition', 'The verification expired. Try again.');
  }
  await nonceRef.update({ used: true });
  let verdict: IntegrityVerdictInput;
  try {
    verdict = await decodeToken(packageName, token);
  } catch (err) {
    console.warn('Play Integrity decode failed', err);
    throw new HttpsError('unavailable', 'Device verification is temporarily unavailable. Try again shortly.');
  }
  const result = evaluateIntegrity(verdict, { packageName, nonce });
  const ttl = (await securitySettings()).integrityTtlHours;
  await db.doc(`device_integrity/${uid}`).set({
    status: result.ok ? 'passed' : 'failed', reasons: result.reasons, platform: 'android', packageName, checkedAt: FieldValue.serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + (result.ok ? ttl : 0) * 3600000), appVersion: text(request.data?.appVersion, 20),
  });
  if (!result.ok) {
    await logSecurityEvent({ type: 'integrity_failed', severity: 'high', userId: uid, role: 'driver', platform: 'android', source: 'server', details: { reasons: result.reasons }, ip: requestIp(request) });
  }
  return { status: result.ok ? ('passed' as const) : ('failed' as const), message: result.ok ? 'Device verified.' : 'This device or app could not be verified as secure.' };
});
