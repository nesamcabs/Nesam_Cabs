// Rules & Limits end to end on the emulators (demo project only, nothing here can reach production): who may save the rules,
// what is refused, what is recorded in the audit log, and that the server applies each rule it enforces — first with nothing
// saved (the usual values), then with a changed value. Run on its own: it changes settings/operations.
//
//   npm run test:e2e:partnerrules
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, TS, call, rest, tokenFor, FS, clientPatch, until } = H;

const { PARTNER_RULE_LIMITS, partnerRulesOf } = require('../lib/domain/partnerRules');
const { releaseDueLocalBookings } = require('../lib/marketplace');

const HOUR = 3600000;
const MIN = 60000;
const KEYS = Object.keys(PARTNER_RULE_LIMITS);
const DEFAULTS = Object.fromEntries(KEYS.map((k) => [k, PARTNER_RULE_LIMITS[k].def]));
const OPS = 'settings/operations';
const HERE = { lat: 10.0104, lng: 77.4768 };

const U = {
  master: 'prMaster', office: 'prOfficeRole', noSystem: 'prPricingRole', staffId: 'prStaffId', viewer: 'prStaffViewer', suspended: 'prSuspended', disabled: 'prDisabled',
  vendor: 'prVendor', owner: 'prOwner', fleetQueue: 'prFleetQueue', fleetBack: 'prFleetBack', rel: 'prRelVendor',
};

const ops = async () => (await db.doc(OPS).get()).data() ?? {};
const audits = async () => (await db.collection('audit_logs').where('action', '==', 'partner_rules_saved').get()).docs.map((d) => d.data()).sort((a, b) => a.meta.version - b.meta.version);

/** A save as the Admin page sends it: every rule, and the version it was looking at. */
async function save(uid, change, over = {}) {
  const now = await ops();
  return call(uid, 'savePartnerRules', { rules: { ...partnerRulesOf(now), ...change }, expectedVersion: now.partnerRulesVersion ?? 0, ...over });
}

/** Saves `change` as the Master (nothing to do when it is already in force). */
async function set(change) {
  const now = partnerRulesOf(await ops());
  if (Object.entries(change).every(([k, v]) => now[k] === v)) return;
  const r = await save(U.master, change);
  assert.equal(r.ok, true, r.message);
}

const usual = () => set(DEFAULTS);

async function refused(promise, pattern, what = '') {
  const r = await promise;
  assert.equal(r.ok, false, `${what} should be refused, got ${JSON.stringify(r.data)}`);
  if (pattern) assert.match(r.message, pattern, what);
  return r;
}

// Firestore REST: a write the way a browser or an app makes it, through firestore.rules.
const encode = (v) => (v === null ? { nullValue: null } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'object' ? { mapValue: { fields: encodeAll(v) } } : { stringValue: String(v) });
const encodeAll = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, encode(v)]));
async function write(uid, path, fields, mask = Object.keys(fields)) {
  const r = await fetch(`${FS}/${path}?${mask.map((k) => `updateMask.fieldPaths=${k}`).join('&')}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${await tokenFor(uid)}` }, body: JSON.stringify({ fields: encodeAll(fields) }),
  });
  return r.status;
}
async function remove(uid, path) {
  return (await fetch(`${FS}/${path}`, { method: 'DELETE', headers: { authorization: `Bearer ${await tokenFor(uid)}` } })).status;
}

const vehicle = (vendorId, driverId, number) => ({ vendorId, assignedDriverId: driverId, vehicleNumber: number, docStatus: 'Approved', status: 'Active', category: 'Sedan', make: 'Toyota', model: 'Etios', seatingCapacity: 4, insuranceExpiry: '2031-01-01', permitExpiry: '2031-01-01', fitnessExpiry: '2031-01-01' });
const docsOnFile = [{ path: 'vendor/x.jpg', name: 'x.jpg', contentType: 'image/jpeg' }];

