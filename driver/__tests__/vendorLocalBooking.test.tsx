/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// Vendor driver local booking arrival + failed booking subscription state on DriveHome:
//   • an on-duty vendor driver with a paired vehicle receives a matching Open or Dispatching local booking and rings;
//   • existing rules (vendor vehicle category, duty end time, pickup radius) continue to filter non-matching bookings;
//   • a failed marketplace_trips or dispatch_offers subscription shows "Couldn't load bookings." on DriveHome,
//     while an empty successful query keeps "On duty: Local and Rental requests ring here.".
import React from 'react';
import renderer, { act } from 'react-test-renderer';

const NOW = Date.parse('2026-12-01T07:30:00+05:30');
const MIN = 60_000;

const SERVER_DUTY = {
  bookingId: 'NTT-2026-000010',
  pickup: { address: 'Koduvilarpatti', city: 'Theni', time: '08:05 AM', lat: 10.01, lng: 77.48 },
  drop: { address: 'Theni New Bus Stand', city: 'Theni', lat: 10.02, lng: 77.49 },
  travelDate: '01 Dec 2026',
  service: 'Pickup & Drop',
  tripType: 'One Way',
  localDuty: true,
  vehicleCategory: 'Sedan',
  vehicleCategoryId: 'sedan',
  eligibleVehicleClasses: ['sedan'],
  distanceKm: 8,
  offeredPayout: 420,
  mode: 'accept_offer',
  status: 'Open',
  audience: 'all',
};

const DUTY_SHIFT = {
  id: 's_vendor_1',
  status: 'Active',
  paused: false,
  endRequested: false,
  services: ['pickup_drop', 'rental'],
  vehicleClass: 'sedan',
  centre: { lat: 10.01, lng: 77.48 },
  radiusKm: 15,
  endsAt: new Date(NOW + 8 * 60 * MIN),
};

