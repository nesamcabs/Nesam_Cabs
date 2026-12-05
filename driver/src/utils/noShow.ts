// "Customer not here": which trips have it, and when the wait is over. The server (functions/src/noShow.ts) decides; this only
// shows the driver the same thing.

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** Every service except Local and Rental (same reading as the server's autoTripTypeOf). */
export function pickupButtonsApply(b: { tripType?: unknown; serviceType?: unknown; service?: unknown; tourType?: unknown }): boolean {
  const s = [b.tripType, b.serviceType, b.service, b.tourType].map(str);
  const has = (re: RegExp) => s.some((x) => re.test(x));
  if (has(/airport/i) || has(/multi/i) || has(/round/i)) return true;
  return !has(/rental|hour/i) && !has(/pickup\s*&|local/i);
}

/** A Local ride's wait before the driver may cancel (the server's LOCAL_RIDE_WAIT_MINUTES). */
export const LOCAL_RIDE_WAIT_MINUTES = 5;

/** The wait frozen when the duty was taken, else the one saved now. Null = the office has it switched off. */
export function noShowWaitMinutes(commitment: unknown, current: number | null): number | null {
  const terms = (commitment as { terms?: { customerNoShowWaitMinutes?: unknown } } | null | undefined)?.terms;
  if (!terms) return current;
  const own = terms.customerNoShowWaitMinutes;
  return typeof own === 'number' && own > 0 ? own : null;
}

/** When the driver may close the trip: the wait counted from the later of arrival and pickup time. */
export function noShowOpensAt(reachedAt: Date | null | undefined, pickupAt: Date | null | undefined, minutes: number | null): number | null {
  if (!reachedAt || !minutes) return null;
  return Math.max(reachedAt.getTime(), pickupAt?.getTime() ?? 0) + minutes * 60000;
}

export const waitText = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