test.before(async () => {
  await db.doc(OPS).delete();
  const staff = (name, extra) => ({ role: 'admin', status: 'active', name, ...extra });
  const settingsStaff = (actions, extra = {}) => staff('PR Staff ID', { staffRole: 'individual', accountStatus: 'Active', permissions: ['system'], staffAccess: { modules: { Settings: actions } }, ...extra });
  await db.doc(`admins/${U.master}`).set(staff('PR Master', { staffRole: 'super_admin' }));
  await db.doc(`admins/${U.office}`).set(staff('PR Office Manager', { staffRole: 'office_manager', permissions: ['system', 'operations'] }));
  await db.doc(`admins/${U.noSystem}`).set(staff('PR Pricing Desk', { staffRole: 'pricing_desk', permissions: ['pricing', 'operations'] }));
  // The most the Staff & Access screen can save for a Staff ID's Settings: view and export.
  await db.doc(`admins/${U.staffId}`).set(settingsStaff(['view', 'export']));
  await db.doc(`admins/${U.viewer}`).set(settingsStaff(['view']));
  await db.doc(`admins/${U.suspended}`).set(staff('PR Suspended', { staffRole: 'office_manager', permissions: ['system'], accountStatus: 'Suspended' }));
  await db.doc(`admins/${U.disabled}`).set({ ...staff('PR Left', { staffRole: 'office_manager', permissions: ['system'] }), status: 'disabled' });
  await db.doc(`vendors/${U.vendor}`).set({ status: 'APPROVED', companyName: 'PR Fleet', documents: { identityProof: { files: docsOnFile } }, fleet: { rcFiles: docsOnFile, insuranceFiles: docsOnFile, fcFiles: docsOnFile, permitFiles: docsOnFile, vehiclePhotos: docsOnFile } });
  await db.doc(`drivers/${U.owner}`).set({ status: 'Approved', vendorId: '', assignedVehicleId: 'prOwnVeh', name: 'PR Owner', presenceStatus: 'Online' });
  await db.doc('vehicles/prOwnVeh').set(vehicle('', U.owner, 'TN00PR0001'));
  for (const [uid, veh, number] of [[U.fleetQueue, 'prVehQ', 'TN00PR0002'], [U.fleetBack, 'prVehB', 'TN00PR0003']]) {
    await db.doc(`drivers/${uid}`).set({ status: 'Approved', vendorId: U.vendor, assignedVehicleId: veh, name: uid, presenceStatus: 'Online' });
    await db.doc(`vehicles/${veh}`).set(vehicle(U.vendor, uid, number));
  }
});

test.after(async () => { await db.terminate(); });

// ── Who may save ────────────────────────────────────────────────────────────

test('only office staff with the settings permission and Settings · edit can save', async () => {
  for (const uid of [U.noSystem, U.staffId, U.viewer, U.suspended, U.disabled, U.vendor, U.owner, 'prNobody']) {
    const r = await refused(save(uid, { minPayout: 700 }), null, uid);
    assert.equal(r.status, 'PERMISSION_DENIED', `${uid}: ${r.status} ${r.message}`);
  }
  const anonymous = await fetch(`${H.FN}/savePartnerRules`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: { rules: DEFAULTS, expectedVersion: 0 } }) });
  assert.equal((await anonymous.json()).error.status, 'UNAUTHENTICATED');
  assert.deepEqual([(await db.doc(OPS).get()).exists, (await audits()).length], [false, 0], 'nothing was saved or recorded');

  assert.equal((await save(U.master, { minPayout: 700 })).ok, true);
  assert.equal((await save(U.office, { minPayout: 800 })).ok, true);
  assert.deepEqual((await audits()).map((a) => [a.performedBy, a.performedByName]), [[U.master, 'PR Master'], [U.office, 'PR Office Manager']]);
});

