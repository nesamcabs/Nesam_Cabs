// Regression tests for the GST audit of 29 Nov 2026 (B1–B19) and the changes made for it.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
delete process.env.GOOGLE_MAPS_SERVER_API_KEY;

const { install } = require('./support/memoryDb');
const { priceBooking } = require('../lib/quote');
const { buildTripEnd } = require('../lib/trips');
const { fareGstForScope } = require('../lib/fareGstPricing');
const { mapCategory, applyFareOverride } = require('../lib/domain/pricing');
const T = require('../lib/domain/tariff');
const G = require('../lib/domain/gst');
const GI = require('../lib/domain/gstInvoice');
const N = require('../lib/domain/gstin');
const S = require('../lib/domain/gstSupplier');
const C = require('../lib/domain/gstConfig');
const E = require('../lib/domain/gstPolicyEdit');
const P = require('../lib/domain/passThrough');
const X = require('../lib/domain/extraCharges');
const F = require('../lib/domain/bookingFlow');
const LP = require('../lib/domain/localPricing');
const B = require('../lib/domain/business');
const A = require('../lib/gstActions');
const D = require('../lib/gstDocuments');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');

const gstin = (state) => { const base = `${state}ABCDE1234F1Z`; return base + N.gstinCheckDigit(base + '0'); };
const TN = gstin('33'), KA = gstin('29'), MH = gstin('27');
const paise = (n) => Math.round(n * 100);
const place = (name, id = 'pin') => ({ id, name, address: `${name} address`, lat: id === 'b' ? 11 : 13, lng: 79, type: 'other' });
const A1 = place('A', 'a'), B1 = place('B', 'b');
const tariff = (extra = {}) => T.parseTariffConfig({ ...CONFIRMED_TARIFF_V2, version: 1, enabled: true, ...extra });
const rule = (patch = {}) => ({ supplierState: '33', rate: 0.05, mode: 'included', classification: 'passenger', reference: 'Approved sample', ...patch });
const policies = (patch, services = ['One Way']) => ({ common: Object.fromEntries(services.map((s) => [s, { default: rule(patch) }])) });
const suv = () => ({ ...mapCategory('suv', { name: 'SUV', seatingCapacity: 6 }), tariffClass: 'suv' });
const base = (patch = {}) => ({
  category: suv(), route: { distanceKm: 160, durationMin: 200 }, tripType: 'One Way', pickup: A1, drop: B1, pickupAt: new Date('2026-12-02T10:00:00+05:30'), tripEndAt: null,
  tariff: tariff(), adjustment: null, brand: 'nesam', supplierState: '33', supplierGstin: TN, supplierRegistrationId: 'primary', boardingState: '33', ...patch,
});
const balanced = (fare) => {
  const g = fare.gstDetails;
  assert.equal(paise(fare.taxableAmount) + paise(fare.gst), paise(fare.total), 'taxable + GST = total');
  assert.equal(paise(g.cgst) + paise(g.sgst) + paise(g.utgst) + paise(g.igst), g.split === 'Pending verification' ? 0 : paise(fare.gst));
  if (g.split.startsWith('CGST')) assert.equal(paise(g.cgst), paise(g.sgst) + paise(g.utgst), 'CGST equals SGST / UTGST');
};
const contract = (type, priceEntered, customerRate) => B.businessContract(
  { contractRates: [{ id: 'c1', active: true, pickupZone: 'A', dropZone: 'B', service: 'One Way', category: 'SUV', contractType: type, priceEntered, customerRate, partnerPayout: type === 'Per km' ? 10 : 700 }] },
  { pickup: A1, drop: B1, service: 'One Way', tripType: 'One Way', category: 'SUV', km: 160 });
const tripEnd = (r, km, extra = {}) => buildTripEnd({ fare: r.fare.total, fareBreakdown: r.fare, pricing: r.pricing, startOdometer: 0, ...extra }, null, { totalKm: km }, 'now', null);

