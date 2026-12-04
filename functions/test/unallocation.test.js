// Taking an assigned duty back: the office's reason list, whether a reason is charged (amount from the cancellation fee
// schedule), apply / waive, and a fleet driver's duty being charged to the Nesam partner. Real callables over the in-memory
// database. Run: npm run build && node --test test/unallocation.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const R = require('../lib/domain/unallocationReasons');
const U = require('../lib/unallocation');
const O = require('../lib/partnerOps');
const { assignDriver } = require('../lib/bookingOps');

const HOUR = 3600000;
const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });

function world(t, { pickupInMs = 2 * HOUR, fleet = false, operations = {} } = {}) {
  const now = Date.now();
  const driverId = fleet ? 'dF' : 'dA';
  return install(t, {
    'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': { bookingRules: {}, ...operations },
    'drivers/dA': { status: 'Approved', name: 'Driver A', vendorId: '' },
    'drivers/dF': { status: 'Approved', name: 'Driver F', vendorId: 'v1' },
    'vendors/v1': { status: 'APPROVED', companyName: 'Fleet One' },
    'bookings/bk1': {
      bookingId: 'NSM1001', status: 'Assigned', tripStage: 'Assigned', fare: 3000, pickup: 'Theni', drop: 'Madurai',
      pickupAt: Timestamp.fromMillis(now + pickupInMs), assignedAt: Timestamp.fromMillis(now - HOUR),
      assignedDriverId: driverId, assignedDriverName: `Driver ${driverId.slice(1)}`,
      assignedVendorId: fleet ? 'v1' : '', assignedVendorName: fleet ? 'Fleet One' : '',
    },
  });
}

const remove = (data) => assignDriver.run(request('admin1', { bookingId: 'bk1', driverId: '', reason: 'Vehicle breakdown', ...data }));
const penalties = (db) => db.list('penalties').map((p) => [p.entityType, p.entityId, p.amount, p.status]);
const debits = (db) => db.list('wallet_ledger').map((e) => [e.walletId, e.netAmount, e.direction]);

test('reason list: defaults until saved; built-in partner keys are always there and open to partners', () => {
  assert.deepEqual(R.reasonsOf(undefined), R.DEFAULT_REASONS);
  const saved = R.reasonsOf({ unallocationReasons: [{ id: 'health', label: 'Driver unwell', penalty: false, office: true, partner: false }, { id: 'bad id', label: 'x' }] });
  assert.deepEqual(saved.map((r) => r.id), ['health', 'vehicle', 'emergency', 'other']);
  assert.deepEqual([saved[0].label, saved[0].penalty, saved[0].partner], ['Driver unwell', false, true]);
});

test('remove: a charged reason applies the last-minute charge to the owner driver and debits the wallet', async (t) => {
  const db = world(t);
  const q = await U.previewUnallocation.run(request('admin1', { bookingId: 'bk1', reasonId: 'vehicle' }));
  assert.deepEqual([q.party, q.amount], ['driver', 1000]);
  await remove({ reasonId: 'vehicle', penalty: 'apply', quotedPenalty: 1000 });
  assert.deepEqual(penalties(db), [['Driver', 'dA', 1000, 'Deducted']]);
  assert.deepEqual(debits(db), [['driver_dA', 1000, 'debit']]);
  const b = db.get('bookings/bk1');
  assert.deepEqual([b.status, b.assignedDriverId, b.lastUnallocation.reasonId, b.lastUnallocation.finalPenalty], ['Approved', '', 'vehicle', 1000]);
});

test('remove: a fleet driver’s duty is charged to the Nesam partner, never the driver', async (t) => {
  const db = world(t, { fleet: true });
  await remove({ reasonId: 'not_reachable', reason: 'Partner not reachable', penalty: 'apply', quotedPenalty: 1000 });
  assert.deepEqual(penalties(db), [['Vendor', 'v1', 1000, 'Deducted']]);
  assert.deepEqual(debits(db), [['vendor_v1', 1000, 'debit']]);
});