test('no browser or app can write the rules directly, not even the Master; the other settings are saved as before', async () => {
  const before = await ops();
  for (const uid of [U.master, U.office]) {
    assert.equal(await write(uid, OPS, { partnerRules: { ...DEFAULTS, minPayout: 100 } }), 403, `${uid} replaces the rules`);
    assert.equal(await write(uid, OPS, { partnerRules: { minPayout: 100 } }, ['partnerRules.minPayout']), 403, `${uid} changes one rule`);
    assert.equal(await write(uid, OPS, {}, ['partnerRules']), 403, `${uid} removes the rules`);
    for (const field of ['partnerRulesVersion', 'partnerRulesUpdatedBy', 'partnerRulesUpdatedByName', 'partnerRulesUpdatedAt']) {
      assert.equal(await write(uid, OPS, { [field]: 99 }), 403, `${uid} writes ${field}`);
    }
    assert.equal(await remove(uid, OPS), 403, `${uid} deletes the document`);
  }
  assert.deepEqual(await ops(), before);
  // The way the admin's other settings cards save (a merge of their own fields).
  assert.equal(await write(U.master, OPS, { unassignedAlertHours: 6 }), 200);
  assert.equal((await ops()).unassignedAlertHours, 6);
  assert.deepEqual((await ops()).partnerRules, before.partnerRules);
  assert.equal(await write(U.office, 'settings/operations', { unassignedAlertHours: 7 }), 200, 'role-based staff save the other settings as before');
  for (const uid of [U.viewer, U.staffId]) assert.equal(await write(uid, 'settings/operations', { unassignedAlertHours: 9 }), 403, `${uid}: a View right never writes`);
  assert.equal(await write(U.master, OPS, { unassignedAlertHours: 6 }), 200);
  // Another settings document is not affected by the lock.
  assert.equal(await write(U.master, 'settings/prOther', { partnerRules: { a: 1 } }), 200);
  // Partner apps and staff read the rules.
  for (const uid of [U.owner, U.vendor, U.viewer]) assert.equal((await rest(uid, OPS)).status, 200, `${uid} reads the rules`);
});

test('a new settings document cannot be created with rules in it', async () => {
  const saved = await ops();
  await db.doc(OPS).delete();
  assert.equal(await write(U.master, OPS, { partnerRules: DEFAULTS }), 403);
  assert.equal(await write(U.master, OPS, { unassignedAlertHours: 4 }), 200);
  await db.doc(OPS).set(saved);
});

test('nobody can write, change or delete the audit log from a browser', async () => {
  const entry = (await db.collection('audit_logs').where('action', '==', 'partner_rules_saved').limit(1).get()).docs[0];
  for (const uid of [U.master, U.office, U.owner]) {
    assert.equal(await write(uid, `audit_logs/${entry.id}`, { performedByName: 'Someone else' }), 403);
    assert.equal(await write(uid, 'audit_logs/prForged', { action: 'partner_rules_saved' }), 403);
    assert.equal(await remove(uid, `audit_logs/${entry.id}`), 403);
  }
  assert.equal((await rest(U.master, `audit_logs/${entry.id}`)).status, 200);
  assert.equal((await rest(U.owner, `audit_logs/${entry.id}`)).status, 403);
});

// ── What is refused, what is recorded ───────────────────────────────────────

test('every rule accepts its smallest and largest value and refuses anything outside them', async () => {
  await usual().catch(() => null);
  for (const edge of ['min', 'max']) {
    await set(Object.fromEntries(KEYS.map((k) => [k, PARTNER_RULE_LIMITS[k][edge]])));
    assert.deepEqual(partnerRulesOf(await ops()), Object.fromEntries(KEYS.map((k) => [k, PARTNER_RULE_LIMITS[k][edge]])));
  }
  await usual();
  const before = await ops();
  const recorded = (await audits()).length;
  for (const key of KEYS) {
    const { min, max, whole } = PARTNER_RULE_LIMITS[key];
    for (const bad of [min - 1, max + 1, String(min), null, ...(whole ? [min + 0.5] : [])]) {
      await refused(save(U.master, { [key]: bad }), new RegExp(`^${key}: enter`), `${key}=${JSON.stringify(bad)}`);
    }
  }
  const { minPayout: _dropped, ...missing } = DEFAULTS;
  await refused(save(U.master, {}, { rules: missing }), /^minPayout: enter/, 'a missing rule');
  await refused(save(U.master, { somethingElse: 1 }), /Unknown rule: somethingElse/);
  await refused(save(U.master, {}, { rules: null }), /No rules were sent/);
  await refused(save(U.master, { minPayout: 600 }, { expectedVersion: undefined }), /Reload the page/);
  await refused(save(U.master, { topupMin: 10000, topupMax: 10000 - 1 }), /topupMax: enter/);
  await refused(save(U.master, {}), /Nothing was changed/);
  assert.deepEqual(await ops(), before);
  assert.equal((await audits()).length, recorded);
});

