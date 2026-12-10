// The server's own clock on Vercel. The API has no Firestore triggers and no cron schedule, so without this the periodic jobs
// (jobs.ts: auto-cancel, alerts, incentives, scheduled notices, partner notices, customer numbers ...) ran only while someone
// had the admin panel open. Now they run every 10 minutes whether or not anyone is signed in:
//   • a delayed Vercel Queues message ("heartbeat", on the priority-dispatch queue) wakes the server every 10 minutes, day
//     and night, and each run sends the next one;
//   • any API call that finds the last run more than 10 minutes old starts one after its answer has gone out, so a lost
//     message never stops the clock for long (and the first call after a deploy starts it).
// system/heartbeat holds a lease: two server instances never run the jobs at the same time, and a run cut off mid-way
// (a function may run one minute) resumes with the job it was on.
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { send as queueSend } from '@vercel/queue';
import { db } from './admin';
import { runPeriodicJobs } from './jobs';
import { notify } from './notify';

export const HEARTBEAT_DOC = 'system/heartbeat';
export const HEARTBEAT_KIND = 'heartbeat';
export const HEARTBEAT_EVERY_MS = 10 * 60_000;
/** A run that has not finished in this time is taken as dead (a function lives at most one minute). */
export const HEARTBEAT_LEASE_MS = 2 * 60_000;
/** A message may arrive a little early: up to this much early still counts as due. */
const EARLY_OK_MS = 30_000;
/** The queue the priority dispatch already uses (vercel.json); the message is told apart by its `kind`. */
const QUEUE_TOPIC = 'priority-dispatch';

export interface HeartbeatState {
  lastStartedMs: number; lastFinishedMs: number; leaseUntilMs: number; nextStep: number;
  /** When each job last ran (jobs.ts JOB_CADENCE_MS). */
  jobRuns: Record<string, number>;
  /** Runs in a row each job has failed. */
  failStreak: Record<string, number>;
}

/** A gap this long between two runs means the clock stopped: the office is told (Phase 0 monitoring). */
export const HEARTBEAT_GAP_ALERT_MS = 30 * 60_000;
/** A job failing this many runs in a row is reported to the office once a day. */
export const FAIL_STREAK_ALERT = 3;
/** /api/health calls the clock stale after this long without a finished run. */
export const HEARTBEAT_STALE_MS = 30 * 60_000;

const numbers = (v: unknown): Record<string, number> => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v as Record<string, unknown> : {})
  .filter(([, n]) => typeof n === 'number' && Number.isFinite(n)).map(([k, n]) => [k, n as number]));

