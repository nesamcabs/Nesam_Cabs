// Bidding: a driver's or Nesam Partner's bid is their payout. With the office's switch on (Fare Settings → Rules & penalties), the
// server gives the duty to the lowest bid the offer has reached, after the office's waiting minutes. It runs when a bid is
// placed, on the open admin panel's minute check and in the periodic job.
import { DocumentData, DocumentReference, Timestamp, Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { db } from './admin';
import { runOfferEscalation } from './claims';
import { bookingRulesOf } from './domain/bookingRules';
import { rankPendingBids } from './domain/offerSchedule';
import { awardBid, money } from './marketplace';
import { notify } from './notify';
import { text } from './shared';

const bidRuleNow = async () => bookingRulesOf((await db.doc('settings/operations').get()).data()).bidRule;

/**
 * The amount the first of these bids still under review asked for: an office assignment of a bidder pays it. 0 when the duty
 * was not up for bidding, or none of them has a bid waiting. Reads only, so call it before the transaction writes.
 */
export async function pendingBidOf(tx: Transaction, market: DocumentReference, offer: DocumentData | undefined, bidIds: string[], fare: number): Promise<number> {
  if (!offer || offer.mode === 'accept_offer' || !['Open', 'Bidding'].includes(String(offer.status))) return 0;
  for (const id of bidIds) {
    const bid = (await tx.get(market.collection('bids').doc(id))).data();
    const amount = money(bid?.vendorCounterRate);
    if (bid?.status === 'Pending Review' && amount > 0 && amount <= fare) return amount;
  }
  return 0;
}

/** Gives every bidding duty that is due to its bid. With `only`, just that duty. */
export async function runBidAllot(nowMs = Date.now(), only?: string): Promise<{ checked: number; assigned: number }> {
  const rule = await bidRuleNow();
  if (!rule.autoAssign) return { checked: 0, assigned: 0 };
  const docs = only
    ? [await db.doc(`marketplace_trips/${only}`).get()]
    : (await db.collection('marketplace_trips').where('status', '==', 'Bidding').get()).docs;
  let assigned = 0;
  for (const d of docs) {
    const offer = d.data();
    if (!offer || offer.status !== 'Bidding' || offer.mode === 'accept_offer') continue;
    const booking = (await db.doc(`bookings/${d.id}`).get()).data();
    // An agent chooses the bid on their own booking.
    if (!booking || booking.agentBooking === true) continue;
    const bids = (await d.ref.collection('bids').get()).docs.map((x) => ({
      id: x.id, status: x.data().status, amount: Number(x.data().vendorCounterRate),
      submittedAtMs: (x.data().submittedAt as Timestamp | undefined)?.toMillis?.() ?? 0,
      // A Nesam Partner agrees to automatic allocation when bidding; a driver's bid is their own price for the duty.
      agreed: x.data().bidderType === 'driver' || x.data().autoAcceptConsent === true,
    }));
    const reached = rankPendingBids(bids.filter((b) => b.agreed)).filter((b) => b.amount <= money(offer.offeredPayout));
    if (!reached.length) continue;
    // The wait is counted from the first of them, so a lower bid that arrives in the meantime can still win.
    const first = Math.min(...reached.map((b) => b.submittedAtMs));
    const closes = (offer.cutoffAt as Timestamp | undefined)?.toMillis?.() ?? 0;
    if (nowMs - first < rule.waitMinutes * 60000 && !(closes && nowMs >= closes - 60000)) continue;
    let refused = '';
    for (const bid of reached) {
      try {
        await awardBid(d.id, bid.id, { uid: 'system', name: 'Auto assign', role: 'system' }, false, true);
        assigned++;
        refused = '';
        break;
      } catch (err) {
        // This bidder cannot take it (busy, vehicle, wallet): the next lowest is tried.
        refused = err instanceof HttpsError ? err.message : 'The server could not assign it.';
        console.warn('bid auto assign refused', d.id, bid.id, err);
      }
    }
    if (refused) {
      const label = text(booking.bookingId) || d.id;
      await notify({
        recipientType: 'admin', recipientId: 'admin', category: 'bookings', severity: 'warning', sound: 'general', push: true,
        title: `Bid not assigned · ${label}`, message: `${label} could not be assigned automatically: ${refused}`.slice(0, 400),
        bookingId: d.id, bookingCode: label, cta: { label: 'Open booking', page: 'booking-detail', bookingId: d.id }, dedupeKey: `bid_auto_failed_${d.id}`,
      }).catch(() => null);
    }
  }
  return { checked: docs.length, assigned };
}

/** The admin panel's minute check: with the switch on, the offers rise as due and the bids they reach are assigned. */
export async function runBidding(nowMs = Date.now()): Promise<{ checked: number; assigned: number }> {
  if (!(await bidRuleNow()).autoAssign) return { checked: 0, assigned: 0 };
  await runOfferEscalation(nowMs);
  return runBidAllot(nowMs);
}
