import { officeDutiesOff, officeTypeName } from '../src/utils/officeDuties';

// The same cases as functions/test/vendorDriverDuties.test.js, so the app lists what the server will allow.
describe('office duty switches for vendor drivers', () => {
  it('leaves every type on when nothing is saved', () => {
    expect(officeDutiesOff(null, 'd1')).toEqual([]);
    expect(officeDutiesOff({}, 'd1')).toEqual([]);
  });

  it('applies the general list, and a driver’s own list in its place', () => {
    const settings = { off: ['rental', 'nonsense'], drivers: { d1: { off: [] }, d2: { off: ['airport', 'local'] } } };
    expect(officeDutiesOff(settings, 'd1')).toEqual([]);
    expect(officeDutiesOff(settings, 'd2')).toEqual(['Local', 'Airport']);
    expect(officeDutiesOff(settings, 'd3')).toEqual(['Rental']);
  });

  it('holds an owner driver to their own list only', () => {
    const settings = { off: ['rental'], drivers: { o1: { off: ['airport'] } } };
    expect(officeDutiesOff(settings, 'o1', false)).toEqual(['Airport']);
    expect(officeDutiesOff(settings, 'o2', false)).toEqual([]);
  });

  it('names a duty the way the switches are named', () => {
    expect(officeTypeName({ tripType: 'Local Rental', service: '' } as never)).toBe('Rental');
    expect(officeTypeName({ tripType: 'Round Trip', service: 'Outstation' } as never)).toBe('Round Trip');
    // A short One Way inside a city rings as a local order, so the Local switch covers it.
    const short = { tripType: 'One Way', service: '', pickup: { lat: 11.0168, lng: 76.9558 }, drop: { lat: 11.03, lng: 76.97 } };
    expect(officeTypeName(short as never)).toBe('Local');
    const long = { tripType: 'One Way', service: 'Outstation', pickup: { lat: 11.0168, lng: 76.9558 }, drop: { lat: 13.0827, lng: 80.2707 } };
    expect(officeTypeName(long as never)).toBe('One Way');
  });
});