const ms = (v: unknown): number => (v instanceof Timestamp ? v.toMillis() : typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function heartbeatStateOf(d: Record<string, unknown> | undefined): HeartbeatState {
  const step = Number(d?.nextStep);
  return {
    lastStartedMs: ms(d?.lastStartedAt), lastFinishedMs: ms(d?.lastFinishedAt), leaseUntilMs: ms(d?.leaseUntil), nextStep: Number.isInteger(step) && step >= 0 ? step : 0,
    jobRuns: numbers(d?.jobRuns), failStreak: numbers(d?.failStreak),
  };
}

/** Jobs failing again this run, with their new streak; a job that ran cleanly starts again from 0. Pure, for the tests. */
export function nextFailStreak(before: Record<string, number>, report: Record<string, unknown>): Record<string, number> {
  const out: Record<string, number> = { ...before };
  for (const [name, v] of Object.entries(report)) {
    if (name.startsWith('_')) continue;
    out[name] = v && typeof v === 'object' && 'error' in (v as object) ? (before[name] ?? 0) + 1 : 0;
  }
  return Object.fromEntries(Object.entries(out).filter(([, n]) => n > 0));
}

/** What /api/health says about the clock. Pure, for the tests. */
export function heartbeatHealth(s: HeartbeatState, now: number, lastFailed: unknown) {
  const age = s.lastFinishedMs ? now - s.lastFinishedMs : null;
  return {
    lastFinishedAt: s.lastFinishedMs ? new Date(s.lastFinishedMs).toISOString() : null,
    ageMinutes: age === null ? null : Math.round(age / 60_000),
    stale: age === null || age > HEARTBEAT_STALE_MS,
    failing: Array.isArray(lastFailed) ? lastFailed.filter((x) => typeof x === 'string').slice(0, 10) : [],
  };
}

/**
 * The job a run begins with: the one the last run reached. When the last run died on that job (cut off by the time limit,
 * so it never finished), the next one begins after it and that job goes last: one slow job can never keep the others from
 * their turn, and it still gets whatever time is left.
 */
export function resumeAt(s: HeartbeatState): number {
  const died = s.lastStartedMs > 0 && s.lastFinishedMs < s.lastStartedMs;
  return died ? s.nextStep + 1 : s.nextStep;
}

/** Whether a run should start now: nobody holds the lease, and the last run began at least 10 minutes ago. */
export function heartbeatDue(s: HeartbeatState, now: number): boolean {
  return s.leaseUntilMs <= now && now - s.lastStartedMs >= HEARTBEAT_EVERY_MS - EARLY_OK_MS;
}

/** When the next wake-up should come: 10 minutes after the last start, or in 2 minutes when that is already past (a busy lease). */
export function nextWakeMs(s: HeartbeatState, now: number): number {
  const due = s.lastStartedMs + HEARTBEAT_EVERY_MS;
  return due > now + 60_000 ? due : now + 2 * 60_000;
}

/**
 * One queued wake-up per minute of the clock. Every sender works out the time from the same stored start, so copies of the
 * chain fall on the same minute and the queue keeps only one: the clock never multiplies.
 */
export const wakeKey = (atMs: number): string => `hb_${Math.floor(atMs / 60_000)}`;

/** Queues the next wake-up. Off Vercel (Firebase, tests, emulators) there is nothing to queue: false. */
export async function scheduleHeartbeat(atMs: number): Promise<boolean> {
  if (!process.env.VERCEL || process.env.PRIORITY_DISPATCH_QUEUE === 'off' || process.env.HEARTBEAT === 'off') return false;
  const delay = Math.min(3600, Math.max(0, Math.ceil((atMs - Date.now()) / 1000)));
  try {
    await queueSend(QUEUE_TOPIC, { kind: HEARTBEAT_KIND, at: atMs }, { delaySeconds: delay, idempotencyKey: wakeKey(atMs), retentionSeconds: delay + 3600 });
    return true;
  } catch (err) {
    console.warn('[heartbeat] next wake-up not queued; the next API call starts the run instead', String((err as Error)?.message ?? err).slice(0, 200));
    return false;
  }
}

/** Takes the lease when a run is due. null: not due, or another instance is running. */
async function claim(now: number, source: string): Promise<HeartbeatState | null> {
  const ref = db.doc(HEARTBEAT_DOC);
  return db.runTransaction(async (tx) => {
    const s = heartbeatStateOf((await tx.get(ref)).data());
    if (!heartbeatDue(s, now)) return null;
    tx.set(ref, { lastStartedAt: Timestamp.fromMillis(now), leaseUntil: Timestamp.fromMillis(now + HEARTBEAT_LEASE_MS), lastSource: source }, { merge: true });
    return s;
  });
}

export interface HeartbeatResult { ran: boolean; report?: Record<string, unknown> }

/**
 * Runs the periodic jobs once if they are due, then queues the next wake-up. `budgetMs`: how long new jobs may still be
 * started (the rest wait for the next run, which begins with them). Never throws.
 */
export async function runHeartbeat(source: 'queue' | 'call', budgetMs: number): Promise<HeartbeatResult> {
  const ref = db.doc(HEARTBEAT_DOC);
  const now = Date.now();
  let state: HeartbeatState | null;
  try {
    state = await claim(now, source);
  } catch (err) {
    console.warn('[heartbeat] could not read the clock', String((err as Error)?.message ?? err).slice(0, 200));
    // The database did not answer: a queued wake-up tries again in two minutes instead of letting the chain end here.
    if (source === 'queue') await scheduleHeartbeat(Date.now() + 2 * 60_000);
    return { ran: false };
  }
  if (!state) {
    // Not due (another run is recent or still going): a queued wake-up only makes sure the chain goes on.
    if (source === 'queue') {
      const s = heartbeatStateOf((await ref.get().catch(() => null))?.data());
      await scheduleHeartbeat(nextWakeMs(s, Date.now()));
    }
    return { ran: false };
  }
  // The next wake-up first, so a run cut off by the time limit still leaves the clock going.
  await scheduleHeartbeat(now + HEARTBEAT_EVERY_MS);
  // The clock had stopped (no run for 30 minutes or more): the office hears it once, with how long.
  if (state.lastStartedMs && now - state.lastStartedMs >= HEARTBEAT_GAP_ALERT_MS) {
    const minutes = Math.round((now - state.lastStartedMs) / 60_000);
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'general', severity: 'warning', sound: 'general', push: true,
      title: 'Server jobs were paused', message: `The automatic jobs (auto-cancel, dispatch, alerts) did not run for ${minutes} minutes. They are running again now. If this repeats, check the API on Vercel.`,
      dedupeKey: `hb_gap_${Math.floor(state.lastStartedMs / 60_000)}`,
    }).catch(() => null);
  }
  let report: Record<string, unknown> = {};
  try {
    report = await runPeriodicJobs({
      budgetMs, startAt: resumeAt(state), reconcileBudgetMs: 15_000, lastRun: state.jobRuns, nowMs: now,
      onNext: (next) => ref.set({ nextStep: next }, { merge: true }),
    });
  } catch (err) {
    console.error('[heartbeat] jobs failed', err);
  }
  const failed = Object.entries(report).filter(([k, v]) => !k.startsWith('_') && v && typeof v === 'object' && 'error' in (v as object)).map(([k]) => k);
  const streak = nextFailStreak(state.failStreak, report);
  for (const name of failed) {
    if ((streak[name] ?? 0) < FAIL_STREAK_ALERT) continue;
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'general', severity: 'critical', sound: 'general', push: true,
      title: `Server job failing: ${name}`, message: `The automatic job "${name}" has failed ${streak[name]} runs in a row: ${String((report[name] as { error?: unknown }).error ?? '').slice(0, 160)}`,
      dedupeKey: `hb_fail_${name}_${new Date(now + 5.5 * 3600_000).toISOString().slice(0, 10)}`,
    }).catch(() => null);
  }
  const ranAt = report._ranAt && typeof report._ranAt === 'object' ? report._ranAt as Record<string, number> : {};
  // update(), not set(merge): the two maps are replaced whole, so a job that recovered leaves the fail streak.
  await ref.update({
    nextStep: typeof report._next === 'number' ? report._next : 0,
    leaseUntil: Timestamp.fromMillis(0),
    // This server's clock, as for lastStartedAt, so "finished after it started" never depends on two clocks agreeing.
    lastFinishedAt: Timestamp.fromMillis(Math.max(Date.now(), now + 1)),
    lastFinishedOn: FieldValue.serverTimestamp(),
    lastTookMs: Date.now() - now,
    lastFailed: failed,
    lastLeft: typeof report._left === 'number' ? report._left : 0,
    jobRuns: { ...state.jobRuns, ...ranAt },
    failStreak: streak,
  }).catch((err) => console.warn('[heartbeat] could not record the run', err));
  if (failed.length) console.warn('[heartbeat] jobs with errors', failed);
  return { ran: true, report };
}

