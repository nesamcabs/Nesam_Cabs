// Customer Leads: the pure rules (no database). Settings with their defaults and limits, how a booking journey is
// staged from its activity, who may be contacted, and how a converted booking is credited. Unit tested in
// test/leads.test.js. Every time is epoch milliseconds from the server clock.

export const LEAD_BRANDS = ['nesam', 'people_taxi', 'onewaycarrentals'] as const;
export type LeadBrand = (typeof LEAD_BRANDS)[number];

/** The websites the system covers (the customer app is not connected yet, so it has no controls). */
export const LEAD_PLATFORMS = ['nesam_web', 'people_taxi_web', 'onewaycarrentals_web'] as const;
export type LeadPlatform = (typeof LEAD_PLATFORMS)[number];
export const platformOfBrand = (b: LeadBrand): LeadPlatform => `${b}_web` as LeadPlatform;

export const TRACKING_KEYS = ['locationSearch', 'fareSearch', 'fareEnquiry', 'vehicleSelection', 'loginCompletion', 'incomplete', 'abandoned', 'callbackRequest', 'paymentAssistance'] as const;
export type TrackingKey = (typeof TRACKING_KEYS)[number];

export const NOTIFY_KEYS = ['callback', 'payment', 'overdue', 'loggedIn', 'fareEnquiry', 'incomplete', 'abandoned'] as const;
export type NotifyKey = (typeof NOTIFY_KEYS)[number];

export const PRIORITY_ORDERS = ['payment_first', 'callback_first', 'abandoned_first'] as const;
export type PriorityOrder = (typeof PRIORITY_ORDERS)[number];

export interface PlatformSettings { leads: boolean; tracking: boolean; assistance: boolean; callback: boolean; messageEn: string; messageTa: string }

export interface LeadSettings {
  master: { enabled: boolean; guestTracking: boolean; signedInTracking: boolean; recovery: boolean; callbacks: boolean; notifications: boolean; reminders: boolean };
  platforms: Record<LeadPlatform, PlatformSettings>;
  tracking: Record<TrackingKey, boolean>;
  timing: { activeMinutes: number; searchingMinutes: number; fareIdleMinutes: number; incompleteMinutes: number; loggedInMinutes: number; abandonedMinutes: number; sessionMinutes: number; cooldownMinutes: number };
  assistance: { show: boolean; callbackButton: boolean; afterInactivity: boolean; errorThreshold: number; delaySeconds: number; maxPrompts: number; promptCooldownMinutes: number; messageEn: string; messageTa: string };
  notify: { events: Record<NotifyKey, boolean>; high: Record<NotifyKey, boolean>; badge: boolean; sound: boolean; cooldownMinutes: number; officeStart: string; officeEnd: string; afterHours: 'hold' | 'silent' };
  followup: { assignment: 'manual' | 'round_robin'; assignees: string[]; priority: PriorityOrder; reminderMinutes: number; maxAttempts: number; attemptCooldownMinutes: number; hoursStart: string; hoursEnd: string; closeAfterDays: number; escalateMinutes: number; recoveryDays: number };
  contact: { callWithoutRequest: boolean; whatsappWithoutRequest: boolean };
}

const platformDefault = (): PlatformSettings => ({ leads: false, tracking: false, assistance: false, callback: false, messageEn: '', messageTa: '' });

