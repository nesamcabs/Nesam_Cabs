// DVF-34 (11 Dec 2026): the booked cab category is kept whoever puts a vehicle on a duty.
//
// A driver who takes a duty himself is held to the cab-category rule (assertDriverCategory, domain/cabTier.ts). A Nesam
// Partner assigning one of its own vehicles, and an awarded driver bid, went through the seats and class matrix only, which
// has no hatchback class: a Wagon R could be put on a "Dzire · SEDAN" booking. This applies the same category rule there.
//
// The booked category is read from the central catalogue (vehicle_categories/{vehicleCategoryId}) when the booking names
// one, then from the name copied onto the booking, then from its saved duty class. The vehicle's own recorded category
// (Hatchback, Sedan, SUV …) comes before a guess from its model (vehicleTierOf).
//
// The office's own assignment is not held to it (it may record a customer-agreed substitute, booking.vehicleSubstitute),
// and neither is that recorded substitute vehicle here.
import { HttpsError } from 'firebase-functions/v2/https';
import { DocumentData, Transaction } from 'firebase-admin/firestore';
import { db } from './admin';
import { DutyTier, TIER_LABEL, dutyAccess, dutyTierOf, vehicleTierOf } from './domain/cabTier';
import { dutyClassOf } from './domain/eligibility';
import { DUTY_VISIBILITY_PATH } from './domain/dutyVisibility';
import type { DriverRole } from './domain/driverRole';
import { text } from './shared';

export interface CategoryFacts {
  /** settings/duty_visibility: which lower categories each kind of driver may take. */
  visibility: unknown;
  /** The booked category as the catalogue names it now ('' when the booking names no catalogue record). */
  catalogueName: string;
}

/** Reads what the check needs, inside the caller's transaction (call it before the transaction's first write). */
export async function loadCategoryFacts(tx: Transaction, b: DocumentData): Promise<CategoryFacts> {
  const id = text(b.vehicleCategoryId, 128);
  const [visibility, category] = await Promise.all([
    tx.get(db.doc(DUTY_VISIBILITY_PATH)),
    id && /^[A-Za-z0-9_-]+$/.test(id) ? tx.get(db.doc(`vehicle_categories/${id}`)) : Promise.resolve(null),
  ]);
  return { visibility: visibility.data(), catalogueName: category?.exists ? text(category.data()!.name, 120) : '' };
}

/** The category a booking asks for: catalogue record first, then the copied name, then the saved class. */
export function bookedTierOf(b: DocumentData, facts: Pick<CategoryFacts, 'catalogueName'>): DutyTier | null {
  const dutyClass = b.dutyClass ?? dutyClassOf({ dutyClass: b.dutyClass, name: b.vehicleCategory || b.vehicle, seats: b.passengerSeatsRequired });
  const candidates = [facts.catalogueName, text(b.vehicleCategory), text(b.vehicle)].filter(Boolean);
  for (const name of candidates) {
    const tier = dutyTierOf({ name });
    if (tier && tier !== 'other') return tier;
  }
  // A name of the office's own ("Tempo Traveller 12 seater", "Luxury"): its saved class, or 'other' for a named category.
  return dutyTierOf({ name: candidates[0] ?? '', dutyClass });
}

/** The vehicle's own category: what it was registered as, before a guess from the model. */
export const vehicleTierFor = (v: DocumentData): DutyTier | null =>
  vehicleTierOf({ vehicleClass: v.vehicleClass, category: v.category, make: v.make, model: v.model, name: v.name, seatingCapacity: v.seatingCapacity ?? v.seats });

/**
 * Refuses a partner's vehicle that is not of the booked category (or a lower one the office allows for fleet drivers in
 * Rules & Limits). `vehicleId` lets the office's recorded substitute through.
 */
export function assertPartnerVehicleCategory(v: DocumentData, vehicleId: string, b: DocumentData, facts: CategoryFacts, role: DriverRole = 'vendor_driver'): void {
  if (vehicleId && text(b.vehicleSubstitute?.vehicleId) === vehicleId) return;
  const wanted = bookedTierOf(b, facts);
  const car = vehicleTierFor(v);
  if (dutyAccess(role, car, wanted, facts.visibility) === 'accept') return;
  const number = text(v.vehicleNumber) || 'This vehicle';
  const asked = wanted ? TIER_LABEL[wanted] : 'the booked category';
  const is = car ? TIER_LABEL[car] : 'not recorded';
  throw new HttpsError(
    'failed-precondition',
    car
      ? `${number} is a ${is}. This booking is for a ${asked}: assign a ${asked} vehicle, or ask the NESAM office if the customer agrees to another.`
      : `${number} has no vehicle category recorded. Ask the NESAM office to correct it before assigning it.`,
    { code: 'vehicle-category', vehicleId, booked: wanted, vehicle: car },
  );
}