test('each save records the old value, the new value, who and when; a reset is recorded too; a stale page cannot overwrite', async () => {
  await usual();
  const version = (await ops()).partnerRulesVersion;
  const started = Date.now();
  const r = await save(U.office, { minPayout: 650, phoneRevealHours: 12 }, { reason: 'Festival week' });
  assert.deepEqual([r.ok, r.data.version, r.data.changed.sort()], [true, version + 1, ['minPayout', 'phoneRevealHours']]);
  const entry = (await audits()).at(-1);
  assert.deepEqual(entry.previous, { minPayout: 500, phoneRevealHours: 8 });
  assert.deepEqual(entry.next, { minPayout: 650, phoneRevealHours: 12 });
  assert.deepEqual([entry.performedBy, entry.performedByName, entry.role, entry.entity, entry.entityId, entry.reason], [U.office, 'PR Office Manager', 'admin', 'settings', 'operations.partnerRules', 'Festival week']);
  assert.ok(Math.abs(entry.at.toMillis() - started) < 60000, 'stamped by the server with the time of the save');
  const saved = await ops();
  assert.deepEqual([saved.partnerRulesVersion, saved.partnerRulesUpdatedBy, saved.partnerRulesUpdatedByName], [version + 1, U.office, 'PR Office Manager']);
  assert.equal(saved.unassignedAlertHours, 6, 'other settings in the document are kept');

  await refused(call(U.master, 'savePartnerRules', { rules: { ...DEFAULTS, minPayout: 900 }, expectedVersion: version }), /changed by someone else/);
  assert.equal((await ops()).partnerRules.minPayout, 650);

  await set(DEFAULTS);
  const reset = (await audits()).at(-1);
  assert.deepEqual([reset.previous, reset.next], [{ minPayout: 650, phoneRevealHours: 12 }, { minPayout: 500, phoneRevealHours: 8 }]);
  assert.deepEqual((await ops()).partnerRules, DEFAULTS);
});

test('a damaged or out-of-range saved value falls back to the usual one', async () => {
  const kept = await ops();
  await db.doc(OPS).update({ partnerRules: { ...DEFAULTS, minPayout: 5, phoneRevealHours: 'soon' } });
  await refused(call(U.owner, 'requestPartnerPayout', { role: 'driver', amount: 400, method: 'UPI', requestId: 'prPayoutDamaged1' }), /Minimum payout is ₹500\./);
  await db.doc(OPS).set(kept);
});

// ── The server applies each rule ────────────────────────────────────────────

test('minPayout: drivers and vendors', async () => {
  await db.doc(OPS).update({ partnerRules: require('firebase-admin').firestore.FieldValue.delete(), partnerRulesVersion: require('firebase-admin').firestore.FieldValue.delete() });
  const ask = (uid, role, amount, id) => call(uid, 'requestPartnerPayout', { role, amount, method: 'UPI', requestId: id });
  // With nothing saved at all: the usual ₹500.
  await refused(ask(U.owner, 'driver', 499, 'prPayoutUsual001'), /^Minimum payout is ₹500\.$/);
  await refused(ask(U.vendor, 'vendor', 499, 'prPayoutUsual002'), /^Minimum fleet payout is ₹500\.$/);
  await set({ minPayout: 200 });
  await refused(ask(U.owner, 'driver', 300, 'prPayoutLower001'), /Available balance is ₹0/);
  await set({ minPayout: 2000 });
  await refused(ask(U.vendor, 'vendor', 1999, 'prPayoutRaise001'), /^Minimum fleet payout is ₹2000\.$/);
  await refused(ask(U.owner, 'driver', 99, 'prPayoutFloor001'), /at least ₹100/);
  await usual();
});

test('withdrawOn: the office turns payout requests off and on', async () => {
  const ask = (uid, role, id) => call(uid, 'requestPartnerPayout', { role, amount: 600, method: 'UPI', requestId: id });
  await set({ withdrawOn: 0 });
  await refused(ask(U.owner, 'driver', 'prPayoutOff00001'), /^Withdrawals are turned off by NESAM/);
  await refused(ask(U.vendor, 'vendor', 'prPayoutOff00002'), /^Withdrawals are turned off by NESAM/);
  await usual();
  await refused(ask(U.owner, 'driver', 'prPayoutOn000001'), /Available balance is ₹0/);
});

