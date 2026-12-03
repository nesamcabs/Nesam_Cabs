// A metered Local trip from the road to the bill, through the real server calls. Emulators only (demo project).
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers.e2e');
const { db, TS, call, rid, rest } = H;

const DRIVER = 'tmOwnerDriver';
const get = async (path) => (await db.doc(path).get()).data();
const KM_PER_DEG = 111.195;

/** Readings of a car driving `km` north over the last `minutes`, one a minute. */
const drive = (km, minutes, now = Date.now()) => Array.from({ length: minutes }, (_, i) => ({
  t: now - (minutes - i) * 60000, lat: 11 + (km * (i + 1)) / minutes / KM_PER_DEG, lng: 77, acc: 8,
}));

const pricing = (over) => ({
  schema: 2, source: 'tariff_v2', model: 'rental_package', tariffVersion: 1, tariffClass: 'sedan', gstRate: 0, quotedKm: 40, includedKm: 40,
  extraKmRatePaise: 1500, extraHourRatePaise: 15000, rentalHours: 4, packagePaise: 90000, customerRatePaise: 0, customerBataPaise: 0, days: 1, minKmPerDay: 0,
  discount: 0, adminAdjustment: 0, adjustmentPercent: 0, adjustmentDirection: 'increase', pickupDate: '2026-12-03', endDate: null, gates: [], ...over,
});

async function onTheRoad(id, minutesAgo, over = {}) {
  await db.doc(`bookings/${id}`).set({
    bookingId: `TM-${id}`, status: 'Ongoing', tripSubStatus: 'Trip Started', assignedDriverId: DRIVER, assignedDriverName: 'TM Driver', assignedVendorId: '',
    customerId: '', customer: 'TM Customer', paymentMethod: 'Cash', fare: 900, fareVerified: true, driverPayout: 700, service: 'Local Rental', tripType: 'Local Rental',
    pricing: pricing(), tripStartedAt: TS.fromMillis(Date.now() - minutesAgo * 60000), createdAt: TS.fromMillis(Date.now() - 86400000), updatedAt: TS.now(), ...over,
  });
}

test.before(async () => {
  await db.doc(`drivers/${DRIVER}`).set({ status: 'Approved', vendorId: '', name: 'TM Driver', presenceStatus: 'On Trip' });
  await db.doc('settings/config').set({ smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false });
});

test('a rental is billed on its own GPS km and hours, and the driver types nothing', async () => {
  // Taken from the board: the agreed payout is ₹700 of the ₹900 package.
  await onTheRoad('tm1', 290, { payoutSource: 'offered', pricing: pricing({ partner: { mode: 'NORMAL_RATE', ratePaise: 0, bataPaise: 0, minKm: 40, days: 1, basePaise: 70000 } }) });
  const points = drive(46, 290);
  const sent = await call(DRIVER, 'recordTripTrack', { bookingId: 'tm1', points: points.slice(0, 200) });
  assert.equal(sent.ok, true, sent.message);
  const preview = await call(DRIVER, 'previewTripEnd', { bookingId: 'tm1', points: points.slice(200) });
  assert.equal(preview.ok, true, preview.message);
  const p = preview.data;
  assert.ok(Math.abs(p.km - 46) <= 0.5, `km ${p.km}`);
  assert.equal(p.extraHours, 1);
  const expected = Math.round((900 + 150 + (p.km - 40) * 15) * 100) / 100;
  assert.equal(p.fare, expected);
  assert.equal(p.toCollect, expected);
  assert.equal((await get('bookings/tm1')).status, 'Ongoing', 'a preview ends nothing');
  assert.equal((await rest(DRIVER, 'bookings/tm1/track/' + points[0].t)).status, 403, 'the track is the server’s own');

  const ended = await call(DRIVER, 'advanceTrip', { bookingId: 'tm1', to: 'Trip Ended', meter: { endAtMs: p.endAtMs }, requestId: rid('e') });
  assert.equal(ended.ok, true, ended.message);
  const b = await get('bookings/tm1');
  assert.equal(b.status, 'Completed');
  assert.equal(b.fare, expected);
  assert.equal(b.totalKm, p.km);
  assert.equal(b.tripMeter.basis, 'gps');
  assert.equal(b.tripMeter.quality, 'good');
  assert.equal(b.rentalUsage.extraHours, 1);
  assert.equal(b.rentalUsage.billed, true);
  assert.equal(b.fareBreakdown.timeFare, 150);
  assert.equal(b.cashAutoRecorded.amount, expected);
  assert.equal(b.fareReview, undefined);
  // The partner keeps the payout (with its share of the extras) out of the cash and owes NESAM the rest.
  const payout = Math.round(70000 + (expected - 900) * 100 * (700 / 900)) / 100;
  assert.equal(b.driverPayout, payout);
  const earned = await H.until(async () => get('wallet_ledger/trip_tm1'), { what: 'earning' });
  assert.equal(earned.netAmount, payout);
  const held = await H.until(async () => get('wallet_ledger/cash_tm1'), { what: 'cash debit' });
  assert.equal(held.netAmount, expected);
});

test('Pickup & Drop keeps the booked fare within 1 km; with no GPS it stays booked and the office is told', async () => {
  const local = {
    service: 'Local', tripType: 'One Way', fare: 200,
    pricing: pricing({ model: 'local_pickup_drop', quotedKm: 5, includedKm: 5, extraKmRatePaise: 2000, packagePaise: 20000, rentalHours: null, extraHourRatePaise: null }),
  };
  await onTheRoad('tm2', 20, local);
  const near = await call(DRIVER, 'previewTripEnd', { bookingId: 'tm2', points: drive(5.8, 20) });
  assert.equal(near.ok, true, near.message);
  assert.deepEqual([near.data.km, near.data.fare, near.data.extraHours], [5, 200, 0]);
  assert.equal((await call(DRIVER, 'advanceTrip', { bookingId: 'tm2', to: 'Trip Ended', meter: {}, requestId: rid('e') })).ok, true);

  await onTheRoad('tm3', 20, local);
  const none = await call(DRIVER, 'advanceTrip', { bookingId: 'tm3', to: 'Trip Ended', meter: {}, requestId: rid('e') });
  assert.equal(none.ok, true, none.message);
  const b = await get('bookings/tm3');
  assert.deepEqual([b.totalKm, b.fare, b.tripMeter.basis], [5, 200, 'booked']);
  assert.equal(b.fareReview.required, true);
});

test('an older app without the meter still sends its kilometres', async () => {
  await onTheRoad('tm4', 60);
  const missing = await call(DRIVER, 'advanceTrip', { bookingId: 'tm4', to: 'Trip Ended', requestId: rid('e') });
  assert.equal(missing.ok, false);
  assert.equal(missing.details?.code, 'total-km-required');
  assert.equal((await call(DRIVER, 'advanceTrip', { bookingId: 'tm4', to: 'Trip Ended', totalKm: 20, requestId: rid('e2') })).ok, true);
  assert.equal((await get('bookings/tm4')).tripMeter, undefined);
});
