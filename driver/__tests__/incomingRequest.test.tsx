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
const mockGoTab = jest.fn();
const mockOpenOnDrive = jest.fn();
const mockNotify = jest.fn();

jest.mock('../src/context/DriverData', () => ({
  useDriverData: () => ({ account: { driver: { id: 'd1', vendorId: mockVendor, presenceStatus: mockOnline ? 'Online' : 'Offline' }, vehicle: { vehicleType: 'Sedan', vehicleNumber: 'TN33AB1234' } }, offers: mockOffers }),
}));
jest.mock('../src/components/nx/Shell', () => ({ useShell: () => ({ notify: mockNotify }) }));
jest.mock('../src/components/nx/Duties', () => ({ DutyDialog: () => null, dutyTags: () => ({ included: '', extras: 'Toll, Parking & State Tax Extra' }) }));
jest.mock('../src/hooks/useOwnPosition', () => ({ useOwnPosition: () => mockHere }));
jest.mock('../src/navigation/navigationRef', () => ({ navigationRef: { isReady: () => true, navigate: (...a: unknown[]) => mockNavigate(...a) } }));
jest.mock('../src/navigation/navItems', () => ({ goTab: (...a: unknown[]) => mockGoTab(...a) }));
jest.mock('../src/services/driveTrip', () => ({ openOnDrive: (...a: unknown[]) => mockOpenOnDrive(...a) }));
jest.mock('../src/services/driverService', () => ({ acceptMarketplaceTrip: (...a: unknown[]) => mockAccept(...a), DriverActionError: class extends Error {} }));
jest.mock('../src/services/drivePrefs', () => ({ useDrivePrefs: () => ({ off: [], places: [] }), goToPlace: () => null }));
jest.mock('../src/services/notificationService', () => ({ startRinging: () => mockRing() }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));

import { IncomingRequest } from '../src/components/IncomingRequest';
import { isTripInHand, isWantedNow, ringsNow } from '../src/utils/dispatch';
import { setPartnerRules } from '../src/utils/partnerRules';

