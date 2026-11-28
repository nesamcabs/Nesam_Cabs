/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// Which duty rings and when (utils/dispatch), what waits on the Bookings page, and the full-screen request itself.
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import type { MarketplaceOffer } from '../src/types/driver';

const MIN = 60_000;
const NOW = Date.parse('2026-11-29T10:00:00+05:30');
const HERE = { lat: 11.341, lng: 77.717 };
const FAR = { lat: 11.65, lng: 78.16 };

const offer = (over: Partial<MarketplaceOffer> = {}): MarketplaceOffer => ({
  id: 'b1', bookingId: 'NT-1', pickup: { address: 'Erode Bus Stand', ...HERE }, drop: { address: 'Perundurai Road', lat: 11.33, lng: 77.69 },
  pickupTime: '', travelDate: '', pickupMs: NOW + 5 * MIN, vehicleCategory: 'Sedan', distanceKm: 6, offeredPayout: 210, mode: 'accept_offer',
  eligibleClasses: [], publishedMs: NOW, service: 'Local', tripType: 'One Way', ...over,
} as MarketplaceOffer);

let mockOffers: MarketplaceOffer[] = [];
let mockOnline = true;
let mockVendor = '';
let mockHere: { lat: number; lng: number } | null = HERE;
const mockStop = jest.fn();
const mockRing = jest.fn(() => mockStop);
const mockAccept = jest.fn((..._args: unknown[]) => Promise.resolve());
const mockNavigate = jest.fn();
const mockNotify = jest.fn();

jest.mock('../src/context/DriverData', () => ({
  useDriverData: () => ({ account: { driver: { id: 'd1', vendorId: mockVendor, presenceStatus: mockOnline ? 'Online' : 'Offline' }, vehicle: { vehicleType: 'Sedan', vehicleNumber: 'TN33AB1234' } }, offers: mockOffers }),
}));
jest.mock('../src/components/nx/Shell', () => ({ useShell: () => ({ notify: mockNotify }) }));
jest.mock('../src/components/nx/Duties', () => ({ DutyDialog: () => null }));
jest.mock('../src/hooks/useOwnPosition', () => ({ useOwnPosition: () => mockHere }));
jest.mock('../src/navigation/navigationRef', () => ({ navigationRef: { isReady: () => true, navigate: (...a: unknown[]) => mockNavigate(...a) } }));
jest.mock('../src/services/driverService', () => ({ acceptMarketplaceTrip: (...a: unknown[]) => mockAccept(...a), DriverActionError: class extends Error {} }));
jest.mock('../src/services/drivePrefs', () => ({ useDrivePrefs: () => ({ off: [], places: [] }), goToPlace: () => null }));
jest.mock('../src/services/notificationService', () => ({ startRinging: () => mockRing() }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));

import { IncomingRequest } from '../src/components/IncomingRequest';
import { isTripInHand, isWantedNow, ringsNow } from '../src/utils/dispatch';

describe('which duty rings, and when', () => {
  it('rings only local and rental duties whose pickup is near', () => {
    expect(isWantedNow(offer(), NOW)).toBe(true);
    expect(isWantedNow(offer({ tripType: 'Local Rental', service: 'Rental' }), NOW)).toBe(true);
    expect(isWantedNow(offer({ pickupMs: 0 }), NOW)).toBe(true);
    // Booked more than 15 minutes ahead: it waits on the Bookings page.
    expect(isWantedNow(offer({ pickupMs: NOW + 16 * MIN }), NOW)).toBe(false);
    expect(isWantedNow(offer({ tripType: 'Airport Taxi', service: 'Airport' }), NOW)).toBe(false);
    expect(isWantedNow(offer({ service: 'Outstation' }), NOW)).toBe(false);
    expect(isWantedNow(offer({ tripType: 'Round Trip', service: 'Outstation' }), NOW)).toBe(false);
  });

  it('gives the nearby drivers the first two minutes, then everyone', () => {
    const o = offer();
    expect(ringsNow(o, { now: NOW, here: HERE })).toBe(true);
    expect(ringsNow(o, { now: NOW, here: FAR })).toBe(false);
    expect(ringsNow(o, { now: NOW, here: null })).toBe(false);
    expect(ringsNow(o, { now: NOW, here: FAR, headingThere: true })).toBe(true);
    expect(ringsNow(o, { now: NOW + 2 * MIN, here: FAR })).toBe(true);
  });

  it('counts a booked-ahead duty from 15 minutes before its pickup, not from when it was published', () => {
    const o = offer({ publishedMs: NOW - 60 * MIN, pickupMs: NOW + 30 * MIN });
    expect(ringsNow(o, { now: NOW + 10 * MIN, here: HERE })).toBe(false);
    expect(ringsNow(o, { now: NOW + 15 * MIN, here: HERE })).toBe(true);
    expect(ringsNow(o, { now: NOW + 15 * MIN, here: FAR })).toBe(false);
    expect(ringsNow(o, { now: NOW + 17 * MIN, here: FAR })).toBe(true);
  });

  it('lists booked-ahead local duties on the Bookings page until their last 15 minutes', () => {
    const { isScheduledOffer } = jest.requireActual('../src/services/driverService') as typeof import('../src/services/driverService');
    expect(isScheduledOffer(offer({ pickupMs: NOW + 40 * MIN }), NOW)).toBe(true);
    expect(isScheduledOffer(offer({ pickupMs: NOW + 15 * MIN }), NOW)).toBe(false);
    expect(isScheduledOffer(offer({ service: 'Outstation', pickupMs: NOW + 5 * MIN }), NOW)).toBe(true);
    expect(isScheduledOffer(offer({ tripType: 'Airport Taxi', service: 'Airport', pickupMs: NOW + 60 * MIN }), NOW)).toBe(false);
  });
});

