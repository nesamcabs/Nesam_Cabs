/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// A customer's "Ride now" local booking, from the duty record exactly as the server writes it (functions/test/
// localRelease.test.js) to the ringing request: the real mapOffer, the real DriverData and the real IncomingRequest.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

const NOW = Date.parse('2026-11-29T09:15:00+05:30');
const MIN = 60_000;

/** The server's record of a released local booking. Note `distanceKm`: the billed kilometres, not the road. */
const SERVER_DUTY = {
  bookingId: 'NTT-2026-000001',
  pickup: { address: 'Old Bus Stand', city: 'Old Bus Stand', time: '09:50 AM', lat: 10.01, lng: 77.48 },
  drop: { address: 'Periyakulam Road', city: 'Periyakulam Road', lat: 10.04, lng: 77.5 },
  travelDate: '29 Nov 2026', service: 'Pickup & Drop', tripType: 'One Way', localDuty: true, vehicleCategory: 'Sedan', vehicleCategoryId: 'sedan',
  eligibleVehicleClasses: ['sedan'], distanceKm: 130, offeredPayout: 2055, mode: 'accept_offer', status: 'Open',
};

let mockDuty: Record<string, unknown> = SERVER_DUTY;
let mockPresence = 'Online';
let mockBookings: unknown[] = [];
/** The driver's running Local Duty: both order types, a sedan, the pickup inside its area. */
const DUTY_SHIFT = { id: 's1', status: 'Active', paused: false, endRequested: false, services: ['pickup_drop', 'rental'], vehicleClass: 'sedan', centre: { lat: 10.01, lng: 77.48 }, radiusKm: 10, endsAt: new Date(NOW + 10 * 60 * MIN) };
let mockShifts: unknown[] = [DUTY_SHIFT];
const mockRing = jest.fn(() => () => undefined);
const mockStamp = (ms: number) => ({ toDate: () => new Date(ms), toMillis: () => ms });

jest.mock('../src/services/driverService', () => {
  const real = jest.requireActual('../src/services/driverService');
  const none = () => () => undefined;
  return {
    ...real,
    setDriverPresence: jest.fn(() => Promise.resolve()),
    acceptMarketplaceTrip: jest.fn(() => Promise.resolve()),
    subscribeToDriverBookings: (_id: string, cb: (b: unknown[]) => void) => { cb(mockBookings); return () => undefined; },
    // What the listener does with each record the security rules let an owner-driver read.
    subscribeToOpenMarketplace: (cb: (o: unknown[]) => void) => {
      const at = Date.now();
      const { createdMs: _createdMs, ...duty } = real.mapOffer('b1', { ...mockDuty, publishedAt: mockStamp(at), createdAt: mockStamp(at), pickupAt: mockStamp(at + 35 * 60_000) });
      cb([duty]);
      return () => undefined;
    },
    subscribeToDriverLedger: none, subscribeToDriverNotifications: none, subscribeToDriverPenalties: none, subscribeToDriverWallet: none,
    subscribeToCategoryNames: none, subscribeToPayoutRequests: none, subscribeToTripRules: none, subscribeToMyOpenTripRequests: none,
  };
});
jest.mock('../src/services/deviceSecurity', () => ({ runDeviceChecks: () => Promise.resolve({ signals: [], integrity: 'passed' }), describeSignals: () => '' }));
jest.mock('../src/services/notificationService', () => ({ registerForPush: () => Promise.resolve('unavailable'), startRinging: () => mockRing() }));
jest.mock('../src/services/partnerRequests', () => ({ DEFAULT_POLICY: {}, subscribeToCancellationPolicy: () => () => undefined, subscribeToDriverCancellations: () => () => undefined }));
jest.mock('../src/services/localDutyService', () => ({ subscribeToMyShifts: (_id: string, cb: (s: unknown[]) => void) => { cb(mockShifts); return () => undefined; } }));
jest.mock('../src/services/riderVisibility', () => ({ useRiderPings: () => undefined }));
jest.mock('../src/hooks/useOwnPosition', () => ({ useOwnPosition: () => ({ lat: 10.012, lng: 77.481 }) }));
jest.mock('../src/navigation/navigationRef', () => ({ navigationRef: { isReady: () => false } }));
// As ShellProvider's: one notify for the life of the app.
const mockShell = { notify: () => undefined };
jest.mock('../src/components/nx/Shell', () => ({ useShell: () => mockShell }));
jest.mock('../src/components/nx/Duties', () => ({ DutyDialog: () => null, dutyTags: () => ({ included: '', extras: 'Toll, Parking & State Tax Extra' }) }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));

