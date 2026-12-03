// The office's category rule (domain/cabTier.ts): what an Owner-cum-Driver and a Vendor Driver may see and take.
// Since 3 Dec 2026 both take their own category and every one below; the office may switch lower ones off.
const test = require('node:test');
const assert = require('node:assert/strict');
const { CAB_TIERS, dutyAccess, dutyTierOf, vehicleTierOf, driverDutyAccess, tierRefusal } = require('../lib/domain/cabTier');

/** The admin's category names, in order. */
const BOOKED = ['Wagon R or Similar Hatchback', 'Dzire or Similar Sedan', 'Ertiga or Similar SUV', 'Kia Carens or Similar MUV', 'Innova', 'Innova Crysta'];
const car = (category, make, model, seatingCapacity) => ({ category, make, model, seatingCapacity });
const CARS = {
  hatchback: car('Hatchback', 'Maruti', 'Wagon R', 4),
  sedan: car('Sedan', 'Maruti', 'Dzire', 4),
  ertiga: car('SUV', 'Maruti', 'Ertiga', 6),
  carens: car('SUV', 'Kia', 'Carens', 6),
  innova: car('SUV', 'Toyota', 'Innova', 7),
  crysta: car('Premium SUV', 'Toyota', 'Innova Crysta', 7),
};

test('the admin category names and the short ones are read as the six categories', () => {
  assert.deepEqual(BOOKED.map((name) => dutyTierOf({ name })), [...CAB_TIERS]);
  assert.deepEqual(['HATCHBACK', 'SEDAN', 'SUV', 'MUV', 'INNOVA', 'CRYSTA'].map((name) => dutyTierOf({ name })), [...CAB_TIERS]);
  assert.deepEqual(['Dzire / Etios Or Similar', 'Swift Dzire', 'Swift', 'Premium SUV'].map((name) => dutyTierOf({ name })), ['sedan', 'sedan', 'hatchback', 'crysta']);
});

test('vehicle records are read as the six categories', () => {
  for (const [tier, v] of Object.entries(CARS)) assert.equal(vehicleTierOf(v), tier);
  assert.equal(vehicleTierOf(car('Sedan', 'Toyota', 'Etios', 4)), 'sedan');
  assert.equal(vehicleTierOf(car('Sedan', '', '', 4)), 'sedan');
  assert.equal(vehicleTierOf(car('SUV', 'Maruti', 'XL6', 6)), 'ertiga');
  assert.equal(vehicleTierOf(car('Auto', 'Bajaj', 'RE', 3)), 'auto');
  assert.equal(vehicleTierOf(car('Bike', 'Honda', 'Shine', 1)), 'bike');
});

const row = (driver, mine, settings) => BOOKED.map((vehicleCategory) => driverDutyAccess(driver, CARS[mine], { vehicleCategory }, settings));
const downTo = (i) => BOOKED.map((_, j) => (j <= i ? 'accept' : 'none'));

test('Nesam Driver and Fleet Driver: own category and every one below, nothing above, by default', () => {
  CAB_TIERS.forEach((mine, i) => {
    assert.deepEqual(row({}, mine), downTo(i), `owner ${mine}`);
    assert.deepEqual(row({ vendorId: 'v1' }, mine), downTo(i), `fleet ${mine}`);
  });
});

test('the office switches a lower category off for one kind of driver only', () => {
  const settings = { cab: { fleet: { sedan_hatchback: false }, owner: { crysta_sedan: false } } };
  assert.deepEqual(row({ vendorId: 'v1' }, 'sedan', settings), ['none', 'accept', 'none', 'none', 'none', 'none']);
  assert.deepEqual(row({}, 'sedan', settings), downTo(1));
  assert.deepEqual(row({}, 'crysta', settings), ['accept', 'none', 'accept', 'accept', 'accept', 'accept']);
  assert.deepEqual(row({ vendorId: 'v1' }, 'crysta', settings), downTo(5));
  // A driver's own category cannot be switched off.
  assert.equal(driverDutyAccess({}, CARS.sedan, { vehicleCategory: BOOKED[1] }, { cab: { owner: { sedan_sedan: false } } }), 'accept');
});

test('view only above is the office’s choice, and for Ertiga, Carens and Innova owners alone', () => {
  const settings = { viewAbove: true };
  assert.deepEqual(row({}, 'ertiga', settings), ['accept', 'accept', 'accept', 'view', 'none', 'none']);
  assert.deepEqual(row({}, 'innova', settings), ['accept', 'accept', 'accept', 'accept', 'accept', 'view']);
  assert.deepEqual(row({}, 'sedan', settings), downTo(1));
  assert.deepEqual(row({ vendorId: 'v1' }, 'ertiga', settings), downTo(2));
});

test('Auto, Bike and categories outside the six keep to themselves', () => {
  for (const role of ['owner', 'vendor_driver']) {
    assert.equal(dutyAccess(role, 'auto', 'auto'), 'accept');
    assert.equal(dutyAccess(role, 'bike', 'bike'), 'accept');
    assert.equal(dutyAccess(role, 'auto', 'bike'), 'none');
    assert.equal(dutyAccess(role, 'crysta', 'auto'), 'none');
    assert.equal(dutyAccess(role, 'bike', 'hatchback'), 'none');
    assert.equal(dutyAccess(role, 'crysta', dutyTierOf({ name: 'Tempo Traveller', dutyClass: 'suv7' })), 'none');
    // No vehicle: nothing that names a category.
    assert.equal(dutyAccess(role, null, 'sedan'), 'none');
  }
  // A record that names no category at all is left to the seats and class checks.
  assert.equal(dutyAccess('owner', 'sedan', dutyTierOf({ name: '' })), 'accept');
});

test('a name of the office’s own falls back to the saved class', () => {
  assert.equal(dutyTierOf({ name: 'Economy', dutyClass: 'sedan' }), 'sedan');
  assert.equal(dutyTierOf({ name: 'Family', dutyClass: 'suv6' }), 'ertiga');
  assert.equal(dutyTierOf({ name: 'Something new' }), 'other');
});

test('the refusal says why', () => {
  assert.match(tierRefusal('view', 'owner'), /call the NESAM office/);
  assert.match(tierRefusal('none', 'vendor_driver'), /paired vehicle/);
  assert.equal(tierRefusal('accept', 'owner'), '');
});

test('the office’s customer-approved vehicle passes the class check; documents are still checked', () => {
  const { assertVehicleEligible } = require('../lib/eligibility');
  const booking = { vehicleCategory: 'Innova Crysta', dutyClass: 'crysta', passengerSeatsRequired: 7, pickupAt: '2027-01-10T10:00:00+05:30' };
  const innova = { vehicleNumber: 'TN01AA1111', ...CARS.innova };
  const cfg = { bufferMinutes: 45, repositionKmh: 40, defaultTripMinutes: 180 };
  assert.throws(() => assertVehicleEligible(innova, 'car1', booking, cfg), /cannot serve a crysta duty/);
  assert.doesNotThrow(() => assertVehicleEligible(innova, 'car1', { ...booking, vehicleSubstitute: { vehicleId: 'car1' } }, cfg));
  // Only the vehicle the customer agreed to.
  assert.throws(() => assertVehicleEligible(innova, 'car2', { ...booking, vehicleSubstitute: { vehicleId: 'car1' } }, cfg), /cannot serve a crysta duty/);
  assert.throws(() => assertVehicleEligible({ ...innova, insuranceExpiry: '2027-01-01' }, 'car1', { ...booking, vehicleSubstitute: { vehicleId: 'car1' } }, cfg), /insurance expires/);
});
