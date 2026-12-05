// The assigned-trip card (reference `.nx-compact-trip`), used for the next / current trip on Home and every upcoming trip
// in My Trips.
import React from 'react';
import type { TripDetails } from '../../types/driver';
import { useDriverData } from '../../context/DriverData';
import { placeName } from './primitives';
import { TripTicket } from './TripTicket';
import { arrivalWindow, dayLabel, kmText, payoutCaption, payoutLabel, pickupTimeText, shortDate, tripIsActive, tripStageLabel, tripWhen } from './tripFormat';
import { shownAt } from '../../utils/reporting';

export function TripCard({ trip, now, onOpen }: { trip: TripDetails; now: number; onOpen: () => void }) {
  const { cancellations, rules } = useDriverData();
  const pendingCancel = cancellations.some((c) => c.bookingId === trip.id && c.status === 'Pending');
  const when = tripWhen(trip);
  const day = dayLabel(shownAt(trip), now);
  const active = tripIsActive(trip);
  const ready = arrivalWindow(trip, rules, now).open;
  const cta = pendingCancel ? 'View request' : active ? 'Continue trip' : ready ? 'Start trip' : 'View trip';
  const badge = pendingCancel ? 'Cancellation under review' : tripStageLabel(trip);
  const km = kmText(trip.distanceKm);
  return (
    <TripTicket
      tone={pendingCancel ? 'amber' : active ? 'red' : 'green'}
      time={when.time ? `Report by ${when.time}` : '—'}
      date={`${day || when.date}${day === 'Today' || day === 'Tomorrow' ? ` · ${shortDate(shownAt(trip))}` : ''}`}
      pickup={pickupTimeText(trip) ? `Pickup time ${pickupTimeText(trip)}` : undefined}
      from={placeName(trip.pickup.address)}
      to={placeName(trip.drop.address)}
      via={trip.via}
      meta={[trip.vehicleType || 'Cab', km, trip.serviceType].filter(Boolean).join(' · ')}
      status={badge}
      code={trip.bookingId}
      caption={trip.fleetTrip ? payoutCaption(trip) : `Driver payout · ${payoutCaption(trip)}`}
      amount={payoutLabel(trip)}
      action={cta}
      onPress={onOpen}
    />
  );
}
