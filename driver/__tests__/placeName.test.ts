// A map plus code in a booked address is never shown as the place's name.
import { placeDetail, placeName } from '../src/components/nx/primitives';

it('skips a plus code in front of the place', () => {
  expect(placeName('XF9R+JXV, Periyakulam, Tamil Nadu')).toBe('Periyakulam');
  expect(placeDetail('XF9R+JXV, Periyakulam, Tamil Nadu')).toBe('Tamil Nadu');
  expect(placeName('XF9R+JXV Periyakulam, Tamil Nadu')).toBe('Periyakulam');
});

it('keeps an ordinary address as it is, and the code when there is nothing else', () => {
  expect(placeName('East Street, Theni')).toBe('East Street');
  expect(placeDetail('East Street, Theni')).toBe('Theni');
  expect(placeName('XF9R+JXV')).toBe('XF9R+JXV');
  expect(placeName('')).toBe('—');
});