export function defaultLeadSettings(): LeadSettings {
  return {
    // Everything that does something is off until the office turns it on.
    master: { enabled: false, guestTracking: false, signedInTracking: false, recovery: false, callbacks: false, notifications: false, reminders: false },
    platforms: { nesam_web: platformDefault(), people_taxi_web: platformDefault(), onewaycarrentals_web: platformDefault() },
    tracking: { locationSearch: true, fareSearch: true, fareEnquiry: true, vehicleSelection: true, loginCompletion: true, incomplete: true, abandoned: true, callbackRequest: true, paymentAssistance: true },
    timing: { activeMinutes: 5, searchingMinutes: 5, fareIdleMinutes: 10, incompleteMinutes: 10, loggedInMinutes: 15, abandonedMinutes: 20, sessionMinutes: 30, cooldownMinutes: 60 },
    assistance: { show: false, callbackButton: false, afterInactivity: true, errorThreshold: 3, delaySeconds: 60, maxPrompts: 1, promptCooldownMinutes: 30, messageEn: 'Need help booking?', messageTa: 'புக்கிங் செய்ய உதவி வேண்டுமா?' },
    notify: {
      events: { callback: true, payment: true, overdue: true, loggedIn: false, fareEnquiry: false, incomplete: false, abandoned: false },
      high: { callback: true, payment: true, overdue: false, loggedIn: false, fareEnquiry: false, incomplete: false, abandoned: false },
      badge: true, sound: false, cooldownMinutes: 15, officeStart: '08:00', officeEnd: '21:00', afterHours: 'hold',
    },
    followup: { assignment: 'manual', assignees: [], priority: 'payment_first', reminderMinutes: 15, maxAttempts: 3, attemptCooldownMinutes: 240, hoursStart: '09:00', hoursEnd: '20:00', closeAfterDays: 7, escalateMinutes: 60, recoveryDays: 7 },
    // The office's decision of 6 Dec: staff may call a signed-in customer who did not ask for a callback. WhatsApp stays off.
    contact: { callWithoutRequest: true, whatsappWithoutRequest: false },
  };
}

/** Every number the office can change, with its smallest and largest value. The admin screen reads these from the server. */
export const NUMBER_LIMITS: Record<string, { min: number; max: number; unit: string }> = {
  'timing.activeMinutes': { min: 2, max: 15, unit: 'minutes' },
  'timing.searchingMinutes': { min: 2, max: 30, unit: 'minutes' },
  'timing.fareIdleMinutes': { min: 5, max: 60, unit: 'minutes' },
  'timing.incompleteMinutes': { min: 5, max: 60, unit: 'minutes' },
  'timing.loggedInMinutes': { min: 5, max: 120, unit: 'minutes' },
  'timing.abandonedMinutes': { min: 10, max: 240, unit: 'minutes' },
  'timing.sessionMinutes': { min: 30, max: 240, unit: 'minutes' },
  'timing.cooldownMinutes': { min: 15, max: 1440, unit: 'minutes' },
  'assistance.errorThreshold': { min: 2, max: 10, unit: 'errors' },
  'assistance.delaySeconds': { min: 20, max: 600, unit: 'seconds' },
  'assistance.maxPrompts': { min: 0, max: 3, unit: 'times' },
  'assistance.promptCooldownMinutes': { min: 10, max: 1440, unit: 'minutes' },
  'notify.cooldownMinutes': { min: 1, max: 240, unit: 'minutes' },
  'followup.reminderMinutes': { min: 5, max: 240, unit: 'minutes' },
  'followup.maxAttempts': { min: 1, max: 6, unit: 'tries' },
  'followup.attemptCooldownMinutes': { min: 30, max: 2880, unit: 'minutes' },
  'followup.closeAfterDays': { min: 1, max: 60, unit: 'days' },
  'followup.escalateMinutes': { min: 15, max: 1440, unit: 'minutes' },
  'followup.recoveryDays': { min: 1, max: 30, unit: 'days' },
};

/** The retention periods agreed for review. Nothing is deleted automatically until the office approves a cleanup job. */
export const RETENTION_PROPOSED = { anonymousDays: 30, incompleteDays: 90, closedDays: 180, followupDays: 365 } as const;

/** Changing any of these needs the Master account. */
export const SENSITIVE_KEYS = ['master.enabled', 'master.guestTracking', 'master.signedInTracking', 'contact.callWithoutRequest', 'contact.whatsappWithoutRequest'] as const;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {});

