// The short place names on a completed trip's card: a map plus code or a door number is not a place.
import { shortPlace } from '../src/components/nx/CompletedTripCard';

jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));

it('names the place, not the plus code or door number in front of it', () => {
  expect(shortPlace('XF9V+P3M, Ramanathapuram, Tamil Nadu')).toBe('Ramanathapuram');
  expect(shortPlace('XF9V+P3M Pattinamkathan, Tamil Nadu')).toBe('Pattinamkathan');
  expect(shortPlace('311, Salai Street, Ramanathapuram')).toBe('Salai Street');
  expect(shortPlace('77/B, Theni')).toBe('Theni');
  expect(shortPlace('2nd Street, Madurai')).toBe('2nd Street');
});

it('keeps what there is when nothing else names the place', () => {
  expect(shortPlace('311')).toBe('311');
  expect(shortPlace('XF9V+P3M')).toBe('XF9V+P3M');
  expect(shortPlace(undefined)).toBe('—');
});