// ── B1 ───────────────────────────────────────────────────────────────────────
test('B1: a ₹14/km contract including GST stays ₹2,240 from quote to trip end and invoice', () => {
  for (const screen of [undefined, 'included', 'excluded']) {
    const r = priceBooking(base({ tariff: tariff(screen ? { fareGst: policies({ mode: screen }) } : {}), businessContract: contract('Per km', 'Including GST', 14) }));
    assert.equal(r.fare.total, 2240, `quote with GST screen ${screen}`);
    balanced(r.fare);
    const end = tripEnd(r, 160);
    assert.equal(end.fare, 2240, `trip end with GST screen ${screen}`);
    assert.equal(end.fareBreakdown.gst, r.fare.gst);
    assert.equal(T.finalizeFare({ pricing: r.pricing, totalKm: 200, endMs: Date.now() }).fare.total, 2800, '200 km at ₹14 including GST');
    assert.equal(F.amountDueFor({ fare: end.fare, status: 'Completed' }), 2240);
    assert.equal(GI.buildInvoiceLines({ fare: end.fare, fareBreakdown: end.fareBreakdown }, '996412', end.fareBreakdown.gstDetails.split).grandTotal, 2240);
  }
});
test('B1: a contract excluding GST adds GST exactly once', () => {
  const r = priceBooking(base({ businessContract: contract('Per km', 'Excluding GST', 14) }));
  assert.equal(r.fare.total, 2352);
  assert.equal(tripEnd(r, 160).fare, 2352);
  assert.equal(T.finalizeFare({ pricing: r.pricing, totalKm: 200, endMs: Date.now() }).fare.total, 2940);
});
test('B1: a booking saved by the faulty version is billed correctly at trip end without being rewritten', () => {
  const r = priceBooking(base({ businessContract: contract('Per km', 'Including GST', 14) }));
  const saved = { ...r.pricing, businessGstMode: 'excluded', gst: { ...r.pricing.gst, source: undefined } };
  assert.equal(T.finalizeFare({ pricing: saved, totalKm: 160, endMs: Date.now() }).fare.total, 2240);
});

// ── B2 ───────────────────────────────────────────────────────────────────────
const district = (settings = LP.defaultSettings()) => ({ key: '33~theni', district: 'Theni', pin: '625531', brand: 'nesam', settings, version: 1, sameDistrict: true, toll: 0,
  fares: { nesam: LP.parseFares({ district: { rental: { suv: { '4': { customerFare: 1000, partnerPayout: 800, includedKm: 40, extraKmRate: 15, extraHourRate: 200 } } } } }) } });
const rental = (patch) => priceBooking(base({ tripType: 'Local Rental', rentalHours: 4, route: { distanceKm: 10, durationMin: 240 }, localFare: district(), ...patch }));
test('B2: a saved GST rule prices district rentals too; without one the district setting still applies and says so', () => {
  const before = rental({});
  assert.deepEqual([before.fare.total, before.fare.gstDetails.source], [1050, 'district_legacy']);
  const saved = rental({ tariff: tariff({ fareGst: policies({ mode: 'included', rate: 0.05, classification: 'rental' }, ['Local Rental']) }) });
  assert.deepEqual([saved.fare.total, saved.fare.gstDetails.source, saved.fare.gstDetails.mode], [1000, 'common_default', 'included']);
  balanced(saved.fare);
});
test('B2: every GST service resolves through the same rule order', () => {
  const services = ['One Way', 'Round Trip', 'Airport Taxi', 'Local Rental', 'Multicity'];
  const all = { common: Object.fromEntries(services.map((s) => [s, { default: rule({ rate: 0.05 }), states: { '29': rule({ rate: 0.06 }) } }])), nesam: { 'Round Trip': { default: rule({ rate: 0.07 }) } } };
  for (const service of services) assert.equal(C.resolveGstRule(all, 'people_taxi', service, '33', '2026-12-01').source, 'common_default', service);
  assert.equal(C.resolveGstRule(all, 'people_taxi', 'One Way', '29', '2026-12-01').source, 'common_state');
  assert.equal(C.resolveGstRule(all, 'nesam', 'Round Trip', '29', '2026-12-01').source, 'brand_default', 'a brand setting beats a shared state rate');
});

// ── Supply types and states ──────────────────────────────────────────────────
test('all 28 states and 8 union territories are known, with UTGST only where there is no legislature', () => {
  assert.equal(G.GST_STATES.length, 36);
  for (const [code] of G.GST_STATES) {
    assert.equal(G.gstSplit(code, code), ['04', '26', '31', '35', '38'].includes(code) ? 'CGST + UTGST' : 'CGST + SGST', code);
    assert.equal(G.gstSplit(code, code === '33' ? '29' : '33'), 'IGST', code);
    assert.equal(N.gstinProblem(gstin(code)), '', code);
  }
});
test('the destination never decides the tax; the pickup or a registered recipient does', () => {
  const tax = (boardingState, recipientState = '') => fareGstForScope({ tariff: tariff(), brand: 'nesam', service: 'One Way', supplierState: '33', boardingState, recipientState });
  assert.deepEqual([tax('33').split, tax('29').split, tax('34').split, tax('33', '27').split, tax('29', '33').split], ['CGST + SGST', 'IGST', 'IGST', 'IGST', 'CGST + SGST']);
  assert.equal(tax('').split, 'Pending verification');
});

