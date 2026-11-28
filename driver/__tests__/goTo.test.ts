import { isOnTheWay } from '../src/utils/goTo';
import { goToPlace } from '../src/services/drivePrefs';

const CHENNAI = { lat: 13.08, lng: 80.27 };
const TRICHY = { lat: 10.79, lng: 78.7 };
const MADURAI = { lat: 9.93, lng: 78.12 };
const THENI = { lat: 10.01, lng: 77.48 };
const BENGALURU = { lat: 12.97, lng: 77.59 };
const TAMBARAM = { lat: 12.92, lng: 80.12 };

const duty = (pickup: { lat?: number; lng?: number }, drop: { lat?: number; lng?: number }, tripType = 'One Way') => ({
  pickup: { address: 'Pickup', ...pickup },
  drop: { address: 'Drop', ...drop },
  tripType,
});

describe('Go-To: only duties on the way to the place', () => {
  // A driver in Chennai heading home to Theni.
  it('offers duties that go that way', () => {
    expect(isOnTheWay(duty(CHENNAI, THENI), THENI, CHENNAI)).toBe(true);
    expect(isOnTheWay(duty(CHENNAI, MADURAI), THENI, CHENNAI)).toBe(true);
    expect(isOnTheWay(duty(TAMBARAM, TRICHY), THENI, CHENNAI)).toBe(true);
    // Picked up further along the way.
    expect(isOnTheWay(duty(TRICHY, MADURAI), THENI, CHENNAI)).toBe(true);
  });

  it('hides duties that go another way', () => {
    expect(isOnTheWay(duty(CHENNAI, BENGALURU), THENI, CHENNAI)).toBe(false);
    expect(isOnTheWay(duty(CHENNAI, TRICHY), BENGALURU, CHENNAI)).toBe(false);
    // Ends near home, but the pickup is far behind the driver.
    expect(isOnTheWay(duty(CHENNAI, MADURAI), THENI, TRICHY)).toBe(false);
    // Goes back the way the driver came.
    expect(isOnTheWay(duty(TRICHY, CHENNAI), THENI, TRICHY)).toBe(false);
  });

  it('hides round trips, hourly rentals and duties without map points', () => {
    expect(isOnTheWay(duty(CHENNAI, THENI, 'Round Trip'), THENI, CHENNAI)).toBe(false);
    expect(isOnTheWay(duty(CHENNAI, THENI, 'Local Rental'), THENI, CHENNAI)).toBe(false);
    expect(isOnTheWay(duty(CHENNAI, {}), THENI, CHENNAI)).toBe(false);
    expect(isOnTheWay(duty({}, THENI), THENI, CHENNAI)).toBe(false);
  });

  it('judges from the pickup when the driver’s position is not known', () => {
    expect(isOnTheWay(duty(CHENNAI, MADURAI), THENI, null)).toBe(true);
    expect(isOnTheWay(duty(CHENNAI, BENGALURU), THENI)).toBe(false);
  });

  it('offers a short ride that ends at the place when the driver is already close', () => {
    const near = { lat: THENI.lat + 0.03, lng: THENI.lng };
    expect(isOnTheWay(duty(near, THENI), THENI, near)).toBe(true);
  });

  it('is on only for a saved place that has a map point', () => {
    const places = [{ id: 'a', name: 'Home', address: 'Theni', ...THENI }, { id: 'b', name: 'Typed', address: 'Somewhere' }];
    expect(goToPlace({ off: [], places, goTo: 'a' })?.name).toBe('Home');
    expect(goToPlace({ off: [], places, goTo: 'b' })).toBeNull();
    expect(goToPlace({ off: [], places, goTo: 'deleted' })).toBeNull();
    expect(goToPlace({ off: [], places })).toBeNull();
  });
});
