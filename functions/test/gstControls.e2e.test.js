// GST controls and commission invoices against the Firestore emulator (demo project only).
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, TS } = require('./helpers.e2e');
const { saveGstControls, savePartnerGst, generateCommissionInvoices, listCommissionInvoices, voidCommissionInvoice, sweepCommissionInvoices } = require('../lib/gstCommission');
const { syncGstDocuments } = require('../lib/gstDocuments');

const run = `c${Date.now().toString(36)}`;
const boss = { uid: `${run}_boss`, token: {} };
const call = (fn, data, auth = boss) => fn.run({ data, auth });
// A date in the month before this one, in India time.
const nowIst = new Date(Date.now() + 330 * 60000);
const lastMonthMs = Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth() - 1, 15);
const month = new Date(lastMonthMs).toISOString().slice(0, 7);
const earning = (id, actorType, actorId, commissionAmount) => db.doc(`wallet_ledger/trip_${run}_${id}`).set({
  schema: 2, type: 'trip_earning', status: 'available', walletId: `${actorType}_${actorId}`, actorType, actorId, commissionAmount, bookingCode: `B-${id}`, createdAt: TS.fromMillis(lastMonthMs),
});

test('set up', async () => {
  await db.doc(`admins/${boss.uid}`).set({ role: 'admin', staffRole: 'super_admin', status: 'active' });
  await db.doc('settings/config').set({ companyName: 'Nesam Cabs', gst: '33ABCDE1234F1Z7', address: 'Theni, Tamil Nadu' });
  await db.doc('settings/tax_policy').set({ approved: true, reference: 'CA/26', services: {
    'One Way': { classification: 'Passenger transportation', sac: '996412' }, 'Round Trip': { classification: 'Passenger transportation', sac: '996412' },
  } });
  await db.doc('settings/own_fleet').set({ vendorId: `${run}_own` });
  await db.doc(`drivers/${run}_tn`).set({ name: 'Suresh Kumar', address: '4 North Street, Theni, Tamil Nadu', pincode: '625531' });
  await db.doc(`drivers/${run}_ka`).set({ name: 'Ravi', address: '12 Main Road, Bengaluru, Karnataka' });
  await db.doc(`drivers/${run}_unknown`).set({ name: 'Mani', address: 'Erode' });
  await db.doc(`vendors/${run}_own`).set({ companyName: 'Own Fleet', address: 'Theni, Tamil Nadu' });
  await earning('1', 'driver', `${run}_tn`, 118);
  await earning('2', 'driver', `${run}_tn`, 118);
  await earning('3', 'driver', `${run}_ka`, 118);
  await earning('4', 'driver', `${run}_unknown`, 59);
  await earning('5', 'vendor', `${run}_own`, 999);
});

test('nothing is made while commission GST is off, and only the Master account switches it on', async () => {
  await db.doc('business_config/gst_controls').delete();
  await assert.rejects(() => call(generateCommissionInvoices, { month }), /Switch on commission GST/);
  const on = { commission: { on: true, rate: 0.18, sac: '998599' }, eco95: true, returnLeg: 'review', reference: 'CA note 7', reason: 'Accountant approved' };
  await assert.rejects(() => call(saveGstControls, on, { uid: `${run}_nobody`, token: {} }));
  await assert.rejects(() => call(saveGstControls, { ...on, reference: '' }), /approval reference/);
  await call(saveGstControls, on);
  assert.equal((await db.doc('business_config/gst_controls').get()).data().commission.on, true);
});

test('one invoice per partner, split by their state, never twice, own fleet left out', async () => {
  await assert.rejects(() => call(generateCommissionInvoices, { month: new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7) }), /after the month has ended/);
  const first = await call(generateCommissionInvoices, { month });
  assert.equal(first.issued, 2);
  assert.deepEqual(first.held.map((h) => h.id), [`${run}_unknown`]);
  const { invoices } = await call(listCommissionInvoices, { months: [month] });
  const mine = (id) => invoices.find((i) => i.partnerId === `${run}_${id}`);
  assert.equal(mine('tn').grandTotal, 236);
  assert.equal(mine('tn').cgst, 18);
  assert.equal(mine('tn').sgst, 18);
  assert.equal(mine('ka').taxSplit, 'IGST');
  assert.equal(mine('ka').igst, 18);
  assert.equal(mine('own'), undefined);
  assert.match(mine('tn').invoiceNumber, /^NCM\/\d\d-\d\d\/\d{6}$/);

  const again = await call(generateCommissionInvoices, { month });
  assert.equal(again.issued, 0);
  assert.equal(again.skipped, 2);

  await call(savePartnerGst, { type: 'driver', id: `${run}_unknown`, gstin: '', state: 'Tamil Nadu' });
  assert.equal((await call(generateCommissionInvoices, { month })).issued, 1);

  const issuedMonth = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
  assert.ok((await call(listCommissionInvoices, { months: [issuedMonth], by: 'issued' })).invoices.length >= 3);

  await call(voidCommissionInvoice, { id: mine('ka').id, reason: 'Wrong address' });
  assert.equal((await call(generateCommissionInvoices, { month })).issued, 1, 'a voided month can be made again');
});

