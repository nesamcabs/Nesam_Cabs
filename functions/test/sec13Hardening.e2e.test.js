// SEC-13 regression tests (Phase 0, 11 Dec 2026): authorisation bypasses found while publishing the strict identity rules.
// Runs with the identity suite (npm run test:e2e:identity), against local Auth + Firestore emulators and the repository's
// firestore.rules. Every record is made up; no service credential may be set.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const PROJECT = process.env.GCLOUD_PROJECT || '';
for (const host of [process.env.FIRESTORE_EMULATOR_HOST, process.env.FIREBASE_AUTH_EMULATOR_HOST]) {
  if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host || '')) throw new Error('Run inside local emulators only.');
}
if (!/^demo-/.test(PROJECT)) throw new Error('A demo- project is required.');
if (process.env.NESAM_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT || process.env.GOOGLE_APPLICATION_CREDENTIALS) throw new Error('No service credentials may be set.');
process.env.IDENTITY_HMAC_KEY = 'test-only-identity-key-not-a-real-secret-0001';

const lib = path.resolve(__dirname, process.env.IDENTITY_LIB || '../lib');
const { db } = require(path.join(lib, 'admin.js'));
// The lib's own copy of the Admin SDK, so the sentinels written are its own classes.
const { FieldValue } = require(path.join(lib, '..', 'node_modules', 'firebase-admin', 'lib', 'firestore', 'index.js'));
const reg = require(path.join(lib, 'identityRegistration.js'));
const { assertDriverEligible } = require(path.join(lib, 'eligibility.js'));
const { scheduleConfigOf, trustedLicenceExpiry } = require(path.join(lib, 'domain/eligibility.js'));
const { takeOfflineForExpiredPaper, runDocumentExpiryReminders } = require(path.join(lib, 'jobs.js'));
const appSdk = require('../../admin/node_modules/firebase/app');
const fsSdk = require('../../admin/node_modules/firebase/firestore');

let apps = 0;
function client(uid, phone) {
  const app = appSdk.initializeApp({ projectId: PROJECT, apiKey: 'fake' }, `h${apps++}`);
  const store = fsSdk.getFirestore(app);
  const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
  fsSdk.connectFirestoreEmulator(store, host, Number(port), { mockUserToken: { sub: uid, user_id: uid, ...(phone ? { phone_number: phone } : {}) } });
  return store;
}
const update = (uid, p, data, phone) => fsSdk.updateDoc(fsSdk.doc(client(uid, phone), p), data);
const read = (uid, p, phone) => fsSdk.getDoc(fsSdk.doc(client(uid, phone), p));
// A refusal only because the rules ran out of their 1,000-expression budget proves nothing: the same test as
// identity.e2e.test.js (the LAST report of each statement of the operation attempted counts).
function stoppedByLimit(message) {
  const reports = [...String(message).replace(/\s+/g, ' ').matchAll(/(false|maximum of 1000 expressions to evaluate has been reached\.|evaluation error at L\d+:\d+|Null value error\.) for '(\w+)' @ (L\d+)/g)];
  if (!reports.length) return /maximum of 1000 expressions/.test(message);
  const operation = reports[reports.length - 1][2];
  const last = new Map(reports.filter((r) => r[2] === operation).map((r) => [r[3], r[1]]));
  return [...last.values()].some((v) => v.startsWith('maximum'));
}
const denied = (job, label) => assert.rejects(job, (e) => {
  assert.ok(!stoppedByLimit(e.message), `${label}: refused only by the rule size limit`);
  return e.code === 'permission-denied';
}, `${label} must be refused by the rules`);
const as = (uid, phone, data) => ({ data, auth: { uid, token: phone ? { phone_number: phone } : {} } });

let n = 0;
const phoneNo = () => `+9191000${String(++n).padStart(5, '0')}`;
const lic = (i) => `TN0920210${String(i).padStart(6, '0')}`;
const ts = () => fsSdk.serverTimestamp();
const dayMs = 86400000;
const iso = (ms) => new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10);
const cfg = scheduleConfigOf({});

