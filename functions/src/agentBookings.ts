// What an approved agent does: price and book a trip for a customer, follow it, choose a bid, cancel, and take money
// out. The booking itself is the office booking (adminBookings.bookTrip), published like any other duty with the
// agent's choice of Fixed payout or Bidding. agent_bookings/{bookingId} holds the agent's side and is server-written.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { randomBytes } from 'crypto';
import { db } from './admin';
import { audit, auditInTx } from './audit';
import { BookingExtra, bookTrip } from './adminBookings';
import { indianPhone } from './bookingBuild';
import { approveAgentBooking } from './bookingOps';
import { awardBid, publishDuty } from './marketplace';
import { derivedPaymentFields, txnsRef } from './bookingPayments';
import { makePaymentLink, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET } from './payments';
import { endPriorityDispatch } from './priorityDispatch';
import { sendCustomerMessage } from './customerComms';
import { notify } from './notify';
import { agentLedgerRef, recomputeAgentWallet } from './agentMoney';
import { applyFareOverride } from './domain/pricing';
import { transitionBlocker, summarizePayments } from './domain/bookingFlow';
import { parsePickupInstant } from './domain/advanceBooking';
import { DEFAULT_DUTY_TERMS } from './domain/publishing';
import { partnerRulesOf } from './domain/partnerRules';
import { FareBreakdown } from './domain/types';
import { agentOfferOf, agentRulesOf, agentSplit, agentTds, agentWalletTotals, AgentRules } from './domain/agent';
import { AdminAccess, emptyMatrix } from './permissions';
import { requestIdOf, requireAction, requirePermission, text } from './shared';

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const idOf = (v: unknown): string => {
  if (typeof v !== 'string' || !ID.test(v)) throw new HttpsError('invalid-argument', 'Invalid reference.');
  return v;
};
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const rulesNow = async (): Promise<AgentRules> => agentRulesOf((await db.doc('settings/updates').get()).data());

interface Agent { uid: string; code: string; name: string; business: string; phone: string; upi: string; deposit: number; label: string }

