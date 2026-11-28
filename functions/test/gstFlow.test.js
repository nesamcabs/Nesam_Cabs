// The whole money path through the real callables over the in-memory database: quote → booking → trip end → amount due →
// automatic invoice. The Google and routing calls are answered locally; this is not the Firebase emulator.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';

const { install } = require('./support/memoryDb');
const { quoteBooking } = require('../lib/quote');
const { createBooking } = require('../lib/commerce');
const { buildTripEnd } = require('../lib/trips');
const { amountDueFor } = require('../lib/domain/bookingFlow');
const { syncGstDocuments } = require('../lib/gstDocuments');
const { gstSignature } = require('../lib/domain/gst');
const { gstinCheckDigit } = require('../lib/domain/gstin');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');

const gstin = (state) => `${state}ABCDE1234F1Z${gstinCheckDigit(`${state}ABCDE1234F1Z`)}`;
const PLACES = {
  '33': { name: 'Chennai Central', address: 'Park Town, Chennai', lat: 13.0827, lng: 80.2707, state: 'Tamil Nadu' },
  '29': { name: 'Majestic', address: 'Gandhi Nagar, Bengaluru', lat: 12.9767, lng: 77.5713, state: 'Karnataka' },
};
const place = (code) => { const { state: _state, ...p } = PLACES[code]; return { id: 'pin', type: 'other', ...p }; };
const paise = (n) => Math.round(n * 100);

function world(t, { rule, customers = { rider: {} } } = {}) {
  process.env.GOOGLE_MAPS_SERVER_API_KEY = 'test-key';
  t.after(() => { delete process.env.GOOGLE_MAPS_SERVER_API_KEY; });
  t.mock.method(global, 'fetch', async (url) => {
    const u = String(url);
    if (u.includes('/geocode/')) {
      const at = new URL(u).searchParams.get('latlng');
      const found = Object.values(PLACES).find((p) => `${p.lat},${p.lng}` === at);
      return new Response(JSON.stringify(found ? { status: 'OK', results: [{ address_components: [{ long_name: found.state, types: ['administrative_area_level_1'] }] }] } : { status: 'ZERO_RESULTS', results: [] }));
    }
    return new Response(JSON.stringify({ code: 'Ok', routes: [{ distance: 346000, distanceMeters: 346000, duration: u.includes('googleapis') ? '23000s' : 23000 }] }));
  });
  return install(t, {
    'settings/config': { companyName: 'Nesam Cabs', gst: gstin('33'), address: 'Theni, Tamil Nadu' },
    'settings/tax_policy': { approved: true, reference: 'Sample approval' },
    'business_config/tariff_v2': { ...CONFIRMED_TARIFF_V2, version: 1, enabled: true, ...(rule ? { fareGst: { common: { 'One Way': { default: { supplierState: '33', classification: 'passenger', reference: 'Sample rule', ...rule } } } } } : {}) },
    'vehicle_categories/suv': { name: 'SUV', seatingCapacity: 6, status: 'Active', displayOrder: 1 },
    ...Object.fromEntries(Object.entries(customers).map(([uid, extra]) => [`customers/${uid}`, { name: 'Test Rider', phone: '+919800000001', status: 'Approved', ...extra }])),
  });
}

const when = () => new Date(Date.now() + 2 * 86400000).toISOString();
const request = (uid, data) => ({ auth: { uid, token: {} }, data, rawRequest: { headers: {}, ip: '127.0.0.1' } });
async function quote(uid, from, to, scheduledAt) {
  const res = await quoteBooking.run(request(uid, { tripType: 'One Way', brand: 'nesam', pickup: place(from), drop: place(to), scheduledAt }));
  const q = res.quotes.find((x) => x.ok);
  assert.ok(q, JSON.stringify(res.quotes));
  return q;
}
const bookingData = (requestId, from, to, scheduledAt, q, patch = {}) => ({
  requestId, tripType: 'One Way', brand: 'nesam', bookingSource: 'nesam', categoryId: 'suv', pickup: place(from), drop: place(to), scheduledAt,
  expectedFare: q.fare.total, expectedGst: gstSignature(q.fare), paymentMethod: 'Cash', termsAccepted: true, couponCode: '', notes: '', ...patch,
});

for (const [from, to, split] of [['33', '29', 'CGST + SGST'], ['29', '33', 'IGST']]) {
  for (const mode of ['included', 'excluded']) {
    test(`${PLACES[from].name} → ${PLACES[to].name}, GST ${mode}: quote, booking, trip end, amount due and invoice agree`, async (t) => {
      const db = world(t, { rule: { rate: 0.05, mode } });
      const at = when();
      const q = await quote('rider', from, to, at);
      assert.equal(q.fare.gstDetails.split, split);
      const made = await createBooking.run(request('rider', bookingData(`req_${from}${mode}aaaaaaaaaaaa`, from, to, at, q)));
      const saved = db.get(`bookings/${made.id}`);
      assert.deepEqual([saved.fare, saved.fareBreakdown.gst, saved.fareBreakdown.gstDetails.split], [q.fare.total, q.fare.gst, split]);

      const end = buildTripEnd(saved, null, { totalKm: saved.pricing.quotedKm }, new Date(), null);
      const completed = { ...saved, ...end, completedAt: Date.now() };
      assert.equal(completed.fare, q.fare.total, 'same distance, same fare');
      db.store.set(`bookings/${made.id}`, completed);
      assert.equal(amountDueFor(completed), q.fare.total);

      const result = await syncGstDocuments(made.id);
      assert.equal(result.invoices, 1, result.review);
      const [invoice] = db.list('invoices');
      assert.deepEqual([invoice.grandTotal, invoice.totalTax, invoice.taxSplit, invoice.documentType], [q.fare.total, q.fare.gst, split, 'Tax invoice']);
      assert.equal(paise(invoice.taxableAmount) + paise(invoice.totalTax), paise(invoice.grandTotal));
      for (const k of ['cgst', 'sgst', 'igst', 'utgst']) assert.equal(invoice[k], completed.fareBreakdown.gstDetails[k], k);
      assert.equal((await syncGstDocuments(made.id)).invoices, 0, 'billed once');
    });
  }
}

