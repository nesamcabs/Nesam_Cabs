const test = require('node:test');
const assert = require('node:assert/strict');
const d = require('../lib/domain/serviceAvailability');

test('nothing saved means every service is open on every brand', () => {
  const cfg = d.parseServiceAvailability(null);
  for (const brand of d.AVAILABILITY_BRANDS) for (const key of d.SERVICE_KEYS) assert.equal(d.isServiceClosed(cfg, brand, key), false);
});

test('a service is closed only on the brand it was switched off for', () => {
  const cfg = d.parseServiceAvailability({ closed: { people_taxi: ['local', 'airport'] } });
  assert.equal(d.isServiceClosed(cfg, 'people_taxi', 'local'), true);
  assert.equal(d.isServiceClosed(cfg, 'people_taxi', 'airport'), true);
  assert.equal(d.isServiceClosed(cfg, 'people_taxi', 'rental'), false);
  assert.equal(d.isServiceClosed(cfg, 'nesam', 'local'), false);
  assert.equal(d.isServiceClosed(cfg, 'onewaycarrentals', 'local'), false);
});

test('unknown services and brands in a stored record are ignored, never closing anything', () => {
  const cfg = d.parseServiceAvailability({ closed: { nesam: ['local', 'nonsense', 7], mystery: ['local'] }, messages: { local: 5 } });
  assert.deepEqual(cfg.closed.nesam, ['local']);
  assert.deepEqual(cfg.closed.people_taxi, []);
  assert.equal(cfg.messages.local, undefined);
});

test('which of the six services a trip is', () => {
  const k = d.serviceKeyOf;
  assert.equal(k({ tripType: 'One Way', name: 'Local' }), 'local');
  assert.equal(k({ tripType: 'One Way', name: 'Outstation' }), 'oneway');
  assert.equal(k({ tripType: 'Round Trip', name: 'Outstation' }), 'roundtrip');
  assert.equal(k({ tripType: 'Round Trip', name: 'Local' }), 'roundtrip');
  assert.equal(k({ tripType: 'Local Rental', name: 'Rental' }), 'rental');
  assert.equal(k({ tripType: 'Airport Taxi', name: 'Airport' }), 'airport');
  assert.equal(k({ tripType: 'One Way', name: 'Airport' }), 'airport');
  assert.equal(k({ tripType: 'Round Trip', multicity: true, name: 'Outstation' }), 'multicity');
});

test('the customer reads the office message, or a plain standard line', () => {
  const cfg = d.parseServiceAvailability({ closed: { nesam: ['local'] }, messages: { local: '  Local trips are paused today.  ' } });
  assert.equal(d.closedMessage(cfg, 'local'), 'Local trips are paused today.');
  assert.match(d.closedMessage(cfg, 'rental'), /^Rental bookings are not available right now/);
});
