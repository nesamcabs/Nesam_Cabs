// DVF-14 (11 Dec 2026): SOS is on unless the office switches it off, a fleet driver's partner is told at once, the driver
// is told honestly what was reached, and an SOS nobody marks handled is sent again after a few minutes, once.
// In-memory database. No office contacts are saved, so no e-mail or WhatsApp is ever sent.
// Run: npm run build && node --test test/dvf14Sos.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const U = require('../lib/updates');

const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });

function world(t, updates) {
  return install(t, {
    'settings/config': { companyName: 'Nesam Cabs', smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false },
    ...(updates ? { 'settings/updates': updates } : {}),
    'admins/a1': { role: 'admin', status: 'active', staffRole: 'super_admin', name: 'Office' },
    'drivers/dF': { status: 'Approved', name: 'Fleet Driver', phone: '+919800000001', vendorId: 'v1' },
    'drivers/dO': { status: 'Approved', name: 'Owner Driver', phone: '+919800000002', vendorId: '' },
    'vendors/v1': { status: 'APPROVED', companyName: 'Fleet One' },
    'bookings/bk1': { bookingId: 'NSM500004', status: 'Ongoing', assignedDriverId: 'dF', assignedVendorId: 'v1', assignedVehicleNumber: 'TN59AA0002', tripType: 'One Way' },
  });
}
const sos = (uid, extra = {}) => U.raiseDriverSos.run(request(uid, { tripCode: 'NSM500004', lat: 10.01, lng: 77.47, ...extra }));
const inbox = (db, type, id) => db.list(`${type}_notifications`).filter((n) => !id || n.recipientId === id);

test('DVF-14: SOS works with no setting saved (on by default)', async (t) => {
  world(t);
  const r = await sos('dO');
  assert.equal(r.sent, true);
});

test('DVF-14: the office can still switch the driver SOS off', async (t) => {
  world(t, { sos: { driverSos: false } });
  await assert.rejects(sos('dO'), /not switched on/);
});

test('DVF-14: a fleet driver’s SOS reaches the partner at once, and the reply says what was reached', async (t) => {
  const db = world(t);
  const r = await sos('dF', { incident: 'accident' });
  assert.deepEqual(r.reached, { officeInbox: true, officeContacts: 0, vendor: true });
  const toVendor = inbox(db, 'vendor', 'v1');
  assert.equal(toVendor.length, 1);
  assert.match(toVendor[0].title, /SOS from your driver/);
  assert.match(toVendor[0].message, /Accident on trip NSM500004/);
  const alert = db.list('sos_alerts')[0];
  assert.equal(alert.incident, 'accident');
  assert.equal(alert.vendorId, 'v1');
  assert.equal(inbox(db, 'admin').filter((n) => /SOS/.test(n.title)).length >= 1, true, 'office inbox told');
});

test('DVF-14: an owner driver’s SOS tells no partner; no contact reached is reported as such', async (t) => {
  const db = world(t);
  const r = await sos('dO');
  assert.deepEqual(r.reached, { officeInbox: true, officeContacts: 0, vendor: false });
  assert.equal(inbox(db, 'vendor').length, 0);
});

test('DVF-14: an SOS still Open after 5 minutes is escalated once; a handled one is not', async (t) => {
  const db = world(t);
  await sos('dF');
  const alert = db.list('sos_alerts')[0];
  const raisedMs = Date.now();
  assert.equal((await U.runSosEscalation(raisedMs + 60000)).escalated, 0, 'not yet');
  assert.equal((await U.runSosEscalation(raisedMs + 6 * 60000)).escalated, 1);
  assert.equal((await U.runSosEscalation(raisedMs + 9 * 60000)).escalated, 0, 'only once');
  assert.ok(inbox(db, 'admin').some((n) => /not handled/.test(n.title)));
  assert.equal(inbox(db, 'vendor', 'v1').length, 2, 'the partner is told again');
  void alert;
});

test('DVF-14: a resolved SOS is never escalated', async (t) => {
  const db = world(t);
  await sos('dO');
  const [id] = [...db.store.keys()].filter((k) => k.startsWith('sos_alerts/'));
  db.store.set(id, { ...db.get(id), status: 'Resolved', createdAt: Timestamp.fromMillis(Date.now() - 20 * 60000) });
  assert.equal((await U.runSosEscalation()).escalated, 0);
});
