// Customer Leads' time-based work: stage alerts, follow-up reminders, automatic assignment and closing quiet leads.
// It runs from its own timer (GET /api/cron/leads) and, so that it still works without one, when the office opens the
// Customer Leads page (at most once every two minutes). It does nothing else: the booking cron jobs are separate.
// It reads only the leads whose next check is due, never deletes anything and never messages a customer.
import { db } from './admin';
import { LeadSettings, NotifyKey, isActive, stageOf, wentQuiet } from './domain/leads';
import { KEYS, LEADS, LeadDoc, activity, alertBody, keyId, last10, loadLeadSettings, nextCheck, raiseLeadAlert } from './leadStore';

const SWEEP_STATE = 'lead_config/sweep';
const NOTIFY_STATE = 'lead_config/notify';
const BATCH = 200;

export interface SweepReport { checked: number; alerts: number; assigned: number; closed: number }

const priorityRank = (l: LeadDoc, s: LeadSettings): number => {
  const first = s.followup.priority === 'callback_first' ? !!l.assistance : s.followup.priority === 'abandoned_first' ? !!l.abandonedMs : !!l.bookingId;
  return first ? 0 : l.assistance ? 1 : l.abandonedMs ? 2 : 3;
};

async function nextAssignee(s: LeadSettings): Promise<{ uid: string; name: string } | null> {
  const list = s.followup.assignees;
  if (!list.length) return null;
  const ref = db.doc(NOTIFY_STATE);
  const index = await db.runTransaction(async (tx) => {
    const n = Number((await tx.get(ref)).data()?.turn) || 0;
    tx.set(ref, { turn: n + 1 }, { merge: true });
    return n;
  });
  // Skip anyone who is no longer an active staff member.
  for (let i = 0; i < list.length; i++) {
    const uid = list[(index + i) % list.length]!;
    const a = (await db.doc(`admins/${uid}`).get()).data();
    if (a && a.status === 'active' && (a.accountStatus ?? 'Active') === 'Active') return { uid, name: String(a.name ?? 'Staff').slice(0, 120) };
  }
  return null;
}

async function sweepLead(id: string, l: LeadDoc, s: LeadSettings, now: number, report: SweepReport): Promise<void> {
  const patch: Partial<LeadDoc> = {};
  const notified = { ...(l.notified ?? {}) };
  const log: string[] = [];
  let retry = false;

  if (s.master.recovery && wentQuiet(l.reached, l.lastActivityMs, now, s) && (!l.abandonedMs || l.abandonedMs < l.lastActivityMs)) {
    patch.abandonedMs = l.lastActivityMs + s.timing.abandonedMinutes * 60000;
    if (l.workStatus === 'New') patch.workStatus = 'Follow-up Pending';
    log.push('Booking left unfinished');
  }

  const stage = stageOf({ reached: l.reached, signedIn: !!l.customerId, lastActivityMs: l.lastActivityMs }, now, s);
  const idleMin = (now - l.lastActivityMs) / 60000;
  const due: NotifyKey[] = [];
  if (l.assistance && l.callbackMs && !notified.callback) due.push('callback');
  if (stage === 'logged_in_not_booked') due.push('loggedIn');
  if (stage === 'fare_enquiry' && idleMin >= s.timing.fareIdleMinutes) due.push('fareEnquiry');
  if (stage === 'incomplete') due.push('incomplete');
  if (stage === 'abandoned') due.push('abandoned');
  for (const ev of due) {
    // One alert per lead per quiet spell.
    if (ev !== 'callback' && (notified[ev] ?? 0) >= l.lastActivityMs) continue;
    if (await raiseLeadAlert(ev, id, alertBody(l, now), s, now, { bucket: String(ev === 'callback' ? l.callbackMs : l.lastActivityMs) })) {
      notified[ev] = now;
      report.alerts++;
    } else retry = true;
  }

  if (s.master.reminders && l.nextFollowUpMs && l.nextFollowUpMs < now && !isActive(l.lastActivityMs, now, s)) {
    const gap = s.followup.reminderMinutes * 60000;
    if (now - (notified.overdue ?? 0) >= gap) {
      if (await raiseLeadAlert('overdue', id, alertBody(l, now), s, now, { bucket: String(Math.floor(now / gap)) })) { notified.overdue = now; report.alerts++; } else retry = true;
    }
    if (now - l.nextFollowUpMs >= s.followup.escalateMinutes * 60000 && (notified.escalated ?? 0) < l.nextFollowUpMs) {
      if (await raiseLeadAlert('overdue', id, `Still not followed up · ${alertBody(l, now)}`, s, now, { bucket: `escalated_${l.nextFollowUpMs}`, critical: true })) notified.escalated = now;
    }
  }

  const needsWork = l.assistance || !!(patch.abandonedMs ?? l.abandonedMs);
  if (s.followup.assignment === 'round_robin' && s.master.recovery && needsWork && !l.assigneeId) {
    const who = await nextAssignee(s);
    if (who) {
      patch.assigneeId = who.uid;
      patch.assigneeName = who.name;
      log.push(`Assigned to ${who.name} automatically`);
      report.assigned++;
    }
  }

  const closeAt = l.lastActivityMs + s.followup.closeAfterDays * 86400000;
  const waiting = l.nextFollowUpMs && l.nextFollowUpMs > now;
  const close = now >= closeAt && !waiting;
  if (close) {
    Object.assign(patch, { open: false, workStatus: 'Closed', closedReason: `No activity for ${s.followup.closeAfterDays} days`, closedMs: now, nextFollowUpMs: null });
    log.push('Closed after no activity');
    report.closed++;
  }

  const merged = { ...l, ...patch } as LeadDoc;
  const check = nextCheck(merged, now, s);
  patch.nextCheckMs = check && retry ? Math.min(check, now + 5 * 60000) : check;
  patch.notified = notified;

  await db.runTransaction(async (tx) => {
    const ref = db.doc(`${LEADS}/${id}`);
    const current = (await tx.get(ref)).data() as LeadDoc | undefined;
    // The customer or staff acted meanwhile: leave it for the next pass.
    if (!current || !current.open || current.lastActivityMs !== l.lastActivityMs || current.version !== l.version) return;
    tx.update(ref, patch as Record<string, unknown>);
    for (const text of log) activity(tx, id, { type: 'system', text, atMs: now });
    if (close) {
      const owner = current.customerId ? keyId('customer', current.brand, current.customerId) : keyId('phone', current.brand, last10(current.callbackPhone));
      tx.set(db.doc(`${KEYS}/${owner}`), { closedMs: now }, { merge: true });
    }
  });
}