test('the periodic job makes the month by itself, once, and never remakes a voided invoice', async () => {
  // Next month, seen from the job: the month that has just ended is this one.
  const thisMonth = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
  const [y, m] = thisMonth.split('-').map(Number);
  const later = Date.UTC(y, m, 5);
  await db.doc(`drivers/${run}_auto`).set({ name: 'Bala', address: 'Chennai, Tamil Nadu' });
  await db.doc(`drivers/${run}_late`).set({ name: 'Selvam', address: 'Salem' });
  for (const [id, who] of [['6', 'auto'], ['7', 'late']]) {
    await db.doc(`wallet_ledger/trip_${run}_${id}`).set({ schema: 2, type: 'trip_earning', status: 'available', walletId: `driver_${run}_${who}`, actorType: 'driver', actorId: `${run}_${who}`, commissionAmount: 118, bookingCode: `B-${id}`, createdAt: TS.now() });
  }
  const first = await sweepCommissionInvoices(later);
  assert.equal(first.month, thisMonth);
  assert.equal(first.issued, 1);
  assert.equal(first.held, 1);
  assert.equal((await sweepCommissionInvoices(later)).held, 1, 'a real run today would be skipped; the faked date is not today');
  const listed = await call(listCommissionInvoices, { months: [thisMonth] });
  assert.deepEqual(listed.held.map((h) => h.id), [`${run}_late`]);
  await call(savePartnerGst, { type: 'driver', id: `${run}_late`, gstin: '', state: 'Tamil Nadu' });
  assert.equal((await sweepCommissionInvoices(later)).issued, 1);
  const made = (await call(listCommissionInvoices, { months: [thisMonth] })).invoices.find((i) => i.partnerId === `${run}_auto`);
  assert.equal(made.autoGenerated, true);
  await call(voidCommissionInvoice, { id: made.id, reason: 'Wrong amount' });
  await db.doc(`commission_invoice_runs/${thisMonth}`).delete();
  assert.equal((await sweepCommissionInvoices(later)).issued, 0);
});

const trip = (id, over = {}) => db.doc(`bookings/${id}`).set({
  bookingId: id, status: 'Completed', service: 'One Way', tripType: 'One Way', customerName: 'Kumar', customerId: `${run}_cust`, assignedDriverId: `${run}_tn`,
  pickup: 'Theni', drop: 'Madurai', fare: 1050, completedAt: TS.fromMillis(Date.now() - 3600000),
  fareBreakdown: { baseFare: 1000, taxableAmount: 1000, gst: 50, gstRate: 0.05, total: 1050, gstDetails: { supplierState: '', boardingState: '33', placeOfSupply: '', split: 'Pending verification', rate: 0.05, mode: 'excluded', classification: 'passenger' } },
  ...over,
});

test('9(5) rides are marked, and a round trip returning from another state is held', async () => {
  await trip(`${run}_a`);
  await syncGstDocuments(`${run}_a`);
  const [bill] = (await db.collection('invoices').where('bookingDocumentId', '==', `${run}_a`).get()).docs.map((d) => d.data());
  assert.equal(bill.eco95, true);

  await db.doc(`locations/${run}_blr`).set({ state: 'Karnataka' });
  await trip(`${run}_r`, { service: 'Round Trip', tripType: 'Round Trip', dropLocationId: `${run}_blr` });
  const held = await syncGstDocuments(`${run}_r`, { manual: true });
  assert.equal(held.invoices, 0);
  assert.match(held.review, /return journey/);

  await db.doc('business_config/gst_controls').delete();
  assert.equal((await syncGstDocuments(`${run}_r`)).invoices, 1, 'off: billed on the pickup state as before');
  await trip(`${run}_b`);
  await syncGstDocuments(`${run}_b`);
  const [plain] = (await db.collection('invoices').where('bookingDocumentId', '==', `${run}_b`).get()).docs.map((d) => d.data());
  assert.equal(plain.eco95, undefined);
});