/** Stored data → complete settings. Anything missing, damaged or out of range reads as its default. */
export function leadSettingsOf(raw: unknown): LeadSettings {
  const d = defaultLeadSettings();
  const r = obj(raw);
  const bools = <T extends object>(into: T, from: unknown) => {
    const f = obj(from);
    for (const [k, v] of Object.entries(into)) if (typeof v === 'boolean' && typeof f[k] === 'boolean') (into as any)[k] = f[k];
  };
  const nums = (group: 'timing' | 'assistance' | 'notify' | 'followup') => {
    const f = obj(r[group]);
    for (const [key, lim] of Object.entries(NUMBER_LIMITS)) {
      const [g, k] = key.split('.');
      if (g === group && Number.isInteger(f[k!]) && f[k!] >= lim.min && f[k!] <= lim.max) (d[group] as any)[k!] = f[k!];
    }
  };
  const str = (v: unknown, max: number, fallback: string) => (typeof v === 'string' ? v.trim().slice(0, max) : fallback);
  bools(d.master, r.master);
  for (const p of LEAD_PLATFORMS) {
    const f = obj(obj(r.platforms)[p]);
    bools(d.platforms[p], f);
    d.platforms[p].messageEn = str(f.messageEn, 120, '');
    d.platforms[p].messageTa = str(f.messageTa, 120, '');
  }
  bools(d.tracking, r.tracking);
  nums('timing'); nums('assistance'); nums('notify'); nums('followup');
  const a = obj(r.assistance);
  bools(d.assistance, a);
  d.assistance.messageEn = str(a.messageEn, 120, '') || d.assistance.messageEn;
  d.assistance.messageTa = str(a.messageTa, 120, '') || d.assistance.messageTa;
  const n = obj(r.notify);
  bools(d.notify, n);
  bools(d.notify.events, n.events);
  bools(d.notify.high, n.high);
  for (const k of ['officeStart', 'officeEnd'] as const) if (HHMM.test(n[k])) d.notify[k] = n[k];
  if (n.afterHours === 'hold' || n.afterHours === 'silent') d.notify.afterHours = n.afterHours;
  const f = obj(r.followup);
  if (f.assignment === 'manual' || f.assignment === 'round_robin') d.followup.assignment = f.assignment;
  if (Array.isArray(f.assignees)) d.followup.assignees = [...new Set(f.assignees.filter((x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(x)))].slice(0, 30) as string[];
  if ((PRIORITY_ORDERS as readonly string[]).includes(f.priority)) d.followup.priority = f.priority;
  for (const k of ['hoursStart', 'hoursEnd'] as const) if (HHMM.test(f[k])) d.followup[k] = f[k];
  bools(d.contact, r.contact);
  return d;
}

/** Every setting as "group.key" → value, for change history and comparisons. */
export function flattenSettings(v: unknown, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(obj(v))) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (x && typeof x === 'object' && !Array.isArray(x)) Object.assign(out, flattenSettings(x, key));
    else out[key] = x;
  }
  return out;
}

export interface SettingChange { key: string; from: unknown; to: unknown }
export function settingChanges(before: LeadSettings, after: LeadSettings): SettingChange[] {
  const a = flattenSettings(before), b = flattenSettings(after);
  return Object.keys(b).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => ({ key: k, from: a[k] ?? null, to: b[k] }));
}

/** Why a submitted settings object cannot be saved; '' when it can. Nothing is silently corrected on save. */
export function settingsProblem(raw: unknown): string {
  const flat = flattenSettings(raw);
  const clean = flattenSettings(leadSettingsOf(raw));
  for (const [k, want] of Object.entries(clean)) {
    if (!(k in flat)) return `Missing setting: ${k}.`;
    if (JSON.stringify(flat[k]) !== JSON.stringify(want)) {
      const lim = NUMBER_LIMITS[k];
      return lim ? `${k}: enter a whole number from ${lim.min} to ${lim.max} ${lim.unit}.` : `${k} has a value that cannot be saved.`;
    }
  }
  const s = leadSettingsOf(raw);
  const t = s.timing;
  if (t.abandonedMinutes < t.incompleteMinutes) return 'Abandoned booking timeout cannot be shorter than the incomplete booking timeout.';
  if (t.sessionMinutes < t.abandonedMinutes) return 'Session expiry cannot be shorter than the abandoned booking timeout.';
  if (s.notify.officeStart >= s.notify.officeEnd) return 'Office hours must end after they start.';
  if (s.followup.hoursStart >= s.followup.hoursEnd) return 'Follow-up hours must end after they start.';
  if (s.followup.assignment === 'round_robin' && !s.followup.assignees.length) return 'Choose at least one staff member for automatic assignment.';
  return '';
}

// ── Activity events ────────────────────────────────────────────────────────

/** What a website may report. Fare amounts, bookings, payments and identities are never taken from the client. */
export const CLIENT_EVENTS = [
  'visit', 'trip_selected', 'location_search', 'pickup_set', 'drop_set', 'schedule_set', 'fare_search', 'login_started',
  'vehicle_selected', 'review_opened', 'validation_error', 'assistance_shown', 'assistance_dismissed', 'continue_booking', 'payment_started', 'payment_failed', 'ping',
] as const;
export type ClientEvent = (typeof CLIENT_EVENTS)[number];

