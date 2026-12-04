import type { FareLine, TripRecord } from '@core/types';
import { linesFromBreakdown } from '@core/utils/fareBreakup';

/** The lines to show for a booked trip: the server's breakup, else one rebuilt from the stored fare. */
export function tripFareLines(trip: TripRecord): FareLine[] {
  // A finished trip: the stored lines are the booking-time quote, so the bill is built from the final figures instead.
  if (trip.status === 'Completed' && trip.finalBill && trip.fareBreakdown) return linesFromBreakdown(trip.fareBreakdown);
  if (trip.fareLines.length) return trip.fareLines;
  return trip.fareBreakdown
    ? linesFromBreakdown(trip.fareBreakdown)
    : [{ key: 'fare', label: 'Ride fare', amount: trip.fare, treatment: 'included', detail: '' }];
}
