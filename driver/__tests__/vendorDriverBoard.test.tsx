/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// Every driver's Local Duty board is the server's (localShiftBoard), which decides which orders it holds (functions/test/
// partnerResponsibility.test.js, vendorDriverAudience.test.js); the app builds none. No driver's Bookings list immediate
// Local / Rental orders.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

const mockCall = jest.fn();
const mockGetDocs = jest.fn((..._a: unknown[]) => Promise.resolve({ docs: [], empty: true, forEach: () => undefined }));
let mockShift: Record<string, unknown> = {};
let mockData: Record<string, unknown> = {};

jest.mock('../src/services/callables', () => ({
  callFunction: (...args: unknown[]) => mockCall(...args),
  ActionError: class ActionError extends Error {},
}));
jest.mock('../src/config/firebase', () => ({ auth: { currentUser: { uid: 'drv1' } }, db: {} }));
jest.mock('firebase/firestore', () => ({
  collection: jest.fn(), doc: jest.fn(), limit: jest.fn(), onSnapshot: jest.fn(), orderBy: jest.fn(), query: jest.fn(), where: jest.fn(),
  updateDoc: jest.fn(), setDoc: jest.fn(),
  getDoc: jest.fn(() => Promise.resolve({ data: () => mockShift, exists: () => true })),
  getDocs: (...args: unknown[]) => mockGetDocs(...args),
  serverTimestamp: jest.fn(), Timestamp: { fromMillis: jest.fn() },
}));
jest.mock('../src/context/DriverData', () => ({ useDriverData: () => mockData }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { useDutyFeed } from '../src/components/nx/Duties';
import { fetchBoard } from '../src/services/localDutyService';

const location = { lat: 10.01, lng: 77.47, accuracy: 5 };

beforeEach(() => {
  mockCall.mockReset();
  mockGetDocs.mockClear();
});

describe('Local Duty board', () => {
  it('a vendor driver gets the server board as it is, with the position still sent for the duty', async () => {
    mockShift = { vendorId: 'v1', cityName: 'Theni' };
    const server = { open: true, reason: '', orders: [{ id: 'bk1', source: 'marketplace' }], serverTime: 1, radiusKm: 25, centre: null };
    mockCall.mockImplementation((name: string) => Promise.resolve(name === 'localShiftBoard' ? server : { ok: true }));
    await expect(fetchBoard('shift-1', location)).resolves.toMatchObject({ orders: server.orders, shareProblem: '' });
    expect(mockCall.mock.calls.map((c) => c[0]).sort()).toEqual(['localShiftBoard', 'localShiftPing']);
    expect(mockCall).toHaveBeenCalledWith('localShiftBoard', { shiftId: 'shift-1', location }, 20000);
    expect(mockGetDocs).not.toHaveBeenCalled();
  });

  it('a vendor driver sees the server refusal, never an app-built list', async () => {
    mockShift = { vendorId: 'v1' };
    mockCall.mockRejectedValue(new Error('Your driver account is not active.'));
    await expect(fetchBoard('shift-1', null)).rejects.toThrow('Your driver account is not active.');
    expect(mockGetDocs).not.toHaveBeenCalled();
  });

  const serve = (board: Record<string, unknown>) => mockCall.mockImplementation((name: string) => Promise.resolve(name === 'localShiftBoard' ? board : { ok: true }));
  const orders = [{ id: 'nesam', source: 'marketplace', fare: 3000, payout: 2000 }, { id: 'own', source: 'fleet', fare: 900, payout: 700 }, { id: 'noPayout', source: 'marketplace', fare: 450 }];
  const board = { open: true, reason: '', orders, serverTime: 1, radiusKm: 25, centre: null };

  it('an owner driver gets the server board too, and sees what a NESAM order pays them', async () => {
    serve({ ...board, owner: true });
    const got = await fetchBoard('shift-2', location);
    expect(mockCall).toHaveBeenCalledWith('localShiftBoard', { shiftId: 'shift-2', location }, 20000);
    expect(got.orders.map((o) => [o.id, o.fare])).toEqual([['nesam', 2000], ['own', 900], ['noPayout', 450]]);
    expect(mockGetDocs).not.toHaveBeenCalled();
  });

  it('a vendor driver’s fares are left as the server sent them', async () => {
    serve({ ...board, owner: false });
    expect((await fetchBoard('shift-2', location)).orders.map((o) => o.fare)).toEqual([3000, 900, 450]);
  });

  it('a board the server closes (offline, duty not running) reaches the screen with its reason', async () => {
    serve({ ...board, open: false, reason: 'Go online to see orders.', orders: [], owner: true });
    await expect(fetchBoard('shift-3', location)).resolves.toMatchObject({ open: false, reason: 'Go online to see orders.', orders: [] });
    expect(mockGetDocs).not.toHaveBeenCalled();
  });
});

const offer = (id: string, tripType: string, extra: Record<string, unknown> = {}) => ({ id, tripType, service: tripType === 'Round Trip' ? 'Outstation' : 'Local', vehicleCategory: 'Sedan', pickupMs: 1000, travelDate: '', pickupTime: '', pickup: { address: 'Theni' }, drop: { address: 'Madurai' }, localDuty: tripType !== 'Round Trip', ...extra });

function feedIds(vendorId: string | undefined): string[] {
  mockData = {
    account: { driver: { id: 'drv1', vendorId }, vehicle: { vehicleType: 'Sedan' } },
    offers: [offer('rentalNow', 'Local Rental'), offer('localNow', 'One Way'), offer('roundSoon', 'Round Trip')],
    myBookingsOffers: [offer('rentalLater', 'Local Rental', { pickupMs: 2000 })],
  };
  let ids: string[] = [];
  function Probe() {
    ids = useDutyFeed(false, 'all').visible.map((o) => o.id).sort();
    return null;
  }
  act(() => { renderer.create(<Probe />); });
  return ids;
}

describe('Bookings', () => {
  it('a vendor driver’s immediate Local and Rental orders are not listed; later ones and other trips are', () => {
    expect(feedIds('v1')).toEqual(['rentalLater', 'roundSoon']);
  });

  it('an owner driver’s Bookings follow the same rule', () => {
    expect(feedIds(undefined)).toEqual(['rentalLater', 'roundSoon']);
  });
});
