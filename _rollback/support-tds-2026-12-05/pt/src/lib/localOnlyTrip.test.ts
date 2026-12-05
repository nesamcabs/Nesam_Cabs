import { describe, expect, it, vi } from 'vitest';

// The pricing service pulls in the app's Firebase setup; only its distance rule is needed here.
vi.mock('@core/services/pricingService', () => ({ isOutstation: (km: number) => km > 40 }));

import { localOnlyTrip } from './categories';

describe('which trips may list Auto / Bike', () => {
  it('Outstation, Round Trip, Multicity and Airport never do, however short', () => {
    for (const distanceKm of [3, 18, 40, 120]) {
      expect(localOnlyTrip({ tripType: 'One Way', distanceKm })).toBe(false);
      expect(localOnlyTrip({ tripType: 'Round Trip', distanceKm })).toBe(false);
      expect(localOnlyTrip({ tripType: 'Round Trip', multicity: true, distanceKm })).toBe(false);
      expect(localOnlyTrip({ tripType: 'Airport Taxi', distanceKm })).toBe(false);
    }
    expect(localOnlyTrip({ tripType: 'Airport Taxi', distanceKm: 5, localRide: true })).toBe(false);
  });

  it('only Local Pickup & Drop does, inside the local distance; an hourly rental never', () => {
    expect(localOnlyTrip({ tripType: 'One Way', distanceKm: 6, localRide: true })).toBe(true);
    expect(localOnlyTrip({ tripType: 'One Way', distanceKm: 55, localRide: true })).toBe(false);
    expect(localOnlyTrip({ tripType: 'One Way', distanceKm: null, localRide: true })).toBe(false);
    expect(localOnlyTrip({ tripType: 'Local Rental' })).toBe(false);
    expect(localOnlyTrip({ tripType: 'Local Rental', localRide: true, distanceKm: 6 })).toBe(false);
  });
});