/** Events the office can switch off, by the tracking category that owns them. Events not listed are always kept. */
export const EVENT_CATEGORY: Partial<Record<string, TrackingKey>> = {
  location_search: 'locationSearch', pickup_set: 'locationSearch', drop_set: 'locationSearch',
  fare_search: 'fareSearch', fare_shown: 'fareEnquiry', fare_failed: 'fareEnquiry',
  vehicle_selected: 'vehicleSelection', login_started: 'loginCompletion', login_completed: 'loginCompletion',
  review_opened: 'incomplete', validation_error: 'incomplete',
  payment_started: 'paymentAssistance', payment_failed: 'paymentAssistance',
};

export const FUNNEL = ['visit', 'location', 'fareSearch', 'login', 'fareShown', 'vehicle', 'review', 'booking'] as const;
export type FunnelStep = (typeof FUNNEL)[number];

const EVENT_STEP: Partial<Record<string, FunnelStep>> = {
  visit: 'visit', trip_selected: 'location', location_search: 'location', pickup_set: 'location', drop_set: 'location',
  fare_search: 'fareSearch', login_completed: 'login', fare_shown: 'fareShown', vehicle_selected: 'vehicle', review_opened: 'review', booking_completed: 'booking',
};

export type Reached = Partial<Record<FunnelStep, number>>;

/** The funnel steps newly reached by an event. A later step implies the visit and, for fares, the search. */
export function newSteps(reached: Reached, event: string, at: number): FunnelStep[] {
  const step = EVENT_STEP[event];
  if (!step) return [];
  const implied: FunnelStep[] = step === 'review' ? ['visit', 'vehicle', 'review'] : step === 'fareShown' ? ['visit', 'fareSearch', 'fareShown'] : ['visit', step];
  const added = [...new Set(implied)].filter((s) => !reached[s]);
  for (const s of added) reached[s] = at;
  return added;
}

// ── Stages ─────────────────────────────────────────────────────────────────

export type Stage =
  | 'guest' | 'signed_in' | 'searching' | 'fare_enquiry' | 'logged_in_not_booked' | 'vehicle_selected' | 'review'
  | 'incomplete' | 'abandoned' | 'converted';

export const STAGE_LABEL: Record<Stage, string> = {
  guest: 'Guest Visitor', signed_in: 'Signed In', searching: 'Searching Ride', fare_enquiry: 'Fare Enquiry', logged_in_not_booked: 'Logged In — Not Booked',
  vehicle_selected: 'Vehicle Selected', review: 'Booking Review', incomplete: 'Booking Incomplete', abandoned: 'Abandoned Booking',
  converted: 'Converted',
};

export interface Journey {
  reached: Reached;
  signedIn: boolean;
  lastActivityMs: number;
  /** Set only by the server, when the booking was created. Payment verification is shown separately. */
  bookingId?: string;
}

/** The one booking stage of a journey right now. It is worked out on reading, so it is right even with no scheduled job. */
export function stageOf(j: Journey, now: number, s: LeadSettings): Stage {
  if (j.bookingId || j.reached.booking) return 'converted';
  const idle = (now - j.lastActivityMs) / 60000;
  if (j.reached.review || j.reached.vehicle) {
    if (s.tracking.abandoned && idle >= s.timing.abandonedMinutes) return 'abandoned';
    if (s.tracking.incomplete && idle >= s.timing.incompleteMinutes) return 'incomplete';
    return j.reached.review ? 'review' : 'vehicle_selected';
  }
  if (j.reached.fareShown) return 'fare_enquiry';
  if (j.signedIn && idle >= s.timing.loggedInMinutes) return 'logged_in_not_booked';
  if (j.reached.location || j.reached.fareSearch) return 'searching';
  return j.signedIn ? 'signed_in' : 'guest';
}

export const isActive = (lastActivityMs: number, now: number, s: LeadSettings) => now - lastActivityMs < s.timing.activeMinutes * 60000;
export const isSearchingLong = (j: Journey, now: number, s: LeadSettings) =>
  !j.reached.fareShown && !!j.reached.location && now - j.reached.location >= s.timing.searchingMinutes * 60000 && isActive(j.lastActivityMs, now, s);