// ── Included / excluded, rounding (B8), discounts (B16) ──────────────────────
test('B8: CGST equals SGST on every central-engine fare, included or added', () => {
  for (const mode of ['included', 'excluded']) {
    for (let km = 130; km <= 190; km += 1) {
      const r = priceBooking(base({ route: { distanceKm: km + 0.3, durationMin: 200 }, tariff: tariff({ fareGst: policies({ mode }) }) }));
      balanced(r.fare);
      assert.equal(T.finalizeFare({ pricing: r.pricing, totalKm: km + 0.3, endMs: Date.now() }).fare.total, r.fare.total, 'the final bill equals the quote for the same distance');
      const shown = r.breakup.lines.filter((l) => l.key === 'cgst' || l.key === 'sgst').map((l) => l.amount);
      assert.deepEqual(shown, [r.fare.gstDetails.cgst, r.fare.gstDetails.sgst]);
    }
  }
  assert.equal(G.gstPaiseFor(4762, 0.05, 'CGST + SGST'), 238);
  const v = GI.splitInclusive(500, 0.05, 'CGST + SGST');
  assert.deepEqual([v.cgst, v.sgst, paise(v.taxableAmount) + paise(v.totalTax)], [v.sgst, v.cgst, 50000]);
});
const route = (fare, mode) => [T.parseFixedRouteFare('r1', { managed: true, pricingType: 'FIXED_ROUTE', status: 'Active', originLocationId: 'a', destinationLocationId: 'b', vehicleCategoryId: 'suv', baseFare: fare, partnerPayout: 500, gstMode: mode, peakAdjustment: 'exclude', reverseDirection: false, priority: 1 })];
test('₹1,000 and ₹5,000 fixed routes, GST included and added', () => {
  for (const [fare, mode, total] of [[1000, 'included', 1000], [1000, 'excluded', 1050], [5000, 'included', 5000], [5000, 'excluded', 5250]]) {
    const r = priceBooking(base({ fixedRoutes: route(fare, mode) }));
    assert.equal(r.fare.total, total, `${fare} ${mode}`);
    balanced(r.fare);
    assert.equal(tripEnd(r, 200).fare, total, 'an agreed fare does not change with distance');
  }
});
test('B16: the discount basis is configurable: off the taxable value (default) or off the price paid', () => {
  const price = (patch, extra = {}) => priceBooking(base({ fixedRoutes: route(1000, 'included'), tariff: tariff({ fareGst: policies(patch) }), ...extra }));
  assert.equal(price({}, { discount: 100 }).fare.total, 895);
  const final = price({ discountBasis: 'final_price' }, { discount: 100 });
  assert.equal(final.fare.total, 900);
  balanced(final.fare);
  const perKm = (patch) => priceBooking(base({ tariff: tariff({ fareGst: policies(patch) }), discount: 100 })).fare.total;
  const full = priceBooking(base({ tariff: tariff({ fareGst: policies({}) }) })).fare.total;
  assert.equal(full - perKm({ discountBasis: 'final_price' }), 100);
  assert.equal(full - perKm({}), 105);
});

// ── B9: 0%, exempt, non-GST ──────────────────────────────────────────────────
test('B9: a saved 0% or exempt rule is honoured and billed on the right document; a stray tariff 0 is not', () => {
  const exempt = priceBooking(base({ tariff: tariff({ fareGst: policies({ rate: 0, supplyType: 'exempt' }) }) }));
  assert.deepEqual([exempt.fare.gst, exempt.fare.gstDetails.supplyType], [0, 'exempt']);
  const company = GI.companyFromSettings({ companyName: 'Nesam', gst: TN, address: 'Theni' });
  const found = GI.determineTax({ company, policy: { approved: true }, service: 'One Way', recipient: { gstin: '', state: '' }, boardingState: '33', saved: exempt.fare.gstDetails });
  assert.equal(found.tax.documentType, 'Bill of supply');
  assert.equal(priceBooking(base({ tariff: tariff({ gstRate: 0 }) })).fare.gstRate, 0.05);
});

