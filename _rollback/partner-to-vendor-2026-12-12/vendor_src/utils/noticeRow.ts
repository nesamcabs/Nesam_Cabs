// What one line of the Notifications list says. Trip notices and "Local duty closed" arrive as one sentence from the server
// (functions/src/marketplace.ts, priorityDispatch.ts, localShifts.ts); they are laid out as route, a short detail and an
// amount. Anything that does not match exactly is shown as sent (the row can be opened out to read all of it).
import { formatDate, formatTime12 } from './time';

export interface NoticeRow {
  title: string;
  /** Set for a trip notice: the row shows the route in place of the title. */
  route?: { from: string; to: string };
  detail: string;
  /** Shown on the right; empty when the notice carries no single amount. */
  amount: string;
}

const SHORT: Record<string, string> = { 'New trip available': '', 'Trip assigned to your fleet': 'Assigned', 'Priority duty for you': 'Priority' };
const PICKUP =/^(\d{1,2} [A-Za-z]{3,5} \d{4}), (\d{1,2}:\d{2} [AP]M)$/i;
const PAYOUT = /^payout (₹[\d,]+(?:\.\d+)?)(?:\.|$)/;
const CLOSED = /^Local duty in .+? closed: (\d+ orders?) · ([\d.,]+ km) · fare (₹[\d,.]*\d) · cash with driver (₹[\d,.]*\d)\.?$/;

export function noticeRow(n: { title: string; message: string; createdAtMs: number }): NoticeRow {
  const closed = CLOSED.exec(n.message);
  if (closed) {
    const [, orders, km, fare, cash] = closed;
    return { title: n.title, detail: `${orders} · ${km} · cash ${cash}`, amount: fare };
  }

  // "Madurai → Salem · 01 Dec 2026, 02:55 PM · Sedan · payout ₹3,331.56"
  const parts = n.message.split(' · ');
  const payout = PAYOUT.exec(parts[parts.length - 1] ?? '');
  const [from, ...rest] = (parts[0] ?? '').split(' → ');
  if (payout && parts.length >= 3 && rest.length) {
    let pickup = '';
    const others: string[] = [];
    for (const part of parts.slice(1, -1)) {
      const at = PICKUP.exec(part);
      if (!at) { others.push(part); continue; }
      // The day is left out only when the pickup is on the day the list already files this notice under.
      const sameDay = n.createdAtMs > 0 && at[1] === formatDate(n.createdAtMs);
      pickup = `Pickup ${sameDay ? at[2] : `${at[1].slice(0, -5)}, ${at[2]}`}`;
    }
    // Short words for the usual titles, so the pickup time still fits on the line.
    const kind = SHORT[n.title] ?? n.title;
    const detail = [kind, ...others, pickup].filter(Boolean).join(' · ');
    return { title: n.title, route: { from, to: rest.join(' → ') }, detail, amount: payout[1] };
  }

  return { title: n.title, detail: n.message, amount: '' };
}

/** The sheets of the list, newest first: "Today", "Yesterday", then the date. The input is already newest first. */
export function byDay<T extends { createdAtMs: number }>(list: T[], nowMs = Date.now()): { day: string; items: T[] }[] {
  const today = formatDate(nowMs);
  const yesterday = formatDate(nowMs - 86_400_000);
  const groups: { day: string; items: T[] }[] = [];
  for (const item of list) {
    const date = item.createdAtMs > 0 ? formatDate(item.createdAtMs) : '';
    const day = !date ? 'Earlier' : date === today ? 'Today' : date === yesterday ? 'Yesterday' : date;
    const last = groups[groups.length - 1];
    if (last?.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}

export const noticeTime = (createdAtMs: number): string => (createdAtMs > 0 ? formatTime12(createdAtMs) : '');
