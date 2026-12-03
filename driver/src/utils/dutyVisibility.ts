// Who is shown which duty (settings/duty_visibility, written by the office on the admin "Rules & Limits" page). A mirror of
// functions/src/domain/dutyVisibility.ts, for the two kinds of driver: change them together. The server holds to the same
// document on every push, bid and accept; here it only decides what is listed and what rings.
import type { MarketplaceOffer } from '../types/driver';
import { isLocalOrRental, isWantedNow } from './dispatch';
import { tripName } from './tripName';

type DriverPanel = 'owner' | 'fleet';
export type DutyKind = 'local_now' | 'local_later' | 'rental_now' | 'rental_later' | 'one_way' | 'round_trip' | 'multicity' | 'airport';

type Settings = { show?: Partial<Record<DriverPanel, Record<string, unknown>>>; cab?: Partial<Record<DriverPanel, Record<string, unknown>>>; viewAbove?: unknown };
const read = (v: unknown): Settings => (v && typeof v === 'object' ? (v as Settings) : {});

export const panelOfDriver = (driver: { vendorId?: unknown }): DriverPanel => (typeof driver.vendorId === 'string' && driver.vendorId.trim() ? 'fleet' : 'owner');

/** Whether this kind of driver is shown this kind of duty. Nothing saved means shown. */
export const panelShows = (settings: unknown, panel: DriverPanel, kind: DutyKind | null): boolean => !kind || read(settings).show?.[panel]?.[kind] !== false;

/** Whether a driver in this cab category also gets this lower one. */
export const lowerCabAllowed = (settings: unknown, panel: DriverPanel, vehicle: string, duty: string): boolean =>
  read(settings).cab?.[panel]?.[`${vehicle}_${duty}`] !== false;

export const viewsAbove = (settings: unknown): boolean => read(settings).viewAbove === true;

const NAMED: Record<string, DutyKind> = { Local: 'local_later', Rental: 'rental_later', 'One Way': 'one_way', 'Round Trip': 'round_trip', Multicity: 'multicity', Airport: 'airport' };

/** The kind of a published duty; a local order is "now" by the same rule that makes it ring (utils/dispatch). */
export function offerKind(o: MarketplaceOffer, now: number): DutyKind | null {
  if (isLocalOrRental(o)) return `${o.tripType === 'Local Rental' ? 'rental' : 'local'}_${isWantedNow(o, now) ? 'now' : 'later'}`;
  return NAMED[tripName(o)] ?? null;
}