/** An approved agent. Their money stays reachable even while booking is switched off. */
async function requireAgent(auth: { uid: string } | undefined): Promise<Agent> {
  if (!auth?.uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const a = (await db.doc(`agents/${auth.uid}`).get()).data();
  if (!a || a.status !== 'APPROVED') throw new HttpsError('permission-denied', 'Your agent account is not active.');
  const code = text(a.code, 20), name = text(a.name, 60);
  return { uid: auth.uid, code, name, business: text(a.business, 80), phone: text(a.phone, 20), upi: text(a.upi, 60), deposit: num(a.deposit?.amount), label: `Agent ${code} · ${name}` };
}

/** The office booking and publish steps ask who is acting; an agent holds no office right. */
const actorOf = (agent: Agent, permissions: AdminAccess['permissions'] = []): AdminAccess =>
  ({ uid: agent.uid, name: agent.label, kind: 'none', isSuper: false, permissions, duty: [], matrix: emptyMatrix() });

/** Only these parts of a request reach the booking engine: no discount, coupon, override or business account. */
function tripOf(raw: unknown): Record<string, unknown> {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const tripType = ['One Way', 'Round Trip', 'Local Rental', 'Airport Taxi', 'Multicity'].find((t) => t === r.tripType);
  if (!tripType) throw new HttpsError('invalid-argument', 'Choose the trip type.');
  // Multicity passes through the cities between pickup and the final drop; the booking engine checks each place.
  const stops = tripType === 'Multicity' ? (Array.isArray(r.stops) ? r.stops.slice(0, 8) : []) : [];
  if (tripType === 'Multicity' && !stops.length) throw new HttpsError('invalid-argument', 'Add at least one city between the pickup and the final drop.');
  return {
    tripType, categoryId: idOf(r.categoryId), scheduledAt: text(r.scheduledAt, 40), pickupPoint: r.pickup, dropPoint: r.drop,
    ...(tripType === 'Round Trip' || tripType === 'Multicity' ? { tripDays: r.tripDays } : {}), ...(tripType === 'Local Rental' ? { rentalHours: r.rentalHours } : {}),
    ...(tripType === 'Multicity' ? { stops } : {}),
    notes: text(r.notes, 300), bookingSource: 'nesam',
  };
}

async function quoteOf(request: Parameters<typeof bookTrip>[0], agent: Agent, trip: Record<string, unknown>) {
  const out = await bookTrip(request, { ...trip, quoteOnly: true, requestId: `agentquote_${randomBytes(9).toString('hex')}` }, actorOf(agent));
  return out as { quote: FareBreakdown; categoryName: string; roadKm: number; service: string };
}

/** The agent's own fare (GST included) priced as the booking will carry it. The NESAM fare is never sent to the agent. */
function chargedOf(calculated: FareBreakdown, fare: number): FareBreakdown {
  return fare === calculated.total ? calculated : applyFareOverride(calculated, fare);
}

/**
 * The deposit an agent must hold. Once the office has saved the Agent line on the Security deposit page
 * (settings/security_deposit.agentRequired), that decides: the amount when mandatory, nothing when off.
 * Until then the older figure in the Agent Booking rules still applies.
 */
async function requiredDepositOf(rules: AgentRules): Promise<number> {
  const policy = (await db.doc('settings/security_deposit').get()).data();
  if (policy && typeof policy.agentRequired === 'boolean') return policy.agentRequired ? Math.max(0, num(policy.agentAmount)) : 0;
  return rules.deposit;
}

/** Everything that must hold before an agent takes a new booking. */
async function assertMayBook(agent: Agent, rules: AgentRules): Promise<void> {
  if (!rules.on) throw new HttpsError('failed-precondition', 'Agent booking is switched off. Please contact NESAM.');
  if (rules.companyPercent === null) throw new HttpsError('failed-precondition', 'NESAM has not set the agent rules yet.');
  const needed = await requiredDepositOf(rules);
  if (agent.deposit < needed) throw new HttpsError('failed-precondition', `Pay the security deposit of ₹${needed - agent.deposit} to NESAM before booking.`, { code: 'deposit' });
  const wallet = (await db.doc(`agent_wallets/${agent.uid}`).get()).data();
  if (num(wallet?.available) < 0) throw new HttpsError('failed-precondition', 'Your wallet is in minus. Clear it with NESAM before booking.', { code: 'wallet-low' });
}

export const agentQuote = onCall({ timeoutSeconds: 60 }, async (request) => {
  const agent = await requireAgent(request.auth);
  const rules = await rulesNow();
  await assertMayBook(agent, rules);
  const trip = tripOf(request.data?.trip);
  const q = await quoteOf(request, agent, trip);
  const ops = (await db.doc('settings/operations').get()).data();
  const when = parsePickupInstant(trip.scheduledAt as string);
  // With the agent's own fare the answer also carries the fare without GST, the most a closing bid may be.
  const fare = request.data?.fare;
  const charged = typeof fare === 'number' && Number.isInteger(fare) && fare >= 1 && fare <= 1000000 ? chargedOf(q.quote, fare) : null;
  return {
    categoryName: q.categoryName, roadKm: q.roadKm, companyPercent: rules.companyPercent,
    ...(charged ? { total: charged.total, taxable: charged.taxableAmount, maxBid: Math.floor(charged.taxableAmount) } : {}),
    bidOpen: rules.bid && !!when && when.getTime() - partnerRulesOf(ops).bidCloseMinutes * 60000 > Date.now(),
  };
});

export const agentBook = onCall({ timeoutSeconds: 120 }, async (request) => {
  const agent = await requireAgent(request.auth);
  const input = request.data ?? {};
  const requestId = requestIdOf(input.requestId);
  const termsRef = db.doc(`agent_bookings/${requestId}`);
  const done = (await termsRef.get()).data();
  if (done && done.agentId !== agent.uid) throw new HttpsError('permission-denied', 'Request already used.');
  const rules = await rulesNow();
  const opsData = (await db.doc('settings/operations').get()).data();
  const partner = partnerRulesOf(opsData);
  let terms = done;

  // A repeated request (lost reply) skips straight to publishing what was already booked.
  if (!terms) {
    await assertMayBook(agent, rules);
    const trip = tripOf(input.trip);
    const customerName = text(input.customerName, 80);
    if (customerName.length < 2) throw new HttpsError('invalid-argument', 'Enter the customer name.');
    const customerPhone = indianPhone(input.customerPhone);
    if (customerPhone === agent.phone) throw new HttpsError('invalid-argument', 'Enter the customer’s mobile number, not your own.');
    const payment = input.payment === 'Online' ? 'Online' as const : 'Cash' as const;
    // An agent booking is always bidding: the agent fixes the fare and the starting and closing bid, never a payout.
    if (!rules.bid) throw new HttpsError('failed-precondition', 'Bidding is not available.');
    const q = await quoteOf(request, agent, trip);
    const fare = input.fare;
    if (typeof fare !== 'number' || !Number.isInteger(fare) || fare < 1 || fare > 1000000) throw new HttpsError('invalid-argument', 'Enter the fare the customer pays, in whole rupees.');
    const charged = chargedOf(q.quote, fare);
    const offer = agentOfferOf(input, Math.floor(charged.taxableAmount));
    if ('problem' in offer) throw new HttpsError('invalid-argument', offer.problem);
    const { kmLimit, extraKmRate, bidStart, bidClose } = offer.value;
    const when = parsePickupInstant(trip.scheduledAt as string);
    if (!when || when.getTime() - partner.bidCloseMinutes * 60000 <= Date.now()) {
      throw new HttpsError('failed-precondition', 'The pickup is too near for bidding. Choose a later pickup time.');
    }
    const record = {
      agentId: agent.uid, agentCode: agent.code, agentName: agent.name, companyPercent: rules.companyPercent!, cancelCharge: rules.cancelCharge,
      quotedTaxable: charged.taxableAmount, mode: 'bid' as const, payment, payout: bidClose, bidStart, kmLimit, extraKmRate, customerName, createdAtMs: Date.now(),
    };
    const extraWrite: BookingExtra = {
      fields: { agentBooking: true, agentId: agent.uid, agentCode: agent.code, agentName: agent.name, agentTerms: { fare, kmLimit, extraKmRate } },
      inTx: (tx, made) => tx.create(termsRef, { ...record, bookingId: made.id, bookingCode: made.bookingCode, fare: made.fare.total, createdAt: FieldValue.serverTimestamp() }),
    };
    // The km limit and the extra km rate are the agent's word to the customer and the driver: they go in the booking's note,
    // and the trip is still billed by the NESAM rules.
    const agentNote = `${payment === 'Cash' ? `Collect ₹${fare} cash from the customer` : `Customer pays ₹${fare} online`}. Up to ${kmLimit} km; beyond that ₹${extraKmRate} per km.`;
    await bookTrip(request, {
      ...trip, notes: [text(trip.notes, 150), agentNote].filter(Boolean).join(' · '),
      requestId, customerName, customerPhone, paymentMethod: payment === 'Cash' ? 'Cash' : 'UPI', expectedFare: q.quote.total,
      ...(fare !== q.quote.total ? { override: { fare, reason: 'Fare fixed by the agent' } } : {}),
    }, actorOf(agent), extraWrite);
    terms = (await termsRef.get()).data()!;
  }

  // Published straight away. If that fails the booking stays, and the office publishes it.
  let published = false;
  try {
    await approveAgentBooking(requestId, { uid: agent.uid, name: agent.label });
    // Bidding opens at the agent's starting bid and can reach the agent's closing bid, no further.
    const out = await publishDuty(requestId, { kind: 'admin', admin: actorOf(agent, ['finance']) }, {
      mode: 'bid_review',
      manual: terms!.bidStart ?? terms!.payout,
      escalation: { enabled: false, ceiling: terms!.payout }, cutoffMinutes: partner.bidCloseMinutes,
      terms: { items: DEFAULT_DUTY_TERMS, receiptRequired: true }, onlyNew: true,
    });
    published = out.published;
  } catch (err) {
    published = (err as HttpsError).code === 'failed-precondition' && ((err as HttpsError).details as { code?: string } | undefined)?.code === 'already-published';
    if (!published) console.warn('agent booking not published', requestId, err);
  }
  await notify({
    recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: published ? 'info' : 'warning', sound: 'general',
    title: published ? 'New agent booking' : 'Agent booking needs publishing',
    message: `${terms!.bookingCode} · ${agent.label}${published ? '' : '. It could not be published automatically.'}`,
    bookingId: requestId, bookingCode: String(terms!.bookingCode), cta: { label: 'Open booking', page: 'booking-detail', bookingId: requestId }, dedupeKey: `agent_booking_${requestId}`, push: true,
  }).catch(() => null);
  return { id: requestId, bookingCode: String(terms!.bookingCode), published };
});

/** The agent's own booking and its terms, or a refusal. */
async function ownBooking(auth: { uid: string } | undefined, bookingId: unknown) {
  const agent = await requireAgent(auth);
  const id = idOf(bookingId);
  const [terms, booking] = await Promise.all([db.doc(`agent_bookings/${id}`).get(), db.doc(`bookings/${id}`).get()]);
  if (!terms.exists || !booking.exists || terms.data()!.agentId !== agent.uid) throw new HttpsError('not-found', 'Booking not found.');
  return { agent, id, terms: terms.data()!, b: booking.data()! };
}

const CLOSED = ['Completed', 'Cancelled', 'Rejected'];

async function bookingCard(t: DocumentData) {
  const id = String(t.bookingId);
  const b = (await db.doc(`bookings/${id}`).get()).data();
  if (!b) return null;
  const assigned = !!(b.assignedDriverId || b.assignedVendorId);
  const closed = CLOSED.includes(b.status);
  const [secret, bids, driver] = await Promise.all([
    b.assignedDriverId && !closed ? db.doc(`booking_secrets/${id}`).get() : null,
    t.mode === 'bid' && !assigned && !closed ? db.collection(`marketplace_trips/${id}/bids`).where('status', '==', 'Pending Review').get() : null,
    b.assignedDriverId && !closed ? db.doc(`drivers/${b.assignedDriverId}`).get() : null,
  ]);
  const estimate = agentSplit({ quotedTaxable: num(t.quotedTaxable), finalTaxable: num(t.quotedTaxable), payout: num(b.vendorPayout) || num(b.driverPayout) || num(t.payout), companyPercent: num(t.companyPercent) });
  return {
    id, code: String(b.bookingId ?? id), status: String(b.status), tripType: String(b.tripType ?? ''), vehicle: String(b.vehicleCategory ?? ''),
    pickup: String(b.pickup ?? ''), drop: String(b.drop ?? ''), date: String(b.date ?? ''), time: String(b.time ?? ''),
    customer: String(b.customer ?? t.customerName ?? ''), fare: num(b.fare), mode: t.mode, payment: t.payment, payout: num(t.payout), bidStart: num(t.bidStart), kmLimit: num(t.kmLimit), extraKmRate: num(t.extraKmRate),
    paid: b.payment === 'Paid' || b.paymentStatus === 'Paid', paymentLink: String(b.paymentLink?.shortUrl ?? ''),
    share: t.split ? num(t.split.agent) : estimate.agent, shareFinal: !!t.split,
    driver: driver?.data() ? { name: String(b.assignedDriverName ?? ''), phone: String(b.driverPhone ?? driver.data()!.phone ?? ''), vehicle: String(b.assignedVehicleNumber ?? '') } : null,
    otp: String(secret?.data()?.otp ?? ''),
    bids: (bids?.docs ?? []).map((d) => ({ id: d.id, name: String(d.data().vendorName ?? 'Partner'), amount: num(d.data().vendorCounterRate) })).sort((a, z) => a.amount - z.amount),
    canCancel: !closed && b.status !== 'Ongoing', cancelCharge: assigned ? num(t.cancelCharge) : 0,
  };
}

export const agentHome = onCall({ timeoutSeconds: 60 }, async (request) => {
  const agent = await requireAgent(request.auth);
  const [rules, ops, wallet, ledger, payouts, mine, categories] = await Promise.all([
    rulesNow(), db.doc('settings/operations').get(), db.doc(`agent_wallets/${agent.uid}`).get(),
    db.collection('agent_ledger').where('agentId', '==', agent.uid).get(),
    db.collection('agent_payouts').where('agentId', '==', agent.uid).get(),
    db.collection('agent_bookings').where('agentId', '==', agent.uid).get(),
    db.collection('vehicle_categories').where('status', '==', 'Active').get(),
  ]);
  const partner = partnerRulesOf(ops.data());
  const depositNeeded = await requiredDepositOf(rules);
  const newest = <T extends DocumentData>(rows: T[]) => rows.sort((a, z) => ((z.createdAt as Timestamp | undefined)?.toMillis?.() ?? 0) - ((a.createdAt as Timestamp | undefined)?.toMillis?.() ?? 0));
  const w = wallet.data() ?? {};
  const cards = await Promise.all(newest(mine.docs.map((d) => d.data())).slice(0, 30).map(bookingCard));
  return {
    agent: { code: agent.code, name: agent.name, business: agent.business, upi: agent.upi },
    rules: {
      on: rules.on, ready: rules.companyPercent !== null, priceRule: rules.priceRule, maxExtra: rules.maxExtra, deposit: depositNeeded,
      cancelCharge: rules.cancelCharge, fixed: rules.fixed, bid: rules.bid,
    },
    depositHeld: agent.deposit,
    wallet: { available: num(w.available), pending: num(w.pending), reserved: num(w.reserved), paidOut: num(w.paidOut), earned: num(w.earned) },
    withdraw: { on: partner.withdrawOn, min: partner.minPayout, tdsPercent: rules.tdsPercent },
    entries: newest(ledger.docs.map((d) => d.data())).slice(0, 30).map((e) => ({
      type: String(e.type), direction: String(e.direction), amount: num(e.amount), status: String(e.status), note: String(e.bookingCode || e.note || ''),
    })),
    payouts: newest(payouts.docs.map((d) => d.data())).slice(0, 10).map((p) => ({ amount: num(p.amount), status: String(p.status), reference: String(p.reference ?? '') })),
    bookings: cards.filter(Boolean),
    categories: categories.docs.map((d) => ({ id: d.id, name: String(d.data().name ?? '') })).filter((c) => c.name),
  };
});

export const agentAwardBid = onCall({ timeoutSeconds: 60 }, async (request) => {
  const { agent, id } = await ownBooking(request.auth, request.data?.bookingId);
  return awardBid(id, idOf(request.data?.bidId), { uid: agent.uid, name: agent.label, role: 'system' });
});

export const agentCancel = onCall({ timeoutSeconds: 60 }, async (request) => {
  const { agent, id, terms } = await ownBooking(request.auth, request.data?.bookingId);
  const reason = text(request.data?.reason, 300);
  if (reason.length < 5) throw new HttpsError('invalid-argument', 'Give the cancellation reason.');
  const ref = db.doc(`bookings/${id}`);
  const market = db.doc(`marketplace_trips/${id}`);
  const out = await db.runTransaction(async (tx) => {
    const [snap, m, all] = await Promise.all([tx.get(ref), tx.get(market), tx.get(txnsRef(id))]);
    const b = snap.data()!;
    const blocker = transitionBlocker(b.status, 'Cancelled');
    if (blocker) throw new HttpsError('failed-precondition', blocker);
    if (b.status === 'Ongoing') throw new HttpsError('failed-precondition', 'The trip has started. Call NESAM.');
    const assigned = !!(b.assignedDriverId || b.assignedVendorId);
    const charge = assigned ? num(terms.cancelCharge) : 0;
    const paid = summarizePayments(num(b.fare), all.docs.map((d) => ({ amount: d.data().amount, method: d.data().method, status: d.data().status, kind: d.data().kind, collectorType: d.data().collectorType }))).totalPaid;
    const stamp = FieldValue.serverTimestamp();
    // The customer pays no fee; money already received goes to the office's refund list.
    tx.update(ref, {
      status: 'Cancelled', cancelledAt: stamp, cancelReason: reason, cancelledBy: 'agent', cancellationFee: 0,
      cancellation: { cancelledBy: { type: 'agent', id: agent.uid, name: agent.label }, reason, charge: 0, at: stamp, amountPaid: paid },
      refund: paid > 0 ? { status: 'Pending', eligible: true, amount: paid, method: '', reference: '', requestedAt: stamp, history: [] } : { status: 'Not Applicable', eligible: false, amount: 0, method: '', reference: '', history: [] },
      updatedAt: stamp,
    });
    if (m.exists) tx.update(market, { status: 'Closed', updatedAt: stamp });
    if (charge > 0) tx.set(agentLedgerRef(`cancel_${id}`), { agentId: agent.uid, type: 'cancel_charge', direction: 'debit', amount: charge, status: 'completed', bookingId: id, bookingCode: String(b.bookingId ?? id), createdAt: stamp });
    tx.create(ref.collection('events').doc(), { type: 'cancelled', actorId: agent.uid, actorRole: 'agent', reason, charge, at: stamp });
    auditInTx(tx, { action: 'booking_cancelled', entity: 'booking', entityId: id, performedBy: agent.uid, performedByName: agent.label, role: 'system', bookingId: id, previous: { status: b.status }, next: { status: 'Cancelled', agentCharge: charge }, reason });
    return { b, charge };
  });
  if (out.charge > 0) await recomputeAgentWallet(agent.uid);
  await endPriorityDispatch(id, { actor: { uid: agent.uid, name: agent.label } }).catch((err) => console.warn('priority close failed', err));
  const label = String(out.b.bookingId ?? id);
  const message = `Booking ${label} was cancelled. ${reason}`;
  const base = { category: 'trips' as const, severity: 'warning' as const, sound: 'general' as const, title: 'Trip cancelled', message, bookingId: id, bookingCode: label, push: true };
  if (out.b.assignedDriverId) await notify({ ...base, recipientType: 'driver', recipientId: out.b.assignedDriverId, event: 'cancelled' }).catch(() => null);
  if (out.b.assignedVendorId) await notify({ ...base, recipientType: 'vendor', recipientId: out.b.assignedVendorId, event: 'cancelled' }).catch(() => null);
  await notify({ ...base, recipientType: 'admin', recipientId: 'admin', title: 'Agent cancelled a booking', message: `${agent.label}: ${message}`, dedupeKey: `agent_cancel_${id}` }).catch(() => null);
  await sendCustomerMessage(id, out.b, 'booking_cancelled', { reason }).catch((err) => console.warn('customer message failed', err));
  return { ok: true, charge: out.charge };
});

export const agentPaymentLink = onCall({ secrets: [RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET] }, async (request) => {
  const { agent, id, terms, b } = await ownBooking(request.auth, request.data?.bookingId);
  if (terms.payment !== 'Online') throw new HttpsError('failed-precondition', 'This booking is paid in cash to the driver.');
  if (['Cancelled', 'Rejected'].includes(b.status)) throw new HttpsError('failed-precondition', 'This booking is closed.');
  const due = derivedPaymentFields(b, (await txnsRef(id).get()).docs.map((d) => d.data())).summary.balanceDue;
  if (!(due > 0)) throw new HttpsError('failed-precondition', 'This booking is already fully paid.');
  const link = await makePaymentLink(id, { amount: due, type: 'full' }, { uid: agent.uid, name: agent.label });
  return { url: link.shortUrl, amount: due };
});

export const requestAgentPayout = onCall(async (request) => {
  const agent = await requireAgent(request.auth);
  const requestId = requestIdOf(request.data?.requestId);
  const amount = request.data?.amount;
  const { minPayout, withdrawOn } = partnerRulesOf((await db.doc('settings/operations').get()).data());
  if (!Number.isSafeInteger(amount) || amount < Math.max(1, minPayout) || amount > 10000000) throw new HttpsError('invalid-argument', `Minimum withdrawal is ₹${Math.max(1, minPayout)}.`);
  if (!withdrawOn) throw new HttpsError('failed-precondition', 'Withdrawals are turned off by NESAM right now. Your balance stays in your wallet.');
  const { tdsPercent } = await rulesNow();
  const ref = db.doc(`agent_payouts/${requestId}`);
  const agentRef = db.doc(`agents/${agent.uid}`);
  await db.runTransaction(async (tx) => {
    const [existing, , entries] = await Promise.all([tx.get(ref), tx.get(agentRef), tx.get(db.collection('agent_ledger').where('agentId', '==', agent.uid))]);
    if (existing.exists) {
      if (existing.data()!.agentId !== agent.uid) throw new HttpsError('permission-denied', 'Request already used.');
      return;
    }
    const available = Math.floor(agentWalletTotals(entries.docs.map((d) => d.data())).available);
    if (amount > available) throw new HttpsError('failed-precondition', `Available balance is ₹${Math.max(0, available)}.`);
    const stamp = FieldValue.serverTimestamp();
    tx.create(ref, { id: requestId, agentId: agent.uid, agentCode: agent.code, agentName: agent.name, amount, upi: agent.upi, status: 'Pending', createdAt: stamp, ...agentTds(tdsPercent, amount) });
    tx.create(agentLedgerRef(`payout_${requestId}`), { agentId: agent.uid, type: 'payout', direction: 'debit', amount, status: 'reserved', note: 'Withdrawal', createdAt: stamp });
    // Writing the account serialises two requests made at the same moment.
    tx.update(agentRef, { payoutRequestedAt: stamp });
  });
  await recomputeAgentWallet(agent.uid);
  await notify({ recipientType: 'admin', recipientId: 'admin', category: 'payments', severity: 'info', sound: 'general', title: 'Agent withdrawal request', message: `${agent.label} asked for ₹${amount}.`, cta: { label: 'Open', page: 'updates-agent' }, dedupeKey: `agent_payout_${requestId}`, push: true }).catch(() => null);
  return { ok: true };
});

// ── The office's money actions ───────────────────────────────────────────

const finance = async (auth: Parameters<typeof requirePermission>[0]) => {
  const admin = await requirePermission(auth, 'system', 'finance');
  requireAction(admin, 'Accounts', 'approve');
  return admin;
};

export const decideAgentPayout = onCall(async (request) => {
  const admin = await finance(request.auth);
  const id = requestIdOf(request.data?.requestId);
  const paid = request.data?.action === 'paid';
  if (!paid && request.data?.action !== 'reject') throw new HttpsError('invalid-argument', 'Choose Paid or Reject.');
  const reference = text(request.data?.reference, 120);
  if (reference.length < 3) throw new HttpsError('invalid-argument', paid ? 'Enter the UPI / transfer reference.' : 'Enter the reason.');
  const ref = db.doc(`agent_payouts/${id}`);
  const agentId = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data()!.status !== 'Pending') throw new HttpsError('failed-precondition', 'This request was already closed.');
    const stamp = FieldValue.serverTimestamp();
    tx.update(ref, { status: paid ? 'Paid' : 'Rejected', reference, decidedBy: admin.uid, decidedByName: admin.name, decidedAt: stamp });
    tx.update(agentLedgerRef(`payout_${id}`), { status: paid ? 'completed' : 'cancelled', finalizedAt: stamp });
    return String(snap.data()!.agentId);
  });
  await recomputeAgentWallet(agentId);
  await audit({ action: paid ? 'agent_payout_paid' : 'agent_payout_rejected', entity: 'agent', entityId: agentId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', next: { requestId: id, reference } });
  return { ok: true };
});

