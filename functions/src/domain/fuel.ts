// The fuel the customer or the office chose, saved on the booking itself when it is created. Only an explicit choice is
// saved: a request that sends no fuelType (nothing was chosen, or the app does not ask) leaves the booking without one,
// and the admin shows "Not specified". The standard rate card a booking is priced on is not a choice of Diesel. Auto and
// Bike are not sold on a Diesel rate, so no Diesel choice is kept for them. Nothing is guessed afterwards.
import { localOnlyClassOf } from './localPricing';

export type BookedFuel = 'cng' | 'diesel';

export function bookedFuelOf(chosen: unknown, categoryName: unknown): BookedFuel | undefined {
  if (chosen === 'cng') return 'cng';
  return chosen === 'diesel' && !localOnlyClassOf(categoryName) ? 'diesel' : undefined;
}

/**
 * The fuel of a booking made from a quoted enquiry: CNG when the quote was priced on the CNG card (that is what was sold),
 * else a Diesel choice the enquiry recorded; otherwise none.
 */
export function convertedFuelOf(pricing: { fuelType?: unknown }, enquiry: { fuelType?: unknown; deskTrip?: { fuel?: unknown } | null }, categoryName: unknown): BookedFuel | undefined {
  if (pricing.fuelType === 'cng') return 'cng';
  return [enquiry.fuelType, enquiry.deskTrip?.fuel].includes('diesel') ? bookedFuelOf('diesel', categoryName) : undefined;
}
