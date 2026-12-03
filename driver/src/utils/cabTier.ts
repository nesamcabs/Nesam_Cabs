// Which duties a driver sees and may take, by vehicle category. A mirror of functions/src/domain/cabTier.ts (with the two
// helpers it uses from the server): change both together. The server checks the same rule on every accept and bid; here it
// decides what is listed, what rings and what is view only.
//
//   Owner-cum-Driver and Vendor Driver alike: their own category and every one below it, never one above. The office may
//   switch lower ones off, and may let an Ertiga, Carens or Innova owner look at the next one up (utils/dutyVisibility.ts).
//   Auto and Bike: only their own.
import type { DriverRole } from './driverRole';
import { lowerCabAllowed, viewsAbove } from './dutyVisibility';

const norm = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

export interface VehicleFacts { vehicleClass?: unknown; category?: unknown; make?: unknown; model?: unknown; name?: unknown; seatingCapacity?: unknown; seats?: unknown }

/** The server's localOnlyClassOf: only a category name says Auto or Bike. */
function localOnlyClassOf(name: unknown): 'auto' | 'bike' | null {
  const n = String(name ?? '').trim().toLowerCase();
  if (/(^|[^a-z])(bike|scooter|scooty|motor ?cycle|two[- ]?wheeler)s?([^a-z]|$)/.test(n)) return 'bike';
  return /^(e[- ]?|electric |cng )?auto(?![a-z])|rickshaw/.test(n) ? 'auto' : null;
}

/** The part of the server's vehicleClassOf (domain/eligibility.ts) the rule below reads. */
function vehicleClassOf(v: VehicleFacts): string | null {
  const explicit = String(v.vehicleClass ?? '').trim().toLowerCase();
  if (/^(sedan|suv6|suv7|innova6|innova7|crysta6|crysta7|auto|bike)$/.test(explicit)) return explicit;
  const localOnly = localOnlyClassOf(v.category);
  if (localOnly) return localOnly;
  const seats = Math.round(Number(v.seatingCapacity ?? v.seats) || 0);
  const t = [v.make, v.model, v.name, v.category].map(norm).join(' ');
  const seven = seats >= 7;
  if (/crysta/.test(t)) return seven ? 'crysta7' : 'crysta6';
  if (/innova|hycross/.test(t)) return seven ? 'innova7' : 'innova6';
  if (/(suv|xuv|ertiga|marazzo|carens|xl6|scorpio|fortuner|muv|mpv|tempo|traveller|van)/.test(t) || seats >= 6) return seven ? 'suv7' : 'suv6';
  if (seats > 0 || /(sedan|dzire|etios|aura|verna|mini|hatch|swift|wagon|alto)/.test(t)) return 'sedan';
  return null;
}

export const CAB_TIERS = ['hatchback', 'sedan', 'ertiga', 'carens', 'innova', 'crysta'] as const;
export type CabTier = (typeof CAB_TIERS)[number];
/** 'other' is a category outside the six, Auto and Bike (a Tempo Traveller, a bus …). */
export type DutyTier = CabTier | 'auto' | 'bike' | 'other';
export type DutyAccess = 'accept' | 'view' | 'none';

export const TIER_LABEL: Record<DutyTier, string> = {
  hatchback: 'Hatchback', sedan: 'Sedan', ertiga: 'Ertiga SUV', carens: 'Kia Carens MUV', innova: 'Innova', crysta: 'Innova Crysta', auto: 'Auto', bike: 'Bike', other: 'this category',
};

/** Owner categories that may look at the one above without taking it. */
const VIEWS_ONE_UP: readonly CabTier[] = ['ertiga', 'carens', 'innova'];

const OTHER = /tempo|travell?er|urbania|winger|mini\s?bus|\bbus\b|\bvan\b/;
const HATCH_MODELS = /hatch|wagon\s?r|\balto\b|celerio|ignis|baleno|s-?presso|\beeco\b|\bi10\b|\bi20\b|santro|tiago|altroz|\bkwid\b|redi-?go|\bpolo\b|figo|glanza|\bmicro\b|\bmini\b/;
const SEDAN_NAMES = /sedan|dzire|etios|\baura\b|verna|amaze|ciaz|xcent|zest|tigor/;

