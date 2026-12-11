// The server's own clock on Vercel (src/heartbeat.ts) and the jobs that stand in for Firestore triggers there: partner
// notices, customer numbers, vendor applications. Real code over the in-memory database (test/support/memoryDb.js): range
// filters and indexes are not simulated, so the windows are checked in the pure helpers.
// Run: npm run build && node --test test/heartbeat.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const H = require('../lib/heartbeat');
const { jobOrder, runPeriodicJobs } = require('../lib/jobs');
const { numberNewCustomers } = require('../lib/customerCodes');
const { nextSweepMark } = require('../lib/domain/sweepMark');
const N = require('../lib/notificationTriggers');
const { notifyNewVendorApplications } = require('../lib/vendorOnboarding');

const MIN = 60_000;
const quiet = (t) => { t.mock.method(console, 'warn', () => {}); t.mock.method(console, 'error', () => {}); t.mock.method(console, 'log', () => {}); };
const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
const ago = (ms) => Timestamp.fromMillis(Date.now() - ms);

test('a run is due 10 minutes after the last one began, never while another holds the lease', () => {
  const now = 1_000_000_000_000;
  const s = (startedAgo, leaseIn = -1) => ({ lastStartedMs: now - startedAgo, leaseUntilMs: now + leaseIn, nextStep: 0 });
  assert.equal(H.heartbeatDue(H.heartbeatStateOf(undefined), now), true, 'never run: due');
  assert.equal(H.heartbeatDue(s(5 * MIN), now), false);
  assert.equal(H.heartbeatDue(s(9.6 * MIN), now), true, 'a wake-up up to 30 s early counts');
  assert.equal(H.heartbeatDue(s(9.4 * MIN), now), false);
  assert.equal(H.heartbeatDue(s(30 * MIN, 60_000), now), false, 'another instance is running');
  assert.equal(H.heartbeatDue(s(30 * MIN, -1), now), true, 'an expired lease (a run that died) does not block');
});

test('the stored clock is read safely', () => {
  assert.deepEqual(H.heartbeatStateOf({ lastStartedAt: Timestamp.fromMillis(5), lastFinishedAt: Timestamp.fromMillis(7), leaseUntil: Timestamp.fromMillis(9), nextStep: 4 }), { lastStartedMs: 5, lastFinishedMs: 7, leaseUntilMs: 9, nextStep: 4, jobRuns: {}, failStreak: {} });
  assert.deepEqual(H.heartbeatStateOf({ nextStep: -2, lastStartedAt: 'x' }), { lastStartedMs: 0, lastFinishedMs: 0, leaseUntilMs: 0, nextStep: 0, jobRuns: {}, failStreak: {} });
});

test('the next wake-up: 10 minutes after the last start; soon when that has passed', () => {
  const now = 1_000_000_000_000;
  assert.equal(H.nextWakeMs({ lastStartedMs: now - 3 * MIN, leaseUntilMs: 0, nextStep: 0 }, now), now + 7 * MIN);
  assert.equal(H.nextWakeMs({ lastStartedMs: now - 20 * MIN, leaseUntilMs: now + MIN, nextStep: 0 }, now), now + 2 * MIN);
});

test('a run that died on a job lets the others go first next time; that job goes last', () => {
  const st = (started, finished, nextStep) => ({ lastStartedMs: started, lastFinishedMs: finished, leaseUntilMs: 0, nextStep });
  assert.equal(H.resumeAt(st(0, 0, 0)), 0, 'never run');
  assert.equal(H.resumeAt(st(100, 150, 4)), 4, 'finished (or stopped for time): resume where it said');
  assert.equal(H.resumeAt(st(200, 150, 4)), 5, 'died on job 4: begin with 5, job 4 last');
  assert.deepEqual(jobOrder(6, H.resumeAt(st(200, 150, 5))), [0, 1, 2, 3, 4, 5]);
});

test('a run after an API answer fits in what is left of the function minute', () => {
  const t0 = 1_000_000;
  assert.equal(H.callBudgetMs(t0, t0 + 500), 34_500);
  assert.equal(H.callBudgetMs(t0, t0 + 1), 34_999);
  assert.ok(H.callBudgetMs(t0, t0 + 31_000) < 5_000, 'a slow call leaves too little: nothing starts');
});

