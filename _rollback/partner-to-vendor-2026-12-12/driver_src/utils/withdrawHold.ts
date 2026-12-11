// A trip's money can be withdrawn only some hours after the trip (Rules & Limits → withdrawHoldHours). The server refuses
// an early request (functions/src/domain/withdrawHold.ts); this shows the same figure. Change them together.
import type { LedgerEntry } from '../types/driver';

const CREDITS = ['trip_earning', 'toll_reimbursement', 'extra_charge'];

export function heldTripMoney(entries: LedgerEntry[], nowMs: number, holdHours: number): { held: number; releaseAtMs: number } {
  const trips = new Map<string, { at: number; net: number }>();
  for (const e of entries) {
    const credit = CREDITS.includes(e.type) && e.status === 'available';
    const cash = e.type === 'cash_collected' && e.status !== 'cancelled';
    // A NESAM payment correction moves the trip's cash: a credit gives it back, a debit adds to it (server: same rule).
    const corr = e.type === 'cash_correction' && e.status !== 'cancelled' ? (e.direction === 'credit' ? 1 : -1) : 0;
    if (!e.bookingId || (!credit && !cash && !corr)) continue;
    const trip = trips.get(e.bookingId) ?? { at: 0, net: 0 };
    if (e.type === 'trip_earning') trip.at = e.createdAt?.getTime() ?? 0;
    trip.net += (corr || (credit ? 1 : -1)) * e.amount;
    trips.set(e.bookingId, trip);
  }
  let held = 0;
  let releaseAtMs = 0;
  for (const t of trips.values()) {
    const release = t.at + holdHours * 3600000;
    if (!t.at || release <= nowMs || t.net <= 0) continue;
    held += t.net;
    releaseAtMs = releaseAtMs ? Math.min(releaseAtMs, release) : release;
  }
  return { held: Math.round(held * 100) / 100, releaseAtMs };
}
