// Customer Leads: the pure rules (lib/domain/leads.js) and the permissions they rest on.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../lib/domain/leads');
const P = require('../lib/permissions');

const now = Date.parse('2026-12-07T06:30:00Z'); // 12:00 India time
const mins = (n) => n * 60000;
const on = () => {
  const s = L.defaultLeadSettings();
  s.master.enabled = true;
  return s;
};

test('everything that does something is off by default; calls without a request are allowed, WhatsApp is not', () => {
  const s = L.defaultLeadSettings();
  assert.ok(Object.values(s.master).every((v) => v === false));
  assert.ok(Object.values(s.platforms).every((p) => !p.leads && !p.tracking && !p.assistance && !p.callback));
  assert.equal(s.assistance.show, false);
  assert.equal(s.contact.callWithoutRequest, true);
  assert.equal(s.contact.whatsappWithoutRequest, false);
  assert.equal(L.settingsProblem(s), '');
});

test('damaged or out-of-range stored values read as defaults and are refused on save', () => {
  const s = L.leadSettingsOf({ timing: { abandonedMinutes: 5000, activeMinutes: 7 }, master: { enabled: 'yes' } });
  assert.equal(s.timing.abandonedMinutes, 20);
  assert.equal(s.timing.activeMinutes, 7);
  assert.equal(s.master.enabled, false);
  const raw = L.defaultLeadSettings();
  raw.timing.abandonedMinutes = 5000;
  assert.match(L.settingsProblem(raw), /10 to 240/);
  const order = L.defaultLeadSettings();
  order.timing.sessionMinutes = 30;
  order.timing.abandonedMinutes = 60;
  assert.match(order && L.settingsProblem(order), /Session expiry/);
  const rr = L.defaultLeadSettings();
  rr.followup.assignment = 'round_robin';
  assert.match(L.settingsProblem(rr), /staff member/);
});

test('stages follow the journey and the office timing; one stage at a time', () => {
  const s = on();
  const stage = (reached, signedIn, idle, bookingId) => L.stageOf({ reached, signedIn, lastActivityMs: now - mins(idle), bookingId }, now, s);
  assert.equal(stage({ visit: 1 }, false, 0), 'guest');
  assert.equal(stage({ location: 1 }, false, 1), 'searching');
  assert.equal(stage({ fareShown: 1 }, true, 60), 'fare_enquiry');
  assert.equal(stage({ visit: 1 }, true, 14), 'signed_in');
  assert.equal(stage({ visit: 1 }, true, 15), 'logged_in_not_booked');
  assert.equal(stage({ vehicle: 1 }, true, 2), 'vehicle_selected');
  assert.equal(stage({ review: 1 }, true, 2), 'review');
  assert.equal(stage({ review: 1 }, true, 10), 'incomplete');
  assert.equal(stage({ review: 1 }, true, 20), 'abandoned');
  assert.equal(stage({ review: 1 }, true, 200, 'b1'), 'converted');
  s.timing.abandonedMinutes = 45;
  assert.equal(stage({ review: 1 }, true, 20), 'incomplete', 'a changed setting changes the behaviour');
});

test('funnel steps are counted once, and a later step implies the earlier ones', () => {
  const reached = {};
  assert.deepEqual(L.newSteps(reached, 'pickup_set', 1), ['visit', 'location']);
  assert.deepEqual(L.newSteps(reached, 'drop_set', 2), []);
  assert.deepEqual(L.newSteps(reached, 'fare_shown', 3), ['fareSearch', 'fareShown']);
  assert.deepEqual(L.newSteps(reached, 'review_opened', 4), ['vehicle', 'review']);
  assert.deepEqual(L.newSteps(reached, 'ping', 5), []);
});

test('contact: Do Not Contact wins; without a request only a call to a signed-in customer; hours and attempts apply', () => {
  const s = on();
  const f = { dnc: false, hasPhone: true, callbackConsent: false, signedIn: true, hasBooking: false, attempts: 0, lastAttemptMs: 0 };
  assert.equal(L.contactProblem(f, 'call', now, s), '');
  assert.match(L.contactProblem(f, 'whatsapp', now, s), /switched off/);
  assert.match(L.contactProblem({ ...f, dnc: true, callbackConsent: true }, 'call', now, s), /Do Not Contact/);
  assert.match(L.contactProblem({ ...f, signedIn: false }, 'call', now, s), /did not ask/);
  assert.equal(L.contactProblem({ ...f, signedIn: false, callbackConsent: true }, 'whatsapp', now, s), '');
  s.contact.callWithoutRequest = false;
  assert.match(L.contactProblem(f, 'call', now, s), /switched off/);
  assert.equal(L.contactProblem({ ...f, callbackConsent: true }, 'call', now, s), '');
  const night = Date.parse('2026-12-07T17:00:00Z'); // 22:30 India
  assert.match(L.contactProblem({ ...f, callbackConsent: true }, 'call', night, s), /between/);
  assert.match(L.contactProblem({ ...f, callbackConsent: true, attempts: 3 }, 'call', now, s), /most allowed/);
  assert.match(L.contactProblem({ ...f, callbackConsent: true, attempts: 1, lastAttemptMs: now - mins(10) }, 'call', now, s), /230 more minutes/);
});

test('recovery is credited to staff only after contact on an abandoned or callback lead, inside the window', () => {
  const s = on();
  const day = 86400000;
  assert.equal(L.recoveryOf({ abandonedMs: now - day, contactedMs: now - mins(30) }, now, s), 'staff');
  assert.equal(L.recoveryOf({ callbackMs: now - day, contactedMs: now - mins(30) }, now, s), 'staff');
  assert.equal(L.recoveryOf({ abandonedMs: now - day }, now, s), 'self');
  assert.equal(L.recoveryOf({ contactedMs: now - mins(30) }, now, s), '');
  assert.equal(L.recoveryOf({ abandonedMs: now - 8 * day, contactedMs: now - 8 * day }, now, s), '');
});

test('masking keeps the last five digits hidden', () => {
  assert.equal(L.maskPhoneNumber('+91 98765 43210'), '+91 98765 •••••');
  assert.equal(L.maskPhoneNumber('123'), '');
});

test('Customer Leads access: never from an old role, and rights need the module', () => {
  const legacy = P.legacyAccessOf([...P.PERMISSIONS]);
  assert.equal(P.matrixAllows(legacy.matrix, 'Customer Leads', 'view'), false);
  assert.ok(Object.values(legacy.matrix.leads).every((v) => !v));
  const staff = P.accessOf('u', { staffRole: P.STAFF_ROLE, permissions: ['operations'], staffAccess: { modules: { 'Customer Leads': ['view', 'edit'] }, leads: { assign: true, junk: true } } });
  assert.equal(P.matrixAllows(staff.matrix, 'Customer Leads', 'edit'), true);
  assert.equal(P.matrixFlag(staff.matrix, 'leads', 'assign'), true);
  assert.equal('junk' in staff.matrix.leads, false);
  assert.deepEqual(P.permissionsOf(staff.matrix), [], 'the module grants no other data access');
  const m = P.normalizeMatrix({ leads: { revealContact: true, createBooking: true } });
  const missing = P.missingRequirements(m, []).map((r) => `${r.module}:${r.action}`);
  assert.ok(missing.includes('Customer Leads:view') && missing.includes('Bookings:create'));
  assert.deepEqual(P.presetAccess('Manager').matrix.modules['Customer Leads'], undefined);
});
