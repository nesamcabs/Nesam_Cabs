// The pickup date and time rules of the Nesam Cabs booking page (user/web/src/lib/schedule.ts and core/utils/bookingRules.ts),
// for the agent booking form: the default pickup is today, 30 minutes from now, rounded up to 5 minutes; a pickup must be at
// least 30 minutes ahead and at most 30 days ahead. Keep these numbers in step with the booking server's settings.
export const SCHEDULE_MIN_LEAD_MIN = 30;
export const SCHEDULE_MAX_DAYS = 30;

const pad = (n: number) => String(n).padStart(2, '0');

/** yyyy-mm-dd in the phone's zone. */
export const toDateInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export interface Clock { hour: string; minute: string; half: 'AM' | 'PM' }

/** The 12-hour clock parts of a moment, as the time field shows them. */
export function clockOf(d: Date): Clock {
  const h = d.getHours();
  return { hour: String(h % 12 === 0 ? 12 : h % 12), minute: pad(d.getMinutes()), half: h >= 12 ? 'PM' : 'AM' };
}

/** 0–23 hour of a 12-hour clock reading. */
export const hour24 = (hour: string, half: 'AM' | 'PM') => (Number(hour) % 12) + (half === 'PM' ? 12 : 0);

/** The moment a date (yyyy-mm-dd) and a clock reading stand for, or null when there is no date. */
export function pickupMoment(date: string, c: Clock): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const out = new Date(y, m - 1, d, hour24(c.hour, c.half), Number(c.minute), 0, 0);
  return Number.isNaN(out.getTime()) ? null : out;
}

/** The earliest pickup a rider can choose: the minimum notice after now, rounded up to the next 5 minutes. */
export const earliestSlot = (now = Date.now(), minLead = SCHEDULE_MIN_LEAD_MIN): Date => new Date(Math.ceil((now + minLead * 60000) / 300000) * 300000);

/** The default pickup: today, 30 minutes from now (past midnight it is the next day's date). */
export function defaultPickup(now = Date.now()): { date: string; clock: Clock } {
  const at = earliestSlot(now);
  return { date: toDateInput(at), clock: clockOf(at) };
}

/** Same check as the booking server and the Nesam Cabs page: empty when the pickup can be booked. */
export function scheduleProblem(at: Date | null, now = Date.now(), minLead = SCHEDULE_MIN_LEAD_MIN): string {
  if (!at) return 'Choose the pickup date and time.';
  const lead = (at.getTime() - now) / 60000;
  if (lead < minLead) return `Choose a pickup at least ${minLead} minutes from now.`;
  if (lead > SCHEDULE_MAX_DAYS * 1440) return `You can book up to ${SCHEDULE_MAX_DAYS} days ahead.`;
  return '';
}

/** Whether a time on a day can still be booked (a minute of spare, so it is still valid when the booking is sent). */
export function slotOpen(date: string, h24: number, minute: number, now = Date.now()): boolean {
  const at = pickupMoment(date, clockOf(new Date(2000, 0, 1, h24, minute)));
  return !!at && at.getTime() >= now + (SCHEDULE_MIN_LEAD_MIN + 1) * 60000 && at.getTime() <= now + SCHEDULE_MAX_DAYS * 86400000;
}

/**
 * The quick day button beside the pickup date. "Tomorrow" moves the date to tomorrow; once the date is tomorrow it offers
 * "Today" instead, but only while a pickup can still be booked today.
 */
export function quickDaySwitch(date: string, now = Date.now()): { label: 'Today' | 'Tomorrow'; to: string } | null {
  const base = new Date(now);
  const today = toDateInput(base);
  const tomorrow = toDateInput(new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1));
  if (date !== tomorrow) return { label: 'Tomorrow', to: tomorrow };
  return toDateInput(earliestSlot(now)) === today ? { label: 'Today', to: today } : null;
}

/** The time to keep when the day is switched: the same time when it can still be booked on that day, otherwise the earliest slot. */
export function clockForDay(day: string, c: Clock, now = Date.now()): Clock {
  const at = pickupMoment(day, c);
  if (at && !scheduleProblem(at, now)) return c;
  const first = earliestSlot(now);
  return toDateInput(first) === day ? clockOf(first) : c;
}

/** "Today", "Tomorrow" or the weekday, so the chosen day is clear at a glance. */
export function dayHint(date: string, now = Date.now()): string {
  const d = pickupMoment(date, { hour: '12', minute: '00', half: 'AM' });
  if (!d) return '';
  const t = new Date(now);
  t.setHours(0, 0, 0, 0);
  const diff = Math.round((d.getTime() - t.getTime()) / 86400000);
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()]!;
}