test('minDutyWallet: a new duty needs the wallet balance; a vendor driver needs it in the vendor’s wallet', async () => {
  await db.doc('local_shifts/prShiftW').set(activeShift(U.fleetQueue, 'prVehQ'));
  await db.doc('bookings/prWallet').set({ ...fleetOrder('PR-WALLET'), status: 'Approved', assignedVendorId: '', fareVerified: true, pickupAt: TS.fromMillis(Date.now() + 20 * HOUR) });
  await db.doc('marketplace_trips/prWallet').set({ status: 'Open', mode: 'accept_offer', audience: 'all', offeredPayout: 250, publishedAt: TS.fromMillis(Date.now() - HOUR) });
  const claim = (uid) => call(uid, 'claimMarketplaceDuty', { bookingId: 'prWallet' });
  await set({ minDutyWallet: 100 });
  await db.doc(`wallets/vendor_${U.vendor}`).set({ available: 99.5 });
  const own = await refused(claim(U.vendor), /^Your wallet needs at least ₹100/);
  assert.equal(own.details?.code, 'wallet-low');
  await refused(claim(U.fleetQueue), /^Your fleet partner’s wallet is below ₹100/);
  await refused(claim(U.owner), /^Your wallet needs at least ₹100/, 'a partner with no wallet yet');
  assert.equal((await db.doc('bookings/prWallet').get()).data().status, 'Approved', 'nothing was assigned');
  await db.doc(`wallets/vendor_${U.vendor}`).set({ available: 100 });
  const taken = await claim(U.vendor);
  assert.equal(taken.ok, true, taken.message);
  await db.doc(`wallets/vendor_${U.vendor}`).delete();
  await usual();
});

test('topupMin and topupMax: wallet recharge and deposit payment', async () => {
  for (const fn of ['createWalletRecharge', 'createDepositPayment']) {
    const pay = (amount) => call(U.vendor, fn, { amount });
    // In range goes on to the payment gateway, which has no keys on the emulator.
    await usual();
    for (const amount of [100, 100000]) await refused(pay(amount), /PAYMENT_NOT_CONFIGURED/, `${fn} ${amount}`);
    for (const amount of [99, 100001]) await refused(pay(amount), /from ₹100 to ₹1,00,000/, `${fn} ${amount}`);
    await set({ topupMin: 50, topupMax: 20000 });
    for (const amount of [50, 20000]) await refused(pay(amount), /PAYMENT_NOT_CONFIGURED/, `${fn} ${amount}`);
    for (const amount of [49, 20001]) await refused(pay(amount), /from ₹50 to ₹20,000/, `${fn} ${amount}`);
  }
  await usual();
});

test('security recharge: an owner driver pays only the amount the office fixed, in one payment', async () => {
  const pay = (amount) => call(U.owner, 'createDepositPayment', { amount });
  const policy = db.doc('settings/security_deposit');
  const held = db.doc(`partner_deposits/driver_${U.owner}`);
  const fix = (driverAmount) => policy.set({ vendorRequired: false, vendorAmount: 0, driverRequired: true, driverAmount });
  await usual();
  await policy.delete();
  await held.delete();
  await refused(pay(2000), /has not set the security recharge amount/);
  await fix(2000);
  for (const amount of [100, 1999, 2001, '2000']) await refused(pay(amount), /Your security recharge is ₹2,000/, `amount ${amount}`);
  await refused(pay(2000), /PAYMENT_NOT_CONFIGURED/);
  // The per-payment limits are for amounts a partner chooses: the office's own amount is never split.
  for (const amount of [50, 150000]) {
    await fix(amount);
    await refused(pay(amount), /PAYMENT_NOT_CONFIGURED/, `fixed ${amount}`);
  }
  await fix(2000);
  await held.set({ amount: 500, status: 'Active' });
  await refused(pay(2000), /Your security recharge is ₹1,500/);
  await refused(pay(1500), /PAYMENT_NOT_CONFIGURED/);
  await held.set({ amount: 2000, status: 'Active' });
  await refused(pay(2000), /already paid/);
  await held.set({ amount: 2000, status: 'Refund requested' });
  await refused(pay(2000), /being refunded or has been settled/);
  await held.delete();
  await policy.delete();
});

test('phoneRevealHours: when the assigned driver gets the customer’s number', async () => {
  const booking = async (id, hours) => {
    await db.doc(`bookings/${id}`).set({ status: 'Assigned', assignedDriverId: U.owner, pickupAt: TS.fromMillis(Date.now() + hours * HOUR), customer: 'PR Customer' });
    await db.doc(`booking_contacts/${id}`).set({ phone: '+919800000001', name: 'PR Customer' });
  };
  await booking('prPhone10h', 10);
  await booking('prPhone7h', 7);
  const ask = (bookingId) => call(U.owner, 'getCustomerContact', { bookingId });
  await usual();
  await refused(ask('prPhone10h'), /unlocks 8 hours before pickup/);
  assert.equal((await ask('prPhone7h')).ok, true);
  await set({ phoneRevealHours: 12 });
  assert.equal((await ask('prPhone10h')).data.phone, '+919800000001');
  await set({ phoneRevealHours: 1 });
  await refused(ask('prPhone7h'), /unlocks 1 hour before pickup/);
  await usual();
});

