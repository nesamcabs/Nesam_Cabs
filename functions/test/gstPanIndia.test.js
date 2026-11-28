// Pan-India GST: a Tamil Nadu supplier billing at 5%, pickups in different states, registered recipients, and the real
// quoteBooking callable over an in-memory database (no network, no emulator).
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
delete process.env.GOOGLE_MAPS_SERVER_API_KEY;

const { db } = require('../lib/admin');
const { priceBooking, quoteBooking } = require('../lib/quote');
const { mapCategory } = require('../lib/domain/pricing');
const T = require('../lib/domain/tariff');
const G = require('../lib/domain/gst');
const { determineTax } = require('../lib/domain/gstInvoice');
const { addressStateSuggestion, fareBoardingState, recipientInput } = require('../lib/fareGstContext');
const { reverseGstState } = require('../lib/placePincode');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');

const SUPPLIER = '33';
const COMPANY_GSTIN = '33ABCDE1234F1Z7';
const place = (name, address, lat, lng) => ({ id: 'pin', name, address, lat, lng, type: 'other' });
const PLACES = {
  '33': place('Chennai Central', 'Park Town, Chennai, Tamil Nadu 600003, India', 13.0827, 80.2707),
  '32': place('Kochi', 'MG Road, Ernakulam, Kochi, Kerala 682016, India', 9.9816, 76.2999),
  '29': place('Majestic', 'Gandhi Nagar, Bengaluru, Karnataka 560009, India', 12.9767, 77.5713),
  '34': place('White Town', 'Rue Suffren, Puducherry 605001, India', 11.9338, 79.8305),
  '37': place('Vijayawada', 'Governorpet, Vijayawada, Andhra Pradesh 520002, India', 16.5062, 80.648),
  '36': place('Charminar', 'Charminar, Hyderabad, Telangana 500002, India', 17.3616, 78.4747),
};
const EXPECTED = { '33': 'CGST + SGST', '32': 'IGST', '29': 'IGST', '34': 'IGST', '37': 'IGST', '36': 'IGST' };
// What the server's geocode answers for each test position.
const STATE_NAME = { '33': 'Tamil Nadu', '32': 'Kerala', '29': 'Karnataka', '34': 'Puducherry', '37': 'Andhra Pradesh', '36': 'Telangana' };
const geocode = (url) => {
  const at = new URL(url).searchParams.get('latlng');
  const code = Object.keys(PLACES).find((c) => `${PLACES[c].lat},${PLACES[c].lng}` === at);
  return new Response(JSON.stringify(code ? { status: 'OK', results: [{ address_components: [{ long_name: STATE_NAME[code], types: ['administrative_area_level_1'] }] }] } : { status: 'ZERO_RESULTS', results: [] }));
};
const verified = (gstin) => ({ gstin, gstinVerification: { status: 'verified', gstin: gstin.toUpperCase() } });

const rule = (patch = {}) => ({ supplierState: SUPPLIER, rate: 0.05, mode: 'excluded', classification: 'passenger', reference: 'Approved test policy', ...patch });
const tariffWith = (fareGst) => T.parseTariffConfig({ ...CONFIRMED_TARIFF_V2, version: 1, enabled: true, ...(fareGst ? { fareGst } : {}) });
const policy = (patch) => ({ common: { 'One Way': { default: rule(patch) } } });
const category = () => ({ ...mapCategory('suv', { name: 'SUV', seatingCapacity: 6 }), tariffClass: 'suv' });

/** Prices one trip the way the server does: pickup state resolved by the server, then the shared pricing engine. */
async function price(pickup, drop, { tariff = tariffWith(policy()), supplierState = SUPPLIER, recipientState = '' } = {}) {
  const boardingState = supplierState || tariff.fareGst ? await fareBoardingState(pickup, 'pin') : '';
  return priceBooking({
    category: category(), route: { distanceKm: 350, durationMin: 390 }, tripType: 'One Way', pickup, drop,
    pickupAt: new Date('2026-11-30T10:00:00+05:30'), tripEndAt: null, tariff, adjustment: null, brand: 'nesam', boardingState, supplierState, recipientState,
  });
}
const paise = (n) => Math.round(n * 100);

