// Reporting time and Late Arrival at Pickup (Booking Rules & Penalties). Every duty reports some minutes before its pickup
// time (15 by default). With the rule on, for the services picked, the partner who took the duty is charged when their driver
// marks "Reached pickup" after the reporting time. The trip carries on.
// Real callables over the in-memory database (test/support/memoryDb.js); Firestore rules and the emulator are not exercised here.
// Run: npm run build && node --test test/lateArrivalPenalty.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const R = require('../lib/domain/bookingRules');
const M = require('../lib/marketplace');
const C = require('../lib/claims');
const T = require('../lib/trips');
const { saveBookingRules } = require('../lib/bookingRulesConfig');

const MIN = 60000;
const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
const RULE = { enabled: true, amount: 150, tripTypes: ['all'] };

// ── The saved rule ──────────────────────────────────────────────────────────

test('every duty has a reporting time: 15 minutes before pickup until the office saves another', () => {
  assert.equal(R.bookingRulesOf(null).reportingMinutesBefore, 15);
  assert.equal(R.bookingRulesOf({ bookingRules: { reportingMinutesBefore: 30 } }).reportingMinutesBefore, 30);
  assert.equal(R.bookingRulesOf({ bookingRules: { reportingMinutesBefore: 0 } }).reportingMinutesBefore, 0);
  assert.equal(R.bookingRulesOf({ bookingRules: { reportingMinutesBefore: 999 } }).reportingMinutesBefore, 15);
  assert.equal(R.reportingPreview(15), '10:00 AM pickup → 9:45 AM reporting');
});

test('Late Arrival is off until an amount and a service are saved', () => {
  assert.deepEqual(R.bookingRulesOf(null).lateArrival, { enabled: false, amount: null, tripTypes: ['all'] });
  const on = (patch) => R.lateArrivalRuleOf({ ...RULE, ...patch }).enabled;
  assert.equal(on({}), true);
  assert.equal(on({ enabled: false }), false);
  assert.equal(on({ amount: null }), false);
  assert.equal(on({ tripTypes: [] }), false);
});

// ── Reporting time, who is charged, and when ────────────────────────────────

const PICKUP = Date.parse('2026-12-01T10:00:00+05:30');
const at = (clock) => Date.parse(`2026-12-01T${clock}+05:30`);
const committed = (patch = {}, { party = 'driver', partyId = 'dA', source = 'accepted', atMs = at('08:00:00'), rule = RULE, before } = {}) => {
  const rules = R.bookingRulesOf({ bookingRules: { lateArrival: rule, ...(before === undefined ? {} : { reportingMinutesBefore: before }) } });
  return { tripType: 'One Way', service: 'Outstation', pickupAt: Timestamp.fromMillis(PICKUP), assignedDriverId: 'dA', partnerCommitment: R.commitmentFor(party, partyId, 'P', source, rules, null, atMs), ...patch };
};
const charge = (b, clock) => R.lateArrivalChargeOf(b, at(clock));
const reporting = (b, saved = {}) => R.reportingMsOf(b, R.bookingRulesOf({ bookingRules: saved }));

test('10:00 AM pickup reports at 9:45: up to 9:45:59 is on time, 9:46 is late', () => {
  const b = committed();
  assert.equal(reporting(b), at('09:45:00'));
  for (const onTime of ['09:30:00', '09:45:00', '09:45:59']) assert.equal(charge(b, onTime), null, onTime);
  const c = charge(b, '09:46:00');
  assert.deepEqual([c.amount, c.lateMinutes, c.reportingMs], [150, 1, at('09:45:00')]);
  assert.equal(charge(b, '10:02:00').lateMinutes, 17);
});

test('a duty keeps the reporting time it was accepted with; one nobody holds follows the saved minutes', () => {
  assert.equal(reporting(committed({}, { before: 30 }), { reportingMinutesBefore: 10 }), at('09:30:00'));
  const open = { pickupAt: Timestamp.fromMillis(PICKUP) };
  assert.equal(reporting(open, { reportingMinutesBefore: 10 }), at('09:50:00'));
  assert.equal(reporting(open), at('09:45:00'));
  assert.equal(reporting({}), null, 'no pickup time');
});

test('a duty accepted too close to the pickup gets the same minutes from the accept', () => {
  const b = committed({}, { atMs: at('09:50:00') });
  assert.equal(reporting(b), at('10:05:00'));
  assert.equal(charge(b, '10:05:00'), null);
  assert.equal(charge(b, '10:07:00').lateMinutes, 2);
  assert.equal(reporting(committed({}, { atMs: at('09:30:00') })), at('09:45:00'), '15 minutes or more of notice: the normal time');
});