test('boardingAttempts and boardingLockMinutes', async () => {
  const trip = async (id) => {
    await db.doc(`bookings/${id}`).set({ status: 'Assigned', assignedDriverId: U.owner, tripSubStatus: 'Reached Pickup' });
    await db.doc(`booking_secrets/${id}`).set({ otp: '4821' });
  };
  const wrong = (bookingId) => call(U.owner, 'verifyBoarding', { bookingId, otp: '0000' });
  const lockedFor = async (id) => (((await db.doc(`bookings/${id}`).get()).data().boardingAttempts.lockedUntil.toMillis()) - Date.now()) / MIN;
  for (const [id, tries, minutes] of [['prBoardUsual', 5, 10], ['prBoardStrict', 3, 45], ['prBoardLoose', 8, 1]]) {
    await set({ boardingAttempts: tries, boardingLockMinutes: minutes });
    await trip(id);
    for (let left = tries - 1; left >= 1; left--) await refused(wrong(id), new RegExp(`${left} attempts? left`));
    await refused(wrong(id), new RegExp(`locked for ${minutes} minutes?\\.`));
    const lasts = await lockedFor(id);
    assert.ok(lasts <= minutes && lasts > minutes - 0.5, `${id}: locked ${lasts} minutes`);
    await refused(call(U.owner, 'verifyBoarding', { bookingId: id, otp: '4821' }), /Too many wrong codes/);
  }
  await usual();
});

test('dutyRadiusKm and shiftMaxHours: the Driver app’s On Duty, also from an older app', async () => {
  /** Exactly what driver/src/services/localDutyService.ts createAutoDuty sends, before and after this change. */
  const goOn = () => call(U.owner, 'createLocalShift', { auto: true, cityName: 'Theni', services: ['pickup_drop', 'rental'], startsAt: 'now', endsAt: Date.now() + 16 * HOUR - 5 * MIN });
  const made = async () => {
    const r = await goOn();
    assert.equal(r.ok, true, r.message);
    const ref = db.doc(`local_shifts/${r.data.shiftId}`);
    const s = (await ref.get()).data();
    await ref.update({ status: 'Ended' });
    return { radiusKm: s.radiusKm, hours: (s.endsAt.toMillis() - s.startsAt.toMillis()) / HOUR };
  };
  await usual();
  assert.deepEqual(await made(), { radiusKm: 15, hours: 16 });
  await set({ dutyRadiusKm: 40, shiftMaxHours: 6 });
  assert.deepEqual(await made(), { radiusKm: 40, hours: 6 });
  // A duty with its own end time may not run longer than the office allows.
  const planned = (hours) => call(U.owner, 'createLocalShift', { cityName: 'Theni', services: ['pickup_drop'], startsAt: 'now', endsAt: Date.now() + hours * HOUR });
  await refused(planned(8), /at most 6 hours long/);
  const six = await planned(5);
  assert.equal(six.ok, true, six.message);
  await db.doc(`local_shifts/${six.data.shiftId}`).update({ status: 'Ended' });
  await usual();
});

const activeShift = (driverId, vehicleId, extra = {}) => ({
  driverId, vendorId: U.vendor, vehicleId, vehicleNumber: 'TN00PR', status: 'Active', paused: false, services: ['pickup_drop', 'rental'],
  startsAt: TS.fromMillis(Date.now() - HOUR), endsAt: TS.fromMillis(Date.now() + 8 * HOUR), centre: HERE, radiusKm: 15, verification: { status: 'Submitted', submittedAt: TS.now(), photos: {} }, releases: 0, orderIds: [], ...extra,
});
const fleetOrder = (code, extra = {}) => ({
  bookingId: code, status: 'Confirmed', assignedVendorId: U.vendor, tripSubStatus: 'Not Started', tripType: 'One Way', service: 'Pickup & Drop', distanceKm: 8, fare: 300, vehicleCategory: 'Sedan', dutyClass: 'sedan',
  pickup: 'Theni', drop: 'Theni Bus Stand', pickupLat: HERE.lat, pickupLng: HERE.lng, dropLat: 10.02, dropLng: 77.48, pickupAt: TS.fromMillis(Date.now() + 20 * MIN), ...extra,
});

