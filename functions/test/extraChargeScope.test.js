// Service & Fare Settings → Extra charges: services / vehicles switched off, and per-vehicle values.
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.GCLOUD_PROJECT ||= 'demo-nesam';
const { parseNightAllowance, nightAllowanceFor, nightAllowancePartnerFor } = require('../lib/domain/nightAllowance');
const { parseAdjustment, effectiveAdjustment } = require('../lib/fareConfig');
const T = require('../lib/domain/tariff');
const { chargeServiceOf } = require('../lib/domain/chargeScope');

const now = new Date('2026-12-03T12:00:00+05:30');
const adj = (patch = {}) => parseAdjustment({ enabled: true, name: 'Festival', direction: 'increase', percent: 10, version: 1, ...patch });
const percent = (a, service, cls) => effectiveAdjustment(a, now, service, cls)?.percent ?? 0;

test('night allowance: a switched-off service or vehicle gets nothing; a record without lists is unchanged', () => {
  const old = parseNightAllowance({ enabled: true, amount: 300, classes: { suv: 400 }, partnerClasses: { suv: 100 } });
  assert.equal(nightAllowanceFor(old, 'suv', 'One Way'), 400);
  assert.equal(nightAllowancePartnerFor(old, 'suv', 'One Way'), 100);
  const off = parseNightAllowance({ ...old, offServices: ['Local Rental'], offClasses: ['sedan', 'nonsense'] });
  assert.deepEqual(off.offClasses, ['sedan']);
  assert.equal(nightAllowanceFor(off, 'suv', 'Local Rental'), 0);
  assert.equal(nightAllowancePartnerFor(off, 'suv', 'Local Rental'), 0);
  assert.equal(nightAllowanceFor(off, 'sedan', 'One Way'), 0);
  assert.equal(nightAllowanceFor(off, 'suv', 'One Way'), 400);
});

test('night allowance: a service switched off for one vehicle leaves the other vehicles charged', () => {
  const cfg = parseNightAllowance({ enabled: true, amount: 300, partnerClasses: { sedan: 100, suv: 100 }, offByClass: { sedan: ['Airport Taxi', 'nonsense'], suv: [] } });
  assert.deepEqual(cfg.offByClass, { sedan: ['Airport Taxi'] });
  assert.equal(nightAllowanceFor(cfg, 'sedan', 'Airport Taxi'), 0);
  assert.equal(nightAllowancePartnerFor(cfg, 'sedan', 'Airport Taxi'), 0);
  assert.equal(nightAllowanceFor(cfg, 'sedan', 'One Way'), 300);
  assert.equal(nightAllowanceFor(cfg, 'suv', 'Airport Taxi'), 300);
});

test('global adjustment: one percentage everywhere unless switched off or set per vehicle', () => {
  assert.equal(percent(adj(), 'One Way', 'suv'), 10);
  const off = adj({ offServices: ['Airport Taxi'], offClasses: ['sedan'] });
  assert.equal(percent(off, 'Airport Taxi', 'suv'), 0);
  assert.equal(percent(off, 'One Way', 'sedan'), 0);
  assert.equal(percent(off, 'One Way', 'suv'), 10);
  const each = adj({ perVehicle: true, rates: { 'One Way': { suv: 25, sedan: 0 } } });
  assert.equal(percent(each, 'One Way', 'suv'), 25);
  assert.equal(percent(each, 'One Way', 'sedan'), 0, '0 means none for that pair');
  assert.equal(percent(each, 'Round Trip', 'suv'), 10, 'an empty pair uses the common percentage');
  assert.equal(percent(adj({ percent: 0, perVehicle: true, rates: { 'One Way': { suv: 5 } } }), 'One Way', 'suv'), 5);
  // Saved rates are ignored while "same for all" is chosen.
  assert.equal(percent(adj({ perVehicle: false, rates: { 'One Way': { suv: 25 } } }), 'One Way', 'suv'), 10);
});