// ── B10: toll and parking, extra charges ─────────────────────────────────────
test('B10: toll and parking are untaxed unless the saved rule says otherwise, then billed consistently everywhere', () => {
  const book = (g) => ({ status: 'Completed', fare: 1050, tollCharges: 180, tolls: [{ name: 'Toll', amount: 120 }, { name: 'Parking', amount: 60 }], fareBreakdown: { gst: 50, gstRate: 0.05, total: 1050, taxableAmount: 1000, gstDetails: { rate: 0.05, split: 'CGST + SGST', ...g } } });
  assert.deepEqual(P.passThroughTax(book({})), { added: 0, taxable: 0, gst: 0, untaxed: 180 });
  for (const [treatment, due] of [[{}, 1230], [{ tollTax: 'taxable_added', parkingTax: 'taxable_added' }, 1239], [{ tollTax: 'taxable_included', parkingTax: 'taxable_included' }, 1230]]) {
    const b = book(treatment);
    const inv = GI.buildInvoiceLines(b, '996412', 'CGST + SGST');
    assert.equal(F.amountDueFor(b), due);
    assert.equal(inv.grandTotal, due, 'invoice total equals the amount due');
    assert.equal(paise(inv.taxableAmount) + paise(inv.totalTax) + paise(inv.tolls), paise(inv.grandTotal));
    assert.equal(inv.cgst, inv.sgst);
  }
});
test('extra charges follow the saved tax treatment with equal CGST and SGST', () => {
  const snap = (taxTreatment) => ({ version: 1, tariffVersion: 1, categoryId: 'suv', customer: { waitingPerHourPaise: 15050 }, freeWaitingMinutes: 0, waitingRoundingMinutes: 15, roundingScope: 'combined', taxTreatment });
  const usage = { stops: [{ stopId: 's1', waitedMinutes: 60 }], hill: false, carrier: false };
  const taxed = X.computeExtraCharges(snap('tariff_gst'), { waitingPerHourPaise: 100 }, usage, 0.05, undefined, undefined, 'CGST + SGST');
  assert.equal(taxed.customerGstPaise % 2, 0);
  assert.equal(X.computeExtraCharges(snap('no_gst'), { waitingPerHourPaise: 100 }, usage, 0.05).customerGstPaise, 0);
  assert.equal(X.computeExtraCharges(snap(null), { waitingPerHourPaise: 100 }, usage, 0.05).customerTotalPaise, null, 'undecided: nothing is billed');
});

// ── B11, effective dates ─────────────────────────────────────────────────────
test('a rule with a future effective date takes over on that day, and removing a rule removes it', () => {
  const first = E.changeGstPolicy(undefined, '', rule(), '2026-11-29').policy;
  const next = E.changeGstPolicy(first, '', rule({ rate: 0.18, effectiveFrom: '2027-04-01' }), '2026-11-29').policy;
  assert.equal(C.ruleInForce(next, '', '2027-03-31').rate, 0.05);
  assert.equal(C.ruleInForce(next, '', '2027-04-01').rate, 0.18);
  assert.equal(T.parseTariffConfig({ version: 1, fareGst: { common: { 'One Way': next } } }).fareGst.common['One Way'].scheduled.length, 1, 'survives a reload');
  const replaced = E.changeGstPolicy(next, '', rule({ rate: 0.12 }), '2027-05-01');
  assert.equal(replaced.previous.rate, 0.18);
  assert.equal(C.ruleInForce(replaced.policy, '', '2027-05-01').rate, 0.12);
  assert.equal(E.changeGstPolicy(replaced.policy, '', null, '2027-05-01').policy, undefined);
});
test('a pickup-state rate needs a recorded tax-policy basis', () => {
  const input = { rate: 0.05, mode: 'included', classification: 'passenger', reference: 'Approved sample' };
  assert.throws(() => E.gstRuleFromInput(input, '33', '29'), /tax-policy basis/);
  assert.equal(E.gstRuleFromInput({ ...input, policyBasis: 'CA letter ref 12' }, '33', '29').supplierState, '33');
  assert.equal(E.gstRuleFromInput(input, '33', '').rate, 0.05);
  assert.throws(() => E.gstRuleFromInput({ ...input, rate: 0.9 }, '33', ''), /rate from 0 to 40/);
});

// ── B12 ──────────────────────────────────────────────────────────────────────
test('B12: an office fare override uses the fare’s own saved rate', () => {
  const legacy = { subtotal: 900, discount: 0, taxableAmount: 900, gstRate: 0.12, gst: 108, total: 1008, adminAdjustment: 0 };
  const o = applyFareOverride(legacy, 1000);
  assert.deepEqual([o.taxableAmount, o.gst, o.total], [892.86, 107.14, 1000]);
  const central = applyFareOverride(priceBooking(base({ fixedRoutes: route(1000, 'included') })).fare, 999.99);
  assert.equal(central.total, 999.99);
  balanced(central);
});

// ── B7 / B13: GSTIN ──────────────────────────────────────────────────────────
test('B7/B13: GSTIN format, state code and check character; entered and verified are different things', () => {
  assert.equal(N.gstinProblem('27AAPFU0939F1ZV'), '');
  assert.match(N.gstinProblem('27AAPFU0939F1ZW'), /check character/);
  assert.match(N.gstinProblem('99AAPFU0939F1ZV'), /state code/);
  assert.match(N.gstinProblem('28AAPFU0939F1ZV'), /state code/);
  assert.match(N.gstinProblem('abc'), /15 characters/);
  assert.deepEqual(N.recordGstin({ gstin: KA }), { entered: KA, verified: '', problem: 'The GSTIN has not been verified by the office yet.' });
  assert.equal(N.recordGstin({ gstin: KA, gstinVerification: { status: 'verified', gstin: KA } }).verified, KA);
  assert.equal(N.recordGstin({ gstin: MH, gstinVerification: { status: 'verified', gstin: KA } }).verified, '', 'a changed number is unverified again');
});