test('maxHeldOrders: whether a driver may take a next order', async () => {
  await db.doc('local_shifts/prShiftQ').set(activeShift(U.fleetQueue, 'prVehQ'));
  await db.doc('bookings/prHeld').set(fleetOrder('PR-HELD', { status: 'Ongoing', tripSubStatus: 'Trip Started', assignedDriverId: U.fleetQueue, assignedVehicleId: 'prVehQ', localShiftId: 'prShiftQ', localMode: 'pickup_drop' }));
  await db.doc('bookings/prNext').set(fleetOrder('PR-NEXT'));
  const take = () => call(U.fleetQueue, 'takeLocalOrder', { shiftId: 'prShiftQ', bookingId: 'prNext' });
  await set({ maxHeldOrders: 1 });
  const one = await refused(take(), /^Finish your current order before taking another\.$/);
  assert.equal(one.details?.code, 'queue-full');
  await usual();
  const two = await take();
  assert.equal(two.ok, true, two.message);
  assert.equal((await db.doc('bookings/prNext').get()).data().assignedDriverId, U.fleetQueue);
  await db.doc('bookings/prThird').set(fleetOrder('PR-THIRD'));
  const third = await refused(call(U.fleetQueue, 'takeLocalOrder', { shiftId: 'prShiftQ', bookingId: 'prThird' }), /a current order and a next order/);
  assert.equal(third.details?.code, 'queue-full');
});

test('maxHandBacks: how many orders a driver may give back in one duty', async () => {
  await db.doc('local_shifts/prShiftB').set(activeShift(U.fleetBack, 'prVehB', { releases: 3 }));
  await db.doc('bookings/prBack').set(fleetOrder('PR-BACK', { status: 'Assigned', assignedDriverId: U.fleetBack, assignedVehicleId: 'prVehB', localShiftId: 'prShiftB', localMode: 'pickup_drop' }));
  const back = () => call(U.fleetBack, 'releaseLocalOrder', { shiftId: 'prShiftB', bookingId: 'prBack', reason: 'Vehicle problem' });
  await usual();
  await refused(back(), /already handed back 3 orders/);
  await set({ maxHandBacks: 0 });
  await refused(back(), /Orders cannot be handed back/);
  await set({ maxHandBacks: 5 });
  const ok = await back();
  assert.equal(ok.ok, true, ok.message);
  assert.equal((await db.doc('bookings/prBack').get()).data().assignedDriverId, undefined);
  await usual();
});

test('autoReleaseMinutes: when a waiting Local booking is released', async () => {
  // Not fare-verified, so being due is counted but nothing is published.
  await db.doc('bookings/prRelease').set({ bookingId: 'PR-REL', status: 'Approved', autoReleaseEligible: true, tripType: 'One Way', fareVerified: false, pickupAt: TS.fromMillis(Date.now() + 60 * MIN) });
  await usual();
  assert.equal((await releaseDueLocalBookings()).checked, 0, '60 minutes ahead is not due at 30');
  assert.equal((await releaseDueLocalBookings(Date.now() + 31 * MIN)).checked, 1, 'due 30 minutes before');
  await set({ autoReleaseMinutes: 90 });
  assert.equal((await releaseDueLocalBookings()).checked, 1);
  await set({ autoReleaseMinutes: 45 });
  assert.equal((await releaseDueLocalBookings()).checked, 0);
  await db.doc('bookings/prRelease').delete();
  await usual();
});

