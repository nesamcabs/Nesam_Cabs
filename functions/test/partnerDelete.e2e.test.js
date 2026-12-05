// "Delete ID" end to end: refusals, erase, close. Emulator only (demo project).
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, call } = require('./helpers.e2e');

const stamp = Date.now().toString(36);
const master = `del_master_${stamp}`;
const staff = `del_staff_${stamp}`;
const driver = (id, extra = {}) => db.doc(`drivers/${id}`).set({ name: 'Delete Me', status: 'Approved', accountStatus: 'Active', presenceStatus: 'Offline', vendorId: '', ...extra });

test.before(async () => {
  // A record with no staffRole and no access fields is the Master account; a Staff ID is "individual".
  await db.doc(`admins/${master}`).set({ role: 'admin', status: 'active', name: 'Master' });
  await db.doc(`admins/${staff}`).set({ role: 'admin', status: 'active', staffRole: 'individual', permissions: ['people'], name: 'Staff' });
});

test('only the Master account can delete', async () => {
  const id = `del_a_${stamp}`;
  await driver(id);
  const r = await call(staff, 'officeDeleteDriver', { driverId: id, reason: 'Added by mistake' });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal((await db.doc(`drivers/${id}`).get()).exists, true);
});

test('an open duty stops it and nothing changes', async () => {
  const id = `del_b_${stamp}`;
  await driver(id);
  await db.doc(`bookings/del_live_${stamp}`).set({ assignedDriverId: id, status: 'Assigned' });
  const check = await call(master, 'officeDeleteDriver', { driverId: id, dryRun: true });
  assert.equal(check.data.blockers.length, 1, JSON.stringify(check));
  const r = await call(master, 'officeDeleteDriver', { driverId: id, reason: 'Added by mistake' });
  assert.equal(r.ok, false);
  assert.equal((await db.doc(`drivers/${id}`).get()).data().accountStatus, 'Active');
});

test('an unused ID is erased', async () => {
  const id = `del_c_${stamp}`;
  await driver(id);
  await db.doc(`driver_private/${id}`).set({ bank: {} });
  const r = await call(master, 'officeDeleteDriver', { driverId: id, reason: 'Added by mistake' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.mode, 'erase');
  assert.equal((await db.doc(`drivers/${id}`).get()).exists, false);
  assert.equal((await db.doc(`driver_private/${id}`).get()).exists, false);
});

test('an ID with past trips is closed and its records stay', async () => {
  const id = `del_d_${stamp}`;
  await driver(id);
  await db.doc(`bookings/del_done_trip_${stamp}`).set({ assignedDriverId: id, status: 'Completed' });
  const r = await call(master, 'officeDeleteDriver', { driverId: id, reason: 'Driver left' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.mode, 'close');
  const d = (await db.doc(`drivers/${id}`).get()).data();
  assert.equal(d.accountStatus, 'Closed');
  assert.equal(d.status, 'Suspended');
  assert.ok(d.deletedAt);
});
