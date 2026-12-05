import { describe, expect, it } from 'vitest';
import type { TripRecord } from '@core/types';
import { isCurrentLocalRide, isFindingRide } from './findingRide';

const booked = new Date('2026-11-30T10:00:00+05:30');
const ride = (over: Partial<TripRecord> = {}) =>
  ({ id: 'r1', tripType: 'One Way', service: 'Local', distanceKm: 8, status: 'Pending', phase: 'awaiting_review', createdAt: booked, scheduledAt: new Date(booked.getTime() + 5 * 60_000), ...over }) as TripRecord;
const soon = booked.getTime() + 60_000;

describe('a Ride now still being found', () => {
  it('is one until a driver accepts it', () => {
    for (const phase of ['awaiting_review', 'arranging', 'partner_confirmed'] as const) expect(isFindingRide(ride({ phase }), soon)).toBe(true);
    for (const phase of ['driver_assigned', 'driver_en_route', 'driver_arrived', 'in_trip'] as const) expect(isFindingRide(ride({ phase, status: 'Assigned' }), soon)).toBe(false);
  });

  it('is not a cancelled, scheduled or outstation booking', () => {
    expect(isFindingRide(ride({ status: 'Cancelled', phase: 'cancelled' }), soon)).toBe(false);
    expect(isFindingRide(ride({ scheduledAt: new Date(booked.getTime() + 3 * 3600_000) }), soon)).toBe(false);
    expect(isFindingRide(ride({ service: 'Outstation', distanceKm: 120 }), soon)).toBe(false);
  });

  it('is listed with the bookings again when left open long past its pickup', () => {
    expect(isFindingRide(ride(), booked.getTime() + 3 * 3600_000)).toBe(false);
  });
});

describe('the ride in hand', () => {
  it('stays from the search until the trip ends', () => {
    for (const phase of ['awaiting_review', 'arranging', 'partner_confirmed'] as const) expect(isCurrentLocalRide(ride({ phase }), soon)).toBe(true);
    for (const phase of ['driver_assigned', 'driver_en_route', 'driver_arrived'] as const) expect(isCurrentLocalRide(ride({ phase, status: 'Assigned' }), soon)).toBe(true);
    expect(isCurrentLocalRide(ride({ phase: 'in_trip', status: 'Ongoing' }), booked.getTime() + 20 * 3600_000)).toBe(true);
    expect(isCurrentLocalRide(ride({ phase: 'completed', status: 'Completed' }), soon)).toBe(false);
    expect(isCurrentLocalRide(ride({ phase: 'cancelled', status: 'Cancelled' }), soon)).toBe(false);
  });

  it('is not a ride accepted for later, one never started, or an outstation trip', () => {
    const later = ride({ phase: 'driver_assigned', status: 'Assigned', scheduledAt: new Date(booked.getTime() + 24 * 3600_000) });
    expect(isCurrentLocalRide(later, soon)).toBe(false);
    expect(isCurrentLocalRide(later, booked.getTime() + 23.5 * 3600_000)).toBe(true);
    expect(isCurrentLocalRide(ride({ phase: 'driver_assigned', status: 'Assigned' }), booked.getTime() + 13 * 3600_000)).toBe(false);
    expect(isCurrentLocalRide(ride({ phase: 'in_trip', status: 'Ongoing', service: 'Outstation', distanceKm: 120 }), soon)).toBe(false);
  });
});
