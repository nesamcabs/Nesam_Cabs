// SEC-02 (Phase 0): a limit that holds across every server instance. The older limiter in http/util.ts counts per warm
// instance only, so many instances (or a cold start) let a caller go far past it. This one keeps a fixed-window counter
// in Firestore (rate_limits/{hash}); one transaction per call, so it is used only where the cost of abuse is real:
// signed-out calls (fare quotes, maps, the chatbot, support and lead forms), which a script can repeat without signing in.
import { FieldValue } from 'firebase-admin/firestore';
import { createHash } from 'crypto';
import { db } from './admin';

/** Per IP per window, by callable. Not listed: PUBLIC_DEFAULT. */
export const PUBLIC_LIMITS: Readonly<Record<string, { max: number; windowMs: number }>> = {
  chatWithBot: { max: 20, windowMs: 60_000 },
  searchGooglePlaces: { max: 60, windowMs: 60_000 },
  reverseGoogleGeocode: { max: 30, windowMs: 60_000 },
  getGoogleRoute: { max: 30, windowMs: 60_000 },
  submitSupportRequest: { max: 5, windowMs: 10 * 60_000 },
  requestLeadCallback: { max: 5, windowMs: 10 * 60_000 },
  quoteBooking: { max: 120, windowMs: 60_000 },
};
export const PUBLIC_DEFAULT = { max: 120, windowMs: 60_000 };

/** Next counter state and whether this call is over. Pure, for the tests. */
export function countWindow(prev: { start?: number; count?: number } | undefined, nowMs: number, windowMs: number, max: number) {
  const start = Math.floor(nowMs / windowMs) * windowMs;
  const count = (prev?.start === start ? prev.count ?? 0 : 0) + 1;
  return { next: { start, count }, over: count > max };
}

/**
 * Counts one call against `key`. true: over the limit (refuse). A database failure never refuses: the per-instance
 * limiter still applies.
 */
export async function overDistributedLimit(key: string, max: number, windowMs: number, nowMs = Date.now()): Promise<boolean> {
  const ref = db.doc(`rate_limits/${createHash('sha256').update(key).digest('hex').slice(0, 40)}`);
  try {
    return await db.runTransaction(async (tx) => {
      const c = countWindow((await tx.get(ref)).data(), nowMs, windowMs, max);
      // Over the limit nothing more is written: a flood costs reads only.
      if (!c.over) tx.set(ref, { ...c.next, expireAt: new Date(c.next.start + 2 * windowMs), updatedAt: FieldValue.serverTimestamp() });
      return c.over;
    });
  } catch (err) {
    console.warn('[limit] unavailable', String((err as Error)?.message ?? err).slice(0, 120));
    return false;
  }
}
