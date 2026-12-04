const test = require('node:test');
const assert = require('node:assert/strict');
const { multicityBookingAmounts, multicityFingerprint } = require('../lib/domain/multicitySnapshot');
const { quoteMulticity, finalizeFare } = require('../lib/domain/tariff');
const { splitPricing } = require('../lib/domain/pricingPrivacy');
const { fareGstForScope } = require('../lib/fareGstPricing');
const { buildInvoiceLines } = require('../lib/domain/gstInvoice');

const rates = { customerRate: 17, partnerRate: 13, customerBata: 400, partnerBata: 300, minKmPerDay: 250, extraKmRate: 20 };
const pickupMs = Date.parse('2026-11-10T08:00:00+05:30');
const endMs = Date.parse('2026-11-11T18:00:00+05:30');
const meta = { tariffVersion: 8, tariffClass: 'sedan', brand: 'people_taxi', pickupMs, endMs, durationMin: 600, gst: null };

for (const included of [false, true]) test(`Multicity ${included ? 'inclusive' : 'exclusive'} quote survives conversion and trip-end billing`, () => {
  const q = quoteMulticity({ rates, totalKm: 420, days: 2, gstRate: 0.05, gstIncluded: included });
  const { fare, pricing } = multicityBookingAmounts(q, meta);
  assert.equal(fare.total * 100, q.totalPaise);
  assert.equal(Math.round((fare.distanceFare + fare.driverAllowance) * 100), q.taxablePaise);
  const final = finalizeFare({ pricing, totalKm: 420, endMs });
  assert.equal(final.fare.total, fare.total);
  assert.equal(final.partnerPaise, q.partnerPaise);
  const { pub, priv } = splitPricing(pricing);
  assert.equal(pub.partner, null);
  assert.equal(priv.partner.basePaise, q.partnerPaise);
});

test('route identity binds ordered stops, map positions, dates and customer brand', () => {
  const p = (id, lat) => ({ id, name: id, address: id, lat, lng: 78 });
  const e = { brand: 'nesam', customerId: 'rider', pickupPoint: p('a', 10), dropPoint: p('d', 13), stops: [p('b', 11), p('c', 12)], pickupAt: { toMillis: () => pickupMs }, tripEndAt: { toMillis: () => endMs } };
  const hash = multicityFingerprint(e);
  assert.notEqual(hash, multicityFingerprint({ ...e, stops: [...e.stops].reverse() }));
  assert.notEqual(hash, multicityFingerprint({ ...e, brand: 'people_taxi' }));
  assert.notEqual(hash, multicityFingerprint({ ...e, tripEndAt: { toMillis: () => endMs + 60000 } }));
  assert.equal(hash, multicityFingerprint({ ...e, status: 'Customer accepted', estimate: 20000 }));
});

test('Multicity GST uses brand pickup-state policy, preserves shared precedence and rejects an unverified state', () => {
  const policy = rate => ({ rate, mode: 'excluded', classification: 'passenger', supplierState: '33', reference: 'approved policy' });
  const tariff = { fareGst: { common: { Multicity: { default: policy(.05), states: { '29': policy(.12) } } }, people_taxi: { Multicity: { states: { '33': policy(.18) } } } } };
  assert.equal(fareGstForScope({ tariff, brand: 'people_taxi', service: 'Multicity', boardingState: '33' }).rate, .18);
  assert.equal(fareGstForScope({ tariff, brand: 'people_taxi', service: 'Multicity', boardingState: '29' }).rate, .12);
  assert.throws(() => fareGstForScope({ tariff, brand: 'people_taxi', service: 'Multicity', boardingState: '' }), /verified pickup state/);
});

// Firestore refuses `undefined`, and createBooking stores `fare.discountDetail` and `fare.globalAdjustment` on the booking.
// A Multicity fare with no coupon and no fare adjustment used to leave both out, so the booking write crashed after the quote
// had worked ("We couldn’t submit your booking request"). Every fare must carry them as null.
const undefinedPath = (value, path = 'fare') => {
  if (value === undefined) return path;
  if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { const hit = undefinedPath(v, `${path}.${k}`); if (hit) return hit; }
  return '';
};

for (const included of [false, true]) test(`Multicity fare is safe to store as it is (${included ? 'inclusive' : 'exclusive'} GST, no coupon, no adjustment)`, () => {
  const q = quoteMulticity({ rates, totalKm: 420, days: 2, gstRate: 0.05, gstIncluded: included });
  const { fare, pricing } = multicityBookingAmounts(q, meta);
  assert.equal(fare.discountDetail, null);
  assert.equal(fare.globalAdjustment, null);
  assert.equal(undefinedPath(fare), '');
  assert.equal(undefinedPath(pricing, 'pricing'), '');
});

