// Admin publishing, payout and fuel rules, and their agreement with the server's.
// Run (after `npm run build` in functions): node --test scripts/admin-publishing.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../admin/node_modules/typescript');
const root = path.resolve(__dirname, '../admin/src');
const cache = new Map();
function load(relative) {
  const file = path.resolve(root, relative);
  if (cache.has(file)) return cache.get(file).exports;
  const module = { exports: {} }; cache.set(file, module);
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('require', 'module', 'exports', code)((id) => {
    if (!id.startsWith('.')) throw Error('Unexpected dependency: ' + id);
    const base = path.resolve(path.dirname(file), id);
    return load([base + '.ts', base + '.tsx'].find(fs.existsSync));
  }, module, module.exports);
  return module.exports;
}
const P = load('domain/publishing.ts');
const F = load('domain/fuel.ts');
const O = load('domain/officeStage.ts');
const R = load('domain/bookingRules.ts');
const server = require('../functions/lib/domain/publishing');
const { partnerPayoutFor } = require('../functions/lib/domain/finance');

test('Auto Publish starts off; the admin and the server read every saved value the same way', () => {
  assert.equal(R.bookingRulesOf(null).autoPublish.enabled, false);
  assert.equal(R.bookingRulesOf({ bookingRules: { autoApprove: true } }).autoApprove, true, 'the existing switch is kept');
  assert.equal(R.bookingRulesOf({ bookingRules: { autoApprove: true } }).autoPublish.enabled, false);
  for (const raw of [undefined, {}, { enabled: true }, { enabled: true, tripTypes: ['rental', 'nonsense'], mode: 'bid', audience: 'vendors' }, { enabled: true, tripTypes: ['all', 'local'] }, { tripTypes: [], audience: 'all', mode: 'x' }]) {
    assert.deepEqual(P.autoPublishRuleOf(raw), server.autoPublishRuleOf(raw), JSON.stringify(raw));
  }
  assert.deepEqual([...P.AUTO_PUBLISH_TRIP_TYPES], [...server.AUTO_PUBLISH_TRIP_TYPES]);
  for (const k of ['DEFAULT_BID_START_BELOW_PERCENT', 'MAX_BID_START_BELOW_PERCENT', 'BID_CLOSE_BEFORE_PICKUP_MINUTES', 'BID_STEP_PERCENT', 'BID_INTERVAL_MINUTES']) assert.equal(P[k], server[k], k);
  for (const [payout, below] of [[2394.3, 10], [2000, 10], [1999.5, 15]]) assert.equal(P.bidStartOf(payout, below), server.bidStartOf(payout, below));
  assert.equal(server.bidStartOf(2394.3, 10), 2155);
  for (const raw of [undefined, {}, { bidStartBelowPercent: 15 }, { bidStartBelowPercent: 0 }, { bidStartBelowPercent: 12.5 }, { bidStartBelowPercent: 90 }]) {
    assert.equal(R.bookingRulesOf({ bookingRules: raw }).bidStartBelowPercent, require('../functions/lib/domain/bookingRules').bookingRulesOf({ bookingRules: raw }).bidStartBelowPercent, JSON.stringify(raw));
  }
  assert.deepEqual(P.DEFAULT_DUTY_TERMS, server.DEFAULT_DUTY_TERMS);
});

test('the "Apply to" choices pick the same trips as the Bookings trip-type tabs and the server', () => {
  const tab = { 'Pickup & Drop': 'local', 'Local Rental': 'rental', 'One Way': 'one_way', 'Round Trip': 'round_trip', Multicity: 'multicity', 'Airport Taxi': 'airport' };
  for (const b of [
    { tripType: 'One Way', service: 'Outstation' }, { tripType: 'Round Trip', service: 'Outstation' }, { tripType: 'Round Trip', service: 'Multicity', tourType: 'Multicity' },
    { tripType: 'Local Rental', service: 'Hourly Rental' }, { tripType: 'One Way', service: 'Local Pickup & Drop' }, { tripType: 'Airport Taxi', service: 'Airport Taxi' },
  ]) assert.equal(server.autoTripTypeOf(b), tab[O.tripTabOf(b)], JSON.stringify(b));
});