export const setAgentDeposit = onCall(async (request) => {
  const admin = await finance(request.auth);
  const agentId = idOf(request.data?.agentId);
  const amount = request.data?.amount;
  const note = text(request.data?.note, 200);
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 1000000) throw new HttpsError('invalid-argument', 'Enter the deposit held, in whole rupees.');
  if (note.length < 3) throw new HttpsError('invalid-argument', 'Enter the reference or a note.');
  const ref = db.doc(`agents/${agentId}`);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Agent not found.');
  await ref.update({ deposit: { amount, note, byName: admin.name, at: FieldValue.serverTimestamp() }, updatedAt: FieldValue.serverTimestamp() });
  await audit({ action: 'agent_deposit_set', entity: 'agent', entityId: agentId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', previous: { amount: num(snap.data()!.deposit?.amount) }, next: { amount, note } });
  return { ok: true };
});

/** Money added to or taken from an agent's wallet by hand (a deposit adjusted against dues, a correction). */
export const adjustAgentWallet = onCall(async (request) => {
  const admin = await finance(request.auth);
  const agentId = idOf(request.data?.agentId);
  const requestId = requestIdOf(request.data?.requestId);
  const amount = request.data?.amount;
  const note = text(request.data?.note, 200);
  if (!Number.isSafeInteger(amount) || !amount || Math.abs(amount) > 1000000) throw new HttpsError('invalid-argument', 'Enter whole rupees: plus to add, minus to take.');
  if (note.length < 3) throw new HttpsError('invalid-argument', 'Enter the reason.');
  if (!(await db.doc(`agents/${agentId}`).get()).exists) throw new HttpsError('not-found', 'Agent not found.');
  const ref = agentLedgerRef(`adjust_${requestId}`);
  if (!(await ref.get()).exists) {
    await ref.create({ agentId, type: 'adjustment', direction: amount > 0 ? 'credit' : 'debit', amount: Math.abs(amount), status: amount > 0 ? 'available' : 'completed', note, byName: admin.name, createdAt: FieldValue.serverTimestamp() });
    await audit({ action: 'agent_wallet_adjusted', entity: 'agent', entityId: agentId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', next: { amount, note } });
  }
  await recomputeAgentWallet(agentId);
  return { ok: true };
});