import { DriverDataProvider, useDriverData } from '../src/context/DriverData';
import { IncomingRequest } from '../src/components/IncomingRequest';
import type { DriverAccount } from '../src/types/driver';

let lists = { live: 0, bookings: 0 };
function Counts() {
  const d = useDriverData();
  const live = d.offers.length;
  const later = d.myBookingsOffers.length;
  React.useEffect(() => {
    lists = { live, bookings: later };
  });
  return null;
}

describe('a "Ride now" local booking reaches an on-duty owner driver', () => {
  let tree: renderer.ReactTestRenderer | null = null;
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    mockDuty = SERVER_DUTY;
    mockPresence = 'Online';
    mockBookings = [];
    mockShifts = [DUTY_SHIFT];
    mockRing.mockClear();
  });
  afterEach(() => {
    act(() => tree?.unmount());
    tree = null;
    jest.useRealTimers();
  });
  const open = async () => {
    const account = { driver: { id: 'owner1', vendorId: undefined, presenceStatus: mockPresence }, vehicle: { vehicleType: 'Sedan', vehicleNumber: 'TN60AB1234' } } as unknown as DriverAccount;
    await act(async () => {
      tree = renderer.create(
        <DriverDataProvider account={account}>
          <Counts />
          <IncomingRequest />
        </DriverDataProvider>,
      );
    });
  };
  const screen = () => JSON.stringify(tree!.toJSON());

  it('rings at once with the request on screen', async () => {
    await open();
    expect(lists).toEqual({ live: 1, bookings: 0 });
    expect(screen()).toContain('New local ride');
    expect(screen()).toContain('2,055');
    expect(mockRing).toHaveBeenCalledTimes(1);
  });

  it('rings again 15 minutes before pickup when the first ring was missed', async () => {
    await open();
    await act(async () => { jest.advanceTimersByTime(30_000); });
    expect(screen()).not.toContain('New local ride');
    // Pickup was booked 35 minutes ahead.
    await act(async () => { jest.advanceTimersByTime(20 * MIN); });
    expect(screen()).toContain('New local ride');
    expect(mockRing).toHaveBeenCalledTimes(2);
  });

  it('still rings when the driver has a booking for tomorrow, which shows them as "On Trip"', async () => {
    mockPresence = 'On Trip';
    mockBookings = [{ id: 't9', status: 'Assigned', subStatus: 'Not Started', pickupAt: new Date(NOW + 24 * 60 * MIN) }];
    await open();
    expect(screen()).toContain('New local ride');
  });

  it.each<[string, unknown[]]>([
    ['no Local Duty', []],
    ['a duty only planned', [{ ...DUTY_SHIFT, status: 'Scheduled' }]],
    ['a break', [{ ...DUTY_SHIFT, paused: true }]],
    ['a duty that is ending', [{ ...DUTY_SHIFT, endRequested: true }]],
    ['a duty whose time is over', [{ ...DUTY_SHIFT, endsAt: new Date(NOW - MIN) }]],
    ['a Rental-only duty', [{ ...DUTY_SHIFT, services: ['rental'] }]],
    ['another vehicle category', [{ ...DUTY_SHIFT, vehicleClass: 'suv' }]],
    ['a duty area elsewhere', [{ ...DUTY_SHIFT, centre: { lat: 11.34, lng: 77.72 } }]],
  ])('does not ring or list the order with %s', async (_what, shifts) => {
    mockShifts = shifts;
    await open();
    expect(lists).toEqual({ live: 0, bookings: 0 });
    expect(screen()).not.toContain('New local ride');
    expect(mockRing).not.toHaveBeenCalled();
  });

  it('stays silent while the driver is off duty or on a trip', async () => {
    mockPresence = 'Offline';
    await open();
    expect(mockRing).not.toHaveBeenCalled();
    act(() => tree!.unmount());
    mockPresence = 'On Trip';
    mockBookings = [{ id: 't9', status: 'Ongoing', subStatus: 'Trip Started', pickupAt: new Date(NOW) }];
    await open();
    expect(mockRing).not.toHaveBeenCalled();
  });
});
