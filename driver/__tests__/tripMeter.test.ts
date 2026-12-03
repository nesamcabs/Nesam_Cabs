/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// The trip meter on the phone: readings are kept until the server has them, and the Android background service records
// the running trip.
const mockSent: { bookingId: string; points: unknown[] }[] = [];
let mockFail = '';
const mockStart = jest.fn((..._args: unknown[]) => Promise.resolve());
const mockStop = jest.fn((..._args: unknown[]) => Promise.resolve());

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
// The mocks are called through, because the imports below run before the two jest.fn() lines above.
jest.mock('expo-location', () => ({
  Accuracy: { High: 4 },
  startLocationUpdatesAsync: (...a: unknown[]) => mockStart(...a),
  stopLocationUpdatesAsync: (...a: unknown[]) => mockStop(...a),
  hasStartedLocationUpdatesAsync: () => Promise.resolve(true),
}));
jest.mock('../src/services/callables', () => ({
  callFunction: (_name: string, data: { bookingId: string; points: unknown[] }) => {
    if (mockFail) return Promise.reject(new Error(mockFail));
    mockSent.push(data);
    return Promise.resolve({ ok: true });
  },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { addTripPoint, clearTripMeter, meterUnavailable, pendingTripPoints, sendTripPoints } from '../src/services/tripMeter';
import { startBackgroundMeter, stopBackgroundMeter, takeTripReadings } from '../src/services/tripBackground';

const position = { lat: 11.34, lng: 77.71, accuracy: 8, heading: null, speed: null };
const reading = (timestamp: number) => ({ timestamp, coords: { latitude: 11.34, longitude: 77.71, accuracy: 8 } }) as never;

beforeEach(async () => {
  mockSent.length = 0;
  mockFail = '';
  mockStart.mockClear();
  mockStop.mockClear();
  await AsyncStorage.clear();
});
afterEach(async () => {
  await clearTripMeter('t1');
});

it('keeps readings until the server has taken them, then drops them', async () => {
  await addTripPoint('t1', position, 1000);
  await addTripPoint('t1', position, 2000); // too close to the last one
  await addTripPoint('t1', position, 20000);
  mockFail = 'You are offline.';
  await expect(sendTripPoints('t1')).rejects.toThrow('offline');
  expect(await pendingTripPoints('t1')).toHaveLength(2);
  mockFail = '';
  await sendTripPoints('t1');
  expect(mockSent[0]!.points).toHaveLength(2);
  expect(await pendingTripPoints('t1')).toHaveLength(0);
});

it('the background service records the running trip and sends about once a minute', async () => {
  expect(await startBackgroundMeter('t1')).toBe(true);
  expect(mockStart).toHaveBeenCalledWith('nesam-trip-meter', expect.objectContaining({ distanceInterval: 0, foregroundService: expect.objectContaining({ notificationTitle: 'NESAM trip in progress' }) }));
  await takeTripReadings([reading(1000), reading(11000)], 10_000_000);
  expect(mockSent).toHaveLength(1);
  await takeTripReadings([reading(21000)], 10_000_000 + 5000);
  expect(mockSent).toHaveLength(1);
  expect(await pendingTripPoints('t1')).toHaveLength(1);
});

it('stops itself when the server says the trip is over, and records nothing once stopped', async () => {
  await startBackgroundMeter('t1');
  mockFail = 'This trip is not in progress.';
  await takeTripReadings([reading(1000)], 20_000_000);
  expect(mockStop).toHaveBeenCalled();
  await takeTripReadings([reading(31000)], 30_000_000);
  expect(await pendingTripPoints('t1')).toHaveLength(1);
  await stopBackgroundMeter();
});

it('tells a server without the meter from any other failure', () => {
  expect(meterUnavailable(new Error('Unknown function.'))).toBe(true);
  expect(meterUnavailable(new Error('NOT_FOUND'))).toBe(true);
  expect(meterUnavailable(new Error('This trip no longer exists.'))).toBe(false);
});