test('a "Ride now" has its reporting time once it is accepted', () => {
  assert.equal(reporting({ pickupAt: Timestamp.fromMillis(PICKUP), pickupChoice: 'now' }), null);
  assert.equal(reporting(committed({ pickupChoice: 'now' }, { atMs: at('10:20:00') })), at('10:35:00'));
});

test('only the services picked in the rule are charged', () => {
  const rental = { tripType: 'Local Rental', service: 'Local Rental' };
  const only = (tripTypes) => ({ rule: { ...RULE, tripTypes } });
  assert.equal(charge(committed({}, only(['rental', 'airport'])), '10:20:00'), null);
  assert.equal(charge(committed(rental, only(['rental', 'airport'])), '10:20:00').amount, 150);
  for (const [booking, type] of [
    [{ tripType: 'One Way', service: 'Outstation' }, 'one_way'], [{ tripType: 'Round Trip', service: 'Outstation' }, 'round_trip'],
    [{ tripType: 'One Way', service: 'Pickup & Drop' }, 'local'], [{ tripType: 'Round Trip', service: 'Multicity', tourType: 'Multicity' }, 'multicity'],
    [{ tripType: 'Airport Taxi', service: 'Airport Taxi' }, 'airport'], [rental, 'rental'],
  ]) assert.ok(charge(committed(booking, only([type])), '10:20:00'), type);
});

test('the partner who took the duty answers; an office assignment or another partner is never charged', () => {
  assert.equal(charge(committed({}, { source: 'office' }), '10:20:00'), null);
  assert.equal(charge(committed({ assignedDriverId: 'dB' }), '10:20:00'), null);
  assert.equal(charge(committed({ assignedVendorId: 'v1' }), '10:20:00'), null, 'an owner-driver commitment never covers a vendor duty');
  assert.equal(charge(committed({ assignedVendorId: 'v1' }, { party: 'vendor', partyId: 'v1' }), '10:20:00').commitment.party, 'vendor');
});

test('a duty taken before the rule existed carries no late penalty', () => {
  for (const key of ['lateArrival', 'reportingMinutesBefore']) {
    const b = committed();
    delete b.partnerCommitment.terms[key];
    assert.equal(charge(b, '11:30:00'), null, key);
  }
});

// ── End to end: accept, then Reached pickup ─────────────────────────────────

function world(t, { rule = RULE, trip = { tripType: 'One Way', service: 'Outstation', distanceKm: 75 } } = {}) {
  const now = Date.now();
  const seed = {
    'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': { bookingRules: { graceMinutes: 120, ...(rule ? { lateArrival: rule } : {}) } },
    'vehicle_categories/sedan': { name: 'Sedan', tariffClass: 'sedan', seatingCapacity: 4, status: 'Active' },
    'bookings/bk1': {
      bookingId: 'NSM1001', status: 'Approved', fareVerified: true, fare: 3000,
      pickup: 'Theni', drop: 'Madurai', pickupLat: 10.01, pickupLng: 77.47, dropLat: 9.92, dropLng: 78.12, date: '2026-12-01', time: '10:00',
      createdAt: Timestamp.fromMillis(now), pickupAt: Timestamp.fromMillis(now + 5 * 60 * MIN),
      vehicleCategory: 'Sedan', vehicleCategoryId: 'sedan', dutyClass: 'sedan', passengerSeatsRequired: 4,
      pricing: { model: 'one_way_standard', partner: { mode: 'NORMAL_RATE', basePaise: 200000 } },
      ...trip,
    },
    'vendors/v1': { status: 'APPROVED', companyName: 'Fleet One', documents: { identityProof: { files: ['x'] } }, fleet: { rcFiles: ['x'], insuranceFiles: ['x'], fcFiles: ['x'], permitFiles: ['x'], vehiclePhotos: ['x'] } },
  };
  for (const id of ['dA', 'dF']) {
    const vendorId = id === 'dF' ? 'v1' : '';
    seed[`drivers/${id}`] = { status: 'Approved', name: `Driver ${id.slice(1)}`, phone: '+919800000000', vendorId, presenceStatus: 'Online', assignedVehicleId: `v_${id}`, vehicleType: 'Sedan', licenseExpiry: '2031-01-01', rating: 3 };
    seed[`vehicles/v_${id}`] = { vendorId, assignedDriverId: id, vehicleNumber: `TN60${id}`, category: 'Sedan', vehicleClass: 'sedan', seatingCapacity: 4, docStatus: 'Approved', status: 'Active', insuranceExpiry: '2031-01-01', fitnessExpiry: '2031-01-01', permitExpiry: '2031-01-01', pucExpiry: '2031-01-01', rcExpiry: '2031-01-01' };
  }
  return install(t, seed);
}