// ── Multiple registrations ───────────────────────────────────────────────────
test('a further registration supplies only the brand / service assigned to it, never by pickup state', () => {
  const profile = S.parseSupplierProfile({ gst: TN, companyName: 'Nesam', address: 'Theni' }, { registrations: [{ id: 'ka', code: 'KA', gstin: KA, legalName: 'Nesam KA', address: 'Bengaluru', active: true }], assignments: { 'people_taxi|*': 'ka', '*|Local Rental': 'ka' } });
  assert.equal(S.supplierFor(profile, 'nesam', 'One Way').state, '33');
  assert.equal(S.supplierFor(profile, 'people_taxi', 'One Way').state, '29');
  assert.equal(S.supplierFor(profile, 'nesam', 'Local Rental').state, '29');
  const off = { ...profile, registrations: [{ ...profile.registrations[0], active: false }] };
  assert.equal(S.supplierFor(off, 'people_taxi', 'One Way'), null, 'an unusable assignment never bills from another registration');
  assert.equal(GI.documentNumber('invoice', '26-27', 1, 'KA'), 'KAI/26-27/000001');
  assert.ok(GI.documentNumber('credit', '26-27', 999999, 'KA').length <= 16);
});

// ── Missing configuration ────────────────────────────────────────────────────
test('without a Google key or a usable registration the trip is still priced and the split stays pending', async () => {
  const { fareBoardingState, supplierInput } = require('../lib/fareGstContext');
  assert.equal(await fareBoardingState(place('Chennai, Tamil Nadu 600003'), undefined), '', 'address text is never used');
  const none = supplierInput(S.parseSupplierProfile({ gst: '33ABCDE1234F1Z0' }, undefined), 'nesam', 'One Way');
  assert.deepEqual(none, { supplierState: '' });
  const r = priceBooking(base({ ...none, supplierGstin: undefined, boardingState: '' }));
  assert.equal(r.fare.gstDetails.split, 'Pending verification');
  assert.ok(r.fare.total > 0);
});

// ── Server actions: B4, B5, B6 ───────────────────────────────────────────────
const admin = (extra = {}) => ({ role: 'admin', status: 'active', ...extra });
const seed = (extra = {}) => ({
  'admins/boss': admin(), 'admins/viewer': admin({ staffRole: 'individual', permissions: ['finance'], staffAccess: { modules: { Invoices: ['view'] } } }),
  'settings/config': { companyName: 'Nesam', gst: TN, address: 'Theni' }, 'settings/tax_policy': { approved: true, reference: 'CA/1' },
  'customers/c1': { name: 'Ravi', status: 'Approved' },
  ...extra,
});
const booking = (patch = {}) => {
  const r = priceBooking(base({ boardingState: '29' }));
  return { bookingId: 'NSM-1', customerId: 'c1', customer: 'Ravi', status: 'Completed', service: 'One Way', tripType: 'One Way', brand: 'nesam', pickup: 'A', drop: 'B', fare: r.fare.total, fareBreakdown: r.fare, completedAt: Date.now(), ...patch };
};
const call = (fn, data, uid = 'boss') => fn.run({ auth: uid ? { uid, token: {} } : undefined, data, rawRequest: { headers: {} } });

