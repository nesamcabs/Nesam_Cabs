// A trip's money can be withdrawn only some hours after the trip (Rules & Limits → withdrawHoldHours). It shows in the
// wallet at once; this says how much of the balance is still waiting. Pure rules over wallet_ledger entries.
//
// The driver and vendor apps (src/utils/withdrawHold.ts) show the same figure; change them together.

const CREDITS = ['trip_earning', 'toll_reimbursement', 'extra_charge'];

export interface HeldMoney {
  /** Rupees of the balance that cannot be withdrawn yet. */
  held: number;
  /** When the first of it is released; 0 when nothing is held. */
  releaseAtMs: number;
}

const millis = (v: unknown): number => {
  const t = v as { toMillis?: () => number; getTime?: () => number } | null | undefined;
  return typeof t?.toMillis === 'function' ? t.toMillis() : typeof t?.getTime === 'function' ? t.getTime() : 0;
};

export function heldTripMoney(entries: { [key: string]: unknown }[], nowMs: number, holdHours: number): HeldMoney {
  const trips = new Map<string, { at: number; net: number }>();
  for (const e of entries) {
    const bookingId = typeof e.bookingId === 'string' ? e.bookingId : '';
    const type = String(e.type ?? '');
    const credit = CREDITS.includes(type) && e.status === 'available';
    const cash = type === 'cash_collected' && e.status !== 'cancelled';
    // FIN-09: a payment correction moves the trip's cash: a credit gives it back, a debit adds to it.
    const corr = type === 'cash_correction' && e.status !== 'cancelled' ? (e.direction === 'credit' ? 1 : -1) : 0;
    if (!bookingId || (!credit && !cash && !corr)) continue;
    const trip = trips.get(bookingId) ?? { at: 0, net: 0 };
    // The trip's own earning entry is written as the trip ends: the wait counts from it.
    if (type === 'trip_earning') trip.at = millis(e.createdAt);
    trip.net += (corr || (credit ? 1 : -1)) * (Number(e.netAmount) || 0);
    trips.set(bookingId, trip);
  }
  let held = 0;
  let releaseAtMs = 0;
  for (const t of trips.values()) {
    const release = t.at + holdHours * 3600000;
    // A trip whose cash was more than its earning leaves nothing to hold.
    if (!t.at || release <= nowMs || t.net <= 0) continue;
    held += t.net;
    releaseAtMs = releaseAtMs ? Math.min(releaseAtMs, release) : release;
  }
  return { held: Math.round(held * 100) / 100, releaseAtMs };
}