test('a run that died on a job: the next run begins after it and still reaches it last', async (t) => {
  const db = install(t, { 'system/heartbeat': { lastStartedAt: ago(11 * MIN), lastFinishedAt: ago(30 * MIN), leaseUntil: ago(9 * MIN), nextStep: 3 } });
  quiet(t);
  const r = await H.runHeartbeat('queue', 60_000);
  assert.equal(r.ran, true);
  const keys = Object.keys(r.report).filter((k) => !k.startsWith('_'));
  assert.equal(keys[0], 'startAlerts', 'began with job 4');
  assert.equal(keys[keys.length - 1], 'autoCancel', 'job 3 (where it died) ran last');
  assert.equal(db.get('system/heartbeat').nextStep, 0);
});

test('copies of the wake-up for the same minute share one queue key, so the clock never multiplies', () => {
  const at = 1_000_000_020_000;
  assert.equal(H.wakeKey(at), H.wakeKey(at + 30_000));
  assert.notEqual(H.wakeKey(at), H.wakeKey(at + MIN));
  assert.match(H.wakeKey(at), /^hb_\d+$/);
});

test('jobs go round once from where the last run stopped', () => {
  assert.deepEqual(jobOrder(5), [0, 1, 2, 3, 4]);
  assert.deepEqual(jobOrder(5, 3), [3, 4, 0, 1, 2]);
  assert.deepEqual(jobOrder(5, 7), [2, 3, 4, 0, 1]);
  assert.deepEqual(jobOrder(0, 3), []);
});

test('a run out of time stops before the next job and says where to begin next time', async (t) => {
  install(t, {});
  quiet(t);
  const begun = [];
  const report = await runPeriodicJobs({ budgetMs: 1, startAt: 6, onNext: async (n) => { begun.push(n); await new Promise((r) => setTimeout(r, 5)); } });
  assert.deepEqual(begun, [6], 'only the first job started');
  assert.equal(report._next, 7);
  assert.ok(report._left > 0);
  assert.ok('partnerNotices' in report, JSON.stringify(Object.keys(report)));
});

test('every job runs when there is no time limit (Firebase scheduler, cron)', async (t) => {
  install(t, {});
  quiet(t);
  const report = await runPeriodicJobs();
  for (const k of ['reconcile', 'autoCancel', 'partnerNotices', 'vendorApplications', 'customerNumbers', 'scheduledNotices', 'dutyPayments', 'weeklyIncentive', 'leads']) assert.ok(k in report, k);
  assert.equal(report._next, undefined);
});

test('the clock runs the jobs once, then not again for 10 minutes, and keeps the job to resume with', async (t) => {
  const db = install(t, {});
  quiet(t);
  const first = await H.runHeartbeat('call', 60_000);
  assert.equal(first.ran, true);
  const hb = db.get('system/heartbeat');
  assert.equal(hb.lastSource, 'call');
  assert.equal(hb.leaseUntil.toMillis(), 0, 'lease given back');
  assert.equal(hb.nextStep, 0, 'a full run starts from the first job next time');
  assert.ok(hb.lastFinishedAt);
  assert.equal((await H.runHeartbeat('call', 60_000)).ran, false, 'a second call inside 10 minutes does nothing');
  assert.equal((await H.runHeartbeat('queue', 60_000)).ran, false);
});

test('a run cut short resumes with the job it had reached', async (t) => {
  const db = install(t, { 'system/heartbeat': { lastStartedAt: ago(11 * MIN), leaseUntil: Timestamp.fromMillis(0), nextStep: 9 } });
  quiet(t);
  // The clock moves 2 ms at every look, so the 1 ms budget is spent after the first job however fast the in-memory
  // database answers (this test was timing-dependent: it failed 3 runs in 4 on the 11 Dec 2026 code as well).
  let clock = Date.now();
  t.mock.method(Date, 'now', () => (clock += 2));
  const r = await H.runHeartbeat('queue', 1);
  assert.equal(r.ran, true);
  assert.ok(typeof r.report._next === 'number');
  assert.equal(db.get('system/heartbeat').nextStep, r.report._next);
});

test('another instance holding the lease: nothing runs', async (t) => {
  install(t, { 'system/heartbeat': { lastStartedAt: ago(30 * MIN), leaseUntil: Timestamp.fromMillis(Date.now() + MIN) } });
  quiet(t);
  assert.equal((await H.runHeartbeat('call', 60_000)).ran, false);
});

test('a queued wake-up that comes early is handed back to the queue', async (t) => {
  install(t, {});
  quiet(t);
  await assert.rejects(H.handleHeartbeatMessage({ kind: 'heartbeat', at: Date.now() + 5 * MIN }), /not due yet/);
});

