// Customer Leads: what the server itself knows, noted after the booking functions have answered (http/call.ts).
// The quote and booking code is not changed; a failure here never changes their answer. Fares and bookings recorded on a
// lead come only from here, never from a website.
//
//   quoteBooking                                      → the fare the server quoted (or that the quote failed)
//   createBooking / createAdminBooking / convertMulticityEnquiry → the lead is Converted
import { db } from './admin';
import { resolveAndValidateBrand } from './brandContext';
import { text } from './shared';
import { FareInfo, KEYS, LEADS, LeadDoc, SESSIONS, activity, countSteps, istDay, keyId, last10, loadLeadSettings, nextCheck, tripKey } from './leadStore';
import { FunnelStep, LeadBrand, Reached, newSteps, platformOfBrand, recoveryOf, wentQuiet } from './domain/leads';

export interface HookRequest { data: unknown; uid?: string; rawRequest?: unknown }

const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' ? (v as Record<string, any>) : {});
const brandText = (v: unknown): LeadBrand => {
  const s = String(v ?? '').toLowerCase();
  return s.includes('people') ? 'people_taxi' : s.includes('oneway') || s.includes('one_way') ? 'onewaycarrentals' : 'nesam';
};

export function fareFromQuote(result: unknown, now: number): FareInfo | null {
  const byCategory: Record<string, number> = {};
  for (const q of (obj(result).quotes ?? []) as any[]) {
    const total = Number(q?.fare?.total);
    if (q?.ok && total > 0 && typeof q.categoryId === 'string' && Object.keys(byCategory).length < 20) byCategory[q.categoryId] = total;
  }
  const totals = Object.values(byCategory);
  return totals.length ? { from: Math.min(...totals), byCategory, atMs: now } : null;
}

async function onQuote(req: HookRequest, result: unknown, failed: boolean): Promise<void> {
  if (!req.uid) return;
  const { settings: s } = await loadLeadSettings();
  const brand = resolveAndValidateBrand(req.data, { rawRequest: req.rawRequest } as never) as LeadBrand;
  const p = s.platforms[platformOfBrand(brand)];
  if (!s.master.enabled || !p.leads || !p.tracking || !s.master.signedInTracking || !s.tracking.fareEnquiry) return;
  const now = Date.now();
  const fare = failed ? null : fareFromQuote(result, now);
  const keyRef = db.doc(`${KEYS}/${keyId('customer', brand, req.uid)}`);
  await db.runTransaction(async (tx) => {
    const key = (await tx.get(keyRef)).data();
    const leadSnap = key?.leadId ? await tx.get(db.doc(`${LEADS}/${key.leadId}`)) : null;
    const lead = leadSnap?.exists && leadSnap.data()!.open ? (leadSnap.data() as LeadDoc) : null;
    const sessionSnap = lead?.sessionId ? await tx.get(db.doc(`${SESSIONS}/${lead.sessionId}`)) : null;
    if (!lead) {
      // The website's own step may still be on its way: keep the fare for the lead it creates.
      if (fare) tx.set(keyRef, { pendingFare: fare, brand }, { merge: true });
      return;
    }
    if (!fare) {
      tx.update(leadSnap!.ref, { errorCount: (lead.errorCount ?? 0) + 1, lastActivityMs: now, nextCheckMs: nextCheck({ ...lead, lastActivityMs: now }, now, s) });
      return;
    }
    const reached: Reached = { ...lead.reached };
    newSteps(reached, 'fare_shown', now);
    tx.update(leadSnap!.ref, { fare, reached, lastActivityMs: now, nextCheckMs: nextCheck({ ...lead, reached, lastActivityMs: now }, now, s) });
    const session = sessionSnap?.data();
    if (session) {
      const sessionReached: Reached = { ...session.reached };
      const added = newSteps(sessionReached, 'fare_shown', now);
      tx.update(sessionSnap!.ref, { reached: sessionReached, lastActivityMs: now });
      countSteps(tx, session.day ?? istDay(now), brand, tripKey(session.trip), added);
    }
  });
}