test.before(async () => {
  await db.doc('admins/master').set({ role: 'admin', status: 'active', name: 'Master', staffRole: 'super_admin' });
  await db.doc('vendors/fleetH').set({ status: 'APPROVED', companyName: 'Fleet H' });
});

test('a partner with a pre-approved invitation cannot approve its own account; it submits for review', async () => {
  const phone = phoneNo();
  await db.doc(`vendor_invites/${phone}`).set({ phone, preApproved: true, companyName: 'Invited Travels' });
  const vehicles = [{ vehicleNumber: 'TN09AB1234', category: 'Sedan' }];
  await db.doc('vendors/vh1').set({
    uid: 'vh1', role: 'vendor', phone, status: 'INCOMPLETE', createdAt: FieldValue.serverTimestamp(),
    business: { vendorName: 'Owner', businessName: 'Invited Travels' }, payoutSummary: {}, fleet: { vehicles },
  });
  await denied(update('vh1', 'vendors/vh1', { status: 'APPROVED', submittedAt: ts(), updatedAt: ts() }, phone), 'partner writes APPROVED itself');
  await denied(update('vh1', 'vendors/vh1', { status: 'Approved', updatedAt: ts() }, phone), 'partner writes the older Approved spelling');
  await denied(update('vh1', 'vendors/vh1', { verified: true, updatedAt: ts() }, phone), 'partner marks itself verified');
  await update('vh1', 'vendors/vh1', { status: 'PENDING_APPROVAL', submittedAt: ts(), updatedAt: ts() }, phone);
  assert.equal((await db.doc('vendors/vh1').get()).data().status, 'PENDING_APPROVAL', 'the legitimate submission still works');
});

test('the office-approved licence date is held apart; neither the driver nor the fleet can write it', async () => {
  const phone = phoneNo();
  const until = iso(Date.now() + 40 * dayMs);
  await db.doc(`driver_invites/${phone}`).set({
    phone, vendorId: 'fleetH', vendorName: 'Fleet H', licenseNumber: lic(1), licenseExpiry: until, preApproved: true, approvalStatus: 'Approved',
  });
  const out = await reg.submitDriverRegistration.run(as('dh1', phone, {
    profile: { name: 'Hardening Driver', licenseNumber: lic(1), licenseExpiry: '2099-12-31', licenseInfo: { number: lic(1), expiryDate: '2099-12-31', frontPhotoUrl: 'x' } },
  }));
  assert.equal(out.status, 'Approved');
  const rec = (await db.doc('drivers/dh1').get()).data();
  assert.deepEqual([rec.licenseExpiry, rec.verifiedLicenseExpiry], [until, until], 'the invitation the office approved sets the date, not the request');

  await denied(update('dh1', 'drivers/dh1', { verifiedLicenseExpiry: '2099-12-31', updatedAt: ts() }, phone), 'driver writes the approved date');
  await denied(update('dh1', 'drivers/dh1', { verifiedLicenseExpiry: '2099-12-31', licenseExpiry: '2099-12-31', docStatus: 'Pending', updatedAt: ts() }, phone), 'driver writes both dates with a renewal');
  await denied(update('fleetH', 'drivers/dh1', { verifiedLicenseExpiry: '2099-12-31', updatedAt: ts() }), 'fleet writes the approved date');
  // The Master (an approver) may correct it.
  await update('master', 'drivers/dh1', { verifiedLicenseExpiry: until, updatedAt: ts() });
});

