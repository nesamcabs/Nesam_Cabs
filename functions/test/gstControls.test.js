'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../lib/domain/gstControls');
const GI = require('../lib/domain/gstInvoice');

const on = C.gstControlsOf({ commission: { on: true, rate: 0.18, sac: '998599' }, eco95: true, returnLeg: 'review', reference: 'CA note 1' });

test('every control is off until it is saved', () => {
  assert.deepEqual(C.gstControlsOf(undefined), C.DEFAULT_GST_CONTROLS);
  assert.equal(C.gstControlsOf({ commission: { on: true, rate: 0.18 } }).commission.on, false, 'no SAC, so not on');
  assert.equal(C.gstControlsProblems({ commission: { on: false }, eco95: false, returnLeg: 'pickup' }).length, 0);
  assert.equal(C.gstControlsProblems({ commission: { on: true, rate: 0, sac: '12' }, reference: '' }).length, 3);
});

test('partner place of supply follows IGST 12(2)', () => {
  const at = (i) => C.partnerPlaceOfSupply({ profileGstin: '', address: '', supplierState: '33', ...i });
  assert.equal(at({ saved: { gstin: '29ABCDE1234F1Z5' } }).ok, false, 'a GSTIN with a wrong check digit is refused');
  assert.equal(at({ address: '12 Main Road, Bengaluru, Karnataka, 560001' }).place, '29');
  assert.equal(at({ address: '4 North Street, Theni, Tamil Nadu 625531' }).place, '33');
  assert.equal(at({}).place, '33', 'no address: supplier state');
  assert.equal(at({ address: 'Erode' }).ok, false, 'unreadable address is held, not guessed');
  assert.equal(at({ address: 'Erode', saved: { gstin: '', state: '32' } }).place, '32');
  assert.equal(at({ profileGstin: '33ABCDE1234F1Z5', address: 'Erode' }).ok, false, 'unconfirmed profile GSTIN is held');
});

test('9(5) marks partner passenger rides only', () => {
  const ride = { classification: 'Passenger transportation', vendorId: '', driverId: 'd1', ownVendorId: 'own' };
  assert.equal(C.isEco95(on, ride), true);
  assert.equal(C.isEco95(C.DEFAULT_GST_CONTROLS, ride), false);
  assert.equal(C.isEco95(on, { ...ride, classification: 'Vehicle rental' }), false);
  assert.equal(C.isEco95(on, { ...ride, vendorId: 'own' }), false);
  assert.equal(C.isEco95(on, { ...ride, driverId: '' }), false);
});

test('a round trip is held only when the return starts in another state', () => {
  const trip = { tripType: 'Round Trip', registered: false, classification: 'Passenger transportation', pickupState: '33', dropState: '29' };
  assert.match(C.returnLegHold(on, trip), /return journey/);
  assert.equal(C.returnLegHold(C.DEFAULT_GST_CONTROLS, trip), '');
  assert.equal(C.returnLegHold(on, { ...trip, dropState: '33' }), '');
  assert.equal(C.returnLegHold(on, { ...trip, registered: true }), '');
  assert.equal(C.returnLegHold(on, { ...trip, tripType: 'One Way' }), '');
});

test('commission is summed per partner, without own fleet, cancelled or loss entries', () => {
  const row = (walletId, actorType, actorId, commissionAmount, more = {}) => ({ type: 'trip_earning', status: 'available', walletId, actorType, actorId, commissionAmount, bookingCode: 'B', ...more });
  const out = C.commissionByPartner([
    row('driver_a', 'driver', 'a', 100.1), row('driver_a', 'driver', 'a', 50.2), row('vendor_own', 'vendor', 'own', 500),
    row('driver_b', 'driver', 'b', -20), row('driver_c', 'driver', 'c', 70, { status: 'cancelled' }), row('driver_d', 'driver', 'd', 70, { type: 'payout' }),
  ], 'own');
  assert.equal(out.length, 1);
  assert.equal(out[0].amount, 150.3);
  assert.equal(out[0].trips.length, 2);
});

test('automatic making starts with the month it was switched on and takes the finished month', () => {
  const off = C.DEFAULT_GST_CONTROLS;
  assert.equal(C.autoSince(off, on, '2026-12'), '2026-12');
  const started = { ...on, commission: { ...on.commission, since: '2026-12' } };
  assert.equal(C.autoSince(started, on, '2027-03'), '2026-12', 'kept while it stays on');
  assert.equal(C.autoSince(started, off, '2027-03'), '');
  assert.equal(C.autoMonth(started, '2026-12-31'), '', 'November was before it started');
  assert.equal(C.autoMonth(started, '2027-01-01'), '2026-12');
  assert.equal(C.autoMonth({ ...started, commission: { ...started.commission, auto: false } }, '2027-01-01'), '');
});

test('commission invoice numbers fit the 16-character limit and the GST is inside the amount', () => {
  assert.equal(GI.documentNumber('commission', '26-27', 1, 'NE'), 'NCM/26-27/000001');
  const money = GI.splitInclusive(118, 0.18, 'CGST + SGST');
  assert.equal(money.grandTotal, 118);
  assert.equal(money.cgst, 9);
  assert.equal(money.sgst, 9);
});