/** Marks the one lead this booking came from as Converted. Safe to call again for the same booking. */
export async function convertLeadForBooking(bookingId: string, input: unknown = {}): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(bookingId)) return null;
  const { settings: s } = await loadLeadSettings();
  if (!s.master.enabled) return null;
  const booking = (await db.doc(`bookings/${bookingId}`).get()).data();
  if (!booking) return null;
  const brand = brandText(booking.brand ?? booking.bookingSource);
  const customerId = text(booking.customerId, 128);
  const customer = customerId ? (await db.doc(`customers/${customerId}`).get()).data() : undefined;
  const phones = [...new Set([last10(obj(input).customerPhone), last10(customer?.phone)].filter(Boolean))];
  const keys = [
    ...(customerId ? [keyId('customer', brand, customerId)] : []),
    ...phones.map((p) => keyId('phone', brand, p)),
  ].map((id) => db.doc(`${KEYS}/${id}`));
  if (!keys.length) return null;
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    const keySnaps = await Promise.all(keys.map((k) => tx.get(k)));
    const leadIds = [...new Set(keySnaps.map((k) => k.data()?.leadId).filter((x): x is string => typeof x === 'string'))];
    const leads = await Promise.all(leadIds.map((id) => tx.get(db.doc(`${LEADS}/${id}`))));
    // Already credited: a repeated call or retry changes nothing.
    if (leads.some((l) => l.data()?.bookingId === bookingId)) return null;
    const open = leads.filter((l) => l.exists && l.data()!.open);
    if (!open.length) return null;
    // One booking converts one lead; the customer's own lead comes first.
    const [chosen, ...others] = open;
    const lead = chosen!.data() as LeadDoc;
    const sessionSnap = lead.sessionId ? await tx.get(db.doc(`${SESSIONS}/${lead.sessionId}`)) : null;

    const abandonedMs = lead.abandonedMs ?? (wentQuiet(lead.reached, lead.lastActivityMs, now, s) ? lead.lastActivityMs + s.timing.abandonedMinutes * 60000 : undefined);
    const recoveredBy = recoveryOf({ abandonedMs, contactedMs: lead.contactedMs, callbackMs: lead.callbackMs }, now, s);
    const bookingCode = text(booking.bookingId, 40) || bookingId;
    tx.update(chosen!.ref, {
      open: false, bookingId, bookingCode, convertedMs: now, recoveredBy, ...(abandonedMs ? { abandonedMs } : {}),
      reached: { ...lead.reached, booking: now }, lastActivityMs: now, nextCheckMs: null, nextFollowUpMs: null, version: (lead.version ?? 1) + 1,
    });
    activity(tx, chosen!.id, { type: 'converted', text: `Booked: ${bookingCode}`, atMs: now });
    for (const o of others) {
      tx.update(o.ref, { open: false, workStatus: 'Closed', closedReason: `Booked on another lead (${bookingCode})`, closedMs: now, nextCheckMs: null, nextFollowUpMs: null });
    }
    for (const k of keySnaps) if (k.data()?.leadId) tx.set(k.ref, { closedMs: now }, { merge: true });
    const session = sessionSnap?.data();
    if (session && !session.reached?.booking) {
      const reached: Reached = { ...session.reached, booking: now };
      tx.update(sessionSnap!.ref, { reached, lastActivityMs: now });
      countSteps(tx, session.day ?? istDay(now), brand, tripKey(session.trip), ['booking' as FunnelStep]);
    }
    return chosen!.id;
  });
}

const BOOKING_CALLS = new Set(['createBooking', 'createAdminBooking', 'convertMulticityEnquiry']);
export const LEAD_HOOKED = new Set(['quoteBooking', ...BOOKING_CALLS]);
const HOOK_LIMIT_MS = 2500;

/** Called by the API after a hooked function answered or refused. Time limited and silent. */
export async function runLeadHook(name: string, req: HookRequest, result: unknown, failed = false): Promise<void> {
  if (!LEAD_HOOKED.has(name)) return;
  const work = (async () => {
    if (name === 'quoteBooking') return onQuote(req, result, failed);
    if (failed) return;
    const id = text(obj(result).id, 128) || text(obj(result).bookingId, 128);
    if (id) await convertLeadForBooking(id, req.data);
  })().catch((err) => console.warn(`[leads] ${name} hook failed`, String((err as Error)?.message ?? err).slice(0, 200)));
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([work, new Promise<void>((resolve) => { timer = setTimeout(resolve, HOOK_LIMIT_MS); })]);
  clearTimeout(timer);
}