test('struck-out price: the new rule decides on/off and per-vehicle %, else the older per-service % stays', () => {
  const cfg = (strikeRules) => T.parseTariffConfig({ version: 1, displayMarkup: { nesam: { 'One Way': 15 }, common: { 'Round Trip': 8 } }, strikeRules });
  const pct = (c, brand, service, cls) => T.displayMarkupPercent(c, brand, service, cls);
  assert.equal(pct(cfg(), 'nesam', 'One Way', 'suv'), 15);
  const rule = cfg({ nesam: { enabled: true, classes: { suv: 20, sedan: 0 }, offServices: ['Round Trip'] } });
  assert.equal(pct(rule, 'nesam', 'One Way', 'suv'), 20);
  assert.equal(pct(rule, 'nesam', 'One Way', 'sedan'), 0);
  assert.equal(pct(rule, 'nesam', 'One Way', 'innova'), 15);
  assert.equal(pct(rule, 'nesam', 'Round Trip', 'suv'), 0);
  assert.equal(pct(cfg({ nesam: { enabled: false, percent: 30 } }), 'nesam', 'One Way', 'suv'), 0);
  // The shared rule covers a brand with none of its own; a brand's own rule beats it.
  const shared = cfg({ common: { enabled: true, percent: 12 }, people_taxi: { enabled: true, percent: 5 } });
  assert.equal(pct(shared, 'nesam', 'One Way', 'suv'), 12);
  assert.equal(pct(shared, 'people_taxi', 'One Way', 'suv'), 5);
});

test('Local (Pickup & Drop) and One Way are switched separately', () => {
  const trip = (patch) => chargeServiceOf({ tripType: 'One Way', distanceKm: 12, ...patch });
  assert.equal(trip(), 'Local');
  assert.equal(trip({ distanceKm: 400 }), 'One Way');
  assert.equal(trip({ sameDistrict: false }), 'One Way', 'a short trip into another district is priced as One Way');
  assert.equal(trip({ multicity: true }), 'Multicity');
  assert.equal(trip({ tripType: 'Airport Taxi' }), 'Airport Taxi');
  assert.equal(trip({ tripType: 'Local Rental' }), 'Local Rental');
  const off = adj({ offServices: ['Local'] });
  assert.equal(percent(off, 'Local', 'suv'), 0);
  assert.equal(percent(off, 'One Way', 'suv'), 10);
  const cfg = T.parseTariffConfig({ version: 1, displayMarkup: { nesam: { 'One Way': 15 } }, strikeRules: { nesam: { enabled: true, offServices: ['One Way'] } } });
  assert.equal(T.displayMarkupPercent(cfg, 'nesam', 'One Way', 'suv', 'Local'), 15, 'Local keeps the One Way percentage');
  assert.equal(T.displayMarkupPercent(cfg, 'nesam', 'One Way', 'suv', 'One Way'), 0);
});

test('adjustment and struck-out price: a service switched off for one vehicle only', () => {
  const a = adj({ offByClass: { sedan: ['Local'] } });
  assert.equal(percent(a, 'Local', 'sedan'), 0);
  assert.equal(percent(a, 'Local', 'suv'), 10);
  assert.equal(percent(a, 'One Way', 'sedan'), 10);
  const cfg = T.parseTariffConfig({ version: 1, strikeRules: { nesam: { enabled: true, percent: 20, offByClass: { sedan: ['Round Trip'] } } } });
  assert.equal(T.displayMarkupPercent(cfg, 'nesam', 'Round Trip', 'sedan'), 0);
  assert.equal(T.displayMarkupPercent(cfg, 'nesam', 'Round Trip', 'suv'), 20);
});

test('Auto and Bike take their own night amount, percentage and switches', () => {
  const night = parseNightAllowance({ enabled: true, amount: 300, classes: { auto: 50, bike: 0 }, partnerClasses: { auto: 20 }, offByClass: { auto: ['Local Rental'] } });
  assert.equal(nightAllowanceFor(night, 'auto', 'Local'), 50);
  assert.equal(nightAllowancePartnerFor(night, 'auto', 'Local'), 20);
  assert.equal(nightAllowanceFor(night, 'auto', 'Local Rental'), 0);
  assert.equal(nightAllowanceFor(night, 'bike', 'Local'), 0);
  assert.equal(nightAllowanceFor(night, 'sedan', 'Local'), 300);
  const a = adj({ offClasses: ['bike'], perVehicle: true, rates: { Local: { auto: 5 } } });
  assert.equal(percent(a, 'Local', 'auto'), 5);
  assert.equal(percent(a, 'Local', 'bike'), 0);
  assert.equal(percent(a, 'Local', 'sedan'), 10);
});
