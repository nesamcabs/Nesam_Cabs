// Two security rules end to end on the emulators (demo project; nothing here can reach production):
//   1. a customer's cancellation fee is calculated by the server, whatever the app writes;
//   2. a staff View right never changes anything.
//
//   npm run test:e2e:security
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, TS, call, tokenFor, FS, until } = H;
const P = require('../lib/permissions');

const MIN = 60000;
const run = Date.now().toString(36);
const NAME = (path) => `projects/demo-nesam/databases/(default)/documents/${path}`;
const encode = (v) => (v === null ? { nullValue: null } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'object' ? { timestampValue: v.toISOString() } : { stringValue: String(v) });

/** A client write as the web SDK sends it: fields, plus `serverTime` fields stamped with the request time. */
async function write(uid, path, fields, serverTime = []) {
  const r = await fetch(`${FS}:commit`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${await tokenFor(uid)}` },
    body: JSON.stringify({ writes: [{
      update: { name: NAME(path), fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, encode(v)])) },
      updateMask: { fieldPaths: Object.keys(fields) },
      updateTransforms: serverTime.map((fieldPath) => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })),
    }] }),
  });
  await r.text();
  return r.status;
}

/** Exactly what the customer apps write (rideService.ts buildCancelUpdate), with any amount. */
const appCancel = (uid, id, cancellationFee, over = {}, serverTime = ['cancelledAt', 'updatedAt']) =>
  write(uid, `bookings/${id}`, { status: 'Cancelled', cancelReason: 'Changed my plans', cancellationFee, cancelledBy: 'customer', ...over }, serverTime);

const booking = (customerId, extra) => ({
  customerId, customer: 'E2E Rider', bookingId: `NC-${run}`, status: 'Confirmed', fare: 1500, tripType: 'One Way', service: 'Outstation', distanceKm: 130,
  rideTiming: 'scheduled', scheduledAt: TS.fromMillis(Date.now() + 20 * MIN), approvedAt: TS.now(), ...extra,
});

async function cancelled(name, extra, appAmount) {
  const uid = `rider_${name}_${run}`;
  const id = `cx_${name}_${run}`;
  await db.doc(`bookings/${id}`).set(booking(uid, extra));
  assert.equal(await appCancel(uid, id, appAmount), 200, `${name}: the app's own write is accepted`);
  // The live apps call reconcile right after cancelling (the API has no database triggers).
  const r = await call(uid, 'reconcile', { bookingId: id });
  assert.equal(r.ok, true, r.message);
  return until(async () => { const b = (await db.doc(`bookings/${id}`).get()).data(); return b.refund ? { id, uid, ...b } : null; }, { what: name });
}

test('the server calculates the fee, whatever amount the app wrote', async () => {
  const cases = [
    ['late_zero', {}, 0, 100, 'scheduled_late'],
    ['late_same', {}, 100, 100, 'scheduled_late'],
    ['early_500', { scheduledAt: TS.fromMillis(Date.now() + 5 * 3600000) }, 500, 0, 'scheduled_free'],
    ['local_arrived', { service: 'Local', distanceKm: 8, status: 'Assigned', assignedDriverId: 'dX', tripStage: 'Reached Pickup' }, 0, 50, 'local_driver_arrived'],
    ['local_waiting', { service: 'Local', distanceKm: 8 }, 100, 0, 'local_before_arrival'],
    ['instant_late', { rideTiming: 'now', status: 'Assigned', assignedDriverId: 'dX', assignedAt: TS.fromMillis(Date.now() - 10 * MIN) }, 0, 50, 'instant_late'],
    ['pending', { status: 'Pending', approvedAt: null }, 100, 0, 'scheduled_free'],
  ];
  for (const [name, extra, appAmount, expected, rule] of cases) {
    const b = await cancelled(name, extra, appAmount);
    assert.deepEqual([b.cancellationFee, b.cancellation.charge, b.cancellation.calculatedBy, b.cancellation.rule, b.cancelledBy], [expected, expected, 'server', rule, 'customer'], name);
    assert.equal(b.cancellation.appAmount, appAmount === expected ? undefined : appAmount, name);
  }
});

test('the refund and the bill use the server’s fee', async () => {
  const uid = `rider_paid_${run}`;
  const id = `cx_paid_${run}`;
  await db.doc(`bookings/${id}`).set(booking(uid, {}));
  await db.collection(`bookings/${id}/payment_transactions`).add({ amount: 500, method: 'Gateway', status: 'Success', kind: 'advance', collectorType: 'platform', paymentDate: TS.now() });
  assert.equal(await appCancel(uid, id, 0), 200);
  await call(uid, 'reconcile', { bookingId: id });
  const b = await until(async () => { const x = (await db.doc(`bookings/${id}`).get()).data(); return x.refund ? x : null; }, { what: 'refund' });
  assert.deepEqual([b.refund.status, b.refund.amount, b.cancellation.charge], ['Pending', 400, 100]);
  const bills = await until(async () => { const s = await db.collection('invoices').where('bookingDocumentId', '==', id).get(); return s.empty ? null : s.docs.map((d) => d.data()); }, { what: 'bill', timeout: 20000 }).catch(() => []);
  for (const bill of bills) assert.notEqual(bill.total, 0, 'never billed from the amount the app wrote');
  // Running it again changes nothing.
  await call(uid, 'reconcile', { bookingId: id });
  assert.equal((await db.doc(`bookings/${id}`).get()).data().cancellation.charge, 100);
});

test('a changed app cannot forge who cancelled, when, or the server’s record', async () => {
  const uid = `rider_forge_${run}`;
  const id = `cx_forge_${run}`;
  await db.doc(`bookings/${id}`).set(booking(uid, {}));
  const before = (await db.doc(`bookings/${id}`).get()).data();
  const yesterday = new Date(Date.now() - 86400000);
  for (const [what, status] of [
    ['cancelled by the office', await appCancel(uid, id, 0, { cancelledBy: 'admin' })],
    ['cancelled by the system', await appCancel(uid, id, 0, { cancelledBy: 'system' })],
    ['a back-dated cancel time', await appCancel(uid, id, 0, { cancelledAt: yesterday }, ['updatedAt'])],
    ['a back-dated update time', await appCancel(uid, id, 0, { updatedAt: yesterday }, ['cancelledAt'])],
    ['no cancel time', await appCancel(uid, id, 0, {}, ['updatedAt'])],
    ['an amount above the limit', await appCancel(uid, id, 501)],
    ['a refund record', await appCancel(uid, id, 0, { refund: 'x' })],
    ['a cancellation record', await appCancel(uid, id, 0, { cancellation: 'x' })],
    ['someone else’s booking', await appCancel(`rider_other_${run}`, id, 0)],
  ]) assert.equal(status, 403, what);
  assert.deepEqual((await db.doc(`bookings/${id}`).get()).data(), before);
});

test('a cancellation the office makes keeps the office’s charge', async () => {
  await db.doc('admins/sfMaster').set({ role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Master' });
  const id = `cx_office_${run}`;
  await db.doc(`bookings/${id}`).set(booking(`rider_office_${run}`, {}));
  const r = await call('sfMaster', 'cancelBooking', { bookingId: id, reason: 'Vehicle problem', cancellationCharge: 250 });
  assert.equal(r.ok, true, r.message);
  await call('sfMaster', 'reconcile', { bookingId: id });
  const b = (await db.doc(`bookings/${id}`).get()).data();
  assert.deepEqual([b.cancellationFee, b.cancellation.charge, b.cancelledBy, b.cancellation.calculatedBy], [250, 250, 'admin', undefined]);
});

// ── View never changes anything ─────────────────────────────────────────────

const staffId = (uid, modules, extra = {}) => {
  const matrix = P.normalizeMatrix({ modules, ...extra });
  return db.doc(`admins/${uid}`).set({ role: 'admin', status: 'active', accountStatus: 'Active', staffRole: 'individual', name: uid, permissions: P.permissionsOf(matrix), staffAccess: matrix, dutyPermissions: [] });
};

test('server functions refuse a View right and accept the editing right', async () => {
  await db.doc('admins/sfMaster').set({ role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Master' });
  await staffId('sfViewer', { Settings: ['view', 'export'], Support: ['view', 'export'], Bookings: ['view'], 'Partners & Fleet': ['view'], Vendors: ['view'], 'Vendor Drivers': ['view'], Vehicles: ['view'] });
  await staffId('sfEditor', { Support: ['view', 'edit'], Bookings: ['view', 'edit'], 'Vendor Drivers': ['view', 'edit'] });
  await db.doc('admins/sfOffice').set({ role: 'admin', status: 'active', staffRole: 'office_manager', name: 'Office', permissions: ['operations', 'engagement', 'system'] });
  await db.doc(`support_tickets/tk_${run}`).set({ status: 'Open', customerName: 'x' });
  await db.doc(`vendors/sfVendor_${run}`).set({ status: 'APPROVED', companyName: 'SF Fleet' });
  const denied = async (uid, name, data) => {
    const r = await call(uid, name, data);
    assert.equal(r.ok, false, `${uid} ${name} should be refused`);
    assert.equal(r.status, 'PERMISSION_DENIED', `${uid} ${name}: ${r.status} ${r.message}`);
  };
  const reaches = async (uid, name, data) => {
    const r = await call(uid, name, data);
    assert.notEqual(r.status, 'PERMISSION_DENIED', `${uid} ${name}: ${r.message}`);
  };
  const support = { ticketId: `tk_${run}`, status: 'In Progress', note: '', notifyCustomer: false };
  const link = { kind: 'driver', toVendorId: `sfVendor_${run}`, phone: '+919800011111' };
  const pay = { bookingId: `cx_office_${run}`, amount: 10 };
  for (const [name, data] of [['updateSupportRequest', support], ['adminCreatePartnerLink', link], ['createBookingPaymentLink', pay]]) await denied('sfViewer', name, data);
  assert.equal((await db.doc(`support_tickets/tk_${run}`).get()).data().status, 'Open');
  for (const uid of ['sfEditor', 'sfMaster']) {
    await reaches(uid, 'updateSupportRequest', support);
    await reaches(uid, 'adminCreatePartnerLink', link);
    await reaches(uid, 'createBookingPaymentLink', pay);
  }
  await reaches('sfOffice', 'updateSupportRequest', support);
  // Assigning a sign-in role belongs to the Master account only, whatever the token says. (The server does not publish
  // this function today, so it is run directly.)
  const admin = H.admin;
  const { setUserRole } = require('../lib/auth');
  await admin.auth().createUser({ uid: `sfTarget_${run}` }).catch(() => null);
  const assign = (uid, role) => setUserRole.run({ auth: { uid, token: { role: 'admin' } }, data: { uid: `sfTarget_${run}`, role } });
  for (const uid of ['sfViewer', 'sfEditor', 'sfOffice', 'sfNobody']) await assert.rejects(assign(uid, 'admin'), (e) => e.code === 'permission-denied', uid);
  assert.equal((await admin.auth().getUser(`sfTarget_${run}`)).customClaims, undefined);
  assert.deepEqual(await assign('sfMaster', 'customer'), { ok: true });
});

test('a view-only Staff ID cannot write office settings directly', async () => {
  await db.doc('settings/operations').set({ pickupRadiusKm: 3 }, { merge: true });
  for (const path of ['settings/operations', 'settings/security', 'settings/config', 'settings/tax_policy', `vehicle_categories/sf_${run}`, `services/sf_${run}`, `locations/sf_${run}`]) {
    assert.equal(await write('sfViewer', path, { note: 'x' }), 403, path);
    assert.equal(await write('sfMaster', path, { note: 'x' }), 200, `${path} (Master)`);
  }
  assert.equal(await write('sfOffice', 'settings/operations', { note: 'y' }), 200, 'role-based staff keep what they had');
});

test.after(async () => { await db.terminate(); });