describe('the incoming request on screen', () => {
  let tree: renderer.ReactTestRenderer | null = null;
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    mockOffers = [offer()];
    mockOnline = true;
    mockVendor = '';
    mockHere = HERE;
    jest.clearAllMocks();
  });
  afterEach(() => {
    act(() => tree?.unmount());
    tree = null;
    jest.useRealTimers();
  });
  const show = () => {
    act(() => {
      tree = renderer.create(<IncomingRequest />);
    });
  };
  const text = () => JSON.stringify(tree!.toJSON());
  const press = (label: string) => tree!.root.findAll((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0]!.props.onPress();

  it('rings with the payout and accepts the duty', async () => {
    show();
    expect(text()).toContain('New local ride');
    expect(text()).toContain('210');
    expect(mockRing).toHaveBeenCalledTimes(1);
    await act(async () => {
      press('Accept ride');
    });
    expect(mockAccept).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('TripFlow', { bookingId: 'NT-1' });
    expect(mockStop).toHaveBeenCalled();
    expect(text()).not.toContain('New local ride');
  });

  it('stops ringing on Decline and does not bring the same duty back', () => {
    show();
    act(() => {
      press('Decline');
    });
    expect(mockStop).toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(5 * MIN);
    });
    expect(text()).not.toContain('New local ride');
    expect(mockRing).toHaveBeenCalledTimes(1);
  });

  it('expires after 15 seconds without an answer', () => {
    show();
    act(() => {
      jest.advanceTimersByTime(15_000);
    });
    expect(mockStop).toHaveBeenCalled();
    expect(text()).not.toContain('New local ride');
    expect(mockNotify).toHaveBeenCalledWith('ok', 'Request expired. You are still online.');
  });

  it('waits two minutes before ringing a driver who is far from the pickup', () => {
    mockHere = FAR;
    show();
    expect(mockRing).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(2 * MIN);
    });
    expect(mockRing).toHaveBeenCalledTimes(1);
    expect(text()).toContain('New local ride');
  });

  it('stays quiet while offline, for a fleet driver and for a duty booked ahead', () => {
    for (const set of [() => { mockOnline = false; }, () => { mockVendor = 'v1'; }, () => { mockOffers = [offer({ pickupMs: NOW + 60 * MIN })]; }]) {
      mockOnline = true;
      mockVendor = '';
      mockOffers = [offer()];
      set();
      show();
      expect(mockRing).not.toHaveBeenCalled();
      act(() => tree!.unmount());
    }
  });
});

describe('the admin’s own service names and later bookings', () => {
  it('rings a Pickup & Drop whatever the admin called the service', () => {
    for (const service of ['Pickup & Drop', 'One Way Taxi', 'Local']) expect(isWantedNow(offer({ service }), NOW)).toBe(true);
    expect(isWantedNow(offer({ service: 'Pickup & Drop', distanceKm: 140 }), NOW)).toBe(false);
  });

  it('pauses requests only for a trip in hand, not for a booking later on', () => {
    const trip = (minutes: number, over = {}) => ({ status: 'Assigned' as const, subStatus: 'Not Started' as const, pickupAt: new Date(NOW + minutes * MIN), ...over });
    expect(isTripInHand(trip(24 * 60), NOW)).toBe(false);
    expect(isTripInHand(trip(90), NOW)).toBe(false);
    expect(isTripInHand(trip(45), NOW)).toBe(true);
    expect(isTripInHand(trip(-20), NOW)).toBe(true);
    // Left behind long after its pickup and never started.
    expect(isTripInHand(trip(-24 * 60), NOW)).toBe(false);
    expect(isTripInHand(trip(24 * 60, { status: 'Ongoing' }), NOW)).toBe(true);
    expect(isTripInHand(trip(0, { status: 'Completed' }), NOW)).toBe(false);
  });
});