let mockOffers: Record<string, unknown>[] = [];
let mockOpenError: unknown = null;
let mockDispatchOffers: Record<string, unknown>[] = [];
let mockDispatchError: unknown = null;
let mockLinkedVehicle: Record<string, unknown> | null = { category: 'Sedan', make: 'Maruti Suzuki', model: 'Dzire', seatingCapacity: 4 };
let mockShifts: unknown[] = [DUTY_SHIFT];
let mockVisibility: unknown = null;
const mockRing = jest.fn(() => () => undefined);
const mockStamp = (ms: number) => ({ toDate: () => new Date(ms), toMillis: () => ms });

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn(), canGoBack: () => true }),
  useIsFocused: () => true,
  createNavigationContainerRef: () => ({ isReady: () => false, addListener: () => () => undefined, getCurrentRoute: () => undefined, getRootState: () => undefined, navigate: jest.fn(), dispatch: jest.fn() }),
  StackActions: { popToTop: () => ({ type: 'POP_TO_TOP' }) },
}));
jest.mock('react-native-safe-area-context', () => {
  const R = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaView: ({ children, style }: { children: React.ReactNode; style?: unknown }) => R.createElement(View, { style }, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});
jest.mock('../src/services/driverService', () => {
  const real = jest.requireActual('../src/services/driverService');
  const none = () => () => undefined;
  return {
    ...real,
    sendActivityPing: jest.fn(() => Promise.resolve()),
    setDriverPresence: jest.fn(() => Promise.resolve()),
    acceptMarketplaceTrip: jest.fn(() => Promise.resolve()),
    subscribeToDriverBookings: (_id: string, cb: (b: unknown[]) => void) => { cb([]); return () => undefined; },
    subscribeToLinkedVehicle: (_id: string, cb: (v: unknown) => void) => { cb(mockLinkedVehicle); return () => undefined; },
    subscribeToOfficeDuties: (cb: (s: unknown) => void) => { cb(null); return () => undefined; },
    subscribeToDutyVisibility: (cb: (s: unknown) => void) => { cb(mockVisibility); return () => undefined; },
    subscribeToPartnerRules: (cb: (ops: unknown) => void) => { cb(undefined); return () => undefined; },
    subscribeToOpenMarketplace: (cb: (o: unknown[]) => void, onError?: (e: unknown) => void) => {
      if (mockOpenError) {
        cb([]);
        onError?.(mockOpenError);
        return () => undefined;
      }
      const at = Date.now();
      cb(mockOffers.map((raw, i) => {
        const { createdMs: _c, ...duty } = real.mapOffer(`b${i + 1}`, {
          ...raw,
          publishedAt: mockStamp(at),
          createdAt: mockStamp(at),
          pickupAt: (raw.pickupAt as unknown) ?? mockStamp(at + 35 * 60_000),
        });
        return duty;
      }));
      return () => undefined;
    },
    subscribeToMyDispatchOffers: (_id: string, cb: (o: unknown[]) => void, onError?: (e: unknown) => void) => {
      if (mockDispatchError) {
        cb([]);
        onError?.(mockDispatchError);
        return () => undefined;
      }
      const at = Date.now();
      cb(mockDispatchOffers.map((raw, i) => {
        const mapped = real.mapDispatchOffer({
          bookingId: `d${i + 1}`,
          status: 'Offered',
          stage: 1,
          cycle: 1,
          firstStageEndsAt: mockStamp(at + 30_000),
          updatedAt: mockStamp(at),
          offer: {
            ...raw,
            publishedAt: mockStamp(at),
            createdAt: mockStamp(at),
            pickupAt: (raw.pickupAt as unknown) ?? mockStamp(at + 35 * 60_000),
          },
        });
        return mapped;
      }).filter(Boolean));
      return () => undefined;
    },
    subscribeToDriverLedger: none,
    subscribeToDriverNotifications: none,
    subscribeToDriverPenalties: none,
    subscribeToDriverWallet: none,
    subscribeToCategoryNames: none,
    subscribeToPayoutRequests: none,
    subscribeToTripRules: none,
    subscribeToMyOpenTripRequests: none,
  };
});
jest.mock('../src/services/deviceSecurity', () => ({ runDeviceChecks: () => Promise.resolve({ signals: [], integrity: 'passed' }), describeSignals: () => '' }));
jest.mock('../src/services/notificationService', () => ({ registerForPush: () => Promise.resolve('unavailable'), startRinging: () => mockRing() }));
jest.mock('../src/services/partnerRequests', () => ({ DEFAULT_POLICY: {}, subscribeToCancellationPolicy: () => () => undefined, subscribeToDriverCancellations: () => () => undefined }));
jest.mock('../src/services/localDutyService', () => ({
  subscribeToMyShifts: (_id: string, cb: (s: unknown[]) => void) => { cb(mockShifts); return () => undefined; },
  pingDuty: jest.fn(() => Promise.resolve({ ok: true })),
}));
jest.mock('../src/services/riderVisibility', () => ({
  useRiderPings: () => undefined,
  useRiderVisibility: () => ({ state: 'visible', reason: '' }),
}));
jest.mock('../src/services/locationService', () => ({
  getCurrentPosition: jest.fn(() => Promise.resolve({ lat: 10.012, lng: 77.481, accuracy: 10, speed: 0, heading: 0 })),
  getLocationPermission: jest.fn(() => Promise.resolve('granted')),
  watchPosition: () => () => undefined,
}));
jest.mock('../src/hooks/useOwnPosition', () => ({ useOwnPosition: () => ({ lat: 10.012, lng: 77.481 }) }));
jest.mock('../src/navigation/navigationRef', () => ({ navigationRef: { isReady: () => false, addListener: () => () => undefined } }));
const mockShell = { notify: () => undefined };
jest.mock('../src/components/nx/Shell', () => {
  const actual = jest.requireActual('../src/components/nx/Shell');
  return { ...actual, useShell: () => mockShell };
});
jest.mock('../src/components/nx/LiveMap', () => {
  const R = require('react');
  const { Text } = require('react-native');
  return { LiveMap: () => R.createElement(Text, null, 'MAP') };
});
jest.mock('../src/components/nx/Duties', () => ({ DutyDialog: () => null, dutyTags: () => ({ included: '', extras: 'Toll, Parking & State Tax Extra' }) }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));

import { DriverDataProvider, useDriverData } from '../src/context/DriverData';
import { DriveHome } from '../src/components/nx/DriveHome';
import { IncomingRequest } from '../src/components/IncomingRequest';
import type { DriverAccount } from '../src/types/driver';

let liveCount = 0;
function Probe() {
  liveCount = useDriverData().offers.length;
  return null;
}

describe('vendor driver DriveHome and local booking arrival', () => {
  let tree: renderer.ReactTestRenderer | null = null;
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    mockOffers = [];
    mockOpenError = null;
    mockDispatchOffers = [];
    mockDispatchError = null;
    mockLinkedVehicle = { category: 'Sedan', make: 'Maruti Suzuki', model: 'Dzire', seatingCapacity: 4 };
    mockShifts = [DUTY_SHIFT];
    mockVisibility = null;
    mockRing.mockClear();
    liveCount = 0;
  });
  afterEach(() => {
    act(() => tree?.unmount());
    tree = null;
    jest.useRealTimers();
  });

  const mountVendorDriver = async () => {
    const account = {
      driver: {
        id: 'vendor_drv_1',
        name: 'Vendor Driver',
        vendorId: 'ven_1',
        vendorName: 'nesam travels',
        assignedVehicleId: 'veh_1',
        presenceStatus: 'Online',
        docStatus: 'Approved',
        approvalStatus: 'Approved',
        city: 'Theni',
      },
      vehicle: { vehicleType: 'Sedan', vehicleNumber: '' },
    } as unknown as DriverAccount;
    await act(async () => {
      tree = renderer.create(
        <DriverDataProvider account={account}>
          <Probe />
          <DriveHome />
          <IncomingRequest />
        </DriverDataProvider>,
      );
    });
  };

  const screenText = () => JSON.stringify(tree!.toJSON());

  it('keeps the normal empty state when the query succeeds with no matching bookings', async () => {
    await mountVendorDriver();
    expect(liveCount).toBe(0);
    expect(screenText()).toContain('On duty: Local and Rental requests ring here.');
    expect(screenText()).not.toContain('load bookings');
    expect(mockRing).not.toHaveBeenCalled();
  });

  it('shows a matching Open local booking and rings for an on-duty vendor driver', async () => {
    mockOffers = [SERVER_DUTY];
    await mountVendorDriver();
    expect(liveCount).toBe(1);
    expect(screenText()).toContain('New local ride');
    expect(mockRing).toHaveBeenCalledTimes(1);
  });

  it('shows a matching Dispatching priority offer and rings for an on-duty vendor driver', async () => {
    mockDispatchOffers = [SERVER_DUTY];
    await mountVendorDriver();
    expect(liveCount).toBe(1);
    expect(screenText()).toContain('New local ride');
    expect(mockRing).toHaveBeenCalledTimes(1);
  });

  it('continues to filter out mismatched vehicle category, out-of-radius pickup, and bookings past duty end', async () => {
    mockOffers = [
      { ...SERVER_DUTY, vehicleCategory: 'Innova Crysta', vehicleCategoryId: 'crysta', eligibleVehicleClasses: ['sedan'] },
      { ...SERVER_DUTY, pickup: { address: 'Madurai', city: 'Madurai', time: '08:05 AM', lat: 9.92, lng: 78.12 } },
      { ...SERVER_DUTY, pickupAt: mockStamp(NOW + 10 * 60 * MIN) },
    ];
    await mountVendorDriver();
    expect(liveCount).toBe(0);
    expect(mockRing).not.toHaveBeenCalled();
    expect(screenText()).toContain('On duty: Local and Rental requests ring here.');
  });

  it('rings a lower category for a fleet driver, until the office switches it or the kind of duty off', async () => {
    mockOffers = [{ ...SERVER_DUTY, vehicleCategory: 'Hatchback', vehicleCategoryId: 'hatchback', eligibleVehicleClasses: ['sedan'] }];
    await mountVendorDriver();
    expect(liveCount).toBe(1);
    act(() => tree!.unmount());
    mockVisibility = { cab: { fleet: { sedan_hatchback: false } } };
    await mountVendorDriver();
    expect(liveCount).toBe(0);
    act(() => tree!.unmount());
    mockVisibility = { show: { fleet: { local_now: false } } };
    await mountVendorDriver();
    expect(liveCount).toBe(0);
  });

  it('displays a clear error message on DriveHome when marketplace_trips subscription fails', async () => {
    mockOpenError = { code: 'firestore/failed-precondition', message: 'The query requires an index.' };
    await mountVendorDriver();
    const out = screenText();
    expect(out).toContain('load bookings.');
    expect(out).toContain('The query requires an index.');
    expect(out).not.toContain('On duty: Local and Rental requests ring here.');
  });

  it('displays a clear error message on DriveHome when dispatch_offers subscription fails', async () => {
    mockDispatchError = { code: 'firestore/permission-denied', message: 'Missing or insufficient permissions.' };
    await mountVendorDriver();
    const out = screenText();
    expect(out).toContain('load bookings.');
    expect(out).toContain('This action is not allowed for your account.');
    expect(out).not.toContain('On duty: Local and Rental requests ring here.');
  });
});