/** Runs a test with the server's Google key set and its geocode answered locally. */
const withGeocode = (name, fn) => test(name, async (t) => {
  process.env.GOOGLE_MAPS_SERVER_API_KEY = 'test-key';
  t.after(() => { delete process.env.GOOGLE_MAPS_SERVER_API_KEY; });
  t.mock.method(global, 'fetch', async (url) => geocode(String(url)));
  await fn(t);
});

function assertSplit(fare, split) {
  const g = fare.gstDetails;
  assert.equal(g.split, split);
  assert.equal(paise(g.cgst + g.sgst + g.utgst + g.igst), paise(fare.gst));
  assert.equal(paise(fare.taxableAmount + fare.gst), paise(fare.total));
  assert.ok(Math.abs(fare.gst - fare.taxableAmount * 0.05) <= 0.011, `GST ${fare.gst} is 5% of ${fare.taxableAmount}`);
  if (split === 'IGST') assert.deepEqual([g.cgst, g.sgst, g.utgst, paise(g.igst)], [0, 0, 0, paise(fare.gst)]);
  else { assert.equal(g.igst, 0); assert.ok(Math.abs(g.cgst - g.sgst) <= 0.011 && g.cgst > 0); }
}

test('the state list carries every state and union territory with its official GST code', () => {
  assert.equal(G.GST_STATES.length, 36);
  for (const [code, name] of [['33', 'Tamil Nadu'], ['32', 'Kerala'], ['29', 'Karnataka'], ['34', 'Puducherry'], ['37', 'Andhra Pradesh'], ['36', 'Telangana']]) {
    assert.equal(G.gstState(name), code);
    assert.equal(G.GST_STATES.find(([c]) => c === code)[1], name);
  }
  assert.equal(G.gstState('Pondicherry'), '34');
  assert.equal(G.gstState('National Capital Territory of Delhi'), '07');
});

for (const mode of ['excluded', 'included']) {
  withGeocode(`Tamil Nadu supplier at 5% (${mode}): the split follows each pickup state`, async () => {
    for (const [code, pickup] of Object.entries(PLACES)) {
      const { fare, breakup } = await price(pickup, PLACES[code === '33' ? '29' : '33'], { tariff: tariffWith(policy({ mode })) });
      assert.equal(fare.gstDetails.boardingState, code, pickup.name);
      assert.equal(fare.gstDetails.placeOfSupply, code, pickup.name);
      assert.equal(fare.gstDetails.supplierState, SUPPLIER, 'the pickup state never changes the supplier');
      assertSplit(fare, EXPECTED[code]);
      const shown = breakup.lines.filter((l) => ['gst', 'cgst', 'sgst', 'utgst', 'igst'].includes(l.key)).map((l) => l.key);
      assert.deepEqual(shown, EXPECTED[code] === 'IGST' ? ['igst'] : ['cgst', 'sgst'], pickup.name);
    }
  });
}

withGeocode('Chennai → Bengaluru is CGST + SGST', async () => {
  const { fare } = await price(PLACES['33'], PLACES['29']);
  assert.equal(fare.gstDetails.placeOfSupply, '33');
  assertSplit(fare, 'CGST + SGST');
});

withGeocode('Bengaluru → Chennai is IGST for the same amount', async () => {
  const there = (await price(PLACES['33'], PLACES['29'])).fare;
  const back = (await price(PLACES['29'], PLACES['33'])).fare;
  assert.equal(back.gstDetails.placeOfSupply, '29');
  assertSplit(back, 'IGST');
  assert.equal(back.total, there.total);
});

withGeocode('a registered recipient is placed at its GSTIN state, whatever the pickup state', async () => {
  const karnataka = recipientInput(verified('29ABCDE1234F1ZW')).recipientState;
  const tamilNadu = recipientInput(verified('33abcde1234f1z7')).recipientState;
  assert.deepEqual([karnataka, tamilNadu, recipientInput({ gstin: 'wrong' }).recipientState], ['29', '33', '']);
  assert.deepEqual(recipientInput({ gstin: '29ABCDE1234F1ZW' }), { recipientState: '', recipientAddressState: '', recipientGstinPending: true }, 'an unverified GSTIN is not used');
  const a = (await price(PLACES['33'], PLACES['29'], { recipientState: karnataka })).fare;
  assert.deepEqual([a.gstDetails.placeOfSupply, a.gstDetails.recipientState, a.gstDetails.split], ['29', '29', 'IGST']);
  const b = (await price(PLACES['29'], PLACES['33'], { recipientState: tamilNadu })).fare;
  assert.deepEqual([b.gstDetails.placeOfSupply, b.gstDetails.split], ['33', 'CGST + SGST']);
  assert.notEqual(G.gstSignature(a), G.gstSignature((await price(PLACES['33'], PLACES['29'])).fare), 'a GSTIN change is visible to the apps');
});