test('trip-type chips: All stands alone, and choosing every type is All', () => {
  assert.deepEqual(P.toggleTripType(['all'], 'rental'), ['rental']);
  assert.deepEqual(P.toggleTripType(['rental'], 'local'), ['local', 'rental']);
  assert.deepEqual(P.toggleTripType(['local', 'rental'], 'all'), ['all']);
  assert.deepEqual(P.toggleTripType(['all'], 'all'), []);
  assert.deepEqual(P.toggleTripType(['local', 'rental', 'one_way', 'round_trip', 'multicity'], 'airport'), ['all']);
});

test('the four switch combinations each have their own one-line summary naming the service, mode and audience', () => {
  const off = P.autoPublishRuleOf({});
  const on = P.autoPublishRuleOf({ enabled: true, tripTypes: ['rental', 'airport'], mode: 'bid', audience: 'vendors' });
  assert.match(P.automationSummary(false, off), /office approves each booking and publishes/);
  assert.match(P.automationSummary(true, off), /wait in To publish/);
  assert.equal(P.automationSummary(false, on), 'After the office approves, the system publishes Rental, Airport as Bidding to Nesam Partners. Bookings already in To publish are not touched.');
  assert.equal(P.automationSummary(true, P.autoPublishRuleOf({ enabled: true, tripTypes: ['all'], mode: 'fixed', audience: 'drivers' })), 'System approves eligible new bookings and publishes all trips as Fixed payout to Fleet Drivers and Nesam Drivers. Bookings already in To publish are not touched.');
  assert.match(P.automationSummary(true, P.autoPublishRuleOf({ enabled: true, tripTypes: [] })), /choose at least one trip type/);
});

test('Send to: any one, two or all three of Nesam Partners, Fleet Drivers and Nesam Drivers, and the server keeps the choice', () => {
  const all = ['vendor', 'fleet', 'owner'];
  const choices = [['vendor'], ['fleet'], ['owner'], ['vendor', 'fleet'], ['vendor', 'owner'], ['fleet', 'owner'], all];
  for (const picked of choices) {
    const to = P.sendToOf(picked);
    assert.deepEqual(P.recipientsOf(to), picked, picked.join('+'));
    // Saved as this, both sides read it back unchanged.
    const saved = server.autoPublishRuleOf(to);
    assert.deepEqual([saved.audience, saved.driverGroup], [to.audience, to.driverGroup], picked.join('+'));
    // And the server lets exactly these take it.
    assert.equal(server.audienceBlocker(to, 'vendor') === null, picked.includes('vendor'));
    for (const [kind, fleet] of [['fleet', true], ['owner', false]]) {
      assert.equal(!server.audienceBlocker(to, 'driver') && !server.driverGroupBlocker(to, fleet), picked.includes(kind), `${picked.join('+')} ${kind}`);
    }
  }
  assert.equal(P.sendToOf([]), null);
  // The chips: added one by one up to all three; the last one chosen stays.
  let rule = { ...P.autoPublishRuleOf({ audience: 'vendors' }) };
  rule = P.toggleRecipient(rule, 'owner');
  rule = P.toggleRecipient(rule, 'fleet');
  assert.deepEqual(P.recipientsOf(rule), all);
  rule = P.toggleRecipient(P.toggleRecipient(rule, 'vendor'), 'fleet');
  assert.deepEqual(P.recipientsOf(rule), ['owner']);
  assert.deepEqual(P.recipientsOf(P.toggleRecipient(rule, 'owner')), ['owner']);
  assert.equal(P.sendToLabel('all'), 'Nesam Partners, Fleet Drivers and Nesam Drivers');
  assert.equal(P.sendToLabel('all', 'owner'), 'Nesam Partners and Nesam Drivers');
});

