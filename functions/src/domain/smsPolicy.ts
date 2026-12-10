// SEC-02 / COM-01 / COM-02 (Phase 0): what may be sent as an SMS. Pure rules, used by functions/src/smsGuard.ts.
//
// TRAI (TCCCPR 2018 and the DLT directions) requires every commercial SMS to carry a registered header and to match a
// content template approved on the DLT platform, under the sender's Principal Entity, through a bound telemarketer chain.
// Promotional messages go only to numbers that have not opted out, and only between 10 am and 9 pm. These rules hold the
// server to that once the office switches DLT enforcement on (comm_config/sms.dltEnforced). Until then the existing
// behaviour is kept: DLT registration is not yet active, and cutting off the existing messages without a tested
// replacement would stop OTPs and booking messages.

export const SMS_PURPOSES = [
  'otp', 'booking_received', 'booking_approved', 'vendor_assigned', 'driver_assigned', 'trip_completed', 'booking_cancelled',
  'refund_update', 'payment_received', 'partner_link_code', 'notice', 'marketing',
] as const;
export type SmsPurpose = (typeof SMS_PURPOSES)[number];

/** DLT content categories. Service-implicit messages follow a customer's own transaction; promotional ones need consent. */
export type DltCategory = 'transactional' | 'service_implicit' | 'service_explicit' | 'promotional';
export const PURPOSE_CATEGORY: Record<SmsPurpose, DltCategory> = {
  otp: 'transactional', partner_link_code: 'transactional',
  booking_received: 'service_implicit', booking_approved: 'service_implicit', vendor_assigned: 'service_implicit', driver_assigned: 'service_implicit',
  trip_completed: 'service_implicit', booking_cancelled: 'service_implicit', refund_update: 'service_implicit', payment_received: 'service_implicit',
  notice: 'service_explicit', marketing: 'promotional',
};

export interface SmsConfig {
  dltEnforced: boolean;
  principalEntityId: string;
  /** Registered sender IDs (headers), 6 characters; the -S/-T/-P/-G suffix is added by the operator. */
  headers: string[];
  telemarketer: string;
  chainBound: boolean;
  /** Messages per number per hour and per day, and all SMS per day (India date). */
  perNumberHour: number;
  perNumberDay: number;
  dailyCap: number;
  /** For the spend view only (rupees per SMS part). */
  costPerSms: number;
}

export const DEFAULT_SMS_CONFIG: SmsConfig = {
  dltEnforced: false, principalEntityId: '', headers: [], telemarketer: '', chainBound: false,
  perNumberHour: 10, perNumberDay: 30, dailyCap: 1000, costPerSms: 0.25,
};

const int = (v: unknown, min: number, max: number, dflt: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : dflt);
export function smsConfigOf(d: Record<string, unknown> | undefined): SmsConfig {
  const x = d ?? {};
  return {
    dltEnforced: x.dltEnforced === true,
    principalEntityId: typeof x.principalEntityId === 'string' ? x.principalEntityId.trim() : '',
    headers: Array.isArray(x.headers) ? x.headers.filter((h): h is string => typeof h === 'string' && /^[A-Z0-9]{6}$/.test(h)).slice(0, 10) : [],
    telemarketer: typeof x.telemarketer === 'string' ? x.telemarketer.trim().slice(0, 80) : '',
    chainBound: x.chainBound === true,
    perNumberHour: int(x.perNumberHour, 1, 100, DEFAULT_SMS_CONFIG.perNumberHour),
    perNumberDay: int(x.perNumberDay, 1, 500, DEFAULT_SMS_CONFIG.perNumberDay),
    dailyCap: int(x.dailyCap, 1, 1_000_000, DEFAULT_SMS_CONFIG.dailyCap),
    costPerSms: typeof x.costPerSms === 'number' && x.costPerSms >= 0 && x.costPerSms <= 10 ? x.costPerSms : DEFAULT_SMS_CONFIG.costPerSms,
  };
}

/** The approved DLT template for one purpose (comm_templates/{purpose}). */
export interface SmsTemplate {
  purpose: SmsPurpose;
  dltTemplateId: string;
  /** The SMS provider's own id for it (MSG91 flow id). */
  providerTemplateId: string;
  header: string;
  /** The approved text, with {#var#} where a value goes, for the office to compare with the DLT portal. */
  body: string;
  /** The names of the values, in order (one per {#var#}). */
  variables: string[];
  approved: boolean;
}

