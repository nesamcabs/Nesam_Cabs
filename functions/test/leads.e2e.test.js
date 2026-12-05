// Customer Leads end to end against the Firestore emulator (demo project): the real server functions, called as the
// API calls them. Nothing leaves this computer: no payment, SMS, WhatsApp, email or phone call is made.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
process.env.GCLOUD_PROJECT = 'demo-nesam';
const { db } = require('../lib/admin');
const fns = {
  ...require('../lib/leads'),
  ...require('../lib/leadAdmin'),
};
const { runLeadHook } = require('../lib/leadHooks');
const { runLeadSweep } = require('../lib/leadSweep');
const { clearLeadSettingsCache } = require('../lib/leadStore');

let ip = 10;
const req = () => ({ headers: { origin: 'http://localhost:5173', 'x-forwarded-for': `10.0.0.${ip++}` } });
const run = (name, data, uid) => fns[name].run({ data, ...(uid ? { auth: { uid, token: {} } } : {}), rawRequest: req() });
const refused = async (promise, pattern) => assert.rejects(promise, (e) => pattern.test(`${e.code} ${e.message}`));
const all = async (c) => (await db.collection(c).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const leadsFor = async (uid) => (await db.collection('customer_leads').where('customerId', '==', uid).get()).docs.map((d) => ({ id: d.id, ...d.data() }));
const event = (t, id = `${t}_1`) => ({ id, t });
const trip = { tripType: 'One Way', pickup: 'Madurai', drop: 'Trichy', categoryId: 'sedan', categoryName: 'Sedan' };

test.before(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-nesam/databases/(default)/documents`, { method: 'DELETE' });
  const admin = (extra) => ({ role: 'admin', status: 'active', accountStatus: 'Active', ...extra });
  await db.doc('admins/master').set(admin({ name: 'Master', staffRole: 'super_admin' }));
  await db.doc('admins/viewer').set(admin({ name: 'Viewer', staffRole: 'individual', staffAccess: { modules: { 'Customer Leads': ['view'] } } }));
  await db.doc('admins/exec').set(admin({ name: 'Exec', staffRole: 'individual', staffAccess: { modules: { 'Customer Leads': ['view', 'edit', 'send'] }, leads: { revealContact: true, viewActivity: true } } }));
  await db.doc('admins/oldrole').set(admin({ name: 'Old', staffRole: 'ops', permissions: ['operations', 'engagement', 'system'] }));
  await db.doc('customers/c1').set({ name: 'Asha', phone: '+91 98765 43210', status: 'Active' });
  await db.doc('customers/c2').set({ name: 'Bala', phone: '+91 91234 56789', status: 'Active' });
});

const settingsNow = async () => (await run('getLeadSettings', {}, 'master'));
const save = async (change, uid = 'master', reason = 'test change') => {
  const cur = await settingsNow();
  const next = structuredClone(cur.settings);
  change(next);
  return run('saveLeadSettings', { settings: next, expectedVersion: cur.version, reason }, uid);
};

let guest, lead1;

test('switched off: nothing is stored and callbacks are refused', async () => {
  clearLeadSettingsCache();
  assert.deepEqual(await run('recordLeadActivity', { brand: 'nesam', events: [event('visit')] }), { enabled: false });
  assert.equal((await run('getLeadClientConfig', { brand: 'nesam' })).enabled, false);
  await refused(run('requestLeadCallback', { brand: 'nesam', phone: '9000000001', consent: true }), /not available/);
  assert.equal((await all('lead_sessions')).length, 0);
});

test('settings: only the right people, a reason, no stale save, history kept', async () => {
  await refused(run('getLeadSettings', {}, 'oldrole'), /permission-denied/);
  await refused(run('getLeadBoard', {}, 'c1'), /permission-denied/);
  await refused(save((s) => { s.master.enabled = true; }, 'viewer'), /permission-denied/);
  await refused(save((s) => { s.master.enabled = true; }, 'master', 'x'), /reason/);
  const turnOn = (s) => {
    for (const k of Object.keys(s.master)) s.master[k] = true;
    for (const p of Object.values(s.platforms)) Object.assign(p, { leads: true, tracking: true, assistance: true, callback: true });
    s.assistance.show = true;
    s.assistance.callbackButton = true;
    Object.assign(s.followup, { hoursStart: '00:00', hoursEnd: '23:59' });
    Object.assign(s.notify, { officeStart: '00:00', officeEnd: '23:59' });
  };
  assert.equal((await save(turnOn)).version, 1);
  const cur = await settingsNow();
  await refused(run('saveLeadSettings', { settings: cur.settings, expectedVersion: 0, reason: 'stale save' }, 'master'), /someone else/);
  const history = (await run('getLeadSettingsHistory', {}, 'master')).rows;
  assert.equal(history[0].version, 1);
  assert.ok(history[0].changes.some((c) => c.key === 'master.enabled' && c.from === false && c.to === true));
  const cfg = await run('getLeadClientConfig', { brand: 'nesam' });
  assert.equal(cfg.assistance.callback, true);
  assert.equal(JSON.stringify(cfg).includes('assignees'), false);
});

test('guest visit: a session with a secret, no lead, no duplicate events', async () => {
  guest = await run('recordLeadActivity', { brand: 'nesam', events: [event('visit'), event('pickup_set')], trip });
  assert.ok(guest.sessionId && guest.sessionKey);
  const again = await run('recordLeadActivity', { brand: 'nesam', sessionId: guest.sessionId, sessionKey: guest.sessionKey, events: [event('pickup_set')], trip });
  assert.equal(again.sessionId, guest.sessionId);
  const s = (await db.doc(`lead_sessions/${guest.sessionId}`).get()).data();
  assert.equal(s.events.length, 2);
  assert.equal(s.customerId, undefined);
  assert.equal((await all('customer_leads')).length, 0);
  const stolen = await run('recordLeadActivity', { brand: 'nesam', sessionId: guest.sessionId, sessionKey: 'wrong', events: [event('visit', 'v9')] });
  assert.notEqual(stolen.sessionId, guest.sessionId);
});

test('sign in links the visit once; another account gets its own', async () => {
  const mine = { brand: 'nesam', sessionId: guest.sessionId, sessionKey: guest.sessionKey, trip };
  const a = await run('recordLeadActivity', { ...mine, events: [event('fare_search')] }, 'c1');
  assert.equal(a.sessionId, guest.sessionId);
  await run('recordLeadActivity', { ...mine, events: [event('fare_search'), event('ping')] }, 'c1');
  const rows = await leadsFor('c1');
  assert.equal(rows.length, 1);
  lead1 = rows[0].id;
  assert.ok(rows[0].reached.login && rows[0].reached.location && rows[0].reached.fareSearch);
  const other = await run('recordLeadActivity', { ...mine, events: [event('visit', 'v2')] }, 'c2');
  assert.notEqual(other.sessionId, guest.sessionId);
  const loggedOut = await run('recordLeadActivity', { ...mine, events: [event('visit', 'v3')] });
  assert.notEqual(loggedOut.sessionId, guest.sessionId);
});

test('the fare on a lead is the server quote, never what a site sends', async () => {
  await run('recordLeadActivity', { brand: 'nesam', sessionId: guest.sessionId, sessionKey: guest.sessionKey, events: [event('ping', 'p2')], trip: { ...trip, fare: 1 } }, 'c1');
  assert.equal((await leadsFor('c1'))[0].fare, undefined);
  await runLeadHook('quoteBooking', { data: { brand: 'nesam' }, uid: 'c1', rawRequest: req() }, { quotes: [{ ok: true, categoryId: 'sedan', fare: { total: 2450 } }, { ok: true, categoryId: 'suv', fare: { total: 3300 } }] });
  const board = await run('getLeadBoard', { view: 'overview' }, 'viewer');
  const row = board.rows.find((r) => r.id === lead1);
  assert.equal(row.fare, 2450);
  assert.equal(row.stage, 'fare_enquiry');
  assert.equal(row.phoneMasked, '+91 98765 •••••');
  assert.equal(JSON.stringify(board).includes('43210'), false, 'no full number leaves in a list');
  assert.equal(board.metrics.fareEnquiries >= 1, true);
});

test('rights: view only cannot change or contact; contact is checked, counted and logged', async () => {
  await refused(run('updateLead', { leadId: lead1, action: 'note', note: 'hello' }, 'viewer'), /permission-denied/);
  await refused(run('contactLead', { leadId: lead1, channel: 'call' }, 'viewer'), /permission-denied/);
  await refused(run('getLeadBoard', { view: 'live' }, 'viewer'), /permission-denied/);
  await refused(run('exportLeadReport', {}, 'exec'), /permission-denied/);
  await refused(run('updateLead', { leadId: lead1, action: 'assign', staffUid: 'exec' }, 'exec'), /permission-denied/);
  await refused(run('contactLead', { leadId: lead1, channel: 'whatsapp' }, 'exec'), /switched off/);
  assert.deepEqual(await run('contactLead', { leadId: lead1, channel: 'call' }, 'exec'), { phone: '+919876543210' });
  await refused(run('contactLead', { leadId: lead1, channel: 'call' }, 'exec'), /Wait/);
  assert.equal((await all('customer_number_views')).filter((v) => v.category === 'Customer lead call').length, 1);
  await run('updateLead', { leadId: lead1, action: 'assign', staffUid: 'exec' }, 'master');
  await run('updateLead', { leadId: lead1, action: 'schedule', atMs: Date.now() + 3600000 }, 'exec');
  const detail = await run('getLeadDetail', { leadId: lead1 }, 'exec');
  assert.equal(detail.lead.workStatus, 'Follow-up Scheduled');
  assert.equal(detail.lead.assigneeName, 'Exec');
  assert.ok(detail.events.length > 0 && detail.activities.length >= 3);
});

test('callback: consent required, one lead per number, no number in the shared alert, never linked to an account', async () => {
  await refused(run('requestLeadCallback', { brand: 'nesam', phone: '9876543210' }), /tick the box/);
  await refused(run('requestLeadCallback', { brand: 'nesam', phone: '123', consent: true }), /10-digit/);
  assert.equal((await run('requestLeadCallback', { brand: 'nesam', phone: '9000000001', consent: true, website: 'spam' })).ok, true);
  await run('requestLeadCallback', { brand: 'nesam', phone: '9876543210', name: 'Visitor', consent: true });
  await run('requestLeadCallback', { brand: 'nesam', phone: '9876543210', name: 'Visitor', consent: true });
  const guests = (await all('customer_leads')).filter((l) => !l.customerId);
  assert.equal(guests.length, 1);
  assert.equal(guests[0].callbackPhone, '9876543210');
  assert.equal(guests[0].consent.textVersion, 1);
  const alerts = (await all('admin_notifications')).filter((n) => n.title === 'Callback requested');
  assert.equal(alerts.length, 1);
  assert.equal(JSON.stringify(alerts).includes('43210'), false);
  assert.equal((await run('getLeadBoard', { view: 'callbacks' }, 'viewer')).rows.length, 1);
});

test('Do Not Contact blocks every contact; only the Master removes it', async () => {
  await run('updateLead', { leadId: lead1, action: 'dnc', note: 'customer asked us to stop' }, 'exec');
  await refused(run('contactLead', { leadId: lead1, channel: 'call' }, 'exec'), /Do Not Contact/);
  await refused(run('updateLead', { leadId: lead1, action: 'schedule', atMs: Date.now() + 3600000 }, 'exec'), /Do Not Contact/);
  await refused(run('updateLead', { leadId: lead1, action: 'dnc', on: false, note: 'undo it' }, 'exec'), /Master/);
  const guestLead = (await all('customer_leads')).find((l) => !l.customerId);
  await refused(run('contactLead', { leadId: guestLead.id, channel: 'call' }, 'exec'), /Do Not Contact/);
});

test('a booking converts the lead once; the payment state stays separate', async () => {
  await db.doc('bookings/b1').set({ customerId: 'c1', customer: 'Asha', brand: 'nesam', bookingId: 'NSM-1001', status: 'Pending', fare: 2450, awaitingOnlinePayment: true, phoneMasked: '+91 98••• ••210' });
  await runLeadHook('createBooking', { data: {}, uid: 'c1', rawRequest: req() }, { id: 'b1' });
  await runLeadHook('createBooking', { data: {}, uid: 'c1', rawRequest: req() }, { id: 'b1' });
  const [l] = await leadsFor('c1');
  assert.equal(l.open, false);
  assert.equal(l.bookingCode, 'NSM-1001');
  const history = (await db.collection(`customer_leads/${l.id}/activities`).where('type', '==', 'converted').get()).size;
  assert.equal(history, 1);
  const converted = (await run('getLeadBoard', { view: 'converted' }, 'viewer')).rows;
  assert.equal(converted[0].stage, 'converted');
  let payments = (await run('getLeadBoard', { view: 'payments' }, 'viewer')).payments;
  assert.equal(payments[0].state, 'not_started');
  await db.doc('bookings/b1/gateway_orders/o1').set({ status: 'created', createdAt: new Date(Date.now() - 1000) });
  payments = (await run('getLeadBoard', { view: 'payments' }, 'viewer')).payments;
  assert.equal(payments[0].state, 'pending');
  await db.doc('bookings/b1/gateway_orders/o1').set({ status: 'attempt_failed' }, { merge: true });
  payments = (await run('getLeadBoard', { view: 'payments' }, 'viewer')).payments;
  assert.equal(payments[0].state, 'failed');
});

test('abandoned booking: found by the sweep, followed up, recovered and counted', async () => {
  const data = { brand: 'people_taxi', events: [event('fare_search'), event('review_opened')], trip };
  await refused(run('recordLeadActivity', data, 'c2'), /cannot make requests/); // the NESAM site may not write People Taxi activity
  await fns.recordLeadActivity.run({ data, auth: { uid: 'c2', token: {} }, rawRequest: { headers: { origin: 'https://www.peopletaxi.in' } } });
  const mine = (await leadsFor('c2')).find((l) => l.brand === 'people_taxi');
  assert.ok(mine, 'a lead for People Taxi');
  const ago = Date.now() - 30 * 60000;
  await db.doc(`customer_leads/${mine.id}`).update({ lastActivityMs: ago, nextCheckMs: ago });
  const report = await runLeadSweep();
  assert.ok(report.checked >= 1);
  let l = (await db.doc(`customer_leads/${mine.id}`).get()).data();
  assert.ok(l.abandonedMs);
  assert.equal(l.workStatus, 'Follow-up Pending');
  assert.ok(l.nextCheckMs > Date.now(), 'not read again until something can happen');
  await run('contactLead', { leadId: mine.id, channel: 'call' }, 'exec');
  await db.doc('bookings/b2').set({ customerId: 'c2', brand: 'people_taxi', bookingId: 'NSM-1002', status: 'Pending', fare: 3100 });
  await runLeadHook('createBooking', { data: {}, uid: 'c2', rawRequest: req() }, { id: 'b2' });
  l = (await db.doc(`customer_leads/${mine.id}`).get()).data();
  assert.equal(l.recoveredBy, 'staff');
  let a = await run('getLeadAnalytics', { brand: 'people_taxi' }, 'viewer');
  assert.equal(a.recoveredCount, 1);
  assert.equal(a.recoveredRevenue, 0, 'revenue only after the trip is completed');
  await db.doc('bookings/b2').update({ status: 'Completed' });
  a = await run('getLeadAnalytics', { brand: 'people_taxi' }, 'viewer');
  assert.equal(a.recoveredRevenue, 3100);
  assert.equal(a.recoveryRate, 100);
  assert.equal(a.funnel.booking, 1);
});

test('a quiet lead is closed after the set days, and nothing is deleted', async () => {
  const guestLead = (await all('customer_leads')).find((l) => !l.customerId);
  const old = Date.now() - 9 * 86400000;
  await db.doc(`customer_leads/${guestLead.id}`).update({ lastActivityMs: old, nextCheckMs: old, nextFollowUpMs: null });
  const before = (await all('customer_leads')).length;
  await runLeadSweep();
  const l = (await db.doc(`customer_leads/${guestLead.id}`).get()).data();
  assert.equal(l.open, false);
  assert.equal(l.workStatus, 'Closed');
  assert.equal((await all('customer_leads')).length, before);
});

test('switching off stops tracking at once; an earlier version can be restored', async () => {
  await save((s) => { s.master.enabled = false; });
  assert.deepEqual(await run('recordLeadActivity', { brand: 'nesam', events: [event('visit', 'v8')] }), { enabled: false });
  assert.deepEqual(await runLeadSweep(), { checked: 0, alerts: 0, assigned: 0, closed: 0 });
  await refused(run('restoreLeadSettings', { version: 1, reason: 'turn it back on' }, 'exec'), /permission-denied/);
  await run('restoreLeadSettings', { version: 1, reason: 'turn it back on' }, 'master');
  assert.equal((await settingsNow()).settings.master.enabled, true);
});
