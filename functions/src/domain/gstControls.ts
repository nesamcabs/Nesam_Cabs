// Fares → GST & tax: the company-wide GST controls and the rules behind them (pure: no database).
// Every control is off until the Master account switches it on with the accountant's reference.
import { gstState } from './gst';
import { isValidGstin, gstinState } from './gstin';
import { stateFromAddress } from './gstInvoice';

export const GST_CONTROLS_DOC = 'business_config/gst_controls';

export interface GstControls {
  /** GST on the platform's commission from partners (IGST Act 12(2)). The commission already held includes the GST. */
  /** `auto`: the server makes each finished month's invoices itself, from the month `since` (set by the server) onwards. */
  commission: { on: boolean; rate: number; sac: string; auto: boolean; since: string };
  /** The company pays GST on partner rides as the e-commerce operator (CGST Act s.9(5)). */
  eco95: boolean;
  /** 'review': an automatic bill is held when an unregistered passenger's return journey starts in another state. */
  returnLeg: 'pickup' | 'review';
  reference: string;
}

export const DEFAULT_GST_CONTROLS: GstControls = { commission: { on: false, rate: 0.18, sac: '', auto: true, since: '' }, eco95: false, returnLeg: 'pickup', reference: '' };

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const validRate = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 0.4;

export function gstControlsOf(data: Record<string, any> | undefined): GstControls {
  const c = data?.commission ?? {};
  const rate = validRate(c.rate) ? c.rate : DEFAULT_GST_CONTROLS.commission.rate;
  const sac = /^\d{6,8}$/.test(str(c.sac)) ? str(c.sac) : '';
  return {
    commission: { on: c.on === true && validRate(c.rate) && !!sac, rate, sac, auto: c.auto !== false, since: /^\d{4}-(0[1-9]|1[0-2])$/.test(str(c.since)) ? str(c.since) : '' },
    eco95: data?.eco95 === true,
    returnLeg: data?.returnLeg === 'review' ? 'review' : 'pickup',
    reference: str(data?.reference),
  };
}

/** What is wrong with controls about to be saved; empty when they can be. */
export function gstControlsProblems(input: Record<string, any>): string[] {
  const out: string[] = [];
  const c = input.commission ?? {};
  if (c.on === true && !validRate(c.rate)) out.push('Enter the commission GST rate (above 0, at most 40%).');
  if (c.on === true && !/^\d{6,8}$/.test(str(c.sac))) out.push('Enter the SAC (6 to 8 digits) your accountant gave for the commission.');
  if ((c.on === true || input.eco95 === true || input.returnLeg === 'review') && str(input.reference).length < 5) out.push('Enter the approval reference your accountant gave (at least 5 characters).');
  return out;
}

/** The month automatic making started: kept while it stays on, restarted when it is switched on again. */
export function autoSince(previous: GstControls, next: GstControls, thisMonth: string): string {
  if (!next.commission.on || !next.commission.auto) return '';
  return previous.commission.on && previous.commission.auto && previous.commission.since ? previous.commission.since : thisMonth;
}

/** The finished month the server should invoice by itself today ("YYYY-MM-DD", India); '' when none. */
export function autoMonth(controls: GstControls, today: string): string {
  const { on, auto, since } = controls.commission;
  if (!on || !auto || !since) return '';
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  const last = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  return last >= since ? last : '';
}

/** A ride counted under s.9(5): passenger transport supplied by a partner. The company's own fleet is its own supply. */
export function isEco95(controls: GstControls | undefined, i: { classification: string; vendorId: string; driverId: string; ownVendorId: string }): boolean {
  if (!controls?.eco95 || i.classification !== 'Passenger transportation') return false;
  if (!i.vendorId && !i.driverId) return false;
  return !(i.ownVendorId && i.vendorId === i.ownVendorId);
}

/** Why an automatic bill is held for a round trip (IGST Act 12(9): the return journey is a separate journey); '' when it is not. */
export function returnLegHold(controls: GstControls | undefined, i: { tripType: string; registered: boolean; classification: string; pickupState: string; dropState: string }): string {
  if (controls?.returnLeg !== 'review' || i.tripType !== 'Round Trip' || i.registered || i.classification !== 'Passenger transportation') return '';
  if (!i.pickupState || !i.dropState || i.pickupState === i.dropState) return '';
  return 'Round trip: the return journey starts in another state (IGST Act 12(9)). Check it with the accountant and issue the bill from Invoices.';
}

export interface PartnerGstInput {
  /** What the office saved for this partner under GST controls; undefined when nothing was saved. */
  saved?: { gstin?: string; state?: string };
  /** The GSTIN the partner typed in their own profile. It is not used until the office confirms it. */
  profileGstin: string;
  address: string;
  supplierState: string;
}
export type PartnerPlace = { ok: true; place: string; gstin: string; basis: string } | { ok: false; reason: string };

/**
 * Place of supply of a service to a partner (IGST Act 12(2)): a registered partner's GSTIN state; otherwise the state of the
 * address on record; with no address at all, the supplier's state. An address whose state cannot be read is held, never guessed.
 */
export function partnerPlaceOfSupply(i: PartnerGstInput): PartnerPlace {
  const gstin = str(i.saved?.gstin, 15).toUpperCase();
  if (gstin) {
    if (!isValidGstin(gstin)) return { ok: false, reason: 'The saved GSTIN is not valid.' };
    return { ok: true, place: gstinState(gstin), gstin, basis: 'Registered partner: GSTIN state' };
  }
  if (!i.saved && i.profileGstin.trim()) return { ok: false, reason: `Confirm the GSTIN in the partner's profile (${i.profileGstin.trim().toUpperCase()}), or save them as unregistered.` };
  const chosen = gstState(i.saved?.state);
  if (chosen) return { ok: true, place: chosen, gstin: '', basis: 'Unregistered partner: state set by the office' };
  if (!i.address.trim()) return { ok: true, place: i.supplierState, gstin: '', basis: 'No address on record: supplier state' };
  const read = stateFromAddress(i.address);
  if (read) return { ok: true, place: read, gstin: '', basis: 'Unregistered partner: state in the address' };
  return { ok: false, reason: 'The state could not be read from the address. Choose the state.' };
}

export interface CommissionEntry { walletId: string; actorType: string; actorId: string; bookingCode: string; commission: number }
/** One month's commission per partner, from the trip earnings in the ledger. Cancelled entries and losses are left out. */
export function commissionByPartner(rows: Record<string, any>[], ownVendorId: string) {
  const out = new Map<string, { walletId: string; type: 'vendor' | 'driver'; id: string; amount: number; trips: string[] }>();
  for (const r of rows) {
    const amount = typeof r.commissionAmount === 'number' ? r.commissionAmount : 0;
    if (r.type !== 'trip_earning' || r.status === 'cancelled' || !(amount > 0) || !r.walletId || !r.actorId) continue;
    if (r.actorType === 'vendor' && ownVendorId && r.actorId === ownVendorId) continue;
    const p = out.get(r.walletId) ?? { walletId: r.walletId as string, type: r.actorType === 'vendor' ? 'vendor' as const : 'driver' as const, id: r.actorId as string, amount: 0, trips: [] as string[] };
    p.amount = Math.round((p.amount + amount) * 100) / 100;
    p.trips.push(str(r.bookingCode || r.bookingId, 60));
    out.set(r.walletId, p);
  }
  return [...out.values()];
}