test('a renewed licence date typed in the app does not count for duties until the office approves it', async () => {
  const phone = phoneNo();
  const approvedUntil = iso(Date.now() + 2 * dayMs);
  await reg.submitDriverRegistration.run(as('dh2', phone, { profile: { name: 'Renewing Driver', licenseNumber: lic(2), licenseExpiry: approvedUntil, licenseInfo: { number: lic(2), frontPhotoUrl: 'x' } } }));
  // The office approves (as the admin does: status, documents and the date it saw).
  await db.doc('drivers/dh2').update({ status: 'Approved', docStatus: 'Approved', verified: true, verifiedLicenseExpiry: approvedUntil });
  // The app's renewal path stays open (older app builds use it): new date, documents back to review.
  await update('dh2', 'drivers/dh2', { licenseExpiry: '2031-12-31', 'licenseInfo.expiryDate': '2031-12-31', docStatus: 'Pending', submittedAt: ts(), updatedAt: ts() }, phone);
  const rec = (await db.doc('drivers/dh2').get()).data();
  assert.equal(rec.status, 'Approved');
  assert.equal(trustedLicenceExpiry(rec), approvedUntil, 'duty checks use the approved date');
  const booking = { pickupAt: new Date(Date.now() + 5 * dayMs), tripType: 'oneway', status: 'Pending' };
  assert.throws(() => assertDriverEligible(rec, booking, cfg), (e) => e.details?.code === 'licence-expires' && /waiting for NESAM to verify/.test(e.message));
  // Once the office approves the renewal, the new date counts.
  await db.doc('drivers/dh2').update({ docStatus: 'Approved' });
  const approved = (await db.doc('drivers/dh2').get()).data();
  assert.equal(trustedLicenceExpiry(approved), '2031-12-31');
  assert.doesNotThrow(() => assertDriverEligible(approved, booking, cfg));
});

test('the heartbeat keeps the approved date beside the driver\'s own, and never takes it from an unreviewed upload', async () => {
  const phone = phoneNo();
  const first = iso(Date.now() + 300 * dayMs);
  await reg.submitDriverRegistration.run(as('dh3', phone, { profile: { name: 'Older Record', licenseNumber: lic(3), licenseExpiry: first, licenseInfo: { number: lic(3), frontPhotoUrl: 'x' } } }));
  // An approval made before verifiedLicenseExpiry existed.
  await db.doc('drivers/dh3').update({ status: 'Approved', docStatus: 'Approved', verifiedLicenseExpiry: FieldValue.delete() });
  await runDocumentExpiryReminders();
  assert.equal((await db.doc('drivers/dh3').get()).data().verifiedLicenseExpiry, first, 'filled in from the approved record');
  await update('dh3', 'drivers/dh3', { licenseExpiry: '2035-01-01', docStatus: 'Pending', updatedAt: ts() }, phone);
  await runDocumentExpiryReminders();
  const rec = (await db.doc('drivers/dh3').get()).data();
  assert.deepEqual([rec.licenseExpiry, rec.verifiedLicenseExpiry, trustedLicenceExpiry(rec)], ['2035-01-01', first, first]);
});

test('presence is one of the app\'s three states, and "On Trip" without a duty does not escape the expired-paper rule', async () => {
  const phone = phoneNo();
  await reg.submitDriverRegistration.run(as('dh4', phone, { profile: { name: 'Presence Driver', licenseNumber: lic(4), licenseExpiry: iso(Date.now() + 90 * dayMs), licenseInfo: { number: lic(4), frontPhotoUrl: 'x' } } }));
  await db.doc('drivers/dh4').update({ status: 'Approved', docStatus: 'Approved' });
  await denied(update('dh4', 'drivers/dh4', { presenceStatus: 'Busy', updatedAt: ts() }, phone), 'an unknown presence value');
  await denied(update('dh4', 'drivers/dh4', { presenceStatus: 'Approved', updatedAt: ts() }, phone), 'a status word as presence');
  for (const p of ['Online', 'On Trip', 'Offline', 'On Trip']) await update('dh4', 'drivers/dh4', { presenceStatus: p, lastSeenAt: ts(), updatedAt: ts() }, phone);
  assert.equal(await takeOfflineForExpiredPaper('dh4', 'driving licence', '01 Dec 2026'), true, 'no duty: taken offline');
  assert.equal((await db.doc('drivers/dh4').get()).data().presenceStatus, 'Offline');
  await db.doc('drivers/dh4').update({ presenceStatus: 'On Trip' });
  await db.doc('bookings/bh4').set({ assignedDriverId: 'dh4', status: 'Ongoing', bookingId: 'NSM-900004' });
  assert.equal(await takeOfflineForExpiredPaper('dh4', 'driving licence', '01 Dec 2026'), false, 'a real running trip is never interrupted');
});

