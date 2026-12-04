// "Reached pickup" distance by service (Admin → Rules & penalties).
const test = require('node:test');
const assert = require('node:assert/strict');
const { bookingRulesOf, reachedBlocker, tripEndBlocker, endPointOf } = require('../lib/domain/bookingRules');

const rules = (reachedDistance) => bookingRulesOf({ bookingRules: { reachedDistance } });
const on = rules({ one_way: { enabled: true, km: 0.5 }, local: { enabled: false, km: 0.2 } });
const trip = { tripType: 'One Way', pickupLat: 11.9, pickupLng: 79.8 };
const at = (distanceKm, accuracy = 0) => ({ distanceKm, accuracy });

test('off until a service has a distance in range and is switched on', () => {
  assert.equal(reachedBlocker(trip, at(50), bookingRulesOf({}), 200), '');
  assert.equal(rules({ one_way: { enabled: true, km: 0 } }).reachedDistance.one_way.enabled, false);
  assert.equal(reachedBlocker({ ...trip, tripType: 'Local' }, at(50), on, 200), '');
});

test('refused outside the distance, allowed inside it, with the phone\'s margin of error', () => {
  assert.equal(reachedBlocker(trip, at(0.5), on, 200), '');
  assert.match(reachedBlocker(trip, at(3.2), on, 200), /3\.2 km from the pickup.*within 500 m/);
  assert.equal(reachedBlocker(trip, at(0.65, 180), on, 200), '');
  // A wildly inaccurate fix gets no more than the office's accuracy limit.
  assert.notEqual(reachedBlocker(trip, at(1.5, 5000), on, 200), '');
});

test('no position is refused; a pickup without a map point cannot be checked', () => {
  assert.match(reachedBlocker(trip, null, on, 200), /Turn on location/);
  assert.equal(reachedBlocker({ tripType: 'One Way' }, null, on, 200), '');
});

test('trip end is measured from the drop, and from the pickup on a round trip', () => {
  const rules = bookingRulesOf({ bookingRules: { tripEndDistance: { one_way: { enabled: true, km: 10 }, round_trip: { enabled: true, km: 10 } } } });
  const b = { tripType: 'One Way', pickupLat: 11.9, pickupLng: 79.8, dropLat: 9.9, dropLng: 78.1 };
  assert.deepEqual(endPointOf(b), { lat: 9.9, lng: 78.1 });
  assert.deepEqual(endPointOf({ ...b, tripType: 'Round Trip' }), { lat: 11.9, lng: 79.8 });
  assert.equal(tripEndBlocker(b, at(9.8), rules, 200), '');
  assert.match(tripEndBlocker(b, at(42), rules, 200), /42 km from the drop.*within 10 km/);
  assert.match(tripEndBlocker({ ...b, tripType: 'Round Trip' }, null, rules, 200), /pickup \(return point\)/);
  assert.equal(tripEndBlocker({ tripType: 'One Way' }, null, rules, 200), '');
  assert.equal(tripEndBlocker(b, at(42), bookingRulesOf({}), 200), '');
});

test('the unit the office chose is kept; older saves read as metres under 1 km', () => {
  const r = rules({ one_way: { enabled: true, km: 1.5, unit: 'm' }, local: { enabled: true, km: 0.2 }, airport: { enabled: true, km: 2 } }).reachedDistance;
  assert.equal(r.one_way.unit, 'm');
  assert.equal(r.one_way.km, 1.5);
  assert.equal(r.local.unit, 'm');
  assert.equal(r.airport.unit, 'km');
});