test('off Vercel nothing is queued and API calls start nothing', async () => {
  assert.equal(process.env.VERCEL, undefined);
  assert.equal(await H.scheduleHeartbeat(Date.now() + MIN), false);
  assert.doesNotThrow(() => H.kickHeartbeat());
});

// ── Partner notices (admin approve / reject / suspend) ─────────────────────────────────────────────────────────────

const notice = (extra = {}) => ({ audience: 'driver', recipientId: 'd1', title: 'Account approved', message: 'Welcome', category: 'approvals', severity: 'success', sentBy: 'admin1', createdAt: ago(MIN), ...extra });
const staff = {
  'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
  'admins/admin2': { role: 'admin', status: 'active', staffRole: 'office_manager', name: 'Desk' },
};

test('the panel asks the server to deliver its notice: it reaches the driver once', async (t) => {
  const db = install(t, { ...staff, 'partner_notice_requests/r1': notice({ sentBy: 'admin2' }) });
  quiet(t);
  assert.deepEqual(await N.sendPartnerNotice.run(request('admin2', { requestId: 'r1' })), { status: 'Delivered' });
  assert.equal(db.get('partner_notice_requests/r1').status, 'Delivered');
  const inbox = db.list('driver_notifications');
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].recipientId, 'd1');
  assert.equal(inbox[0].title, 'Account approved');
  assert.deepEqual(await N.sendPartnerNotice.run(request('admin2', { requestId: 'r1' })), { status: 'done' }, 'asking again sends nothing more');
  assert.equal(db.list('driver_notifications').length, 1);
});

test('only the staff member who wrote a notice (or the Master) may send it', async (t) => {
  install(t, { ...staff, 'partner_notice_requests/r1': notice({ sentBy: 'admin1' }) });
  quiet(t);
  await assert.rejects(N.sendPartnerNotice.run(request('admin2', { requestId: 'r1' })), /Only the staff member/);
  await assert.rejects(N.sendPartnerNotice.run(request('stranger', { requestId: 'r1' })), /Only active admins/);
  await assert.rejects(N.sendPartnerNotice.run(request('admin1', { requestId: 'bad/id' })), /Missing notice/);
  await assert.rejects(N.sendPartnerNotice.run(request('admin1', { requestId: 'nope' })), /not found/);
});

test('the 10-minute job delivers what the panel did not, and only once', async (t) => {
  const db = install(t, {
    'partner_notice_requests/r1': notice(),
    'partner_notice_requests/r2': notice({ recipientId: 'd2', status: 'Delivered' }),
    'partner_notice_requests/r3': notice({ audience: 'vendor', recipientId: 'v1' }),
    'partner_notice_requests/r4': notice({ audience: 'rider' }),
  });
  quiet(t);
  assert.deepEqual(await N.deliverPendingPartnerNotices(), { checked: 4, delivered: 2 });
  assert.deepEqual(db.list('driver_notifications').map((n) => n.recipientId), ['d1']);
  assert.deepEqual(db.list('vendor_notifications').map((n) => n.recipientId), ['v1']);
  assert.equal(db.get('partner_notice_requests/r4').status, 'Skipped', 'not a valid notice');
  assert.deepEqual(await N.deliverPendingPartnerNotices(), { checked: 4, delivered: 0 });
  assert.equal(N.PARTNER_NOTICE_CATCH_UP_MS, 24 * 3600_000, 'older notices are not sent late');
});

// ── Customer numbers ──────────────────────────────────────────────────────────────────────────────────────────────

test('the numbering mark: a full page moves on, a short page stays a minute back, never loops', () => {
  assert.equal(nextSweepMark(0, [], 3), 0);
  assert.equal(nextSweepMark(0, [10 * MIN, 20 * MIN], 3), 19 * MIN, 'end reached: a minute of overlap');
  assert.equal(nextSweepMark(30 * MIN, [30 * MIN], 3), 30 * MIN, 'never before the start');
  assert.equal(nextSweepMark(0, [1, 2, 3], 3), 3, 'full page: on to its last record');
  assert.equal(nextSweepMark(5, [5, 5, 5], 3), 6, 'a full page of one time: one millisecond on');
});