test('the private papers on an invitation stay readable by the reviewing office only', async () => {
  const phone = phoneNo();
  await db.doc(`driver_invite_private/${phone}`).set({ vendorId: 'fleetH', identity: { aadhaarNumber: '000000000000' } });
  const snap = await read('master', `driver_invite_private/${phone}`);
  assert.equal(snap.exists(), true, 'the office reads them (the block survives the strict rules)');
  await denied(read('dx9', `driver_invite_private/${phone}`, phone), 'the invited phone itself');
  await denied(read('fleetH', `driver_invite_private/${phone}`), 'the fleet');
});

test('nobody writes or withdraws an invitation, or creates a driver or a car, from a browser or app', async () => {
  const phone = phoneNo();
  const set = (uid, p, data, ph) => fsSdk.setDoc(fsSdk.doc(client(uid, ph), p), data);
  await denied(set('master', `driver_invites/${phone}`, { phone, licenseNumber: lic(7), preApproved: true, approvalStatus: 'Approved' }), 'Master writes an invitation');
  await denied(set('fleetH', `driver_invites/${phone}`, { phone, vendorId: 'fleetH', licenseNumber: lic(7) }), 'fleet writes an invitation');
  await denied(set('dh7', 'drivers/dh7', { uid: 'dh7', role: 'driver', status: 'Pending', licenseNumber: lic(7), docStatus: 'Pending' }, phone), 'a driver record from the app');
  await denied(set('master', 'drivers/dh8', { uid: 'dh8', role: 'driver', status: 'Approved', licenseNumber: lic(8) }), 'a driver record from the admin browser');
  await denied(set('fleetH', 'vehicles/vh9', { vendorId: 'fleetH', vehicleNumber: 'TN09ZZ0009', docStatus: 'Pending' }), 'a car from the fleet app');
  await db.doc(`driver_invites/${phone}`).set({ phone, vendorId: 'fleetH', licenseNumber: lic(7), preApproved: false });
  await denied(fsSdk.deleteDoc(fsSdk.doc(client('fleetH'), `driver_invites/${phone}`)), 'fleet deletes an invitation directly');
  await denied(update('fleetH', `driver_invites/${phone}`, { licenseNumber: lic(77) }), 'fleet changes the held licence number');
  await denied(update('fleetH', `driver_invites/${phone}`, { preApproved: true }), 'fleet pre-approves its own driver');
  await update('fleetH', `driver_invites/${phone}`, { name: 'Corrected Name' });
});

test('SEC-01: a staff member required to use two-step sign-in reaches nothing without the second factor', async () => {
  await db.doc('admins/mfa1').set({ role: 'admin', status: 'active', name: 'Two Step', staffRole: 'super_admin', mfaRequired: true });
  const store = (factor) => {
    const app = appSdk.initializeApp({ projectId: PROJECT, apiKey: 'fake' }, `m${apps++}`);
    const s = fsSdk.getFirestore(app);
    const [host, port] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
    fsSdk.connectFirestoreEmulator(s, host, Number(port), { mockUserToken: { sub: 'mfa1', user_id: 'mfa1', ...(factor ? { firebase: { sign_in_provider: 'password', sign_in_second_factor: factor } } : {}) } });
    return s;
  };
  await denied(fsSdk.getDoc(fsSdk.doc(store(null), 'drivers/dh1')), 'password only');
  assert.equal((await fsSdk.getDoc(fsSdk.doc(store('totp'), 'drivers/dh1'))).exists(), true, 'with the authenticator code');
  const { requireAdmin } = require(path.join(lib, 'shared.js'));
  await assert.rejects(requireAdmin({ uid: 'mfa1', token: {} }), (e) => e.details?.code === 'mfa-required');
  assert.equal((await requireAdmin({ uid: 'mfa1', token: { firebase: { sign_in_second_factor: 'totp' } } })).isSuper, true);
  assert.equal((await requireAdmin({ uid: 'master', token: {} })).isSuper, true, 'everyone else is unchanged (off by default)');
});

test.after(async () => {
  await Promise.all(appSdk.getApps().map((a) => appSdk.deleteApp(a).catch(() => undefined)));
  await db.terminate();
});