/** A booking that was started (vehicle or review) and then left for the abandoned timeout, judged at `now`. */
export const wentQuiet = (reached: Reached, lastActivityMs: number, now: number, s: LeadSettings) =>
  !!(reached.vehicle || reached.review) && !reached.booking && now - lastActivityMs >= s.timing.abandonedMinutes * 60000;

// ── Work status, contact and credit ────────────────────────────────────────

export const WORK_STATUSES = ['New', 'Follow-up Pending', 'Follow-up Scheduled', 'Contacted', 'Interested', 'Not Interested', 'Closed'] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];

export type ContactChannel = 'call' | 'whatsapp';

export interface ContactFacts {
  dnc: boolean;
  hasPhone: boolean;
  /** The customer asked for a callback and ticked the consent box. */
  callbackConsent: boolean;
  signedIn: boolean;
  /** A booking is waiting (for example its payment): contact about it is part of the service. */
  hasBooking: boolean;
  attempts: number;
  lastAttemptMs: number;
}

/** India has no daylight saving: the clock time is UTC + 5:30. */
export function istClock(now: number): string {
  const d = new Date(now + 330 * 60000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
export const withinHours = (now: number, start: string, end: string) => { const t = istClock(now); return t >= start && t < end; };

/** Why staff may not contact this customer now; '' when they may. */
export function contactProblem(f: ContactFacts, channel: ContactChannel, now: number, s: LeadSettings): string {
  if (f.dnc) return 'This customer is marked Do Not Contact.';
  if (!f.hasPhone) return 'There is no mobile number for this visitor.';
  if (!f.callbackConsent && !f.hasBooking) {
    if (!f.signedIn) return 'This visitor did not ask to be contacted.';
    if (channel === 'call' && !s.contact.callWithoutRequest) return 'Calling a customer who did not ask for a callback is switched off.';
    if (channel === 'whatsapp' && !s.contact.whatsappWithoutRequest) return 'WhatsApp to a customer who did not ask for a callback is switched off.';
  }
  if (!withinHours(now, s.followup.hoursStart, s.followup.hoursEnd)) return `Contact customers between ${s.followup.hoursStart} and ${s.followup.hoursEnd}.`;
  if (f.attempts >= s.followup.maxAttempts) return `This lead already had ${f.attempts} contact attempts, the most allowed.`;
  const wait = f.lastAttemptMs + s.followup.attemptCooldownMinutes * 60000 - now;
  if (wait > 0) return `Wait ${Math.ceil(wait / 60000)} more minutes before the next attempt.`;
  return '';
}

/**
 * Who brought back a converted booking: 'staff' when the lead had been abandoned (or had asked for a callback) and staff
 * contacted it inside the recovery window; 'self' when it had been abandoned and came back alone; '' otherwise.
 */
export function recoveryOf(l: { abandonedMs?: number; contactedMs?: number; callbackMs?: number }, convertedMs: number, s: LeadSettings): 'staff' | 'self' | '' {
  const window = s.followup.recoveryDays * 86400000;
  const inWindow = (at?: number) => !!at && at <= convertedMs && convertedMs - at <= window;
  if (inWindow(l.contactedMs) && (inWindow(l.abandonedMs) || inWindow(l.callbackMs))) return 'staff';
  return inWindow(l.abandonedMs) ? 'self' : '';
}

/** "+91 98765 •••••", the same masked form as the Customers page. */
export function maskPhoneNumber(v: unknown): string {
  const d = typeof v === 'string' ? v.replace(/\D/g, '') : '';
  return d.length >= 10 ? `+91 ${d.slice(-10, -5)} •••••` : '';
}

/** Names as the customer sees them in the consent line. */
export const LEAD_BRAND_NAME: Record<LeadBrand, string> = { nesam: 'NESAM Cabs', people_taxi: 'People Taxi', onewaycarrentals: 'One Way Car Rentals' };
export const CONSENT_VERSION = 1;
export const CONSENT_TEXT = {
  en: 'I agree that {brand} may call or WhatsApp me about this booking request.',
  ta: 'இந்த booking கோரிக்கை பற்றி {brand} என்னை அழைக்கவோ WhatsApp செய்யவோ ஒப்புக்கொள்கிறேன்.',
} as const;