test('customers who signed up on a website get the next numbers, oldest first; numbered ones keep theirs', async (t) => {
  const db = install(t, {
    'counters/customers': { last: 100004 },
    'customers/old': { name: 'A', createdAt: ago(60 * MIN), customerCode: 'NSM-100002' },
    'customers/web2': { name: 'C', createdAt: ago(5 * MIN) },
    'customers/web1': { name: 'B', createdAt: ago(30 * MIN) },
  });
  quiet(t);
  const r = await numberNewCustomers();
  assert.deepEqual(r, { checked: 3, numbered: 2 });
  assert.equal(db.get('customers/old').customerCode, 'NSM-100002');
  assert.equal(db.get('counters/customers').last, 100006);
  assert.deepEqual(new Set([db.get('customers/web1').customerCode, db.get('customers/web2').customerCode]), new Set(['NSM-100005', 'NSM-100006']));
  assert.ok(db.get('system/customer_numbers').createdFrom, 'where the next run starts is kept');
  assert.deepEqual(await numberNewCustomers(), { checked: 3, numbered: 0 }, 'nothing twice');
});

// ── Vendor applications ───────────────────────────────────────────────────────────────────────────────────────────

test('a submitted vendor application reaches the office once; old or unsubmitted ones do not', async (t) => {
  const db = install(t, {
    'vendors/v1': { status: 'PENDING_APPROVAL', phone: '+919876543210', submittedAt: ago(5 * MIN) },
    'vendors/v2': { status: 'PENDING_APPROVAL', phone: '+919876543211', submittedAt: ago(5 * 24 * 60 * MIN) },
    'vendors/v3': { status: 'PENDING_APPROVAL', phone: '+919876543212' },
    'vendors/v4': { status: 'Approved', submittedAt: ago(MIN) },
  });
  quiet(t);
  assert.deepEqual(await notifyNewVendorApplications(), { checked: 1, notified: 1 });
  const told = db.list('admin_notifications').filter((n) => n.title === 'Vendor application submitted');
  assert.equal(told.length, 1);
  assert.match(told[0].message, /9876543210/);
  assert.deepEqual(await notifyNewVendorApplications(), { checked: 1, notified: 0 }, 'announced once per submission');
});

// ── Phase 0 (11 Dec 2026): cadence, monitoring ─────────────────────────────

test('slow jobs run hourly on the 10-minute clock; time-critical jobs every run', () => {
  const { jobDue, JOB_CADENCE_MS } = require('../lib/jobs');
  const now = Date.now();
  for (const critical of ['autoCancel', 'priorityDispatch', 'dutyPayments', 'reconcile', 'unassigned', 'scheduledNotices', 'localDuty']) {
    assert.equal(JOB_CADENCE_MS[critical], undefined, `${critical} keeps the 10-minute cadence`);
    assert.equal(jobDue(critical, now - MIN, now), true);
  }
  assert.equal(jobDue('documentExpiry', undefined, now), true, 'never ran: due');
  assert.equal(jobDue('documentExpiry', now - 30 * MIN, now), false);
  assert.equal(jobDue('documentExpiry', now - 59 * MIN, now), true, 'a minute early still counts');
  assert.equal(jobDue('weeklyIncentive', now - 61 * MIN, now), true);
});

test('a job failing runs in a row is counted; a clean run clears it; the health check reads the clock', () => {
  let s = H.nextFailStreak({}, { autoCancel: { error: 'x' }, waves: 3, _ranAt: {} });
  assert.deepEqual(s, { autoCancel: 1 });
  s = H.nextFailStreak(s, { autoCancel: { error: 'x' } });
  s = H.nextFailStreak(s, { autoCancel: { error: 'x' } });
  assert.equal(s.autoCancel, H.FAIL_STREAK_ALERT);
  assert.deepEqual(H.nextFailStreak(s, { autoCancel: 'ok' }), {}, 'recovered');
  assert.deepEqual(H.nextFailStreak(s, { waves: 1 }), s, 'a job that did not run keeps its streak');
  const now = Date.now();
  const state = H.heartbeatStateOf({ lastFinishedAt: Timestamp.fromMillis(now - 12 * MIN), jobRuns: { documentExpiry: now, bad: 'x' }, failStreak: { a: 2 } });
  assert.deepEqual(state.jobRuns, { documentExpiry: now });
  assert.deepEqual(state.failStreak, { a: 2 });
  assert.deepEqual(H.heartbeatHealth(state, now, ['waves']), { lastFinishedAt: new Date(now - 12 * MIN).toISOString(), ageMinutes: 12, stale: false, failing: ['waves'] });
  assert.equal(H.heartbeatHealth(H.heartbeatStateOf({ lastFinishedAt: Timestamp.fromMillis(now - 45 * MIN) }), now, []).stale, true);
  assert.equal(H.heartbeatHealth(H.heartbeatStateOf(undefined), now, null).stale, true, 'never ran: stale');
});
