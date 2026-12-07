// Customer Leads on this website: which booking steps are reported to the server and when the "Need help booking?" card
// may show. The pure rules live here (tested in leadTracker.test.ts); components/LeadAssist.tsx does the sending.
//
// Only booking steps are reported: a short place name, the trip type, the vehicle chosen and the step reached. No
// password, OTP, payment detail, message text, keystroke, mouse movement or device fingerprint is ever read. The fare,
// the booking and the payment state come from the server, never from here. The identical file is used by the three sites;
// only LEAD_BRAND differs.
export const LEAD_BRAND: 'nesam' | 'people_taxi' | 'onewaycarrentals' = 'onewaycarrentals';
export const LEAD_BRAND_NAME = 'One Way Car Rentals';

export interface AssistConfig {
  callback: boolean;
  afterInactivity: boolean;
  errorThreshold: number;
  delaySeconds: number;
  maxPrompts: number;
  cooldownMinutes: number;
  messageEn: string;
  messageTa: string;
}

export interface LeadClientConfig {
  enabled: boolean;
  trackGuest: boolean;
  trackSignedIn: boolean;
  sessionMinutes: number;
  assistance: AssistConfig | null;
  consentVersion: number;
}

export type Stage = 'plan' | 'choose' | 'review' | 'local' | 'other';

/** Where the visitor is. Pages that are not part of booking report nothing and show no card. */
export function stageOfPath(pathname: string): Stage {
  if (pathname === '/' || pathname === '/book') return 'plan';
  if (pathname.startsWith('/book/ride')) return 'choose';
  if (pathname.startsWith('/book/confirm')) return 'review';
  if (pathname.startsWith('/local-rentals')) return 'local';
  return 'other';
}

export interface Snap {
  stage: Stage;
  tripType: string;
  pickup: string;
  drop: string;
  scheduled: string;
  categoryId: string;
  loginOpen: boolean;
  quoteStarted: boolean;
  quoteError: boolean;
  signedIn: boolean;
}

/** The steps a change of state means. The first look at a page reports only the visit: what was restored is not new activity. */
export function eventsBetween(prev: Snap | null, next: Snap): string[] {
  if (next.stage === 'other') return [];
  if (!prev || prev.stage === 'other') return prev ? [] : ['visit'];
  const out: string[] = [];
  if (next.tripType !== prev.tripType) out.push('trip_selected');
  if (next.pickup && next.pickup !== prev.pickup) out.push('pickup_set');
  if (next.drop && next.drop !== prev.drop) out.push('drop_set');
  if (next.scheduled && next.scheduled !== prev.scheduled) out.push('schedule_set');
  if (next.loginOpen && !prev.loginOpen) out.push('login_started');
  if (next.quoteStarted && !prev.quoteStarted) out.push('fare_search');
  if (next.quoteError && !prev.quoteError) out.push('validation_error');
  if (next.stage === 'choose' && prev.stage === 'choose' && next.categoryId && next.categoryId !== prev.categoryId) out.push('vehicle_selected');
  if (next.stage === 'review' && prev.stage !== 'review') out.push('review_opened');
  if (next.signedIn && !prev.signedIn) out.push('ping');
  return out;
}

export interface Prompts { count: number; lastAt: number }

/** Whether the help card may appear now. It never appears over a dialog, on a page outside booking, or before a trip was started. */
export function assistDue(i: { assist: AssistConfig | null; started: boolean; idleSeconds: number; errors: number; prompts: Prompts; now: number; blocked: boolean }): boolean {
  const a = i.assist;
  if (!a || i.blocked || !i.started) return false;
  if (i.prompts.count >= a.maxPrompts) return false;
  if (i.prompts.count > 0 && i.now - i.prompts.lastAt < a.cooldownMinutes * 60000) return false;
  return (a.afterInactivity && i.idleSeconds >= a.delaySeconds) || i.errors >= a.errorThreshold;
}

export const CONSENT_TEXT = {
  en: 'I agree that {brand} may call or WhatsApp me about this booking request.',
  ta: 'இந்த booking கோரிக்கை பற்றி {brand} என்னை அழைக்கவோ WhatsApp செய்யவோ ஒப்புக்கொள்கிறேன்.',
} as const;
export const consentLine = (lang: 'en' | 'ta') => CONSENT_TEXT[lang].replace('{brand}', LEAD_BRAND_NAME);

/** A Whole-number-safe Indian mobile: the 10 digits, or null. */
export function mobileOf(raw: string): string | null {
  if (/[^\d\s+()\-.]/.test(raw)) return null;
  const m = /^(?:0091|091|91|0)?([6-9]\d{9})$/.exec(raw.replace(/\D/g, ''));
  return m ? m[1]! : null;
}

export const eventId = (type: string) => `${type}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`.slice(0, 64);

// ── Small browser memory (this tab only) ────────────────────────────────────

const SESSION_KEY = `${LEAD_BRAND}.lead.session`;
const CONFIG_KEY = `${LEAD_BRAND}.lead.config`;
const PROMPT_KEY = `${LEAD_BRAND}.lead.prompts`;
const CONFIG_FRESH_MS = 5 * 60000;

const store = (): Storage | null => { try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; } };
const readJson = <T,>(key: string): T | null => { try { const raw = store()?.getItem(key); return raw ? (JSON.parse(raw) as T) : null; } catch { return null; } };
const writeJson = (key: string, v: unknown) => { try { store()?.setItem(key, JSON.stringify(v)); } catch { /* private mode: kept in memory only */ } };

export const readSession = () => readJson<{ id: string; key: string }>(SESSION_KEY);
export const saveSession = (s: { id: string; key: string }) => writeJson(SESSION_KEY, s);
export const dropSession = () => { try { store()?.removeItem(SESSION_KEY); store()?.removeItem(PROMPT_KEY); } catch { /* ignore */ } };
export const readPrompts = (): Prompts => readJson<Prompts>(PROMPT_KEY) ?? { count: 0, lastAt: 0 };
export const savePrompts = (p: Prompts) => writeJson(PROMPT_KEY, p);
export function readConfig(now = Date.now()): LeadClientConfig | null {
  const c = readJson<{ at: number; config: LeadClientConfig }>(CONFIG_KEY);
  return c && now - c.at < CONFIG_FRESH_MS ? c.config : null;
}
export const saveConfig = (config: LeadClientConfig, now = Date.now()) => writeJson(CONFIG_KEY, { at: now, config });