test('remove: a reason with penalty off charges nothing', async (t) => {
  const db = world(t);
  await remove({ reasonId: 'customer_change', reason: 'Customer changed the plan' });
  assert.deepEqual([penalties(db), debits(db)], [[], []]);
  assert.equal(db.get('bookings/bk1').lastUnallocation.finalPenalty, 0);
});

test('remove: the office must choose; waiving needs a note; a changed amount is refused', async (t) => {
  const db = world(t);
  await assert.rejects(remove({ reasonId: 'vehicle', quotedPenalty: 1000 }), /apply or waive/);
  await assert.rejects(remove({ reasonId: 'vehicle', penalty: 'waive', quotedPenalty: 1000 }), /why the charge is waived/);
  await assert.rejects(remove({ reasonId: 'vehicle', penalty: 'apply', quotedPenalty: 500 }), (e) => e.details.code === 'quote-changed' && e.details.amount === 1000);
  await assert.rejects(remove({ reasonId: 'nope', penalty: 'apply', quotedPenalty: 1000 }), /Select the reason/);
  assert.equal(db.get('bookings/bk1').assignedDriverId, 'dA');
  await remove({ reasonId: 'vehicle', penalty: 'waive', quotedPenalty: 1000, waiverNote: 'Genuine breakdown' });
  assert.deepEqual(penalties(db), []);
  assert.equal(db.get('bookings/bk1').lastUnallocation.waiverNote, 'Genuine breakdown');
});

test('remove: charges switched off for drivers means no charge, whatever the reason', async (t) => {
  const db = world(t, { operations: { bookingRules: { penalties: { driverCancellation: { enabled: false } } } } });
  await remove({ reasonId: 'vehicle' });
  assert.deepEqual(penalties(db), []);
});

test('partner request: the saved reason decides whether there is a charge', async (t) => {
  const reasons = R.DEFAULT_REASONS.map((r) => (r.id === 'health' ? { ...r, penalty: false } : r));
  const db = world(t, { operations: { unallocationReasons: reasons } });
  const ask = (data) => O.requestDutyCancellation.run(request('dA', { bookingId: 'bk1', details: 'Not able to drive today', ...data }));
  await assert.rejects(ask({ reason: 'customer_change' }), /Select a reason/);
  // An installed app quotes by time only: the server answers with the amount for this reason.
  await assert.rejects(ask({ reason: 'health', quotedPenalty: 1000 }), (e) => e.details.code === 'quote-changed' && e.details.amount === 0);
  const out = await ask({ reason: 'health', quotedPenalty: 0 });
  assert.equal(out.quotedPenalty, 0);
  assert.equal(db.list('partner_requests')[0].reasonLabel, 'Health issue');
});

test('a reason’s own amount is charged instead of the schedule, even where the schedule is free', async (t) => {
  const reasons = R.DEFAULT_REASONS.map((r) => (r.id === 'vehicle' ? { ...r, amount: 750 } : r.id === 'health' ? { ...r, penalty: false, amount: 900 } : r));
  const db = world(t, { pickupInMs: 72 * HOUR, operations: { unallocationReasons: reasons } });
  const preview = (reasonId) => U.previewUnallocation.run(request('admin1', { bookingId: 'bk1', reasonId }));
  assert.deepEqual([(await preview('vehicle')).amount, (await preview('health')).amount], [750, 0]);
  await remove({ reasonId: 'vehicle', penalty: 'apply', quotedPenalty: 750 });
  assert.deepEqual(penalties(db), [['Driver', 'dA', 750, 'Deducted']]);
  assert.deepEqual(debits(db), [['driver_dA', 750, 'debit']]);
});

test('a reason’s own amount: the partner request is quoted it, and switched-off charges still win', async (t) => {
  const reasons = R.DEFAULT_REASONS.map((r) => (r.id === 'health' ? { ...r, amount: 300 } : r));
  world(t, { operations: { unallocationReasons: reasons } });
  const ask = (data) => O.requestDutyCancellation.run(request('dA', { bookingId: 'bk1', details: 'Not able to drive today', reason: 'health', ...data }));
  await assert.rejects(ask({ quotedPenalty: 1000 }), (e) => e.details.code === 'quote-changed' && e.details.amount === 300);
  assert.equal((await ask({ quotedPenalty: 300 })).quotedPenalty, 300);
});