test('no pickup-state setting can change the supplier', async () => {
  const fareGst = { common: { 'One Way': { default: rule(), states: { '29': rule({ supplierState: '29' }) } } } };
  // A state with its own rate needs a verified state: use a trusted state, as the master location or geocode gives.
  for (const [supplierState, expected] of [[SUPPLIER, ['33', 'IGST']], ['', ['', 'Pending verification']]]) {
    const { fare } = priceBooking({
      category: category(), route: { distanceKm: 350, durationMin: 390 }, tripType: 'One Way', pickup: PLACES['29'], drop: PLACES['33'],
      pickupAt: new Date('2026-11-30T10:00:00+05:30'), tripEndAt: null, tariff: tariffWith(fareGst), adjustment: null, brand: 'nesam', boardingState: '29', supplierState,
    });
    // With no usable registration nothing is billed from a state rule's supplier: the split stays pending.
    assert.deepEqual([fare.gstDetails.supplierState, fare.gstDetails.split], expected);
  }
});

withGeocode('with a billing profile and no saved GST rule, the included 5% is still split', async () => {
  const there = (await price(PLACES['33'], PLACES['29'], { tariff: tariffWith() })).fare;
  const back = (await price(PLACES['29'], PLACES['33'], { tariff: tariffWith() })).fare;
  assert.deepEqual([there.gstDetails.split, back.gstDetails.split], ['CGST + SGST', 'IGST']);
  assert.equal(there.gstDetails.mode, 'included');
  assert.equal(there.total, back.total);
  const none = (await price(PLACES['33'], PLACES['29'], { tariff: tariffWith(), supplierState: '' })).fare;
  assert.equal(none.gstDetails.split, 'Pending verification', 'without a profile nothing is guessed');
});

test('without a server geocode, address text is only a suggestion and never decides the state', async () => {
  assert.equal(addressStateSuggestion({ name: 'x', address: 'Bengaluru, Karnataka 560009' }), '29');
  assert.equal(addressStateSuggestion({ name: 'x', address: 'Bengaluru, Karnataka 600003' }), '', 'Chennai pincode, Karnataka text');
  assert.equal(await fareBoardingState(PLACES['29'], 'pin'), '', 'no key: nothing is guessed');
  const { fare } = await price(PLACES['29'], PLACES['33']);
  assert.deepEqual([fare.gstDetails.split, fare.gstDetails.placeOfSupply], ['Pending verification', '']);
  assert.ok(fare.gst > 0 && fare.total > 0, 'the trip is still priced');
});

test('the server’s reverse geocode wins over the address text', async (t) => {
  process.env.GOOGLE_MAPS_SERVER_API_KEY = 'test-key';
  t.after(() => { delete process.env.GOOGLE_MAPS_SERVER_API_KEY; });
  t.mock.method(global, 'fetch', async () => new Response(JSON.stringify({ status: 'OK', results: [{ address_components: [{ long_name: 'Karnataka', types: ['administrative_area_level_1'] }] }] })));
  assert.equal(await reverseGstState({ lat: 12.5001, lng: 77.5001 }), '29');
  const lying = { ...PLACES['33'], lat: 12.5001, lng: 77.5001 };
  assert.equal(await fareBoardingState(lying, 'pin'), '29');
});