/** The duty is published and accepted while the pickup is ahead; the clock is then moved so the pickup was `ago` minutes ago. */
async function takenAndDue(db, uid, ago) {
  await M.postBookingToMarketplace.run(request('admin1', { booking: 'bk1', mode: 'accept_offer', audience: 'drivers' }));
  await C.claimMarketplaceDuty.run(request(uid, { bookingId: 'bk1' }));
  const b = db.get('bookings/bk1');
  const pickup = Date.now() - ago * MIN;
  db.store.set('bookings/bk1', { ...b, pickupAt: Timestamp.fromMillis(pickup), partnerCommitment: { ...b.partnerCommitment, atMs: pickup - 60 * MIN } });
}
const reach = (uid, requestId = 'req-1') => T.advanceTrip.run(request(uid, { bookingId: 'bk1', to: 'Reached Pickup', platform: 'web', requestId }));
const penalties = (db) => db.list('penalties').map((p) => [p.entityType, p.entityId, p.amount, p.category, p.status]);

test('an owner driver who reaches late is charged once, and the trip carries on', async (t) => {
  const db = world(t);
  await takenAndDue(db, 'dA', 30);
  await reach('dA');
  assert.deepEqual(penalties(db), [['Driver', 'dA', 150, 'Late Arrival', 'Pending']]);
  const b = db.get('bookings/bk1');
  assert.deepEqual([b.tripSubStatus, b.assignedDriverId, b.penaltyApplied.failure, b.penaltyApplied.amount], ['Reached Pickup', 'dA', 'late_arrival', 150]);
  assert.match(db.list('penalties')[0].reason, /^Late Arrival at Pickup — automatic.*Reporting time was .*marked Reached pickup 4\d min after it/);
  await reach('dA');
  assert.equal(penalties(db).length, 1, 'a repeated tap charges nothing more');
});

test('a vendor driver who reaches late is charged to the vendor', async (t) => {
  const db = world(t);
  await takenAndDue(db, 'dF', 30);
  await reach('dF');
  assert.deepEqual(penalties(db), [['Vendor', 'v1', 150, 'Late Arrival', 'Pending']]);
});

for (const [what, options, ago] of [
  ['when the driver reaches before the reporting time', {}, -20],
  ['on a service the rule does not include', { rule: { ...RULE, tripTypes: ['rental'] } }, 30],
  ['while the rule is switched off', { rule: { ...RULE, enabled: false } }, 30],
  ['when no rule was ever saved', { rule: null }, 30],
]) {
  test(`no penalty ${what}`, async (t) => {
    const db = world(t, options);
    await takenAndDue(db, 'dA', ago);
    await reach('dA');
    assert.deepEqual(penalties(db), []);
    assert.equal(db.get('bookings/bk1').tripSubStatus, 'Reached Pickup');
  });
}

test('reaching before the pickup time but after the reporting time is already late', async (t) => {
  const db = world(t);
  await takenAndDue(db, 'dA', -5);
  await reach('dA');
  assert.deepEqual(penalties(db), [['Driver', 'dA', 150, 'Late Arrival', 'Pending']]);
});

test('a rule switched on after the duty was accepted does not apply to it', async (t) => {
  const db = world(t, { rule: null });
  await takenAndDue(db, 'dA', 30);
  db.store.set('settings/operations', { bookingRules: { graceMinutes: 120, lateArrival: RULE } });
  await reach('dA');
  assert.deepEqual(penalties(db), []);
});

// ── Saving it ───────────────────────────────────────────────────────────────

const form = (patch = {}) => ({
  autoApprove: false, autoCancelUnclaimed: true, graceMinutes: 30, republishOnFailure: true, driverNoShowWaitMinutes: null, customerNoShowWaitMinutes: null,
  penalties: { vendorAssignmentMissed: { enabled: false, amount: null }, driverNoShow: { enabled: false, amount: null }, vendorCancellation: { enabled: true }, driverCancellation: { enabled: true } },
  ...patch,
});
const save = (data) => saveBookingRules.run(request('admin1', data));
const saved = (db) => db.get('settings/operations').bookingRules.lateArrival;

test('the office saves the reporting time, switch, amount and services; an older admin page keeps what is saved', async (t) => {
  const db = world(t, { rule: null });
  const minutes = () => db.get('settings/operations').bookingRules.reportingMinutesBefore;
  await save(form({ reportingMinutesBefore: 20, lateArrival: { ...RULE, tripTypes: ['rental', 'airport'] } }));
  assert.deepEqual([minutes(), saved(db)], [20, { enabled: true, amount: 150, tripTypes: ['rental', 'airport'] }]);
  await save(form());
  assert.deepEqual([minutes(), saved(db)], [20, { enabled: true, amount: 150, tripTypes: ['rental', 'airport'] }]);
  await save(form({ lateArrival: { enabled: false, amount: 150, tripTypes: [] } }));
  assert.equal(R.bookingRulesOf(db.get('settings/operations')).lateArrival.enabled, false);
});

