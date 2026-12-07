// Security Deposit end to end on the emulators (demo project only, nothing here can reach production): a partner's own
// required amount, "paid first" on a new duty and its later notice, and moving wallet money to the deposit.
//
//   npm run test:e2e:securitydeposit
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, TS, call } = H;

const MIN = 60000;
const HOUR = 3600000;
const HERE = { lat: 10.0104, lng: 77.4768 };
const U = { master: 'sdMaster', finance: 'sdFinance', paid: 'sdPaid', unpaid: 'sdUnpaid', vendor: 'sdVendor', fleet: 'sdFleet' };

const vehicle = (vendorId, driverId, number) => ({ vendorId, assignedDriverId: driverId, vehicleNumber: number, docStatus: 'Approved', status: 'Active', category: 'Sedan', make: 'Toyota', model: 'Etios', seatingCapacity: 4, insuranceExpiry: '2031-01-01', permitExpiry: '2031-01-01', fitnessExpiry: '2031-01-01' });
const files = [{ path: 'vendor/x.jpg', name: 'x.jpg', contentType: 'image/jpeg' }];
const policy = db.doc('settings/security_deposit');
const deposit = (uid, kind = 'driver') => db.doc(`partner_deposits/${kind}_${uid}`);

async function duty(id, publishedMs) {
  await db.doc(`bookings/${id}`).set({
    bookingId: id, status: 'Approved', assignedVendorId: '', fareVerified: true, tripType: 'One Way', service: 'One Way', distanceKm: 90, fare: 2000, vehicleCategory: 'Sedan', dutyClass: 'sedan',
    pickup: 'Theni', drop: 'Madurai', pickupLat: HERE.lat, pickupLng: HERE.lng, dropLat: 9.93, dropLng: 78.12, pickupAt: TS.fromMillis(Date.now() + 30 * HOUR),
  });
  await db.doc(`marketplace_trips/${id}`).set({ status: 'Open', mode: 'accept_offer', audience: 'all', offeredPayout: 1500, vehicleCategory: 'Sedan', dutyClass: 'sedan', tripType: 'One Way', service: 'One Way', publishedAt: TS.fromMillis(publishedMs) });
}
const claim = (uid, id) => call(uid, 'claimMarketplaceDuty', { bookingId: id });
async function refused(promise, pattern, what = '') {
  const r = await promise;
  assert.equal(r.ok, false, `${what} should be refused, got ${JSON.stringify(r.data)}`);
  assert.match(r.message, pattern, what);
  return r;
}

test.before(async () => {
  const staff = (name, extra) => ({ role: 'admin', status: 'active', name, ...extra });
  await db.doc(`admins/${U.master}`).set(staff('SD Master', { staffRole: 'super_admin' }));
  await db.doc(`admins/${U.finance}`).set(staff('SD Finance', { staffRole: 'finance_desk', permissions: ['finance'] }));
  await db.doc(`vendors/${U.vendor}`).set({ status: 'APPROVED', companyName: 'SD Fleet', documents: { identityProof: { files } }, fleet: { rcFiles: files, insuranceFiles: files, fcFiles: files, permitFiles: files, vehiclePhotos: files } });
  for (const [uid, vendorId, veh, number] of [[U.paid, '', 'sdVeh1', 'TN00SD0001'], [U.unpaid, '', 'sdVeh2', 'TN00SD0002'], [U.fleet, U.vendor, 'sdVeh3', 'TN00SD0003']]) {
    await db.doc(`drivers/${uid}`).set({ status: 'Approved', vendorId, assignedVehicleId: veh, name: uid, presenceStatus: 'Online' });
    await db.doc(`vehicles/${veh}`).set(vehicle(vendorId, uid, number));
  }
  await policy.set({ vendorRequired: true, vendorAmount: 5000, driverRequired: true, driverAmount: 2000, priorityOn: true, priorityMinutes: 5 });
  await deposit(U.paid).set({ partyType: 'driver', partyId: U.paid, driverId: U.paid, amount: 2000, status: 'Active' });
});
test.after(async () => { await policy.delete(); await db.terminate(); });