test('bidStartBelowPercent, bidStepPercent, bidStepMinutes and bidCloseMinutes: automatically published bidding duties', async () => {
  await db.doc('vehicle_categories/sedan').set({ name: 'Sedan', tariffClass: 'sedan', seatingCapacity: 4, status: 'Active' });
  // Auto Publish has to be switched on (Booking Rules) for the server to publish anything itself.
  await db.doc(OPS).set({ bookingRules: { autoPublish: { enabled: true, tripTypes: ['all'], mode: 'bid', audience: 'drivers' } } }, { merge: true });
  /** Queued for Auto Publish: the server's own trigger publishes it. */
  const queue = async (id, hours) => {
    const pickupAt = Date.now() + hours * HOUR;
    await db.doc(`bookings/${id}`).set({
      bookingId: id.toUpperCase(), status: 'Approved', fareVerified: true, tripType: 'One Way', service: 'Outstation', distanceKm: 75, fare: 3000,
      pickup: 'Theni', drop: 'Madurai', pickupLat: 10.01, pickupLng: 77.47, dropLat: 9.92, dropLng: 78.12, pickupAt: TS.fromMillis(pickupAt), createdAt: TS.now(),
      vehicleCategory: 'Sedan', vehicleCategoryId: 'sedan', dutyClass: 'sedan', passengerSeatsRequired: 4,
      pricing: { model: 'one_way_standard', partner: { mode: 'NORMAL_RATE', basePaise: 200000 } }, autoPublish: { state: 'queued', mode: 'bid', audience: 'drivers' },
    });
    const state = await until(async () => { const s = (await db.doc(`bookings/${id}`).get()).data().autoPublish; return s.state !== 'queued' ? s : null; }, { timeout: 8000, what: 'auto publish' })
      .catch(async () => { await require('../lib/autoPublish').runAutoPublish(id); return (await db.doc(`bookings/${id}`).get()).data().autoPublish; });
    const m = (await db.doc(`marketplace_trips/${id}`).get()).data();
    if (hours === 8) assert.ok(m, `${id} was not published: ${JSON.stringify(state)}`);
    return { state, offer: m && { start: m.startOffer, ceiling: m.ceiling, step: m.escalation?.stepPercent, every: m.escalation?.intervalMinutes, closes: Math.round((pickupAt - m.cutoffAt.toMillis()) / MIN) } };
  };
  await usual();
  assert.deepEqual((await queue('prBidUsual', 8)).offer, { start: 1800, ceiling: 2000, step: 5, every: 60, closes: 120 });
  await db.doc(OPS).set({ bookingRules: { bidStartBelowPercent: 20 } }, { merge: true });
  await set({ bidStepPercent: 10, bidStepMinutes: 30, bidCloseMinutes: 300 });
  assert.deepEqual((await queue('prBidChanged', 8)).offer, { start: 1600, ceiling: 2000, step: 10, every: 30, closes: 300 });
  const late = await queue('prBidLate', 4);
  assert.deepEqual([late.state.state, late.state.reason, late.offer], ['review', 'Bidding setup required', undefined]);
  assert.match(late.state.detail, /Bidding closes 5 hours before pickup/);
  await set({ bidCloseMinutes: 90 });
  const capped = await queue('prBidCapped', 8);
  assert.deepEqual([capped.offer.ceiling, capped.offer.closes], [2000, 90], 'never above the driver payout');
  await usual();
});

test('reliabilityDays, reliabilityMinRecords and reliabilityStartScore', async () => {
  await db.doc(`vendors/${U.rel}`).set({ status: 'APPROVED', companyName: 'PR Reliability' });
  for (const [id, daysAgo] of [['prRel1', 1], ['prRel2', 40], ['prRel3', 50]]) {
    await db.doc(`bookings/${id}`).set({ status: 'Completed', assignedVendorId: U.rel, completedAt: TS.fromMillis(Date.now() - daysAgo * 86400000) });
  }
  const read = async () => {
    const r = await call(U.master, 'getVendorReliability', { vendorId: U.rel });
    assert.equal(r.ok, true, r.message);
    const d = r.data;
    return { days: d.windowDays, minRecords: d.minRecords, startScore: d.startScore, records: d.completion.total, rate: d.completion.rate, ranking: Math.round(d.rankingScore * 100) / 100 };
  };
  await usual();
  assert.deepEqual(await read(), { days: 30, minRecords: 5, startScore: 75, records: 1, rate: null, ranking: 75 });
  await set({ reliabilityDays: 60 });
  assert.deepEqual(await read(), { days: 60, minRecords: 5, startScore: 75, records: 3, rate: null, ranking: 75 });
  await set({ reliabilityMinRecords: 3 });
  assert.deepEqual(await read(), { days: 60, minRecords: 3, startScore: 75, records: 3, rate: 100, ranking: 90 });
  await set({ reliabilityStartScore: 40 });
  assert.deepEqual(await read(), { days: 60, minRecords: 3, startScore: 40, records: 3, rate: 100, ranking: 76 });
  await usual();
});
