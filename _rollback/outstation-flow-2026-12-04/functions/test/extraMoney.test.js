// Extra money complaints over the in-memory database (test/support/memoryDb.js): one complaint per booking, who is told,
// and the office follow-up. Run: npm run build && node --test test/extraMoney.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const X = require('../lib/extraMoney');
const { getNesamStar } = require('../lib/nesamStar');

const request = (uid, data = {}) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });

function world(t, booking) {
  return install(t, {
    'admins/admin1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'settings/config': { smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    'settings/operations': { bookingRules: {} },
    'drivers/d1': { name: 'Suresh Kumar', vendorId: 'v1' },
    'vendors/v1': { companyName: 'Fleet One' },
    'bookings/bk1': { bookingId: 'NSM1001', assignedDriverId: 'd1', assignedDriverName: 'Suresh Kumar', assignedVendorId: 'v1', customerId: 'c1', customer: 'Anitha', createdAt: Timestamp.now(), ...booking },
  });
}
const RATED = { status: 'Completed', rating: 1, ratingReason: 'Asked for extra money', ratingFeedback: 'Asked 200 more at the drop' };
const CANCELLED = { status: 'Cancelled', cancelledBy: 'customer', cancelReason: 'Driver asked for extra money' };
const titles = (db, inbox) => db.list(inbox).map((n) => n.title);

for (const [name, booking, source] of [['rating', RATED, 'rating'], ['cancellation', CANCELLED, 'cancellation'], ['3-star tag', { status: 'Completed', rating: 3, ratingTags: ['Asked for extra money'] }, 'rating']]) {
  test(`${name}: filed once, and the driver, vendor and office are told once`, async (t) => {
    const db = world(t, booking);
    assert.equal(await X.fileExtraMoneyComplaint('bk1'), true);
    await X.fileExtraMoneyComplaint('bk1');
    assert.equal(db.get('extra_money_complaints/bk1').source, source);
    assert.equal(db.list('driver_notifications').length, 1);
    assert.equal(db.list('vendor_notifications').length, 1);
    assert.equal(db.list('admin_notifications').length, 1);
    assert.deepEqual(titles(db, 'driver_notifications'), ['Complaint: extra money']);
    // Neither partner is told who complained or what they wrote.
    for (const inbox of ['driver_notifications', 'vendor_notifications']) assert.doesNotMatch(db.list(inbox)[0].message, /Anitha|200/);
  });
}

test('no complaint for other reasons, or an office cancellation', async (t) => {
  const db = world(t, { status: 'Completed', rating: 1, ratingReason: 'Rash or unsafe driving' });
  assert.equal(await X.fileExtraMoneyComplaint('bk1'), false);
  db.store.set('bookings/bk1', { ...db.get('bookings/bk1'), ...CANCELLED, cancelledBy: 'admin' });
  assert.equal(await X.fileExtraMoneyComplaint('bk1'), false);
  assert.equal(db.list('driver_notifications').length, 0);
});

test('office lists and closes it; a dismissed complaint leaves the star panel', async (t) => {
  world(t, RATED);
  await X.fileExtraMoneyComplaint('bk1');
  const { complaints } = await X.listExtraMoneyComplaints.run(request('admin1'));
  assert.equal(complaints[0].bookingCode, 'NSM1001');
  assert.equal((await getNesamStar.run(request('d1'))).extraMoney, 1);
  await assert.rejects(X.reviewExtraMoneyComplaint.run(request('admin1', { complaintId: 'bk1', status: 'Dismissed' })));
  await X.reviewExtraMoneyComplaint.run(request('admin1', { complaintId: 'bk1', status: 'Dismissed', note: 'Toll, shown in the booking' }));
  assert.equal((await getNesamStar.run(request('d1'))).extraMoney, 0);
  await assert.rejects(X.listExtraMoneyComplaints.run(request('d1')));
});
