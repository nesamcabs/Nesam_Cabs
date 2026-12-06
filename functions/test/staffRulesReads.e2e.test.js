// Firestore rules for the reads that carry partner payouts, cash in hand and bank details (6 Dec).
// Real rules, real client SDK: a staff member without the right must be refused, with it allowed.
// Run with the demo-nesam Auth + Firestore emulators:
//   npx firebase-tools@13 emulators:exec --config ../firebase.e2e.json --project demo-nesam --only auth,firestore "node --test test/staffRulesReads.e2e.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');
if (process.env.GCLOUD_PROJECT !== 'demo-nesam' || !process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error('Run only with demo-nesam Auth and Firestore emulators.');
}
const path = require('node:path');
const { db } = require('../lib/admin');
const { getAuth } = require('firebase-admin/auth');
const client = (m) => require(path.join(__dirname, '..', '..', 'admin', 'node_modules', m));
const { initializeApp, deleteApp } = client('firebase/app');
const { getAuth: clientAuth, signInWithCustomToken, connectAuthEmulator } = client('firebase/auth');
const { getFirestore, connectFirestoreEmulator, collection, collectionGroup, doc, getDoc, getDocs, query, where, orderBy, limit } = client('firebase/firestore');

const [fsHost, fsPort] = process.env.FIRESTORE_EMULATOR_HOST.split(':');
const apps = [];

// Staff IDs carry their own matrix (config/permissions.ts normalizeMatrix shape).
const matrix = (modules, sensitive = {}) => ({
  modules, accountControls: {}, bankLimit: 0, sensitive, privacy: {}, fleetSwap: {}, partnerRights: {}, leads: {},
});
const USERS = {
  master: { staffRole: 'super_admin' },
  booking: { staffRole: 'individual', staffAccess: matrix({ Dashboard: ['view'], Bookings: ['view', 'create', 'edit'] }) },
  dispatch: { staffRole: 'individual', staffAccess: matrix({ Dashboard: ['view'], Bookings: ['view', 'edit', 'approve'] }, { vendorPayout: true }) },
  accounts: { staffRole: 'individual', staffAccess: matrix({ Dashboard: ['view'], Accounts: ['view', 'approve'] }, { vendorPayout: true, bankDetails: true }) },
};

async function open(name) {
  const app = initializeApp({ apiKey: 'demo', projectId: 'demo-nesam' }, `${name}-${Date.now()}`);
  apps.push(app);
  const auth = clientAuth(app);
  connectAuthEmulator(auth, `http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
  await signInWithCustomToken(auth, await getAuth().createCustomToken(`rules-${name}`));
  const fs = getFirestore(app);
  connectFirestoreEmulator(fs, fsHost, Number(fsPort));
  return fs;
}
const denied = (p) => assert.rejects(p, (e) => /permission|insufficient/i.test(String(e.code || e.message)));

test.before(async () => {
  for (const [name, extra] of Object.entries(USERS)) {
    await db.doc(`admins/rules-${name}`).set({ role: 'admin', status: 'active', accountStatus: 'Active', name, ...extra });
  }
  await db.doc('local_shifts/s1').set({ driverId: 'd1', vendorId: 'v1', status: 'Active', stats: { cashInHand: 500 } });
  await db.doc('marketplace_trips/m1/bids/b1').set({ vendorId: 'v1', amount: 900, status: 'Pending Review' });
  await db.doc('partner_requests/r-cancel').set({ type: 'cancellation', status: 'Pending', partyId: 'd1', createdAt: new Date() });
  await db.doc('partner_requests/r-bank').set({ type: 'bank_change', status: 'Pending', partyId: 'd1', accountNumber: '123456789012', createdAt: new Date() });
});
test.after(async () => { await Promise.all(apps.map((a) => deleteApp(a).catch(() => undefined))); });

test('bids across all trips: only staff with the payout right', async () => {
  const bids = (fs) => getDocs(collectionGroup(fs, 'bids'));
  await denied(bids(await open('booking')));
  assert.equal((await bids(await open('dispatch'))).size, 1);
  assert.equal((await bids(await open('master'))).size, 1);
});

test('local duties: only staff with the payout right', async () => {
  await denied(getDoc(doc(await open('booking'), 'local_shifts/s1')));
  await denied(getDocs(query(collection(await open('booking'), 'local_shifts'), limit(5))));
  assert.equal((await getDoc(doc(await open('dispatch'), 'local_shifts/s1'))).exists(), true);
  assert.equal((await getDoc(doc(await open('master'), 'local_shifts/s1'))).exists(), true);
});

test('partner requests: a bank change (full account number) needs the bank-details right', async () => {
  const everything = (fs) => getDocs(query(collection(fs, 'partner_requests'), orderBy('createdAt', 'desc'), limit(400)));
  const safeOnly = (fs) => getDocs(query(collection(fs, 'partner_requests'), where('type', 'in', ['cancellation', 'document_renewal']), limit(400)));

  const booking = await open('booking');
  await denied(everything(booking));
  await denied(getDoc(doc(booking, 'partner_requests/r-bank')));
  assert.deepEqual((await safeOnly(booking)).docs.map((d) => d.id), ['r-cancel']);

  const dispatch = await open('dispatch'); // payout right but not bank details
  await denied(getDoc(doc(dispatch, 'partner_requests/r-bank')));
  assert.equal((await getDoc(doc(dispatch, 'partner_requests/r-cancel'))).exists(), true);

  for (const who of ['accounts', 'master']) {
    const fs = await open(who);
    assert.equal((await everything(fs)).size, 2, `${who} sees both kinds`);
    assert.equal((await getDoc(doc(fs, 'partner_requests/r-bank'))).exists(), true);
  }
});
