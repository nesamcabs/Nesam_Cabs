/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// What is on the driver's screen for an 8:00 AM pickup: the real data layer and the real screens say 7:45 AM.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

const NOW = Date.parse('2026-12-01T06:00:00+05:30');
const PICKUP = Date.parse('2026-12-01T08:00:00+05:30');
let mockBookings: unknown[] = [];
let mockMinutes: number | null = null;

jest.mock('../src/services/driverService', () => {
  const real = jest.requireActual('../src/services/driverService');
  const none = () => () => undefined;
  return {
    ...real,
    setDriverPresence: jest.fn(() => Promise.resolve()),
    subscribeToDriverBookings: (_id: string, cb: (b: unknown[]) => void) => { cb(mockBookings); return () => undefined; },
    subscribeToTripRules: (cb: (r: unknown) => void) => { cb(mockMinutes === null ? null : real.parseTripRules({ bookingRules: { reportingMinutesBefore: mockMinutes } })); return () => undefined; },
    subscribeToOpenMarketplace: none, subscribeToDriverLedger: none, subscribeToDriverNotifications: none, subscribeToDriverPenalties: none, subscribeToDriverWallet: none,
    subscribeToCategoryNames: none, subscribeToPayoutRequests: none, subscribeToMyOpenTripRequests: none,
  };
});
jest.mock('../src/services/deviceSecurity', () => ({ runDeviceChecks: () => Promise.resolve({ signals: [], integrity: 'passed' }), describeSignals: () => '' }));
jest.mock('../src/services/notificationService', () => ({ registerForPush: () => Promise.resolve('unavailable'), startRinging: () => () => undefined }));
jest.mock('../src/services/partnerRequests', () => ({ DEFAULT_POLICY: {}, subscribeToCancellationPolicy: () => () => undefined, subscribeToDriverCancellations: () => () => undefined }));
jest.mock('../src/services/localDutyService', () => ({ subscribeToMyShifts: (_id: string, cb: (s: unknown[]) => void) => { cb([]); return () => undefined; } }));
jest.mock('../src/services/riderVisibility', () => ({ useRiderPings: () => undefined }));
jest.mock('../src/hooks/useOwnPosition', () => ({ useOwnPosition: () => null }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));

import { DriverDataProvider, useDriverData } from '../src/context/DriverData';
import { TripCard } from '../src/components/nx/TripCard';
import { dutyLine } from '../src/components/nx/DriveHome';
import type { DriverAccount } from '../src/types/driver';

const trip = (patch: Record<string, unknown> = {}) => ({
  id: 't1', bookingId: 'NSM1001', status: 'Assigned', subStatus: 'Not Started', verificationSubmitted: false,
  pickupAt: new Date(PICKUP), scheduledDate: '2026-12-01', scheduledTime: '08:00',
  pickup: { address: 'Theni' }, drop: { address: 'Madurai' }, distanceKm: 75, vehicleType: 'Sedan', serviceType: 'One Way', payoutRecorded: false, ...patch,
});

let line = '';
let booked: Date | null = null;
function NextTrip() {
  const { nextTrip } = useDriverData();
  React.useEffect(() => {
    if (!nextTrip) return;
    line = dutyLine(nextTrip);
    booked = nextTrip.pickupAt;
  }, [nextTrip]);
  if (!nextTrip) return null;
  return <TripCard trip={nextTrip} now={NOW} onOpen={() => undefined} />;
}

describe('the driver sees the reporting time', () => {
  let tree: renderer.ReactTestRenderer | null = null;
  beforeEach(() => { jest.useFakeTimers({ now: NOW }); mockMinutes = null; line = ''; booked = null; });
  afterEach(() => { act(() => tree?.unmount()); tree = null; jest.useRealTimers(); });
  const open = async () => {
    const account = { driver: { id: 'owner1', vendorId: undefined, presenceStatus: 'Online' }, vehicle: { vehicleType: 'Sedan' } } as unknown as DriverAccount;
    await act(async () => {
      tree = renderer.create(<DriverDataProvider account={account}><NextTrip /></DriverDataProvider>);
    });
    // Every text on screen, upper-cased with plain spaces (Android and iOS write "7:45 am" differently).
    return JSON.stringify(tree!.toJSON()).replace(/[  ]/g, ' ').toUpperCase();
  };

  it('shows 7:45 AM as the reporting time and 8:00 AM as the pickup time on the trip card; the home line says 7:45 AM', async () => {
    mockBookings = [trip()];
    const screen = await open();
    expect(screen).toContain('REPORT BY 07:45 AM');
    expect(screen).toContain('PICKUP TIME 08:00 AM');
    expect(line.toUpperCase()).toMatch(/^0?7:45\sAM · /);
    expect(booked).toEqual(new Date(PICKUP));
  });

  it('follows the minutes the office saved', async () => {
    mockBookings = [trip()];
    mockMinutes = 30;
    expect(await open()).toContain('REPORT BY 07:30 AM');
  });

  it('keeps the time the duty was accepted with', async () => {
    mockBookings = [trip({ commitment: { atMs: NOW - 3600000, minutes: 15 } })];
    mockMinutes = 45;
    expect(await open()).toContain('REPORT BY 07:45 AM');
  });
});
