// The office's category rule (domain/cabTier.ts): what an Owner-cum-Driver and a Vendor Driver may see and take.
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

test('Owner-cum-Driver: own category and below; Ertiga, Carens and Innova see exactly one above', () => {
  const A = 'accept', V = 'view', N = 'none';
  const expected = {
    //          hatch sedan ertiga carens innova crysta
    hatchback: [A, N, N, N, N, N],
    sedan: [A, A, N, N, N, N],
    ertiga: [A, A, A, V, N, N],
    carens: [A, A, A, A, V, N],
    innova: [A, A, A, A, A, V],
    crysta: [A, A, A, A, A, A],
  };
  for (const [mine, row] of Object.entries(expected)) {
    assert.deepEqual(BOOKED.map((vehicleCategory) => driverDutyAccess({}, CARS[mine], { vehicleCategory })), row, mine);
  }
});

test('Vendor Driver: only the category of the paired vehicle, and nothing view only', () => {
  CAB_TIERS.forEach((mine, i) => {
    assert.deepEqual(BOOKED.map((vehicleCategory) => driverDutyAccess({ vendorId: 'v1' }, CARS[mine], { vehicleCategory })), BOOKED.map((_, j) => (i === j ? 'accept' : 'none')), mine);
  });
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