/**
 * The queued wake-up (api/queues/priority-dispatch.js). One that arrives before its time throws, so the queue hands it back
 * a few seconds later (as the priority dispatch's own messages do); otherwise the jobs run if due.
 */
export async function handleHeartbeatMessage(message: unknown): Promise<void> {
  const at = Number((message as { at?: unknown } | null)?.at) || 0;
  if (at && at - Date.now() > EARLY_OK_MS) throw new Error('heartbeat not due yet');
  // The queue's function also lives one minute: new jobs start for 35 s, leaving room for the one still running.
  await runHeartbeat('queue', 35_000);
}

const REQUEST_CONTEXT = Symbol.for('@vercel/request-context');
type RequestContext = { waitUntil?: (work: Promise<unknown>) => void };

/** Keeps the Vercel function alive until `work` settles, after the answer has been sent (what @vercel/functions waitUntil does). */
function keepAlive(work: Promise<unknown>): void {
  const holder = (globalThis as unknown as Record<symbol, { get?: () => RequestContext | undefined } | undefined>)[REQUEST_CONTEXT];
  try { holder?.get?.()?.waitUntil?.(work); } catch { /* best effort: the work still runs on the warm instance */ }
}

/** Each warm instance looks at the clock at most this often, however many calls it serves. */
const LOOK_EVERY_MS = 60_000;
let lastLook = 0;

/** An API function may run for a minute (vercel.json maxDuration 60): a run started after an answer keeps this much spare. */
const CALL_LIMIT_MS = 55_000;
const CALL_SPARE_MS = 20_000;

/** How long a run after an answer may keep starting jobs; under 5 s it is not worth starting (the next call or wake-up will). */
export function callBudgetMs(callStartedMs: number, now: number): number {
  return Math.min(35_000, CALL_LIMIT_MS - CALL_SPARE_MS - (now - callStartedMs));
}

/**
 * After an API answer: start the jobs if the clock has stopped (no run for 10 minutes). Cheap: one read a minute per
 * instance. `callStartedMs`: when this function invocation began, so the run fits in what is left of its minute.
 */
export function kickHeartbeat(callStartedMs = Date.now()): void {
  if (!process.env.VERCEL || process.env.HEARTBEAT === 'off') return;
  const now = Date.now();
  if (now - lastLook < LOOK_EVERY_MS) return;
  const budget = callBudgetMs(callStartedMs, now);
  if (budget < 5_000) return;
  lastLook = now;
  keepAlive(runHeartbeat('call', budget).catch((err) => console.warn('[heartbeat] run after a call failed', err)));
}
