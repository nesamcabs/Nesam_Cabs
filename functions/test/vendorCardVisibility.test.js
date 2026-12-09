const test = require('node:test');
const assert = require('node:assert/strict');
const { cardShown, ownCard } = require('../lib/domain/vendorCardVisibility');
const { fleetBiddingAllowed } = require('../lib/fleetBidding');

test('nothing saved: every partner is shown both switches', () => {
  assert.equal(cardShown(null, 'v1', 'duties'), true);
  assert.equal(cardShown(undefined, 'v1', 'bidding'), true);
  assert.equal(cardShown({}, 'v1', 'bidding'), true);
});

test('the general choice hides a switch for every partner', () => {
  const s = { duties: true, bidding: false };
  assert.equal(cardShown(s, 'v1', 'bidding'), false);
  assert.equal(cardShown(s, 'v2', 'bidding'), false);
  assert.equal(cardShown(s, 'v1', 'duties'), true);
});

test('a partner’s own choice wins over the general one, both ways', () => {
  const s = { duties: false, bidding: true, vendors: { v1: { duties: true, bidding: false }, v2: {} } };
  assert.equal(cardShown(s, 'v1', 'duties'), true);
  assert.equal(cardShown(s, 'v1', 'bidding'), false);
  assert.equal(cardShown(s, 'v2', 'duties'), false);
  assert.equal(cardShown(s, 'v2', 'bidding'), true);
  assert.equal(ownCard(s, 'v1', 'bidding'), false);
  assert.equal(ownCard(s, 'v2', 'bidding'), null);
  assert.equal(ownCard(s, 'nobody', 'bidding'), null);
});

test('a value that is not a true/false is ignored', () => {
  const s = { bidding: 'no', vendors: { v1: { bidding: 0 } } };
  assert.equal(cardShown(s, 'v1', 'bidding'), true);
  assert.equal(ownCard(s, 'v1', 'bidding'), null);
});

test('bidding needs the partner’s switch on and the switch not hidden by the office', () => {
  assert.equal(fleetBiddingAllowed({ fleetBidding: true }, null, 'v1'), true);
  assert.equal(fleetBiddingAllowed({ fleetBidding: false }, null, 'v1'), false);
  assert.equal(fleetBiddingAllowed({ fleetBidding: true }, { bidding: false }, 'v1'), false);
  assert.equal(fleetBiddingAllowed({ fleetBidding: true }, { bidding: false, vendors: { v1: { bidding: true } } }, 'v1'), true);
  assert.equal(fleetBiddingAllowed({ fleetBidding: true }, { vendors: { v1: { bidding: false } } }, 'v1'), false);
  assert.equal(fleetBiddingAllowed({ fleetBidding: true }, { vendors: { v1: { bidding: false } } }, 'v2'), true);
});