test('B6: only staff with the right may change GST documents; signed-out and view-only callers are refused', async (t) => {
  install(t, seed({ 'bookings/b1': booking() }));
  for (const [fn, data] of [[A.issueGstInvoice, { bookingId: 'b1' }], [A.voidGstInvoice, { invoiceId: 'x', reason: 'wrong bill' }], [A.issueGstCreditNote, { invoiceId: 'x', full: true, reason: 'refund' }], [A.saveGstRegistrations, { reason: 'adding one' }]]) {
    await assert.rejects(() => call(fn, data, ''), /Sign in/);
    await assert.rejects(() => call(fn, data, 'viewer'), (e) => e.code === 'permission-denied');
    await assert.rejects(() => call(fn, data, 'stranger'), (e) => e.code === 'permission-denied');
  }
});
test('B4/B6: invoice, one per trip, pro forma outside it, void with reason, replacement, and consecutive numbers', async (t) => {
  const db = install(t, seed({ 'bookings/b1': booking() }));
  const proForma = await call(A.issueGstInvoice, { bookingId: 'b1', documentType: 'Pro forma' });
  assert.match(proForma.invoiceNumber, /^NPF\//);
  assert.ok(!db.get('bookings/b1').invoiceId, 'a pro forma is not linked to the booking');
  const issued = await call(A.issueGstInvoice, { bookingId: 'b1' });
  assert.match(issued.invoiceNumber, /^NES\/\d\d-\d\d\/000001$/);
  const doc = db.get(`invoices/${issued.id}`);
  assert.deepEqual([doc.documentType, doc.taxSplit, doc.placeOfSupplyCode, doc.grandTotal], ['Tax invoice', 'IGST', '29', db.get('bookings/b1').fare]);
  assert.equal(db.get('bookings/b1').invoiceId, issued.id);
  await assert.rejects(() => call(A.issueGstInvoice, { bookingId: 'b1' }), /already exists/);
  await assert.rejects(() => call(A.voidGstInvoice, { invoiceId: issued.id, reason: 'no' }), /at least 5/);
  await call(A.voidGstInvoice, { invoiceId: issued.id, reason: 'wrong customer' });
  const voided = db.get(`invoices/${issued.id}`);
  assert.deepEqual([voided.invoiceStatus, voided.grandTotal, voided.voidReason], ['Cancelled', doc.grandTotal, 'wrong customer'], 'kept, with its figures');
  assert.equal(db.get('bookings/b1').invoiceId, '');
  assert.match((await call(A.issueGstInvoice, { bookingId: 'b1' })).invoiceNumber, /000002$/);
  assert.deepEqual(db.list('audit_logs').map((a) => a.action), ['gst_document_issued', 'gst_document_issued', 'gst_document_voided', 'gst_document_issued']);
});
test('concurrent issue requests for one trip produce one tax invoice', async (t) => {
  const db = install(t, seed({ 'bookings/b1': booking() }));
  const results = await Promise.allSettled([1, 2, 3, 4].map(() => call(A.issueGstInvoice, { bookingId: 'b1' })));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(db.list('invoices').length, 1);
});
test('B4: credit notes are limited to what is left and block voiding the invoice', async (t) => {
  const db = install(t, seed({ 'bookings/b1': booking() }));
  const inv = await call(A.issueGstInvoice, { bookingId: 'b1' });
  const total = db.get(`invoices/${inv.id}`).grandTotal;
  const part = await call(A.issueGstCreditNote, { invoiceId: inv.id, amount: 105, reason: 'service shortfall' });
  assert.match(part.invoiceNumber, /^NCN\//);
  const note = db.get(`invoices/${part.id}`);
  assert.deepEqual([note.documentType, note.grandTotal, note.igst, note.taxableAmount, note.originalInvoiceNumber], ['Credit note', 105, 5, 100, inv.invoiceNumber]);
  await assert.rejects(() => call(A.issueGstCreditNote, { invoiceId: inv.id, amount: total, reason: 'too much' }), /At most/);
  await assert.rejects(() => call(A.issueGstCreditNote, { invoiceId: inv.id, full: true, reason: 'all of it' }), /left to credit/);
  await assert.rejects(() => call(A.voidGstInvoice, { invoiceId: inv.id, reason: 'cancel it' }), /amends/);
});
test('B5: a historical booking is billed from its saved figures; an unknown place needs a recorded confirmation', async (t) => {
  const old = booking({ fare: 1120, fareBreakdown: { total: 1120, taxableAmount: 1000, gst: 120, gstRate: 0.12 } });
  const db = install(t, seed({ 'bookings/old': old, 'bookings/none': booking({ fareBreakdown: undefined, fare: 500 }) }));
  await assert.rejects(() => call(A.issueGstInvoice, { bookingId: 'none' }), /no saved GST amount/);
  await assert.rejects(() => call(A.issueGstInvoice, { bookingId: 'old' }), /place of supply is unknown/);
  await assert.rejects(() => call(A.issueGstInvoice, { bookingId: 'old', confirmedPlaceOfSupply: '29' }), /reason/);
  const r = await call(A.issueGstInvoice, { bookingId: 'old', confirmedPlaceOfSupply: '29', confirmationReason: 'Pickup ticket shows Bengaluru' });
  const doc = db.get(`invoices/${r.id}`);
  assert.deepEqual([doc.gstRate, doc.totalTax, doc.igst, doc.cgst, doc.grandTotal], [0.12, 120, 120, 0, 1120], 'today’s 5% is never applied');
  assert.equal(doc.placeConfirmation.code, '29');
  assert.deepEqual(db.get('bookings/old').fareBreakdown, old.fareBreakdown, 'the booking record is not rewritten');
});
test('B5: a saved place of supply cannot be replaced by hand', async (t) => {
  install(t, seed({ 'bookings/b1': booking() }));
  await assert.rejects(() => call(A.issueGstInvoice, { bookingId: 'b1', confirmedPlaceOfSupply: '33', confirmationReason: 'prefer CGST' }), /cannot be replaced/);
});
test('B7: an unverified GSTIN holds the bill until verified or deliberately left out', async (t) => {
  const db = install(t, seed({ 'customers/c1': { name: 'Ravi', gstin: MH, status: 'Approved' }, 'bookings/b1': booking() }));
  await assert.rejects(() => call(A.issueGstInvoice, { bookingId: 'b1' }), /not verified/);
  assert.match((await D.syncGstDocuments('b1')).review, /not verified/);
  await assert.rejects(() => call(A.verifyGstin, { kind: 'customer', id: 'c1' }), /how you checked/);
  await call(A.verifyGstin, { kind: 'customer', id: 'c1', method: 'GST portal search' });
  const verification = db.get('customers/c1').gstinVerification;
  assert.deepEqual([verification.status, verification.gstin, verification.byUid], ['verified', MH, 'boss']);
  const invoices = db.list('invoices');
  assert.equal(invoices.length, 1, 'the waiting bill was issued after verification');
  assert.deepEqual([invoices[0].placeOfSupplyCode, invoices[0].customerSnapshot.gstin], ['27', MH]);
});
test('automatic billing uses the booking snapshot, skips a pro forma link, and holds without trusted data', async (t) => {
  const db = install(t, seed({ 'bookings/b1': booking({ invoiceId: 'NPF-1' }), 'invoices/NPF-1': { bookingDocumentId: 'b1', documentType: 'Pro forma', invoiceStatus: 'Issued' },
    'bookings/b2': booking({ fareBreakdown: { total: 1050, gst: 50, gstRate: 0.05, taxableAmount: 1000 }, fare: 1050, pickupAddress: 'Park Town, Chennai, Tamil Nadu 600003' }) }));
  assert.equal((await D.syncGstDocuments('b1')).invoices, 1);
  assert.match((await D.syncGstDocuments('b2')).review, /place of supply is unknown/, 'address text is not used');
  assert.ok(db.get('gst_review/b2'));
});
test('registrations: saved by the Master only, never removed or repointed, and used for their own invoice series', async (t) => {
  const db = install(t, seed());
  const reg = { id: 'ka', code: 'KA', gstin: KA, legalName: 'Nesam KA', address: 'Bengaluru' };
  await assert.rejects(() => call(A.saveGstRegistrations, { registrations: [{ ...reg, gstin: '29ABCDE1234F1Z0' }], reason: 'new branch' }), /check character/);
  await call(A.saveGstRegistrations, { registrations: [reg], assignments: { 'people_taxi|*': 'ka' }, reason: 'new branch' });
  await assert.rejects(() => call(A.saveGstRegistrations, { registrations: [], reason: 'remove it' }), /cannot be removed/);
  await assert.rejects(() => call(A.saveGstRegistrations, { registrations: [{ ...reg, gstin: TN }], reason: 'swap number' }), /cannot change/);
  assert.equal(db.list('gst_config_history').length, 1);
  const r = priceBooking(base({ brand: 'nesam', boardingState: '29', supplierState: '29', supplierGstin: KA, supplierRegistrationId: 'ka' }));
  db.store.set('bookings/k1', booking({ fare: r.fare.total, fareBreakdown: r.fare }));
  const issued = await call(A.issueGstInvoice, { bookingId: 'k1' });
  assert.match(issued.invoiceNumber, /^KAI\//);
  const doc = db.get(`invoices/${issued.id}`);
  assert.deepEqual([doc.companySnapshot.gstin, doc.taxSplit], [KA, 'CGST + SGST']);
  // A booking priced before registrations existed stays with the company, whatever is assigned today.
  const ctx = await D.loadContext();
  const older = D.contextFor(ctx, { brand: 'people_taxi', tripType: 'One Way', fareBreakdown: { gst: 50, gstRate: 0.05 } });
  assert.equal(older.ctx.company.gstin, TN);
  const unassigned = D.contextFor(ctx, { brand: 'people_taxi', tripType: 'One Way', fareBreakdown: { gstDetails: { source: 'default' } } });
  assert.equal(unassigned.ctx.company.gstin, KA);
  const status = await call(A.getGstStatus, {});
  assert.equal(status.mapsKeyConfigured, false);
  assert.equal(status.registrations.length, 2);
  assert.ok(status.missingRules.length > 0);
});

// ── B3 / B4: what reports and the dashboard add up ───────────────────────────
test('B3/B4: report totals use stored figures; credit notes subtract; pro formas and voided documents are left out', () => {
  const L = require('./adminServiceLoader.cjs')({})('src/domain/gstLedger.ts');
  const doc = (documentType, patch = {}) => ({ documentType, invoiceStatus: 'Issued', invoiceDate: '2026-11-10', taxableAmount: 1000, cgst: 0, sgst: 0, utgst: 0, igst: 0, totalTax: 50, grandTotal: 1050, ...patch });
  const rows = [
    doc('Tax invoice', { cgst: 25, sgst: 25 }), doc('Tax invoice', { igst: 50 }), doc('Debit note', { utgst: 25, cgst: 25 }),
    doc('Bill of supply', { totalTax: 0, grandTotal: 1000 }), doc('Credit note', { taxableAmount: 100, igst: 5, totalTax: 5, grandTotal: 105 }),
    doc('Pro forma', { igst: 50 }), doc('Tax invoice', { igst: 50, invoiceStatus: 'Cancelled' }),
  ];
  const t = L.gstTotals(rows);
  assert.deepEqual([t.documents, t.taxable, t.cgst, t.sgst, t.utgst, t.igst, t.totalTax, t.gross, t.net, t.unsplitTax], [5, 3900, 50, 25, 25, 45, 145, 4045, 3900, 0]);
  assert.equal(L.gstTotals([doc('Tax invoice')]).unsplitTax, 50, 'tax without a split is reported, never assumed to be CGST + SGST');
  assert.deepEqual(L.documentCounts(rows).map((c) => c.label + ':' + c.count), ['Bill of supply:1', 'Cancelled:1', 'Credit note:1', 'Debit note:1', 'Pro forma:1', 'Tax invoice:2']);
  assert.equal(L.monthlyGst(rows)[0].totalTax, 145);
});
test('the admin panel and the server agree on GSTIN checks, toll GST and the amount due', () => {
  const load = require('./adminServiceLoader.cjs')({});
  const gstinAdmin = load('src/domain/gstin.ts'), pass = load('src/domain/passThrough.ts'), flow = load('src/domain/bookingFlow.ts');
  for (const value of [TN, KA, MH, '27AAPFU0939F1ZV', '27AAPFU0939F1ZW', '99AAPFU0939F1ZV', 'abc', '']) assert.equal(gstinAdmin.gstinProblem(value) === '', N.gstinProblem(value) === '', value);
  for (const tollTax of [undefined, 'taxable_added', 'taxable_included']) {
    for (const split of ['CGST + SGST', 'IGST']) {
      const b = { status: 'Completed', fare: 1050, tollCharges: 185.5, tolls: [{ name: 'Toll', amount: 125.5 }, { name: 'Parking', amount: 60 }], fareBreakdown: { gstDetails: { rate: 0.05, split, tollTax, parkingTax: tollTax } } };
      assert.deepEqual(pass.passThroughTax(b), P.passThroughTax(b), String(tollTax) + split);
      assert.equal(flow.amountDueFor(b), F.amountDueFor(b));
    }
  }
});

// ── B14: every GST rule change is recorded with what it was and became ───────
test('B14: saving a GST rule records history and audit with old and new values; a state rate without a basis is refused', async (t) => {
  const { saveTariffSection } = require('../lib/tariffSections');
  const db = install(t, seed({ 'business_config/tariff_v2': { ...CONFIRMED_TARIFF_V2, version: 1, enabled: true } }));
  const input = (patch, state = '') => ({ section: 'fareGst', brand: 'nesam', service: 'One Way', latest: true, reason: 'accountant review', data: { state, rule: { rate: 0.05, mode: 'included', classification: 'passenger', reference: 'Sample approval', ...patch } } });
  await assert.rejects(() => call(saveTariffSection, input({}), 'viewer'), (e) => e.code === 'permission-denied');
  await assert.rejects(() => call(saveTariffSection, input({}, '29')), /tax-policy basis/);
  await call(saveTariffSection, input({}));
  await call(saveTariffSection, input({ rate: 0.18, mode: 'excluded' }));
  const history = db.list('gst_config_history');
  assert.equal(history.length, 2);
  assert.deepEqual([history[1].previous.rate, history[1].next.rate, history[1].next.mode, history[1].byUid, history[1].reason], [0.05, 0.18, 'excluded', 'boss', 'accountant review']);
  const audit = db.list('audit_logs').filter((a) => a.action === 'tariff_section_saved');
  assert.equal(audit.length, 2);
  const saved = db.get('business_config/tariff_v2').fareGst.nesam['One Way'].default;
  assert.deepEqual([saved.rate, saved.supplierState], [0.18, '33'], 'the supplier comes from the company GSTIN, not the screen');
});