test('the server refuses an incomplete or invalid Late Arrival rule', async (t) => {
  const db = world(t, { rule: null });
  for (const [patch, message] of [
    [{ amount: null }, /amount before switching it on/], [{ tripTypes: [] }, /at least one service/],
    [{ tripTypes: ['bus'] }, /valid services/], [{ amount: -1 }, /whole rupees/],
  ]) await assert.rejects(save(form({ lateArrival: { ...RULE, ...patch } })), message, JSON.stringify(patch));
  for (const bad of [-1, 500, 7.5, null]) await assert.rejects(save(form({ reportingMinutesBefore: bad })), /Reporting time/, String(bad));
  assert.equal(saved(db), undefined);
});

// ── What the driver is told ─────────────────────────────────────────────────

const { driverReportingMs, driverReportText, asOffered } = require('../lib/domain/driverReporting');
const { formatDateTime12, pickupInstant } = require('../lib/domain/time');

test('a driver is told the reporting time, a vendor the pickup time', async (t) => {
  const db = world(t, { rule: null });
  await M.postBookingToMarketplace.run(request('admin1', { booking: 'bk1', mode: 'accept_offer', audience: 'all' }));
  const message = (inbox, id) => db.list(inbox).find((n) => n.recipientId === id && n.title === 'New trip available')?.message ?? '';
  const pickup = pickupInstant(db.get('bookings/bk1')).getTime();
  assert.ok(message('driver_notifications', 'dA').includes(`Report by ${formatDateTime12(new Date(pickup - 15 * MIN))}`), message('driver_notifications', 'dA'));
  assert.ok(!message('driver_notifications', 'dA').includes(formatDateTime12(new Date(pickup))), 'the driver is not told the pickup time');
  assert.ok(message('vendor_notifications', 'v1').includes(formatDateTime12(new Date(pickup))), message('vendor_notifications', 'v1'));
  assert.ok(!message('vendor_notifications', 'v1').includes('Report by'));
});

test('an earlier holder’s terms do not set a new driver’s time; too little notice is counted from now', () => {
  const rules = R.bookingRulesOf({ bookingRules: { reportingMinutesBefore: 15 } });
  const held = committed({}, { before: 60 });
  assert.equal(driverReportingMs(held, rules, at('07:00:00')), at('09:00:00'));
  assert.equal(driverReportingMs(asOffered(held), rules, at('07:00:00')), at('09:45:00'));
  assert.equal(driverReportingMs(asOffered(held), rules, at('09:55:00')), at('10:10:00'));
  assert.equal(driverReportText({}, rules, at('07:00:00')), '', 'no pickup time');
});

test('the Driver app works out the same reporting time as the server', () => {
  const ts = require('../../admin/node_modules/typescript');
  const source = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../../driver/src/utils/reporting.ts'), 'utf8');
  const app = { exports: {} };
  new Function('module', 'exports', ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(app, app.exports);
  const D = app.exports;
  assert.equal(D.DEFAULT_REPORTING_MINUTES, R.DEFAULT_REPORTING_MINUTES);
  for (const saved of [undefined, {}, { bookingRules: { reportingMinutesBefore: 0 } }, { bookingRules: { reportingMinutesBefore: 45 } }, { bookingRules: { reportingMinutesBefore: 241 } }, { bookingRules: { reportingMinutesBefore: '15' } }]) {
    assert.equal(D.parseReportingMinutes(saved), R.bookingRulesOf(saved).reportingMinutesBefore, JSON.stringify(saved));
  }
  const rules = R.bookingRulesOf({ bookingRules: { reportingMinutesBefore: 20 } });
  for (const b of [committed(), committed({}, { before: 30 }), committed({}, { atMs: at('09:55:00') }), committed({}, { source: 'office' })]) {
    const shown = D.tripReportAt({ pickupAt: new Date(PICKUP), commitment: D.parseDutyCommitment(b.partnerCommitment) }, rules.reportingMinutesBefore);
    assert.equal(shown.getTime(), R.reportingMsOf(b, rules));
  }
  const old = committed();
  delete old.partnerCommitment.terms.reportingMinutesBefore;
  assert.equal(D.tripReportAt({ pickupAt: new Date(PICKUP), commitment: D.parseDutyCommitment(old.partnerCommitment) }, 20).getTime(), R.reportingMsOf(old, rules));
  for (const taken of [at('07:00:00'), at('09:55:00')]) assert.equal(D.reportingMs(PICKUP, 20, taken), driverReportingMs({ pickupAt: Timestamp.fromMillis(PICKUP) }, rules, taken));
});