test('a new duty goes first to those who paid; the rest may take it after the minutes', async () => {
  await duty('sdNew', Date.now());
  const r = await refused(claim(U.unpaid, 'sdNew'), /first for those who paid the security deposit/);
  assert.equal(r.details?.code, 'not-released');
  await refused(claim(U.vendor, 'sdNew'), /paid the security deposit/);
  await refused(claim(U.fleet, 'sdNew'), /It opens to you at/, 'a fleet driver of an unpaid partner');
  const mine = await claim(U.paid, 'sdNew');
  assert.equal(mine.ok, true, mine.message);

  await duty('sdOld', Date.now() - 6 * MIN);
  const later = await claim(U.unpaid, 'sdOld');
  assert.equal(later.ok, true, later.message);
});

test('with the switch off nobody waits', async () => {
  await policy.update({ priorityOn: false });
  await duty('sdOff', Date.now());
  const r = await claim(U.vendor, 'sdOff');
  assert.equal(r.ok, true, r.message);
  await policy.update({ priorityOn: true });
});

test('only the paid are told at once; the others are told when the time is up', async () => {
  const { announceToPartners } = require('../lib/marketplace');
  const { sendDepositWave } = require('../lib/jobs');
  await duty('sdTell', Date.now());
  const { inboxOf } = require('../lib/notify');
  const told = async () => (await db.collection(inboxOf('driver')).where('bookingId', '==', 'sdTell').get()).docs.map((d) => d.data().recipientId ?? d.data().driverId).filter((x) => Object.values(U).includes(x)).sort();
  const b = (await db.doc('bookings/sdTell').get()).data();
  await announceToPartners('sdTell', b, (await db.doc('marketplace_trips/sdTell').get()).data(), 'drivers');
  assert.deepEqual(await told(), [U.paid]);
  assert.equal((await sendDepositWave('sdTell')).early, true);
  await db.doc('marketplace_trips/sdTell').update({ publishedAt: TS.fromMillis(Date.now() - 6 * MIN), 'depositWave.dueAt': TS.fromMillis(Date.now() - MIN) });
  await sendDepositWave('sdTell');
  assert.deepEqual(await told(), [U.fleet, U.paid, U.unpaid].sort());
});

test('a partner’s own amount replaces the common one', async () => {
  const set = (uid, requiredAmount) => call(uid, 'setDepositRequirement', { partyType: 'driver', partyId: U.unpaid, requiredAmount });
  await refused(set(U.unpaid, 100), /Only active admins/);
  assert.equal((await set(U.master, 3000)).ok, true);
  await refused(call(U.unpaid, 'createDepositPayment', { amount: 2000 }), /Your security deposit is ₹3,000/);
  assert.equal((await set(U.master, 0)).ok, true);
  await refused(call(U.unpaid, 'createDepositPayment', { amount: 3000 }), /Your security deposit is ₹2,000/);
});

test('wallet money is moved to the deposit once, never more than the wallet holds', async () => {
  await db.doc('wallet_ledger/sdCredit').set({ schema: 2, actorType: 'driver', actorId: U.unpaid, walletId: `driver_${U.unpaid}`, driverId: U.unpaid, type: 'wallet_recharge', direction: 'credit', netAmount: 2500, status: 'available', createdAt: TS.now() });
  const move = (uid, amount, requestId, partyId = U.unpaid) => call(uid, 'moveWalletToDeposit', { partyType: 'driver', partyId, amount, requestId });
  await refused(move(U.finance, 2000, 'sdMoveReq0001'), /Only the Master account/);
  await refused(move(U.master, 2600, 'sdMoveReq0002'), /Only ₹2,500 is free/);
  await refused(move(U.master, 100, 'sdMoveReq0003', U.fleet), /fleet driver has no wallet/);
  assert.equal((await move(U.master, 2000, 'sdMoveReq0004')).ok, true);
  const again = await move(U.master, 2000, 'sdMoveReq0004');
  assert.equal(again.data?.duplicate, true);
  const held = (await deposit(U.unpaid).get()).data();
  assert.deepEqual([held.amount, held.status], [2000, 'Active']);
  assert.equal((await db.doc(`wallets/driver_${U.unpaid}`).get()).data().available, 500);
  await refused(move(U.master, 501, 'sdMoveReq0005'), /Only ₹500 is free/);
});
