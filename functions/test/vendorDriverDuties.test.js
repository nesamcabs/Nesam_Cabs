const test = require('node:test');
const assert = require('node:assert/strict');
const { DUTY_TYPES, dutyTypeOf, dutyTypesOff, dutyTypeBlocker } = require('../lib/domain/vendorDriverDuties');

const vendorDriver = { vendorId: 'ven1' };
const rental = { tripType: 'Local Rental' };

test('duty types are named as the driver app names them', () => {
  assert.equal(dutyTypeOf({ tripType: 'Local Rental' }), 'rental');
  assert.equal(dutyTypeOf({ tripType: 'One Way', service: 'Local Pickup & Drop' }), 'local');
  assert.equal(dutyTypeOf({ tripType: 'One Way', pricing: { model: 'local_pickup_drop' } }), 'local');
  assert.equal(dutyTypeOf({ tripType: 'One Way', service: 'Outstation' }), 'one_way');
  assert.equal(dutyTypeOf({ tripType: 'Round Trip', service: 'Outstation' }), 'round_trip');
  assert.equal(dutyTypeOf({ tripType: 'Round Trip', tourType: 'Multicity' }), 'multicity');
  assert.equal(dutyTypeOf({ tripType: 'Airport Taxi' }), 'airport');
  assert.equal(dutyTypeOf({ tripType: '' }), null);
});

test('nothing saved leaves every type on', () => {
  assert.deepEqual(dutyTypesOff(undefined, 'd1'), []);
  assert.deepEqual(dutyTypesOff({}, 'd1'), []);
  for (const tripType of ['Local Rental', 'Round Trip', 'Airport Taxi']) assert.equal(dutyTypeBlocker(undefined, 'd1', vendorDriver, { tripType }), '');
});

test('the general list applies to every vendor driver, and unknown words in it are ignored', () => {
  const settings = { off: ['rental', 'nonsense'] };
  assert.deepEqual(dutyTypesOff(settings, 'd1'), ['rental']);
  assert.match(dutyTypeBlocker(settings, 'd1', vendorDriver, rental), /switched off Rental duties/);
  assert.equal(dutyTypeBlocker(settings, 'd1', vendorDriver, { tripType: 'Round Trip' }), '');
});

test("a driver's own list replaces the general one, both ways", () => {
  const settings = { off: ['rental'], drivers: { d1: { off: [] }, d2: { off: ['airport'] } } };
  assert.equal(dutyTypeBlocker(settings, 'd1', vendorDriver, rental), '');
  assert.deepEqual(dutyTypesOff(settings, 'd2'), ['airport']);
  assert.equal(dutyTypeBlocker(settings, 'd2', vendorDriver, rental), '');
  assert.match(dutyTypeBlocker(settings, 'd2', vendorDriver, { tripType: 'Airport Taxi' }), /Airport/);
  assert.deepEqual(dutyTypesOff(settings, 'd3'), ['rental']);
});

test('the general list never applies to an owner driver', () => {
  const settings = { off: [...DUTY_TYPES] };
  assert.equal(dutyTypeBlocker(settings, 'o1', { vendorId: '' }, rental), '');
  assert.equal(dutyTypeBlocker(settings, 'o1', {}, rental), '');
});

test('an owner driver is held to the types the office switched off for them alone', () => {
  const settings = { off: ['airport'], drivers: { o1: { off: ['rental'] } } };
  assert.match(dutyTypeBlocker(settings, 'o1', {}, rental), /switched off Rental duties/);
  assert.equal(dutyTypeBlocker(settings, 'o1', {}, { tripType: 'Airport Taxi' }), '');
  assert.equal(dutyTypeBlocker(settings, 'o2', {}, rental), '');
  assert.deepEqual(dutyTypesOff(settings, 'o2', false), []);
});

test('a short in-city One Way that rings as a local order counts as Local', () => {
  const short = { tripType: 'One Way', service: '', distanceKm: 8, pickupLat: 11.0168, pickupLng: 76.9558, dropLat: 11.03, dropLng: 76.97 };
  assert.match(dutyTypeBlocker({ off: ['local'] }, 'd1', vendorDriver, short), /Local duties/);
  assert.equal(dutyTypeBlocker({ off: ['one_way'] }, 'd1', vendorDriver, short), '');
  // The board hands over the mode it already worked out.
  assert.match(dutyTypeBlocker({ off: ['local'] }, 'd1', vendorDriver, { tripType: 'One Way' }, 'pickup_drop'), /Local/);
  const long = { ...short, distanceKm: 300, dropLat: 13.0827, dropLng: 80.2707, service: 'Outstation' };
  assert.match(dutyTypeBlocker({ off: ['one_way'] }, 'd1', vendorDriver, long), /One Way/);
});
