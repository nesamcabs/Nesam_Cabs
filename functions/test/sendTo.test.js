// "Send to" is any of Vendors, Vendor drivers and Owner drivers: the offer's audience plus, for one kind of driver, its
// driverGroup. These are the pure rules every list, accept, bid, request and notice uses.
const test = require('node:test');
const assert = require('node:assert');
const P = require('../lib/domain/publishing.js');

const OWNER = false, FLEET = true;
/** [audience, driverGroup, vendors, vendor drivers, owner drivers] */
const CHOICES = [
  ['all', '', true, true, true],
  ['drivers', '', false, true, true],
  ['vendors', '', true, false, false],
  ['drivers', 'owner', false, false, true],
  ['drivers', 'fleet', false, true, false],
  ['all', 'owner', true, false, true],
  ['all', 'fleet', true, true, false],
];

test('each of the seven choices reaches exactly the chosen partners', () => {
  for (const [audience, driverGroup, vendor, fleet, owner] of CHOICES) {
    const offer = { audience, ...(driverGroup ? { driverGroup } : {}) };
    const label = `${audience}/${driverGroup || 'both'}`;
    assert.equal(P.audienceBlocker(offer, 'vendor') === null, vendor, `${label} vendor`);
    // A driver: the drivers' side of the audience and the driver's own kind.
    const driver = (kind) => !P.audienceBlocker(offer, 'driver') && !P.driverGroupBlocker(offer, kind);
    assert.equal(driver(OWNER), owner, `${label} owner driver`);
    // A vendor driver acting alone (local board, round trip request) uses these two.
    assert.equal(P.fleetDriverMayTake(P.offerAudienceOf(offer), offer.driverGroup) && !P.driverGroupBlocker(offer, FLEET), fleet, `${label} vendor driver`);
  }
});

test('an offer published earlier has no group, and a vendors-only one never keeps one', () => {
  assert.equal(P.driverGroupOf({}), '');
  assert.equal(P.driverGroupOf({ audience: 'vendors', driverGroup: 'owner' }), '');
  assert.equal(P.driverGroupOf({ audience: 'drivers', driverGroup: 'nonsense' }), '');
});

test('Auto Publish keeps the choice, all three included', () => {
  const rule = (r) => { const out = P.autoPublishRuleOf(r); return [out.audience, out.driverGroup]; };
  assert.deepEqual(rule({ audience: 'all' }), ['all', '']);
  assert.deepEqual(rule({ audience: 'all', driverGroup: 'fleet' }), ['all', 'fleet']);
  assert.deepEqual(rule({ audience: 'drivers', driverGroup: 'owner' }), ['drivers', 'owner']);
  assert.deepEqual(rule({}), ['drivers', '']);
});

test('each trip type has its own switch, method and recipients; an older single setting is read as before', () => {
  const old = P.autoPublishRuleOf({ enabled: true, tripTypes: ['rental', 'airport'], mode: 'bid', audience: 'vendors' });
  assert.deepEqual(Object.entries(old.services).filter(([, s]) => s.enabled).map(([t]) => t), ['rental', 'airport']);
  assert.equal(old.services.rental.mode, 'bid');
  const mixed = P.autoPublishRuleOf({ enabled: true, services: {
    local: { enabled: true, mode: 'fixed', audience: 'drivers', driverGroup: '' },
    one_way: { enabled: true, mode: 'bid', audience: 'all', driverGroup: '' },
    airport: { enabled: false, mode: 'fixed', audience: 'vendors' },
  } });
  assert.deepEqual(mixed.tripTypes, ['local', 'one_way']);
  assert.equal(P.autoPublishApplies(mixed, { tripType: 'One Way', service: 'One Way' }), true);
  assert.equal(P.autoPublishApplies(mixed, { tripType: 'Airport Taxi' }), false);
  assert.equal(P.autoPublishApplies(mixed, { tripType: 'Round Trip' }), false, 'a type not saved stays off');
  assert.deepEqual([mixed.services.one_way.mode, mixed.services.one_way.audience, mixed.services.local.mode], ['bid', 'all', 'fixed']);
  assert.equal(P.autoPublishApplies({ ...mixed, enabled: false }, { tripType: 'One Way' }), false);
});
