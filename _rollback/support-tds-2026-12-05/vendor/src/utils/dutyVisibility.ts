// Which kinds of duty a Nesam Partner is shown (settings/duty_visibility, written by the office on the admin "Rules &
// Limits" page). The partner's part of functions/src/domain/dutyVisibility.ts: change them together. The server holds to the
// same document on every push, bid and accept; here it only decides what is listed.
//
// Nothing saved means every kind is listed except immediate Local and Rental, which are for drivers on duty.
import type { MarketTrip } from '../types/operations';
import { isImmediateLocal, isLocalTrip } from './immediateLocal';

export type DutyKind = 'local_now' | 'local_later' | 'rental_now' | 'rental_later' | 'one_way' | 'round_trip' | 'multicity' | 'airport';

type Offer = Parameters<typeof isImmediateLocal>[0] & Partial<Pick<MarketTrip, 'tripType' | 'service'>>;

export function offerKind(t: Offer, now: number): DutyKind | null {
  if (isLocalTrip(t)) return `${t.tripType === 'Local Rental' ? 'rental' : 'local'}_${isImmediateLocal(t, now) ? 'now' : 'later'}`;
  const raw = `${t.tripType ?? ''} ${t.service ?? ''}`.toLowerCase();
  // A Multicity tour is stored as a Round Trip through its cities, so it is recognised first.
  if (/multi/.test(raw)) return 'multicity';
  if (/airport/.test(raw)) return 'airport';
  if (/round/.test(raw)) return 'round_trip';
  if (/rental|hour/.test(raw)) return 'rental_later';
  if (/local|pickup\s*(&|and)\s*drop/.test(raw)) return 'local_later';
  return /one|drop|outstation/.test(raw) ? 'one_way' : null;
}

export function partnerShows(settings: unknown, kind: DutyKind | null): boolean {
  if (!kind) return true;
  const saved = (settings as { show?: { partner?: Record<string, unknown> } } | null | undefined)?.show?.partner?.[kind];
  return typeof saved === 'boolean' ? saved : kind !== 'local_now' && kind !== 'rental_now';
}