/** Bookings still waiting for their online payment: told to the office once each, never to the customer. */
async function sweepPayments(s: LeadSettings, now: number, report: SweepReport): Promise<void> {
  if (!s.tracking.paymentAssistance || !s.master.notifications || !s.notify.events.payment) return;
  const rows = await db.collection('bookings').where('awaitingOnlinePayment', '==', true).limit(50).get();
  for (const d of rows.docs) {
    const b = d.data();
    const created = b.createdAt?.toMillis?.() ?? now;
    if (b.status === 'Cancelled' || b.status === 'Rejected' || now - created < s.timing.incompleteMinutes * 60000) continue;
    const body = `${b.bookingId ?? d.id} · ${String(b.customer ?? 'Customer').slice(0, 60)} · check the payment before asking to pay again`;
    if (await raiseLeadAlert('payment', d.id, body, s, now)) report.alerts++;
  }
}

export async function runLeadSweep(now = Date.now()): Promise<SweepReport> {
  const report: SweepReport = { checked: 0, alerts: 0, assigned: 0, closed: 0 };
  const { settings: s } = await loadLeadSettings(true);
  if (!s.master.enabled) return report;
  const due = await db.collection(LEADS).where('nextCheckMs', '<=', now).limit(BATCH).get();
  const rows = due.docs.map((d) => ({ id: d.id, l: d.data() as LeadDoc })).filter((x) => x.l.open)
    .sort((a, b) => priorityRank(a.l, s) - priorityRank(b.l, s));
  for (const { id, l } of rows) {
    report.checked++;
    await sweepLead(id, l, s, now, report).catch((err) => console.warn('[leads] sweep failed', id, String((err as Error)?.message ?? err).slice(0, 200)));
  }
  await sweepPayments(s, now, report).catch((err) => console.warn('[leads] payment check failed', err));
  return report;
}

/** The sweep as the admin page asks for it: skipped when one ran in the last two minutes. */
export async function sweepIfStale(now = Date.now()): Promise<void> {
  const ref = db.doc(SWEEP_STATE);
  const mine = await db.runTransaction(async (tx) => {
    const last = Number((await tx.get(ref)).data()?.atMs) || 0;
    if (now - last < 120000) return false;
    tx.set(ref, { atMs: now });
    return true;
  });
  if (mine) await runLeadSweep(now).catch((err) => console.warn('[leads] sweep failed', err));
}