test('Multicity GST-inclusive snapshot preserves entered rates across extra KM, extra days, and trip-end billing', () => {
  const tourRates = { customerRate: 17, partnerRate: 13, customerBata: 400, partnerBata: 300, minKmPerDay: 250, extraKmRate: 23 };
  const gst = { rate: 0.05, mode: 'included', classification: 'passenger', source: 'default', supplierState: '33', boardingState: '33', placeOfSupply: '33', split: 'CGST + SGST' };
  const q = quoteMulticity({ rates: tourRates, totalKm: 420, days: 2, gstRate: 0.05, gstIncluded: true });
  const { fare, pricing } = multicityBookingAmounts(q, { ...meta, gst });
  // Quoted: 500 km * 17 + 2 * 400 = 9300 inclusive; snapshot stores taxable paise + gstInclusiveBase entered rates.
  assert.equal(fare.total, 9300);
  assert.equal(pricing.gstInFare, true);
  assert.equal(pricing.extraKmRatePaise, 2190);
  assert.equal(pricing.gstInclusiveBase.extraKmRatePaise, 2300);
  assert.equal(pricing.gstInclusiveBase.customerRatePaise, 1700);
  assert.equal(pricing.gstInclusiveBase.customerBataPaise, 40000);
  assert.equal(pricing.gstInclusiveBase.packagePaise, 930000);

  // Trip ends after 600 km (+100 extra km at Rs 23/km = Rs 2300) within 2 days -> exact Rs 11,600.00 inclusive.
  const extraKmBill = finalizeFare({ pricing, totalKm: 600, endMs });
  assert.equal(extraKmBill.extraKm, 100);
  assert.equal(extraKmBill.fare.total, 11600);
  assert.equal(extraKmBill.fare.gstDetails.cgst, extraKmBill.fare.gstDetails.sgst);
  assert.equal(Math.round((extraKmBill.fare.taxableAmount + extraKmBill.fare.gst) * 100), 1160000);

  // Invoice lines match finalized GST-inclusive billing (no double taxation or rounding drift).
  const inclusiveInvoice = buildInvoiceLines({ service: 'Multicity', pickup: 'Theni', drop: 'Madurai', fare: extraKmBill.fare.total, fareBreakdown: extraKmBill.fare }, '996412', 'CGST + SGST');
  assert.equal(inclusiveInvoice.grandTotal, 11600);
  assert.equal(inclusiveInvoice.taxableAmount, extraKmBill.fare.taxableAmount);
  assert.equal(inclusiveInvoice.totalTax, extraKmBill.fare.gst);
  assert.equal(inclusiveInvoice.cgst, inclusiveInvoice.sgst);
  assert.equal(Math.round((inclusiveInvoice.taxableAmount + inclusiveInvoice.totalTax) * 100), 1160000);

  // Trip extends by 1 extra calendar day (3 days -> +250 km * 17 + 400 = Rs 4,650) with 600 km driven -> exact Rs 13,950.00 inclusive.
  const extraDayBill = finalizeFare({ pricing, totalKm: 600, endMs: endMs + 86400000 });
  assert.equal(extraDayBill.days, 3);
  assert.equal(extraDayBill.extraDays, 1);
  assert.equal(extraDayBill.fare.total, 13950);
  assert.equal(extraDayBill.fare.gstDetails.cgst, extraDayBill.fare.gstDetails.sgst);

  // GST-exclusive tour: omits gstInclusiveBase and bills Rs 23/km + 5% GST on extra KM cleanly.
  const qEx = quoteMulticity({ rates: tourRates, totalKm: 420, days: 2, gstRate: 0.05, gstIncluded: false });
  const ex = multicityBookingAmounts(qEx, { ...meta, gst: { ...gst, mode: 'excluded' } });
  assert.equal(ex.pricing.gstInclusiveBase, undefined);
  assert.equal(ex.pricing.extraKmRatePaise, 2300);
  const finalEx = finalizeFare({ pricing: ex.pricing, totalKm: 600, endMs });
  assert.equal(finalEx.fare.total, 12180);
  const exclusiveInvoice = buildInvoiceLines({ service: 'Multicity', pickup: 'Theni', drop: 'Madurai', fare: finalEx.fare.total, fareBreakdown: finalEx.fare }, '996412', 'CGST + SGST');
  assert.equal(exclusiveInvoice.grandTotal, 12180);
  assert.equal(exclusiveInvoice.taxableAmount, 11600);
  assert.equal(exclusiveInvoice.totalTax, 580);
  assert.equal(exclusiveInvoice.cgst, 290);
  assert.equal(exclusiveInvoice.sgst, 290);
});
