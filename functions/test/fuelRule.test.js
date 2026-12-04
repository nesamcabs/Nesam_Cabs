// Fuel rule: a CNG vehicle never takes a Diesel / Petrol duty (unless the office switched it off). Runs against the build.
const test = require('node:test');
const assert = require('node:assert');
const { fuelRuleOf, fuelRuleBlocker, fuelBrandOf, fuelServiceOf, FUEL_RULE_MESSAGE } = require('../lib/domain/fuelRule');
const { scheduleConfigOf } = require('../lib/domain/eligibility');
const { assertVehicleEligible } = require('../lib/eligibility');

const cng = { fuelType: 'CNG' };
const diesel = { fuelType: 'Diesel' };
const petrol = { fuelType: 'Petrol' };
const oneWay = { tripType: 'One Way', service: 'Outstation', vehicleCategory: 'Sedan', distanceKm: 300, brand: 'nesam' };
const rule = fuelRuleOf(undefined);

test('Diesel / Petrol duty: Diesel and Petrol cars yes, CNG no', () => {
  for (const duty of [oneWay, { ...oneWay, fuelType: 'diesel' }, { ...oneWay, fuelType: 'diesel_petrol' }]) {
    assert.strictEqual(fuelRuleBlocker(rule, duty, diesel), '');
    assert.strictEqual(fuelRuleBlocker(rule, duty, petrol), '');
    assert.strictEqual(fuelRuleBlocker(rule, duty, cng), FUEL_RULE_MESSAGE);
    assert.strictEqual(fuelRuleBlocker(rule, duty, { fuel: 'Petrol + CNG' }), FUEL_RULE_MESSAGE);
  }
});

test('CNG duty takes CNG, Diesel and Petrol cars', () => {
  for (const duty of [{ ...oneWay, fuelType: 'cng' }, { ...oneWay, pricing: { fuelType: 'cng' } }]) {
    for (const car of [cng, diesel, petrol]) assert.strictEqual(fuelRuleBlocker(rule, duty, car), '');
  }
});

test('Auto, Bike, Electric and a car with no fuel on record are not held back', () => {
  assert.strictEqual(fuelRuleBlocker(rule, { ...oneWay, vehicleCategory: 'Auto' }, cng), '');
  assert.strictEqual(fuelRuleBlocker(rule, { ...oneWay, vehicleCategory: 'Bike' }, cng), '');
  assert.strictEqual(fuelRuleBlocker(rule, oneWay, { fuelType: 'Electric' }), '');
  assert.strictEqual(fuelRuleBlocker(rule, oneWay, {}), '');
});

test('switched off wholly, for a brand, or for a service of a brand', () => {
  assert.strictEqual(fuelRuleBlocker(fuelRuleOf({ fuelRule: { on: false } }), oneWay, cng), '');
  const some = fuelRuleOf({ fuelRule: { on: true, off: { nesam: ['one_way'], people_taxi: ['airport'] } } });
  assert.strictEqual(fuelRuleBlocker(some, oneWay, cng), '');
  assert.strictEqual(fuelRuleBlocker(some, { ...oneWay, brand: 'people_taxi' }, cng), FUEL_RULE_MESSAGE);
  assert.strictEqual(fuelRuleBlocker(some, { ...oneWay, tripType: 'Round Trip' }, cng), FUEL_RULE_MESSAGE);
});

test('brand and service are read from a booking and from a published duty', () => {
  assert.strictEqual(fuelBrandOf({ source: 'onewaycarrentals' }), 'onewaycarrentals');
  assert.strictEqual(fuelBrandOf({ brandId: 'people_taxi' }), 'people_taxi');
  assert.strictEqual(fuelBrandOf({ source: 'admin' }), 'nesam');
  assert.strictEqual(fuelServiceOf({ tripType: 'Local Rental' }), 'rental');
  assert.strictEqual(fuelServiceOf({ tripType: 'Airport Taxi' }), 'airport');
  assert.strictEqual(fuelServiceOf({ tripType: 'One Way', autoReleaseEligible: true }), 'local');
  assert.strictEqual(fuelServiceOf({ fuelService: 'local', tripType: 'One Way' }), 'local');
});

test('assignment refuses the CNG car; the trip start and a customer-agreed car do not', () => {
  const cfg = scheduleConfigOf({});
  const car = { category: 'Sedan', seatingCapacity: 4, fuelType: 'CNG', vehicleNumber: 'TN01AB1234' };
  const booking = { ...oneWay, dutyClass: 'sedan' };
  assert.throws(() => assertVehicleEligible(car, 'car1', booking, cfg), /CNG vehicle cannot take it/);
  assert.doesNotThrow(() => assertVehicleEligible(car, 'car1', booking, cfg, { atStart: true }));
  assert.doesNotThrow(() => assertVehicleEligible(car, 'car1', { ...booking, vehicleSubstitute: { vehicleId: 'car1' } }, cfg));
  assert.doesNotThrow(() => assertVehicleEligible({ ...car, fuelType: 'Petrol' }, 'car1', booking, cfg));
});
