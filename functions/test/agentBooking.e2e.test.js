// Agent booking end to end: rules → book → publish → take → trip end → driver wallet and agent share → withdraw;
// bidding chosen by the agent; cancel charge. Emulators only (demo project).
//
//   npm run test:e2e:agent        (needs Java)
const test = require('node:test');
const assert = require('node:assert/strict');
const { CONFIRMED_TARIFF_V2 } = require('./support/confirmedTariff');
const H = require('./helpers.e2e');
const { db, TS, call, until, rid, place, istInstant } = H;

const OFFICE = 'agOffice';
const AGENT = 'agAgent';
const OTHER = 'agOther';
const DRIVER = 'agDriver';
let routing;
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r)); return r.data; };
const get = async (path) => (await db.doc(path).get()).data();

const RULES = { on: true, priceRule: 'extra', maxExtra: 300, companyPercent: 40, minPayoutPercent: 50, deposit: 500, cancelCharge: 200, fixed: true, bid: true };
// The agent fixes the fare, the km limit, the rate beyond it and the bidding range; there is no fixed payout.
const OFFER = { fare: 3000, kmLimit: 180, extraKmRate: 14, bidStart: 1900, bidClose: 2400 };
const trip = (days = 3) => ({
  tripType: 'One Way', categoryId: 'ag-sedan', scheduledAt: istInstant(days, '10:00'),
  pickup: place('Theni', 10.0104, 77.4768), drop: place('Madurai', 9.9195, 78.1193), notes: '',
});
const customer = { customerName: 'Agent Customer', customerPhone: '+919000000002' };

test.before(async () => {
  routing = await H.startRoutingStub();
  await db.doc(`admins/${OFFICE}`).set({ role: 'admin', status: 'active', staffRole: 'super_admin', name: 'AG Office' });
  await db.doc('settings/config').set({ smsEnabled: false, emailEnabled: false, whatsappEnabled: false, pushEnabled: false });
  await db.doc('business_config/commission').set({ base: 'taxable', global: { rate: 10 }, version: 1 });
  await db.doc('vehicle_categories/ag-sedan').set({ name: 'Sedan', status: 'Active', tariffClass: 'sedan', seatingCapacity: 4 });
  ok(await call(OFFICE, 'saveTariffConfig', { ...CONFIRMED_TARIFF_V2, enabled: true, reason: 'Isolated agent booking test' }));
  await db.doc('settings/updates').set({ agent: RULES });
  for (const [uid, code, phone] of [[AGENT, 'NAG-0001', '+919000000100'], [OTHER, 'NAG-0002', '+919000000101']]) {
    await db.doc(`agents/${uid}`).set({ uid, status: 'APPROVED', code, name: 'Agent One', business: 'AG Travels', phone, upi: 'agent@upi' });
  }
  await db.doc(`drivers/${DRIVER}`).set({ status: 'Approved', vendorId: '', name: 'AG Driver', phone: '+919000000200', presenceStatus: 'Online', assignedVehicleId: 'agCar', vehicleCategory: 'Sedan', photoCheckTest: true });
  await db.doc('vehicles/agCar').set({ vendorId: '', driverId: DRIVER, status: 'Active', docStatus: 'Approved', vehicleNumber: 'TN 60 AG 1000', category: 'Sedan', vehicleClass: 'sedan', seatingCapacity: 4, fuelType: 'Diesel' });
});
test.after(async () => { if (routing) await new Promise((resolve) => routing.close(resolve)); });

let first; // the first cash booking, bid on and awarded
let quote; // priced with the agent's own fare

test('no booking before the security deposit is held; the NESAM fare is never sent to the agent', async () => {
  const r = await call(AGENT, 'agentQuote', { trip: trip() });
  assert.equal(r.ok, false);
  assert.match(r.message, /security deposit/i);
  ok(await call(OFFICE, 'setAgentDeposit', { agentId: AGENT, amount: 500, note: 'cash receipt 1' }));
  const plain = ok(await call(AGENT, 'agentQuote', { trip: trip() }));
  assert.equal(plain.nesamFare, undefined);
  assert.equal(plain.total, undefined);
  assert.ok(plain.roadKm > 0 && plain.bidOpen === true, JSON.stringify(plain));
  quote = ok(await call(AGENT, 'agentQuote', { trip: trip(), fare: OFFER.fare }));
  assert.equal(quote.total, OFFER.fare);
  assert.equal(quote.maxBid, Math.floor(quote.taxable));
  assert.equal(quote.nesamFare, undefined);
});