describe('which duty rings, and when', () => {
  it('rings only local and rental duties whose pickup is near', () => {
    expect(isWantedNow(offer(), NOW)).toBe(true);
    expect(isWantedNow(offer({ tripType: 'Local Rental', service: 'Rental' }), NOW)).toBe(true);
    expect(isWantedNow(offer({ pickupMs: 0 }), NOW)).toBe(true);
    // Booked well ahead: it waits on the Bookings page until 15 minutes before pickup.
    expect(isWantedNow(offer({ publishedMs: NOW - 60 * MIN, pickupMs: NOW + 16 * MIN }), NOW)).toBe(false);
    // A "Ride now" (booked about 35 minutes ahead by the customer app) is wanted at once.
    expect(isWantedNow(offer({ publishedMs: NOW, pickupMs: NOW + 35 * MIN }), NOW)).toBe(true);
    expect(isWantedNow(offer({ publishedMs: NOW, pickupMs: NOW + 45 * MIN }), NOW)).toBe(false);
    expect(isWantedNow(offer({ tripType: 'Airport Taxi', service: 'Airport' }), NOW)).toBe(false);
    expect(isWantedNow(offer({ service: 'Outstation' }), NOW)).toBe(false);
    expect(isWantedNow(offer({ tripType: 'Round Trip', service: 'Outstation' }), NOW)).toBe(false);
  });

  it('keeps a scheduled Rental on Bookings, and trusts the server on whether a booking was a Ride now', () => {
    const rental = { tripType: 'Local Rental', service: 'Rental' };
    expect(isWantedNow(offer({ ...rental, publishedMs: NOW - 60 * MIN, pickupMs: NOW + 10 * MIN }), NOW)).toBe(false);
    expect(isWantedNow(offer({ publishedMs: NOW - 60 * MIN, pickupMs: NOW + 10 * MIN }), NOW)).toBe(true);
    // A booking made for later but released late (published close to its pickup) is still a scheduled one.
    expect(isWantedNow(offer({ ...rental, rideNow: false, publishedMs: NOW, pickupMs: NOW + 30 * MIN }), NOW)).toBe(false);
    expect(isWantedNow(offer({ ...rental, rideNow: true, publishedMs: NOW - 60 * MIN, pickupMs: NOW + 30 * MIN }), NOW)).toBe(true);
  });

  it('gives the nearby drivers the first two minutes, then everyone', () => {
    const o = offer();
    expect(ringsNow(o, { now: NOW, here: HERE })).toBe(true);
    expect(ringsNow(o, { now: NOW, here: FAR })).toBe(false);
    expect(ringsNow(o, { now: NOW, here: null })).toBe(false);
    expect(ringsNow(o, { now: NOW, here: FAR, headingThere: true })).toBe(true);
    expect(ringsNow(o, { now: NOW + 2 * MIN, here: FAR })).toBe(true);
  });

  it('rings as far and as soon as the office says (Rules & Limits: ringNearKm, ringOthersAfterSeconds)', () => {
    const o = offer();
    const tenKmAway = { lat: HERE.lat + 0.09, lng: HERE.lng };
    expect(ringsNow(o, { now: NOW, here: tenKmAway })).toBe(false);
    setPartnerRules({ partnerRules: { ringNearKm: 12.5 } });
    expect(ringsNow(o, { now: NOW, here: tenKmAway })).toBe(true);
    expect(ringsNow(o, { now: NOW, here: FAR })).toBe(false);
    setPartnerRules({ partnerRules: { ringOthersAfterSeconds: 30 } });
    expect(ringsNow(o, { now: NOW + 29_000, here: FAR })).toBe(false);
    expect(ringsNow(o, { now: NOW + 30_000, here: FAR })).toBe(true);
    setPartnerRules({ partnerRules: { ringOthersAfterSeconds: 600 } });
    expect(ringsNow(o, { now: NOW + 9 * MIN, here: FAR })).toBe(false);
    expect(ringsNow(o, { now: NOW + 10 * MIN, here: FAR })).toBe(true);
    setPartnerRules(undefined);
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
    expect(isScheduledOffer(offer({ publishedMs: NOW - 60 * MIN, pickupMs: NOW + 40 * MIN }), NOW)).toBe(true);
    expect(isScheduledOffer(offer({ publishedMs: NOW - 60 * MIN, pickupMs: NOW + 15 * MIN }), NOW)).toBe(false);
    expect(isScheduledOffer(offer({ publishedMs: NOW, pickupMs: NOW + 35 * MIN }), NOW)).toBe(false);
    expect(isScheduledOffer(offer({ service: 'Outstation', pickupMs: NOW + 5 * MIN }), NOW)).toBe(true);
    // Airport, Multicity, Round Trip and a non-local One Way are Bookings duties even when wanted right now.
    for (const other of [{ tripType: 'Airport Taxi', service: 'Airport' }, { tripType: 'Multicity', service: 'Outstation' }, { tripType: 'Round Trip', service: 'Outstation' }, { tripType: 'One Way', service: 'Outstation' }]) {
      expect(isScheduledOffer(offer({ ...other, publishedMs: NOW, pickupMs: NOW + 20 * MIN }), NOW)).toBe(true);
    }
    // A scheduled Rental stays on Bookings right up to its pickup; an immediate one does not.
    expect(isScheduledOffer(offer({ tripType: 'Local Rental', service: 'Rental', publishedMs: NOW - 60 * MIN, pickupMs: NOW + 5 * MIN }), NOW)).toBe(true);
    expect(isScheduledOffer(offer({ tripType: 'Local Rental', service: 'Rental', publishedMs: NOW, pickupMs: NOW + 35 * MIN }), NOW)).toBe(false);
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
    // It stays on Drive, running the booking by its document id (not the NT code), with no other page in between.
    expect(mockOpenOnDrive).toHaveBeenCalledWith('b1');
    expect(mockGoTab).toHaveBeenCalledWith('Local');
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockStop).toHaveBeenCalled();
    expect(text()).not.toContain('New local ride');
  });

  it('says the ride’s minutes and km beside the route, estimating from the km when no minutes came', () => {
    mockOffers = [offer({ durationMin: 14 })];
    show();
    expect(text()).toContain('Ride to drop 14 min, 6 km');
    expect(text()).not.toContain('≈');
    act(() => tree!.unmount());
    mockOffers = [offer()];
    show();
    expect(text()).toContain('Ride to drop about 15 min, 6 km');
    expect(text()).toContain('≈15');
  });

  it('says which duties ring, so their notices do not pop up over the request', () => {
    const said = jest.fn();
    // One rings now; one is wanted but still with the nearby drivers; the round trip never rings.
    mockOffers = [offer(), offer({ id: 'b2', pickup: { address: 'Salem', ...FAR }, drop: { address: 'Salem Junction', lat: 11.67, lng: 78.11 } }), offer({ id: 'b3', tripType: 'Round Trip', service: 'Outstation' })];
    act(() => {
      tree = renderer.create(<IncomingRequest onRequests={said} />);
    });
    expect(said).toHaveBeenLastCalledWith({ open: true, duties: ['b1', 'b2'] });
    act(() => {
      press('Decline');
    });
    expect(said).toHaveBeenLastCalledWith({ open: false, duties: ['b2'] });
    mockOnline = false;
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(said).toHaveBeenLastCalledWith({ open: false, duties: [] });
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

  it('expires after 30 seconds without an answer', () => {
    show();
    act(() => {
      jest.advanceTimersByTime(29_000);
    });
    expect(text()).toContain('New local ride');
    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(mockStop).toHaveBeenCalled();
    expect(text()).not.toContain('New local ride');
    expect(mockNotify).toHaveBeenCalledWith('ok', 'Request expired. You are still online.');
  });

  it('keeps a request up for as long as the office says (Rules & Limits: requestScreenSeconds)', () => {
    setPartnerRules({ partnerRules: { requestScreenSeconds: 60 } });
    show();
    act(() => {
      jest.advanceTimersByTime(59_000);
    });
    expect(text()).toContain('New local ride');
    act(() => {
      jest.advanceTimersByTime(1_000);
    });
    expect(text()).not.toContain('New local ride');
    expect(mockNotify).toHaveBeenCalledWith('ok', 'Request expired. You are still online.');
    setPartnerRules(undefined);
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

  it('rings a vendor driver only for a Drivers-only duty, which they accept directly', async () => {
    mockVendor = 'v1';
    mockOffers = [offer({ audience: 'drivers', vehicleCategory: 'SUV' })];
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<IncomingRequest />);
    });
    expect(mockRing).toHaveBeenCalled();
    const accept = tree.root.findAll((n) => typeof n.props.onPress === 'function' && /^Accept/.test(String(n.props.accessibilityLabel ?? '')))[0];
    await act(async () => {
      accept.props.onPress();
    });
    expect(mockAccept).toHaveBeenCalled();
    await act(async () => tree.unmount());
    mockVendor = '';
  });

  it('rings for a vendor driver on a duty they may accept', () => {
    mockVendor = 'v1';
    show();
    expect(mockRing).toHaveBeenCalledTimes(1);
  });

  it('stays quiet while offline, for a vendor driver on a Vendors-only duty and for a duty booked ahead', () => {
    for (const set of [() => { mockOnline = false; }, () => { mockVendor = 'v1'; mockOffers = [offer({ audience: 'vendors' as never })]; }, () => { mockOffers = [offer({ pickupMs: NOW + 60 * MIN })]; }]) {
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
    // The published distance is the billed one (a minimum can make 8 km read 130): the server's mark, else the two ends, decide.
    expect(isWantedNow(offer({ service: 'Pickup & Drop', distanceKm: 130, localDuty: true }), NOW)).toBe(true);
    expect(isWantedNow(offer({ service: 'Pickup & Drop', distanceKm: 130 }), NOW)).toBe(true);
    expect(isWantedNow(offer({ service: 'One Way Taxi', drop: { address: 'Salem', ...FAR } }), NOW)).toBe(false);
    expect(isWantedNow(offer({ service: 'Outstation Cab' }), NOW)).toBe(false);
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