export function templateOf(purpose: SmsPurpose, d: Record<string, unknown> | undefined): SmsTemplate | null {
  if (!d) return null;
  const vars = Array.isArray(d.variables) ? d.variables.filter((v): v is string => typeof v === 'string' && /^[a-zA-Z][a-zA-Z0-9_]{0,29}$/.test(v)) : [];
  return {
    purpose, dltTemplateId: typeof d.dltTemplateId === 'string' ? d.dltTemplateId.trim() : '', providerTemplateId: typeof d.providerTemplateId === 'string' ? d.providerTemplateId.trim() : '',
    header: typeof d.header === 'string' ? d.header.trim() : '', body: typeof d.body === 'string' ? d.body : '', variables: vars, approved: d.approved === true,
  };
}

/** TRAI: each variable part of a template carries at most 30 characters. */
export const DLT_VARIABLE_MAX = 30;
/** Promotional SMS only between 10:00 and 21:00 (India). */
export const PROMO_WINDOW = { fromHour: 10, toHour: 21 };

export type Verdict = { ok: true; templateId?: string; variables?: Record<string, string> } | { ok: false; status: 'not_configured' | 'failed'; reason: string };

/**
 * The DLT part of the decision (consent and limits are checked by the guard, which needs the database). `values`: what the
 * caller can fill in for the template's variables.
 */
export function dltVerdict(purpose: SmsPurpose, cfg: SmsConfig, t: SmsTemplate | null, values: Record<string, string>, nowMs: number): Verdict {
  const category = PURPOSE_CATEGORY[purpose];
  if (category === 'promotional') {
    if (!cfg.dltEnforced) return { ok: false, status: 'not_configured', reason: 'Promotional SMS is sent only with DLT switched on and an approved promotional template.' };
    const hour = new Date(nowMs + 5.5 * 3600_000).getUTCHours();
    if (hour < PROMO_WINDOW.fromHour || hour >= PROMO_WINDOW.toHour) return { ok: false, status: 'failed', reason: 'Promotional SMS may be sent only between 10 am and 9 pm.' };
  }
  if (!cfg.dltEnforced) return { ok: true };
  if (!cfg.principalEntityId || !cfg.headers.length || !cfg.chainBound) return { ok: false, status: 'not_configured', reason: 'DLT is switched on but the Principal Entity ID, a header or the telemarketer chain is missing.' };
  if (!t || !t.approved || !t.dltTemplateId || !t.providerTemplateId) return { ok: false, status: 'not_configured', reason: `No approved DLT template for "${purpose}".` };
  if (t.header && !cfg.headers.includes(t.header)) return { ok: false, status: 'not_configured', reason: `The template for "${purpose}" uses header ${t.header}, which is not registered here.` };
  const variables: Record<string, string> = {};
  for (const name of t.variables) {
    const v = (values[name] ?? '').trim();
    if (!v) return { ok: false, status: 'failed', reason: `The "${purpose}" template needs a value for ${name}.` };
    if (v.length > DLT_VARIABLE_MAX) return { ok: false, status: 'failed', reason: `${name} is longer than ${DLT_VARIABLE_MAX} characters, which DLT refuses.` };
    variables[name] = v;
  }
  return { ok: true, templateId: t.providerTemplateId, variables };
}

/** Fixed-window counters for one number: what to store, and whether this message is over a limit. Pure, for the tests. */
export function countSms(prev: { hourStart?: number; hourCount?: number; dayKey?: string; dayCount?: number } | undefined, nowMs: number, cfg: Pick<SmsConfig, 'perNumberHour' | 'perNumberDay'>) {
  const hourStart = Math.floor(nowMs / 3600_000) * 3600_000;
  const dayKey = new Date(nowMs + 5.5 * 3600_000).toISOString().slice(0, 10);
  const hourCount = (prev?.hourStart === hourStart ? prev.hourCount ?? 0 : 0) + 1;
  const dayCount = (prev?.dayKey === dayKey ? prev.dayCount ?? 0 : 0) + 1;
  const over = hourCount > cfg.perNumberHour ? 'hour' : dayCount > cfg.perNumberDay ? 'day' : null;
  return { next: { hourStart, hourCount, dayKey, dayCount }, over };
}