test('a saved partner payout with paise is the same on the table, in the drawer and in what the server publishes', () => {
  const booking = { fare: 8000, pricing: { partner: { mode: 'NORMAL_RATE', basePaise: 533802 } } };
  const suggested = O.suggestedPayoutOf(booking);
  assert.equal(suggested, 5338.02);
  assert.equal(O.rupee(suggested), '₹5,338.02', 'table and drawer use this formatter');
  assert.equal(P.payoutText(suggested), '5338.02', 'the drawer input is not rounded');
  assert.equal(O.rupee(5338), '₹5,338');
  assert.equal(O.rupee(5338.5), '₹5,338.50');
  // Left as it is, no amount is sent: the server reads the saved paise itself.
  assert.deepEqual(P.payoutRequestOf({ typed: '5338.02', start: suggested, edit: false, canSetPayout: true }), { kind: 'tariff' });
  assert.deepEqual(P.payoutRequestOf({ typed: '5338.02', start: suggested, edit: true, canSetPayout: true }), { kind: 'keep' });
  assert.deepEqual(P.payoutRequestOf({ typed: '', start: 0, edit: false, canSetPayout: false }), { kind: 'tariff' });
  assert.deepEqual(P.payoutRequestOf({ typed: '9999', start: suggested, edit: true, canSetPayout: false }), { kind: 'keep' }, 'without finance access nothing is overridden');
  assert.deepEqual(P.payoutRequestOf({ typed: '5400', start: suggested, edit: false, canSetPayout: true }), { kind: 'manual', amount: 5400 });
  assert.equal(P.payoutRequestOf({ typed: '5338.5', start: suggested, edit: false, canSetPayout: true }).kind, 'error');
  assert.equal(P.payoutRequestOf({ typed: '', start: suggested, edit: false, canSetPayout: true }).kind, 'error');
  assert.equal(P.payoutRequestOf({ typed: '5338', start: suggested, edit: false, canSetPayout: true }).kind, 'manual', 'dropping the paise is a real change, never a silent one');
});

test('a commission-priced suggestion is computed like the server', () => {
  for (const [total, taxableAmount, rate, base] of [[2999.5, 2856.67, 10, 'taxable'], [1050, 1000, 12.5, 'total'], [333.33, 317.46, 7.5, 'taxable'], [5000, 4761.9, 15, 'taxable']]) {
    const booking = { fare: total, fareBreakdown: { taxableAmount }, commission: { rate, base } };
    assert.equal(O.suggestedPayoutOf(booking), partnerPayoutFor({ taxableAmount, total }, { rate, base }), `${total} ${rate}% ${base}`);
  }
});

test('requested fuel comes only from the booking; the assigned car is named when it differs', () => {
  assert.equal(F.requestedFuelOf({ fuelType: 'cng' }), 'CNG');
  assert.equal(F.requestedFuelOf({ fuelType: 'diesel' }), 'Diesel');
  assert.equal(F.requestedFuelOf({ vehicleCategory: 'CNG Cabs' }), 'Not specified', 'never guessed from the class');
  assert.equal(F.requestedFuelOf({ fuelType: '', pricing: { fuelType: 'cng' } }), 'Not specified');
  assert.equal(F.differingVehicleFuel({ fuelType: 'cng' }, { fuelType: 'Diesel' }), 'Diesel');
  assert.equal(F.differingVehicleFuel({ fuelType: 'diesel' }, { fuelType: 'Diesel' }), '');
  assert.equal(F.differingVehicleFuel({}, { fuel: 'CNG' }), 'CNG');
  assert.equal(F.differingVehicleFuel({ fuelType: 'cng' }, null), '');
  assert.equal(F.differingVehicleFuel({ fuelType: 'cng' }, {}), '');
});

test('why a booking waits in To publish is shown only while it is still waiting', () => {
  const b = { status: 'Approved', autoPublish: { state: 'review', reason: 'Payout review required', detail: 'No partner payout is set.' } };
  assert.deepEqual(P.autoPublishNotice(b), { title: 'Payout review required', detail: 'No partner payout is set.', tone: 'red' });
  assert.equal(P.autoPublishNotice({ ...b, status: 'Cancelled' }), null);
  assert.equal(P.autoPublishNotice({ ...b, assignedVendorId: 'v1' }), null);
  assert.equal(P.autoPublishNotice({ status: 'Approved', autoPublish: { state: 'manual' } }), null);
  assert.equal(P.autoPublishNotice({ status: 'Approved', autoPublish: { state: 'queued', attempts: 2 } }).title, 'Auto publish retrying');
  assert.equal(P.approvalOutcome({ published: true }).stage, 'Published');
  assert.match(P.approvalOutcome({ published: false, autoPublish: { state: 'review', reason: 'Payout review required' } }).text, /Payout review required/);
  assert.equal(P.approvalOutcome({ published: false, autoPublish: null }).stage, 'To publish');
});