test('a reason’s own amount does nothing when cancellation charges are off', async (t) => {
  const reasons = R.DEFAULT_REASONS.map((r) => (r.id === 'vehicle' ? { ...r, amount: 750 } : r));
  const db = world(t, { operations: { unallocationReasons: reasons, bookingRules: { penalties: { driverCancellation: { enabled: false } } } } });
  await remove({ reasonId: 'vehicle' });
  assert.deepEqual(penalties(db), []);
});

test('a service with penalty switched off: nothing is charged, to the office or to the partner', async (t) => {
  const reasons = R.DEFAULT_REASONS.map((r) => (r.id === 'vehicle' ? { ...r, amount: 750 } : r));
  const db = world(t, { operations: { unallocationReasons: reasons, unallocationPenaltyOff: ['one_way'] } });
  const q = await U.previewUnallocation.run(request('admin1', { bookingId: 'bk1', reasonId: 'vehicle' }));
  assert.deepEqual([q.amount, q.ruleLabel], [0, 'No charge for this service']);
  const out = await O.requestDutyCancellation.run(request('dA', { bookingId: 'bk1', details: 'Not able to drive today', reason: 'health', quotedPenalty: 0 }));
  assert.equal(out.quotedPenalty, 0);
  await remove({ reasonId: 'vehicle' });
  assert.deepEqual([penalties(db), debits(db)], [[], []]);
});

test('a service switched off leaves the other services charged', async (t) => {
  const db = world(t, { operations: { unallocationPenaltyOff: ['local', 'rental'] } });
  await remove({ reasonId: 'vehicle', penalty: 'apply', quotedPenalty: 1000 });
  assert.deepEqual(penalties(db), [['Driver', 'dA', 1000, 'Deducted']]);
});

test('saving the services: kept when not sent, unknown ones refused', async (t) => {
  const db = world(t);
  const save = (penaltyOff) => U.saveUnallocationReasons.run(request('admin1', { reasons: R.DEFAULT_REASONS, ...(penaltyOff === undefined ? {} : { penaltyOff }) }));
  await save(['rental', 'airport']);
  await save();
  assert.deepEqual(db.get('settings/operations').unallocationPenaltyOff, ['rental', 'airport']);
  for (const bad of [['bus'], 'rental']) await assert.rejects(save(bad), /service is not valid/);
  await save([]);
  assert.deepEqual(db.get('settings/operations').unallocationPenaltyOff, []);
});

test('saving amounts: whole rupees are kept, nonsense is refused', async (t) => {
  const db = world(t);
  const save = (amount) => U.saveUnallocationReasons.run(request('admin1', { reasons: R.DEFAULT_REASONS.map((r) => (r.id === 'vehicle' ? { ...r, amount } : r)) }));
  for (const bad of [-5, 12.5, 100001, '500']) await assert.rejects(save(bad), /whole rupees/);
  await save(500);
  assert.equal(db.get('settings/operations').unallocationReasons[0].amount, 500);
  await save(0);
  assert.equal('amount' in db.get('settings/operations').unallocationReasons[0], false);
});

test('saving the list: built-in reasons cannot be removed and names must differ', async (t) => {
  world(t);
  const save = (reasons) => U.saveUnallocationReasons.run(request('admin1', { reasons }));
  await assert.rejects(save(R.DEFAULT_REASONS.filter((r) => r.id !== 'health')), /cannot be removed/);
  await assert.rejects(save([...R.DEFAULT_REASONS, { id: 'again', label: 'Health issue', office: true }]), /listed twice/);
  await assert.rejects(save([...R.DEFAULT_REASONS, { id: 'new_one', label: 'Late to start', office: false, partner: false }]), /office or to partners/);
  assert.deepEqual(await save([...R.DEFAULT_REASONS, { id: 'late_start', label: 'Late to start', penalty: true, office: true, partner: false }]), { ok: true });
});
