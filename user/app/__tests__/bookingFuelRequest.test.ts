// The booking request carries the fuel the rider picked, and none when they picked none. Customer web uses this same
// function (vite alias @core), so this is the request both send; functions/test/bookingFuel.test.js covers what is saved.
const mockBackend = jest.fn(async (..._args: unknown[]) => ({}));
let mockNextId = 0;

jest.mock('../src/services/backend', () => ({ callBackend: (...a: unknown[]) => mockBackend(...a), settleBooking: jest.fn() }));
jest.mock('../src/services/callables', () => ({ callFunction: jest.fn() }));
jest.mock('../src/config/firebase', () => ({ db: {}, auth: {} }));
jest.mock('firebase/firestore', () => ({
  collection: jest.fn(), doc: jest.fn(() => ({ id: `req${++mockNextId}` })), onSnapshot: jest.fn(), query: jest.fn(), serverTimestamp: jest.fn(),
  where: jest.fn(), writeBatch: jest.fn(), getDoc: jest.fn(),
}));

import { createRideRequest } from '../src/services/rideService';

const place = (name: string, lat: number) => ({ id: name, name, address: name, type: 'other' as const, lat, lng: 77.47 });
const input = (fuelType?: 'cng' | 'diesel') => ({
  profile: { uid: 'rider' }, pickup: place('Theni', 10.01), drop: place('Madurai', 9.92), category: { id: 'suv' }, tripType: 'One Way',
  scheduledAt: new Date(Date.now() + 8 * 3600000), fare: { total: 100 }, paymentMethod: 'Cash', termsAccepted: true, couponCode: '', notes: '', fuelType,
}) as unknown as Parameters<typeof createRideRequest>[0];
const sent = () => mockBackend.mock.calls.map((c) => c[1] as { fuelType?: string; requestId: string });

beforeEach(() => mockBackend.mockClear());

it.each([['diesel', 'diesel'], ['cng', 'cng'], ['nothing', undefined]] as const)('sends %s as picked', async (_label, fuel) => {
  await createRideRequest(input(fuel));
  expect(sent()[0]!.fuelType).toBe(fuel);
});

it('a retry after a failed send reuses its request, but not once the fuel pick has changed', async () => {
  const at = input('diesel');
  mockBackend.mockRejectedValueOnce(new Error('network'));
  await expect(createRideRequest(at)).rejects.toThrow('network');
  mockBackend.mockRejectedValueOnce(new Error('network'));
  await expect(createRideRequest(at)).rejects.toThrow('network');
  await createRideRequest({ ...at, fuelType: 'cng' });
  const [first, again, changed] = sent();
  expect(again!.requestId).toBe(first!.requestId);
  expect(changed!.requestId).not.toBe(first!.requestId);
  expect(changed!.fuelType).toBe('cng');
});