test('a GSTIN verified after the quote changes the split, so the booking is refused until the rider has seen it', async (t) => {
  const db = world(t, { rule: { rate: 0.05, mode: 'included' } });
  const at = when();
  const seen = await quote('rider', '33', '29', at);
  const number = gstin('29');
  db.store.set('customers/rider', { ...db.get('customers/rider'), gstin: number, gstinVerification: { status: 'verified', gstin: number } });
  await assert.rejects(() => createBooking.run(request('rider', bookingData('req_changedaaaaaaaaaaaa', '33', '29', at, seen))), /GST on this fare has changed/);
  assert.equal(db.list('bookings').length, 0);
});

test('a fare amount sent by the app is never trusted', async (t) => {
  const db = world(t, { rule: { rate: 0.05, mode: 'included' } });
  const at = when();
  const q = await quote('rider', '33', '29', at);
  await assert.rejects(() => createBooking.run(request('rider', bookingData('req_cheapaaaaaaaaaaaaaa', '33', '29', at, q, { expectedFare: 1, fare: 1, gst: 0, fareBreakdown: { gst: 0 } }))), /current fare is/);
  assert.equal(db.list('bookings').length, 0);
});

test('concurrent bookings: one per request id, each with its own code and the same tax', async (t) => {
  const db = world(t, { rule: { rate: 0.05, mode: 'included' }, customers: { r1: {}, r2: {}, r3: {} } });
  const at = when();
  const q = await quote('r1', '33', '29', at);
  const send = (uid, id) => createBooking.run(request(uid, bookingData(id, '33', '29', at, q)));
  await Promise.all([send('r1', 'req_oneaaaaaaaaaaaaaaaa'), send('r1', 'req_oneaaaaaaaaaaaaaaaa'), send('r2', 'req_twoaaaaaaaaaaaaaaaa'), send('r3', 'req_threeaaaaaaaaaaaaaa')]);
  const rows = db.list('bookings');
  assert.equal(rows.length, 3, 'the repeated request made one booking');
  assert.equal(new Set(rows.map((b) => b.bookingId)).size, 3);
  assert.deepEqual([...new Set(rows.map((b) => JSON.stringify([b.fare, b.fareBreakdown.gstDetails.split])))].length, 1);
});

test('a configuration change applies to new bookings only', async (t) => {
  const db = world(t, { rule: { rate: 0.05, mode: 'excluded' } });
  const at = when();
  const before = await quote('rider', '33', '29', at);
  const first = await createBooking.run(request('rider', bookingData('req_beforeaaaaaaaaaaaaa', '33', '29', at, before)));
  const tariff = db.get('business_config/tariff_v2');
  tariff.fareGst.common['One Way'].default.rate = 0.18;
  db.store.set('business_config/tariff_v2', { ...tariff, version: 2 });
  const after = await quote('rider', '33', '29', at);
  assert.deepEqual([before.fare.gstRate, after.fare.gstRate], [0.05, 0.18]);
  const saved = db.get(`bookings/${first.id}`);
  const end = buildTripEnd(saved, null, { totalKm: saved.pricing.quotedKm }, new Date(), null);
  assert.deepEqual([end.fare, end.fareBreakdown.gstRate], [before.fare.total, 0.05], 'the booked rate is billed');
});

for (const [label, rule, expected] of [
  ['an exempt rule ends in a bill of supply with no GST', { rate: 0, mode: 'included', supplyType: 'exempt' }, 'Bill of supply'],
  ['a saved 0% taxable rule ends in a tax invoice with no GST', { rate: 0, mode: 'included' }, 'Tax invoice'],
]) {
  test(label, async (t) => {
    const db = world(t, { rule });
    const at = when();
    const q = await quote('rider', '33', '29', at);
    assert.equal(q.fare.gst, 0);
    const made = await createBooking.run(request('rider', bookingData('req_zeroaaaaaaaaaaaaaaa', '33', '29', at, q)));
    const saved = db.get(`bookings/${made.id}`);
    db.store.set(`bookings/${made.id}`, { ...saved, ...buildTripEnd(saved, null, { totalKm: saved.pricing.quotedKm }, new Date(), null), completedAt: Date.now() });
    const result = await syncGstDocuments(made.id);
    assert.equal(result.invoices, 1, result.review);
    const [doc] = db.list('invoices');
    assert.deepEqual([doc.documentType, doc.totalTax, doc.grandTotal], [expected, 0, q.fare.total]);
    assert.match(doc.invoiceNumber, expected === 'Bill of supply' ? /^NBS\// : /^NES\//);
  });
}
