// Every Nesam app shows the same six service names; Local is a Pickup & Drop inside one city. Stored values are only read.
import { draftTripLabel, storedTripLabel, tripLabel } from '../src/utils/tripLabel';

describe('the six service names', () => {
  it('reads old and new stored bookings', () => {
    const cases: [Parameters<typeof storedTripLabel>[0], string][] = [
      [{ tripType: 'Local Rental', service: 'Rental' }, 'Rental'],
      [{ tripType: 'Local Rental', service: 'Local Rental', distanceKm: 40 }, 'Rental'],
      [{ tripType: 'One Way', service: 'Local', distanceKm: 12 }, 'Local'],
      [{ tripType: 'One Way', service: 'Pickup & Drop', distanceKm: 8 }, 'Local'],
      [{ tripType: 'Local', service: 'Local' }, 'Local'],
      [{ tripType: 'Local Pickup & Drop' }, 'Local'],
      [{ tripType: 'One Way', service: 'Outstation', distanceKm: 130 }, 'One Way'],
      [{ tripType: 'Round Trip', service: 'Outstation' }, 'Round Trip'],
      [{ tripType: 'Round Trip', service: 'Outstation', tourType: 'Multicity' }, 'Multicity'],
      [{ tripType: 'Multicity', service: 'Outstation' }, 'Multicity'],
      [{ tripType: 'Airport Taxi', service: 'Airport' }, 'Airport'],
      [{ tripType: 'One Way', service: 'Airport', distanceKm: 20 }, 'Airport'],
    ];
    for (const [stored, name] of cases) expect([stored, storedTripLabel(stored)]).toEqual([stored, name]);
  });

  it('uses the name read with the record', () => {
    expect(tripLabel({ tripType: 'One Way', service: 'Outstation', distanceKm: 300, serviceLabel: 'Multicity' })).toBe('Multicity');
    expect(tripLabel({ tripType: 'Airport Taxi', service: 'Airport', distanceKm: 20 })).toBe('Airport');
  });

  it('names the trip being booked', () => {
    expect(draftTripLabel({ tripType: 'One Way', local: true })).toBe('Local');
    expect(draftTripLabel({ tripType: 'One Way' })).toBe('One Way');
    expect(draftTripLabel({ tripType: 'Local Rental', local: true })).toBe('Rental');
    expect(draftTripLabel({ tripType: 'Round Trip', multicity: true })).toBe('Multicity');
    expect(draftTripLabel({ tripType: 'Round Trip' })).toBe('Round Trip');
    expect(draftTripLabel({ tripType: 'Airport Taxi' })).toBe('Airport');
  });
});