test('an agent cannot book outside the rules from the request', async () => {
  const base = { requestId: rid('agbad'), trip: trip(), ...customer, payment: 'Cash', ...OFFER };
  const bads = [
    { bidClose: quote.maxBid + 1 }, { bidStart: OFFER.bidClose + 1 }, { fare: 0 }, { kmLimit: 0 }, { extraKmRate: 0 }, { bidStart: 0 },
    { customerPhone: '+919000000100' },
  ];
  for (const bad of bads) {
    const r = await call(AGENT, 'agentBook', { ...base, ...bad });
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
  assert.equal((await db.collection('bookings').get()).size, 0);
});

test('a booking is written, approved and published as bidding between the agent’s start and closing bid', async () => {
  const requestId = rid('agbid1');
  const data = { requestId, trip: trip(), ...customer, payment: 'Cash', mode: 'fixed', payout: 1, ...OFFER };
  const made = ok(await call(AGENT, 'agentBook', data));
  assert.equal(made.published, true, JSON.stringify(made));
  // The same request again books nothing new.
  assert.equal(ok(await call(AGENT, 'agentBook', data)).bookingCode, made.bookingCode);
  assert.equal((await db.collection('bookings').get()).size, 1);
  first = { id: requestId };
  const b = await get(`bookings/${requestId}`);
  assert.equal(b.agentCode, 'NAG-0001');
  assert.equal(b.fare, OFFER.fare, 'the customer fare is the agent’s fare');
  assert.equal(b.paymentMethod, 'Cash');
  assert.match(b.notes, /Collect ₹3000 cash from the customer\. Up to 180 km; beyond that ₹14 per km\./);
  assert.deepEqual(b.agentTerms, { fare: OFFER.fare, kmLimit: OFFER.kmLimit, extraKmRate: OFFER.extraKmRate });
  assert.equal(b.companyPercent, undefined, 'the split is not on the booking partners and customers read');
  const offer = await get(`marketplace_trips/${requestId}`);
  assert.equal(offer.status, 'Open');
  assert.equal(offer.mode, 'bid_review', 'an agent booking is never a fixed payout');
  assert.equal(offer.offeredPayout, OFFER.bidStart);
  assert.equal(offer.ceiling, OFFER.bidClose);
  const terms = await get(`agent_bookings/${requestId}`);
  assert.deepEqual([terms.agentId, terms.companyPercent, terms.mode, terms.payout, terms.bidStart, terms.quotedTaxable], [AGENT, 40, 'bid', OFFER.bidClose, OFFER.bidStart, quote.taxable]);
});

test('a cash duty needs a wallet that covers what is taken after the trip; the agent awards the driver’s bid', async () => {
  await db.doc(`wallet_ledger/adj_agdriver`).set({ schema: 2, actorType: 'driver', actorId: DRIVER, walletId: `driver_${DRIVER}`, driverId: DRIVER, type: 'office_adjustment', direction: 'credit', netAmount: 20000, grossAmount: 20000, status: 'available', bookingId: '', payoutRequestId: '' });
  await db.doc(`wallets/driver_${DRIVER}`).set({ driverId: DRIVER, available: 20000 });
  assert.equal((await call(DRIVER, 'submitMarketplaceBid', { tripId: first.id, rate: OFFER.bidClose + 1 })).ok, false, 'above the closing bid');
  const bid = ok(await call(DRIVER, 'submitMarketplaceBid', { tripId: first.id, rate: OFFER.bidClose - 100 }));
  ok(await call(AGENT, 'agentAwardBid', { bookingId: first.id, bidId: bid.bidId }));
  first.payout = OFFER.bidClose - 100;
  assert.equal((await get(`bookings/${first.id}`)).assignedDriverId, DRIVER);
});

test('ending the cash trip charges the driver wallet and pays the agent the share of the margin', async () => {
  await db.doc(`bookings/${first.id}`).update({ status: 'Ongoing', tripSubStatus: 'Trip Started', tripStartedAt: TS.fromMillis(Date.now() - 3600000), updatedAt: TS.now() });
  ok(await call(DRIVER, 'advanceTrip', { bookingId: first.id, to: 'Trip Ended', flow: 2, kmConfirmed: true, totalKm: 80, tolls: [], requestId: rid('agend') }));
  const share = await until(async () => { const e = await get(`agent_ledger/share_${first.id}`); return e?.status === 'available' ? e : null; }, { what: 'agent share', timeout: 90000 });
  const b = await get(`bookings/${first.id}`);
  const margin = Math.round((Math.min(quote.taxable, b.finance.taxableAmount) - first.payout) * 100) / 100;
  assert.equal(share.margin, margin);
  assert.equal(share.amount, Math.round((margin - Math.round(margin * 40) / 100) * 100) / 100);
  const cash = await get(`wallet_ledger/cash_${first.id}`);
  const earn = await get(`wallet_ledger/trip_${first.id}`);
  assert.equal(earn.netAmount, first.payout);
  assert.equal(cash.netAmount, b.fare, 'the driver holds the whole fare in cash');
  const wallet = await until(async () => { const w = await get(`agent_wallets/${AGENT}`); return w?.available === share.amount ? w : null; }, { what: 'agent wallet', timeout: 90000 });
  assert.equal(wallet.earned, share.amount);
});

test('the agent withdraws, once, and the office marks it paid', async () => {
  const available = Math.floor((await get(`agent_wallets/${AGENT}`)).available);
  await db.doc('settings/operations').set({ partnerRules: { minPayout: 100 } }, { merge: true });
  assert.ok(available >= 100, `share ${available}`);
  assert.equal((await call(AGENT, 'requestAgentPayout', { requestId: rid('agpoX'), amount: available + 1 })).ok, false);
  const requestId = rid('agpo');
  ok(await call(AGENT, 'requestAgentPayout', { requestId, amount: available }));
  ok(await call(AGENT, 'requestAgentPayout', { requestId, amount: available }));
  assert.equal((await call(AGENT, 'requestAgentPayout', { requestId: rid('agpo2'), amount: 100 })).ok, false);
  ok(await call(OFFICE, 'decideAgentPayout', { requestId, action: 'paid', reference: 'UPI123' }));
  const w = await get(`agent_wallets/${AGENT}`);
  assert.equal(w.paidOut, available);
  assert.equal(w.reserved, 0);
});

test('bidding: the closing bid is the ceiling and the agent chooses the bid', async () => {
  const requestId = rid('agbid');
  const made = ok(await call(AGENT, 'agentBook', { requestId, trip: trip(5), ...customer, payment: 'Cash', ...OFFER }));
  assert.equal(made.published, true);
  const offer = await get(`marketplace_trips/${requestId}`);
  assert.equal(offer.mode, 'bid_review');
  assert.equal(offer.ceiling, OFFER.bidClose);
  assert.equal(offer.offeredPayout, OFFER.bidStart);
  assert.equal((await call(DRIVER, 'submitMarketplaceBid', { tripId: requestId, rate: offer.ceiling + 1 })).ok, false);
  const bid = ok(await call(DRIVER, 'submitMarketplaceBid', { tripId: requestId, rate: offer.ceiling - 20 }));
  const home = ok(await call(AGENT, 'agentHome', {}));
  const card = home.bookings.find((c) => c.id === requestId);
  assert.deepEqual(card.bids.map((x) => x.amount), [offer.ceiling - 20]);
  assert.deepEqual([card.bidStart, card.kmLimit, card.extraKmRate], [OFFER.bidStart, OFFER.kmLimit, OFFER.extraKmRate]);
  assert.equal((await call(OTHER, 'agentAwardBid', { bookingId: requestId, bidId: bid.bidId })).ok, false, 'another agent’s booking');
  ok(await call(AGENT, 'agentAwardBid', { bookingId: requestId, bidId: bid.bidId }));
  const b = await get(`bookings/${requestId}`);
  assert.equal(b.assignedDriverId, DRIVER);
  assert.equal(b.driverPayout, offer.ceiling - 20);
});

test('cancelling after a driver is assigned charges the agent, and a minus wallet stops new bookings', async () => {
  const mine = ok(await call(AGENT, 'agentHome', {})).bookings.find((c) => c.status === 'Assigned');
  assert.equal(mine.cancelCharge, 200);
  assert.ok(mine.otp, 'the agent can give the customer the trip OTP');
  const r = ok(await call(AGENT, 'agentCancel', { bookingId: mine.id, reason: 'Customer plan changed' }));
  assert.equal(r.charge, 200);
  assert.equal((await get(`bookings/${mine.id}`)).status, 'Cancelled');
  assert.equal((await get(`marketplace_trips/${mine.id}`)).status, 'Closed');
  const w = await get(`agent_wallets/${AGENT}`);
  assert.ok(w.available < 0, JSON.stringify(w));
  const blocked = await call(AGENT, 'agentQuote', { trip: trip() });
  assert.match(blocked.message, /minus/i);
  ok(await call(OFFICE, 'adjustAgentWallet', { agentId: AGENT, amount: 500, requestId: rid('agadj'), note: 'Paid at office' }));
  ok(await call(AGENT, 'agentQuote', { trip: trip() }));
});

test('TDS comes off a withdrawal, and the office cannot hand a cash duty to a driver whose wallet cannot cover it', async () => {
  await db.doc('settings/updates').set({ agent: { ...RULES, tdsPercent: 5 } });
  const requestId = rid('agtds');
  ok(await call(AGENT, 'requestAgentPayout', { requestId, amount: 200 }));
  const p = await get(`agent_payouts/${requestId}`);
  assert.deepEqual([p.tdsPercent, p.tdsAmount, p.payableAmount, p.amount], [5, 10, 190, 200]);
  ok(await call(OFFICE, 'decideAgentPayout', { requestId, action: 'reject', reference: 'test only' }));

  const duty = rid('agoff');
  ok(await call(AGENT, 'agentBook', { requestId: duty, trip: trip(9), ...customer, payment: 'Cash', ...OFFER }));
  await db.doc(`wallets/driver_${DRIVER}`).set({ driverId: DRIVER, available: 0 });
  const refused = await call(OFFICE, 'assignDriver', { bookingId: duty, driverId: DRIVER });
  assert.equal(refused.ok, false);
  assert.match(refused.message, /cash duty takes/i, refused.message);
  await db.doc(`wallets/driver_${DRIVER}`).set({ driverId: DRIVER, available: 20000 });
  ok(await call(OFFICE, 'assignDriver', { bookingId: duty, driverId: DRIVER }));
});

test('switched off, or not approved: nothing can be booked', async () => {
  await db.doc('settings/updates').set({ agent: { ...RULES, on: false } });
  assert.match((await call(AGENT, 'agentQuote', { trip: trip() })).message, /switched off/i);
  await db.doc('settings/updates').set({ agent: RULES });
  await db.doc(`agents/${OTHER}`).update({ status: 'SUSPENDED' });
  assert.equal((await call(OTHER, 'agentHome', {})).ok, false);
  assert.equal((await call(DRIVER, 'agentQuote', { trip: trip() })).ok, false);
});

test('one link registers one agent; the office approves and the agent number is given', async () => {
  const admin = require('firebase-admin');
  await admin.auth().createUser({ uid: 'agNew', phoneNumber: '+919000000300' }).catch(() => null);
  await admin.auth().createUser({ uid: 'agLate', phoneNumber: '+919000000301' }).catch(() => null);
  const invite = ok(await call(OFFICE, 'createAgentInvite', { note: 'Salem desk' }));
  assert.ok(Math.abs(invite.expiresAtMs - Date.now() - 12 * 3600000) < 120000);
  assert.equal(ok(await call('agNew', 'getAgentGate', { token: invite.token })).invite, 'open');
  const form = (uid) => ({
    name: 'New Agent', business: 'New Travels', address: '12 Cherry Road, Salem', upi: 'new@upi', email: 'new@example.com', panNumber: 'NEWPN1234A',
    aadhaarFront: `agents/${uid}/aadhaar-front-1.jpg`, aadhaarBack: `agents/${uid}/aadhaar-back-1.jpg`, panPhoto: `agents/${uid}/pan-1.jpg`,
    selfie: `agents/${uid}/selfie-1.jpg`, termsVersion: '2026-12-06',
  });
  ok(await call('agNew', 'submitAgentApplication', { token: invite.token, form: form('agNew') }));
  assert.match((await call('agLate', 'submitAgentApplication', { token: invite.token, form: form('agLate') })).message, /already used/i);
  assert.equal((await call('agNew', 'agentHome', {})).ok, false, 'waiting for approval');
  assert.equal((await call('agNew', 'decideAgent', { agentId: 'agNew', action: 'approve' })).ok, false, 'not the office');
  const done = ok(await call(OFFICE, 'decideAgent', { agentId: 'agNew', action: 'approve' }));
  assert.match(done.code, /^NAG-\d{4}$/);
  assert.equal(ok(await call('agNew', 'agentHome', {})).agent.code, done.code);

  // One PAN, one agent account: a second applicant with the same PAN is refused, even with a fresh link.
  const second = ok(await call(OFFICE, 'createAgentInvite', {}));
  assert.match((await call('agLate', 'submitAgentApplication', { token: second.token, form: form('agLate') })).message, /PAN already belongs/i);
  assert.equal((await db.doc('agents/agLate').get()).exists, false);

  const old = ok(await call(OFFICE, 'createAgentInvite', {}));
  await db.doc(`agent_invites/${old.invitationId}`).update({ expiresAt: TS.fromMillis(Date.now() - 1000) });
  assert.match((await call('agLate', 'submitAgentApplication', { token: old.token, form: form('agLate') })).message, /expired/i);
});

test('rules: an agent reads only their own account; money records only through the server', async () => {
  assert.equal((await H.rest(AGENT, `agents/${AGENT}`)).status, 200);
  assert.equal((await H.rest(OTHER, `agents/${AGENT}`)).status, 403);
  assert.equal((await H.rest(DRIVER, `agent_bookings/${first.id}`)).status, 403);
  assert.equal((await H.rest(AGENT, `agent_wallets/${AGENT}`)).status, 403);
  assert.equal((await H.clientPatch(AGENT, `agents/${AGENT}`, { status: 'APPROVED' })).status, 403);
  assert.equal((await H.rest(OFFICE, `agent_wallets/${AGENT}`)).status, 200);
});
