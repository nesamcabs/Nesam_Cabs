// Who is shown which duty (the office's rule of 3 Dec 2026), set on the admin "Rules & Limits" page.
//
// settings/duty_visibility, written by the office only:
//   show.{partner|owner|fleet}.{kind}   true / false: whether that panel is listed, told of and may take that kind of duty
//   cab.{owner|fleet}.{vehicle}_{duty}  false: a driver of that cab category no longer gets that lower category
//   viewAbove                           true: an Ertiga, Carens or Innova owner also looks at the next category up
// Nothing saved means: every kind is on for everyone, except that a Nesam Partner never sees an immediate Local or Rental
// duty; a Nesam Driver and a Fleet Driver both take their own cab category and every one below it; nothing is view only.
// The office's own assignment of a booking is not held to any of this.
//
// Copies: driver/src/utils/dutyVisibility.ts, vendor/src/utils/dutyVisibility.ts, admin/src/domain/dutyVisibility.ts.
// Change them together.
import { bookingDutyFacts, dutyLocalMode, immediateDuty, type DutyFacts } from './localShift';
import { dutyTypeOf } from './vendorDriverDuties';

export const DUTY_VISIBILITY_PATH = 'settings/duty_visibility';

export type Panel = 'partner' | 'owner' | 'fleet';
export const DUTY_KINDS = ['local_now', 'local_later', 'rental_now', 'rental_later', 'one_way', 'round_trip', 'multicity', 'airport'] as const;
export type DutyKind = (typeof DUTY_KINDS)[number];

export const DUTY_KIND_LABEL: Record<DutyKind, string> = {
  local_now: 'immediate Local', local_later: 'scheduled Local', rental_now: 'immediate Rental', rental_later: 'scheduled Rental',
  one_way: 'One Way', round_trip: 'Round Trip', multicity: 'Multicity', airport: 'Airport',
};

type Settings = { show?: Partial<Record<Panel, Record<string, unknown>>>; cab?: Partial<Record<'owner' | 'fleet', Record<string, unknown>>>; viewAbove?: unknown };
const read = (v: unknown): Settings => (v && typeof v === 'object' ? (v as Settings) : {});

export const panelOfDriver = (driver: { vendorId?: unknown }): Panel => (typeof driver.vendorId === 'string' && driver.vendorId.trim() ? 'fleet' : 'owner');

export function panelShows(settings: unknown, panel: Panel, kind: DutyKind | null): boolean {
  if (!kind) return true;
  const saved = read(settings).show?.[panel]?.[kind];
  if (typeof saved === 'boolean') return saved;
  return !(panel === 'partner' && (kind === 'local_now' || kind === 'rental_now'));
}

/** Whether a driver in this cab category also gets this lower one. */
export const lowerCabAllowed = (settings: unknown, panel: 'owner' | 'fleet', vehicle: string, duty: string): boolean =>
  read(settings).cab?.[panel]?.[`${vehicle}_${duty}`] !== false;

export const viewsAbove = (settings: unknown): boolean => read(settings).viewAbove === true;

type Named = Parameters<typeof dutyTypeOf>[0];

/**
 * The kind of a booking or published duty. `facts` says whether it is a local order, `named` carries its trip type and
 * service. A local order is "now" by the same rule that makes it ring (immediateDuty).
 */
export function dutyKindOf(facts: DutyFacts, named: Named, rideNow: unknown, publishedMs: number | null, pickupMs: number | null, nowMs: number): DutyKind | null {
  const mode = dutyLocalMode(facts);
  const type = dutyTypeOf(named);
  if (mode) return `${mode === 'rental' ? 'rental' : 'local'}_${immediateDuty(mode, rideNow, publishedMs, pickupMs, nowMs) ? 'now' : 'later'}`;
  // A name that says Local or Rental on a trip that is no local order counts as booked ahead.
  return type === 'local' || type === 'rental' ? `${type}_later` : type;
}

/** dutyKindOf for a booking document that has no published offer to read. */
export const bookingKindOf = (b: Record<string, any>, rideNow: unknown, publishedMs: number | null, pickupMs: number | null, nowMs: number): DutyKind | null =>
  dutyKindOf(bookingDutyFacts(b), b as Named, rideNow, publishedMs, pickupMs, nowMs);

/** Why this panel does not get this kind of duty ('' when it does). */
export function visibilityBlocker(settings: unknown, panel: Panel, kind: DutyKind | null): string {
  if (panelShows(settings, panel, kind)) return '';
  return `NESAM office has switched off ${DUTY_KIND_LABEL[kind!]} duties for ${panel === 'partner' ? 'Nesam Partners' : 'you'}. Call the office to change this.`;
}