/** The cab category a name says ("Dzire or Similar Sedan", "MUV", "Innova Crysta"), or null when it says none of the six. */
export function cabTierOfName(name: unknown): CabTier | null {
  const t = norm(name);
  if (!t) return null;
  if (/crysta|premium\s*suv/.test(t)) return 'crysta';
  if (/innova|hycross|invicto/.test(t)) return 'innova';
  if (/carens/.test(t)) return 'carens';
  if (/ertiga|\bxl\s?6\b|rumion/.test(t)) return 'ertiga';
  if (/\bmuv\b|\bmpv\b/.test(t)) return 'carens';
  if (/suv/.test(t)) return 'ertiga';
  if (SEDAN_NAMES.test(t)) return 'sedan';
  if (HATCH_MODELS.test(t) || /\bswift\b/.test(t)) return 'hatchback';
  return null;
}

/** What a booking (or published duty) asks for; null only when it names no category at all (an old record). */
export function dutyTierOf(d: { name?: unknown; dutyClass?: unknown }): DutyTier | null {
  const name = norm(d.name);
  const localOnly = localOnlyClassOf(name);
  if (localOnly) return localOnly;
  if (OTHER.test(name)) return 'other';
  const named = cabTierOfName(name);
  if (named) return named;
  // A name of the office's own: the category's saved class decides.
  const cls = norm(d.dutyClass);
  if (cls === 'auto' || cls === 'bike' || cls === 'crysta' || cls === 'innova' || cls === 'sedan') return cls;
  if (cls === 'suv6' || cls === 'suv7') return 'ertiga';
  return name ? 'other' : null;
}

/** What a vehicle record is; null when it says nothing about itself. The recorded category comes before a guess from the model. */
export function vehicleTierOf(v: VehicleFacts): DutyTier | null {
  const cls = vehicleClassOf(v);
  if (cls === 'auto' || cls === 'bike') return cls;
  const category = norm(v.category);
  const model = [v.make, v.model, v.name].map(norm).filter(Boolean).join(' ');
  if (OTHER.test(category) || OTHER.test(model)) return 'other';
  if (/crysta/.test(`${category} ${model}`) || /premium\s*suv/.test(category) || cls?.startsWith('crysta')) return 'crysta';
  if (/innova|hycross|invicto/.test(`${category} ${model}`) || cls?.startsWith('innova')) return 'innova';
  if (/carens/.test(model)) return 'carens';
  if (/ertiga|\bxl\s?6\b|rumion/.test(model)) return 'ertiga';
  const recorded = cabTierOfName(category);
  if (recorded) return recorded;
  if (cls === 'suv6' || cls === 'suv7') return 'ertiga';
  const guessed = cabTierOfName(model);
  if (guessed) return guessed;
  return cls === 'sedan' ? 'sedan' : null;
}

export function dutyAccess(role: DriverRole, vehicle: DutyTier | null, duty: DutyTier | null, settings?: unknown): DutyAccess {
  // A duty that names no category is left to the seats and class checks.
  if (duty === null) return 'accept';
  if (vehicle === null) return 'none';
  const mine = (CAB_TIERS as readonly string[]).indexOf(vehicle);
  const wanted = (CAB_TIERS as readonly string[]).indexOf(duty);
  if (mine < 0 || wanted < 0) return vehicle === duty ? 'accept' : 'none';
  if (wanted === mine) return 'accept';
  if (wanted < mine) return lowerCabAllowed(settings, role === 'vendor_driver' ? 'fleet' : 'owner', vehicle, duty) ? 'accept' : 'none';
  return role === 'owner' && viewsAbove(settings) && wanted === mine + 1 && VIEWS_ONE_UP.includes(vehicle as CabTier) ? 'view' : 'none';
}

/** The rule for a driver record, their vehicle record and a booking (or published duty). */
export function driverDutyAccess(
  driver: { vendorId?: unknown },
  vehicle: VehicleFacts | null | undefined,
  duty: { vehicleCategory?: unknown; vehicle?: unknown; dutyClass?: unknown },
  settings?: unknown,
): DutyAccess {
  const role: DriverRole = driver.vendorId ? 'vendor_driver' : 'owner';
  return dutyAccess(role, vehicle ? vehicleTierOf(vehicle) : null, dutyTierOf({ name: duty.vehicleCategory || duty.vehicle, dutyClass: duty.dutyClass }), settings);
}

/** Why a driver may not take a duty, in words for the app ('' when they may). */
export function tierRefusal(access: DutyAccess, role: DriverRole): string {
  if (access === 'accept') return '';
  if (access === 'view') return 'Your vehicle can only view this duty. If the customer agrees to your vehicle, call the NESAM office to assign it.';
  return role === 'vendor_driver'
    ? 'This duty is not for the category of your paired vehicle.'
    : 'Your vehicle category cannot take this duty.';
}
