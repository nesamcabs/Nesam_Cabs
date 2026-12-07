// How many stops a customer may add between pickup and drop. The office sets the number for one day of travel
// (Admin → Rules & Limits → Customer website), separately for One Way, Round Trip and Multicity. A Round Trip of several
// days gets that many for each day. The customer websites read the same three numbers from public_content/booking_stops.
import type { PartnerRules } from './partnerRules';

/** The most stops one booking may carry, however many days it lasts. */
export const STOP_CEILING = 8;

const RULE_OF = { 'One Way': 'stopsPerDayOneWay', 'Round Trip': 'stopsPerDayRoundTrip', Multicity: 'stopsPerDayMulticity' } as const;

/** The most stops a trip of this kind and length may have; 0 = this kind of trip takes none. */
export function stopLimitOf(rules: PartnerRules, tripType: string, days: number): number {
  const key = RULE_OF[tripType as keyof typeof RULE_OF];
  if (!key) return 0;
  return Math.min(STOP_CEILING, rules[key] * Math.max(1, Math.floor(days) || 1));
}

/** Why a customer's trip cannot carry this many stops ('' when it can). */
export function stopProblem(rules: PartnerRules, tripType: string, count: number, days: number): string {
  if (!count) return '';
  const limit = stopLimitOf(rules, tripType, days);
  if (!limit) return 'Stops cannot be added to this trip.';
  return count > limit ? `Add no more than ${limit} stop${limit === 1 ? '' : 's'} for this trip.` : '';
}