test('history says manual or automatic, mode, audience and why an automatic publish failed', () => {
  const money = O.rupee;
  assert.equal(P.describeEvent({ type: 'approved', actorRole: 'admin' }, money).title, 'Approved · manual');
  assert.equal(P.describeEvent({ type: 'approved', actorRole: 'system', auto: true }, money).title, 'Approved · automatic');
  assert.deepEqual(P.describeEvent({ type: 'posted_to_marketplace', actorRole: 'system', auto: true, mode: 'fixed', audience: 'drivers', payout: 5338.02, priorityGroupSize: 3 }, money),
    { title: 'Published · automatic', detail: 'Fixed payout · To Fleet Drivers and Nesam Drivers · Payout ₹5,338.02 · Priority group of 3' });
  assert.deepEqual(P.describeEvent({ type: 'posted_to_marketplace', actorRole: 'admin', auto: false, mode: 'bid', audience: 'vendors', payout: 2400, payoutSource: 'manual' }, money),
    { title: 'Published · manual', detail: 'Bidding · To Nesam Partners · Payout ₹2,400 (set by office)' });
  assert.deepEqual(P.describeEvent({ type: 'auto_publish_failed', actorRole: 'system', mode: 'fixed', audience: 'drivers', reason: 'Payout review required', note: 'No partner payout is set.' }, money),
    { title: 'Not published · automatic', detail: 'Payout review required · Fixed payout · To Fleet Drivers and Nesam Drivers · No partner payout is set.' });
  // An older record without these fields shows only what it has.
  assert.deepEqual(P.describeEvent({ type: 'posted_to_marketplace', actorRole: 'admin', payout: 100 }, money), { title: 'Published · manual', detail: 'Payout ₹100' });
});

test('Late Arrival: the admin and the server read the saved rule and each booking’s service the same way', () => {
  const rules = require('../functions/lib/domain/bookingRules');
  for (const raw of [undefined, {}, { enabled: true, amount: 100, afterMinutes: 10 }, { enabled: true, amount: 100, afterMinutes: 10, tripTypes: ['rental', 'nonsense'] }, { enabled: true, amount: 100, afterMinutes: 10, tripTypes: [] }, { enabled: true, amount: 0, afterMinutes: 999, tripTypes: ['all', 'local'] }]) {
    assert.deepEqual(R.lateArrivalRuleOf(raw), rules.lateArrivalRuleOf(raw), JSON.stringify(raw));
  }
  const pickupAt = '2026-12-01T10:00:00+05:30';
  const taken = (atMs, before) => ({ pickupAt, partnerCommitment: { id: 'c1', party: 'driver', partyId: 'd', atMs, terms: before === undefined ? {} : { reportingMinutesBefore: before } } });
  for (const b of [{ pickupAt }, {}, { pickupAt, pickupChoice: 'now' }, taken(Date.parse(pickupAt) - 3600000, 30), taken(Date.parse(pickupAt) - 300000, 15), taken(Date.parse(pickupAt) - 3600000)]) {
    for (const saved of [null, { bookingRules: { reportingMinutesBefore: 20 } }]) assert.equal(R.reportingMsOf(b, R.bookingRulesOf(saved)), rules.reportingMsOf(b, rules.bookingRulesOf(saved)), JSON.stringify(b));
  }
  for (const minutes of [0, 15, 45, 240]) assert.equal(R.reportingPreview(minutes), rules.reportingPreview(minutes));
  for (const b of [
    { tripType: 'One Way', service: 'Outstation' }, { tripType: 'Round Trip', service: 'Outstation' }, { tripType: 'Round Trip', service: 'Multicity', tourType: 'Multicity' },
    { tripType: 'Local Rental', service: 'Hourly Rental' }, { tripType: 'One Way', service: 'Local Pickup & Drop' }, { service: 'Pickup  & Drop' }, { tripType: 'Airport Taxi', service: 'Airport Taxi' }, {},
  ]) assert.equal(P.autoTripTypeOf(b), server.autoTripTypeOf(b), JSON.stringify(b));
});
