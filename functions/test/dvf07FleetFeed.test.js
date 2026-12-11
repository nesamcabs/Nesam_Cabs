// DVF-07 (11 Dec 2026): a vendor's (fleet) driver gets its trips, the open duties and its priority offers without the
// partner's payout, commission or margin. In-memory database (rules are probed separately on the emulator).
// Run: npm run build && node --test test/dvf07FleetFeed.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { Timestamp } = require('firebase-admin/firestore');
const { install } = require('./support/memoryDb');
const F = require('../lib/fleetFeed');
const L = require('../lib/localShifts');

const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
const MONEY = /payout|commission|margin/i;
function moneyKeys(v, path = '') {
  if (Array.isArray(v)) return v.flatMap((x, i) => moneyKeys(x, `${path}[${i}]`));
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => [...(MONEY.test(k) || ['finance', 'escalation', 'ceiling', 'startOffer', 'partnerCommitment'].includes(k) ? [`${path}.${k}`] : []), ...moneyKeys(x, `${path}.${k}`)]);
  return [];
}

function world(t) {
  const at = Timestamp.fromMillis(Date.UTC(2026, 11, 20, 4, 30));
  return install(t, {
    'drivers/dF': { status: 'Approved', name: 'Fleet Driver', vendorId: 'v1' },
    'drivers/dO': { status: 'Approved', name: 'Owner Driver', vendorId: '' },
    'bookings/b1': {
      bookingId: 'NSM500005', status: 'Assigned', assignedDriverId: 'dF', assignedVendorId: 'v1', fare: 5000, paymentMethod: 'Cash', pickupAt: at,
      vendorPayout: 4200, payoutSource: 'offered', commission: { rate: 12, base: 'taxable' }, finance: { partnerPayout: 4200, commissionAmount: 800 },
      partnerCommitment: { penalty: 500 }, pricing: { quotedKm: 120, partner: { basePaise: 420000 } }, fareBreakdown: { total: 5000, gst: 238 },
    },
    'bookings/b2': { bookingId: 'NSM500006', status: 'Completed', assignedDriverId: 'dF', fare: 3000, vendorPayout: 2500, completedAt: at },
    'marketplace_trips/m1': { status: 'Open', audience: 'all', offeredPayout: 2600, startOffer: 2500, ceiling: 2900, escalation: { ceilingPaise: 290000 }, pickupAt: at, priorityCard: { offeredPayout: 2600 } },
    'marketplace_trips/m2': { status: 'Open', audience: 'vendors', offeredPayout: 9000 },
    'dispatch_offers/o1': { driverId: 'dF', bookingId: 'm1', status: 'Offered', offer: { offeredPayout: 2600, pickupAt: at }, updatedAt: at },
  });
}

test('DVF-07: the fleet feed carries no partner money at any depth, and keeps what the driver needs', async (t) => {
  world(t);
  const feed = await F.getFleetDriverFeed.run(request('dF', { parts: ['trips', 'offers', 'dispatch'], history: true }));
  assert.deepEqual(moneyKeys(feed), [], 'no money field reaches a fleet driver');
  const b1 = feed.trips.find((r) => r.id === 'b1').data;
  assert.equal(b1.fare, 5000, 'the customer fare stays (the driver collects it)');
  assert.equal(b1.fareBreakdown.total, 5000);
  assert.equal(b1.pricing.quotedKm, 120);
  assert.deepEqual(b1.pickupAt, { __ts: Date.UTC(2026, 11, 20, 4, 30) }, 'dates travel as { __ts }');
  assert.deepEqual(feed.trips.map((r) => r.id).sort(), ['b1', 'b2'], 'history included when asked');
  assert.deepEqual(feed.offers.map((r) => r.id), ['m1'], 'only what the rules let a vendor driver list (no Vendors-only duty)');
  assert.equal(feed.dispatch.length, 1);
});

test('DVF-07: without history only the open trips are sent', async (t) => {
  world(t);
  const feed = await F.getFleetDriverFeed.run(request('dF', { parts: ['trips'] }));
  assert.deepEqual(feed.trips.map((r) => r.id), ['b1']);
  assert.equal(feed.offers, undefined);
});

test('DVF-07: an owner driver is told to keep the live lists (their payout is their own)', async (t) => {
  world(t);
  await assert.rejects(F.getFleetDriverFeed.run(request('dO', {})), (e) => e?.details?.code === 'not-fleet');
  await assert.rejects(F.getFleetDriverFeed.run(request('nobody', {})));
});

test('DVF-07: the redaction keeps ordinary fields', () => {
  assert.deepEqual(F.redactForFleet({ a: 1, vendorPayout: 2, nested: [{ driverPayout: 3, b: 'x' }], partner: { basePaise: 1 } }), { a: 1, nested: [{ b: 'x' }] });
});
