// Who is shown which duty (domain/dutyVisibility.ts, admin Rules & Limits).
const test = require('node:test');
const assert = require('node:assert/strict');
const { DUTY_KINDS, panelShows, panelOfDriver, dutyKindOf, visibilityBlocker } = require('../lib/domain/dutyVisibility');

const NOW = Date.parse('2026-12-03T10:00:00+05:30');
const MIN = 60000;
const here = { lat: 10.01, lng: 77.48 };
const near = { lat: 10.03, lng: 77.46 };
const kind = (over, rideNow, pickupInMin) => {
  const d = { tripType: 'One Way', service: 'Local', from: here, to: near, ...over };
  return dutyKindOf(d, d, rideNow, NOW, NOW + pickupInMin * MIN, NOW);
};

test('nothing saved: everything is on, except immediate Local and Rental for Nesam Partners', () => {
  for (const k of DUTY_KINDS) {
    assert.equal(panelShows(null, 'owner', k), true, k);
    assert.equal(panelShows(undefined, 'fleet', k), true, k);
    assert.equal(panelShows(null, 'partner', k), !['local_now', 'rental_now'].includes(k), k);
  }
});

test('each panel and kind is switched on its own', () => {
  const s = { show: { partner: { local_now: true, one_way: false }, fleet: { airport: false } } };
  assert.equal(panelShows(s, 'partner', 'local_now'), true);
  assert.equal(panelShows(s, 'partner', 'rental_now'), false);
  assert.equal(panelShows(s, 'partner', 'one_way'), false);
  assert.equal(panelShows(s, 'owner', 'one_way'), true);
  assert.equal(panelShows(s, 'fleet', 'airport'), false);
  assert.equal(visibilityBlocker(s, 'owner', 'airport'), '');
  assert.match(visibilityBlocker(s, 'fleet', 'airport'), /switched off Airport duties for you/);
  assert.match(visibilityBlocker(s, 'partner', 'one_way'), /for Nesam Partners/);
  // A duty of no known kind is not hidden.
  assert.equal(visibilityBlocker(s, 'partner', null), '');
});

test('a Local or Rental duty is immediate or scheduled; a pickup an hour away is scheduled', () => {
  assert.equal(kind({}, true, 20), 'local_now');
  assert.equal(kind({}, false, 60), 'local_later');
  assert.equal(kind({}, false, 10), 'local_now');
  assert.equal(kind({ tripType: 'Local Rental', service: 'Rental' }, true, 20), 'rental_now');
  assert.equal(kind({ tripType: 'Local Rental', service: 'Rental' }, false, 10), 'rental_later');
});

test('other duties are named by their trip type', () => {
  const far = { lat: 11.34, lng: 77.72 };
  assert.equal(kind({ service: 'Outstation', to: far }, false, 600), 'one_way');
  assert.equal(kind({ tripType: 'Round Trip', service: 'Outstation', to: far }, false, 600), 'round_trip');
  assert.equal(kind({ tripType: 'Multicity', service: 'Outstation', to: far }, false, 600), 'multicity');
  assert.equal(kind({ tripType: 'Airport Taxi', service: 'Airport', to: far }, false, 600), 'airport');
});

test('a driver with a vendor is a Fleet Driver', () => {
  assert.equal(panelOfDriver({}), 'owner');
  assert.equal(panelOfDriver({ vendorId: '' }), 'owner');
  assert.equal(panelOfDriver({ vendorId: 'v1' }), 'fleet');
});