test('an invoice works out the place of supply again only when the GSTIN changed', () => {
  const company = { name: 'Nesam', gstin: COMPANY_GSTIN, address: 'Theni', phone: '', email: '', sacCode: '9964' };
  const recipient = (gstin) => ({ name: 'A', phone: '', email: '', address: '', gstin, state: gstin.slice(0, 2) });
  const base = { company, policy: { approved: true }, service: 'One Way', boardingState: '33', saved: { supplierState: '33', placeOfSupply: '33', split: 'CGST + SGST', recipientState: '' } };
  assert.equal(determineTax({ ...base, recipient: recipient('') }).tax.split, 'CGST + SGST');
  const added = determineTax({ ...base, recipient: recipient('29ABCDE1234F1ZW') }).tax;
  assert.deepEqual([added.placeOfSupply, added.split], ['29', 'IGST']);
  const removed = determineTax({ ...base, recipient: recipient(''), saved: { supplierState: '33', placeOfSupply: '29', split: 'IGST', recipientState: '29' } }).tax;
  assert.deepEqual([removed.placeOfSupply, removed.split], ['33', 'CGST + SGST']);
  const older = determineTax({ ...base, recipient: recipient('29ABCDE1234F1ZW'), saved: { supplierState: '33', placeOfSupply: '33', split: 'CGST + SGST' } }).tax;
  assert.equal(older.placeOfSupply, '33', 'bookings priced before this change keep their saved place');
});

test('the quoteBooking callable returns the split for both directions and for a GSTIN holder', async (t) => {
  process.env.GOOGLE_MAPS_SERVER_API_KEY = 'test-key';
  t.after(() => { delete process.env.GOOGLE_MAPS_SERVER_API_KEY; });
  let customer = null;
  const docs = () => ({
    'settings/config': { gst: COMPANY_GSTIN },
    'business_config/tariff_v2': { ...CONFIRMED_TARIFF_V2, version: 1, enabled: true },
    ...(customer ? { 'customers/rider': { status: 'Active', ...customer } } : {}),
  });
  const snapshot = (id, data) => ({ id, exists: data !== undefined, data: () => data });
  const rows = { vehicle_categories: [snapshot('suv', { name: 'SUV', seatingCapacity: 6, status: 'Active', displayOrder: 1 })] };
  const query = (name) => ({ where: () => query(name), limit: () => query(name), orderBy: () => query(name), get: async () => ({ docs: rows[name] ?? [], empty: !rows[name], size: rows[name]?.length ?? 0 }) });
  t.mock.method(db, 'doc', (path) => ({ get: async () => snapshot(path.split('/').pop(), docs()[path]) }));
  t.mock.method(db, 'collection', (name) => query(name));
  t.mock.method(db, 'getAll', async (...refs) => Promise.all(refs.map((r) => r.get())));
  t.mock.method(global, 'fetch', async (url) => String(url).includes('/geocode/') ? geocode(String(url))
    : new Response(JSON.stringify({ code: 'Ok', routes: [{ distance: 350000, distanceMeters: 350000, duration: String(url).includes('googleapis') ? '23000s' : 23000 }] })));
  const quote = async (from, to, uid) => {
    const res = await quoteBooking.run({
      auth: uid ? { uid, token: {} } : undefined, rawRequest: { headers: {}, ip: '127.0.0.1' },
      data: { tripType: 'One Way', brand: 'nesam', pickup: PLACES[from], drop: PLACES[to], scheduledAt: new Date(Date.now() + 2 * 86400000).toISOString() },
    });
    const q = res.quotes.find((x) => x.ok);
    assert.ok(q, JSON.stringify(res.quotes));
    return q;
  };
  const there = await quote('33', '29');
  assert.deepEqual([there.fare.gstDetails.supplierState, there.fare.gstDetails.placeOfSupply, there.fare.gstDetails.split], ['33', '33', 'CGST + SGST']);
  const back = await quote('29', '33');
  assert.deepEqual([back.fare.gstDetails.supplierState, back.fare.gstDetails.placeOfSupply, back.fare.gstDetails.split], ['33', '29', 'IGST']);
  assert.ok(back.breakup.lines.some((l) => l.key === 'igst' && l.amount === back.fare.gst));
  customer = verified('29ABCDE1234F1ZW');
  const business = await quote('33', '29', 'rider');
  assert.deepEqual([business.fare.gstDetails.placeOfSupply, business.fare.gstDetails.split], ['29', 'IGST']);
  customer = verified('33ABCDE1234F1Z7');
  assert.equal((await quote('29', '33', 'rider')).fare.gstDetails.split, 'CGST + SGST', 'a changed GSTIN is priced again');
});
