/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock() calls must precede the imports they replace, and mocks need require() */
// Render smoke tests for the NESAM Driver screens. There is no device in CI, so these mount every screen with sample data
// (a missing field or a bad import throws here instead of on a driver's phone) and exercise the logic the redesign added:
// the slide-to-confirm control and the trip stages.
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import type { DriverAccount, TripDetails } from '../src/types/driver';
import { Image, StyleSheet } from 'react-native';

const HOUR = 3600000;
const at = (h: number) => new Date(Date.now() + h * HOUR);

const baseTrip: TripDetails = {
  id: 't1', bookingId: 'NT-1001', customerName: 'Sample Customer', customerPhone: '', customerPhoneMasked: '98•••••210',
  pickup: { address: 'Koyambedu Bus Terminus, Chennai, Tamil Nadu' }, drop: { address: 'Madurai Periyar Bus Stand, Madurai' },
  distanceKm: 462, vehicleType: 'Sedan', serviceType: 'One way', fareAmount: 6200, driverEarnings: 4900, payoutRecorded: true, payoutFinalized: false,
  fleetTrip: false, tollCharges: 0, status: 'Assigned', stage: 'Assigned', subStatus: 'Not Started', verificationSubmitted: false, boardingVerified: false,
  balanceDue: 5200, totalPaid: 1000, fareLines: [{ key: 'base', label: 'Base fare', amount: 5400, treatment: 'included' }, { key: 'toll', label: 'Toll', amount: null, treatment: 'extra' }],
  pickupAt: at(20), scheduledDate: '', scheduledTime: '', paymentMode: 'Cash', notes: '', tolls: [],
};
const trip = (over: Partial<TripDetails>): TripDetails => ({ ...baseTrip, ...over });

const account = {
  driver: { id: 'drv12345', name: 'Sample Driver', phone: '9876500000', email: 'd@example.com', photoUrl: '', dob: '1988-04-12', gender: 'Male', address: '12 Street', city: 'Chennai', pincode: '600001', emergencyContactName: 'Contact', emergencyContact: '9876500001', rating: 4.8, joiningDate: 'Jan 2026', presenceStatus: 'Online', docStatus: 'Approved', approvalStatus: 'Approved' },
  identity: { aadhaarNumber: '123412341234', aadhaarFrontUrl: 'x', aadhaarBackUrl: '', panNumber: 'ABCDE1234F', panPhotoUrl: 'x' },
  license: { number: 'TN002026', expiryDate: '2031-04-12', frontPhotoUrl: 'x', backPhotoUrl: 'x' },
  vehicle: { vehicleNumber: 'TN00AB0000', vehicleType: 'Sedan', make: 'Hyundai', model: 'Aura', year: '2023', color: 'White', capacity: 4, fuelType: 'Petrol', rcDocUrl: 'x', insuranceExpiry: '2027-01-01', insuranceDocUrl: 'x', fitnessExpiry: '2030-01-01', fitnessDocUrl: 'x', permitExpiry: '2030-01-01', statePermitDocUrl: 'x', frontPhotoUrl: 'x', rearPhotoUrl: 'x', sidePhotoUrl: '', interiorPhotoUrl: 'x' },
  bank: { accountHolder: 'Sample Driver', accountNumber: '123456789012', ifsc: 'HDFC0000001', bankName: 'Bank', upiId: 'a@upi' },
} as unknown as DriverAccount;

let mockBookings: TripDetails[] = [];
let mockActiveTrip: TripDetails | null = null;
let mockRules: { startWindowMs: number; pickupRadiusKm: number } | null = null;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn(), canGoBack: () => true }),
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
jest.mock('../src/services/deviceSecurity', () => ({ refreshDeviceIntegrity: jest.fn(), runDeviceChecks: jest.fn(), describeSignals: () => '' }));
jest.mock('../src/services/locationService', () => ({ getCurrentPosition: jest.fn(), LocationError: class LocationError extends Error {} }));
jest.mock('firebase/storage', () => ({ ref: jest.fn(), uploadBytes: jest.fn(), getDownloadURL: jest.fn() }));
jest.mock('../src/services/verificationService', () => ({
  SLOTS: [
    { slot: 'selfie', label: 'Driver Selfie', hint: 'Face the camera.' },
    { slot: 'front', label: 'Vehicle Front', hint: 'Front and number plate.' },
  ],
}));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0' } } }));
jest.mock('../src/hooks/usePresence', () => ({ usePresence: () => ({ status: 'Online', online: true, busy: false, locked: false, change: jest.fn(), toggle: jest.fn() }) }));
jest.mock('../src/navigation/MainNavigator', () => ({ useSignOut: () => jest.fn() }));
jest.mock('../src/components/forms', () => ({ PhotoField: () => null, displayDate: (d: string) => d }));
let mockAutoOrBike = false;
jest.mock('../src/context/DriverData', () => ({
  useDriverData: () => {
    const byPickup = (a: TripDetails, b: TripDetails) => (a.pickupAt?.getTime() ?? Infinity) - (b.pickupAt?.getTime() ?? Infinity);
    const upcomingTrips = mockBookings.filter((b) => b.status === 'Assigned' || b.status === 'Ongoing').sort(byPickup);
    return {
      account,
      bookings: mockBookings,
      bookingsLoaded: true,
      bookingsError: '',
      shifts: [],
      shiftsLoaded: true,
      refreshShifts: () => undefined,
      dutyTypesOff: [],
      autoOrBike: mockAutoOrBike,
      activeTrip: mockActiveTrip,
      upcomingTrips,
      nextTrip: upcomingTrips[0] ?? null,
      completedTrips: mockBookings.filter((b) => b.status === 'Completed'),
      cancelledTrips: mockBookings.filter((b) => b.status === 'Cancelled'),
      offers: [
        { id: 'o2', bookingId: 'NT-1102', pickup: { address: 'Salem, Tamil Nadu' }, drop: { address: 'Coimbatore' }, pickupTime: '07:00 AM', travelDate: '21 Oct 2026', pickupMs: 0, vehicleCategory: 'Sedan', distanceKm: 165, offeredPayout: 2100, mode: 'bid_review', eligibleClasses: [], publishedMs: 0, service: 'Local', tripType: 'One Way' },
        { id: 'o1', bookingId: 'NT-1101', pickup: { address: 'Theni, Tamil Nadu' }, drop: { address: 'Chennai Airport, Chennai' }, pickupTime: '06:00 AM', travelDate: '20 Oct 2026', pickupMs: 0, vehicleCategory: 'Sedan', distanceKm: 540, offeredPayout: 5600, mode: 'accept_offer', eligibleClasses: [], publishedMs: 0, service: 'Local', tripType: 'One Way' },
      ],
      offersError: '',
      myBookingsOffers: [],
      pendingTripRequestBookingIds: new Set<string>(),
      payouts: [{ id: 'p1', amount: 2000, requestedAt: '17 Oct 2026', method: 'UPI', details: 'a@upi', status: 'Pending', utr: '', processedAt: '' }],
      notifications: [{ id: 'n1', title: 'New duty', message: 'Theni → Chennai', time: '2 min ago', read: false, createdAtMs: Date.now(), category: 'bookings', severity: 'info', sound: 'general', bookingId: '', bookingCode: 'NT-1', ctaLabel: '', ctaPage: '', popup: false },
        { id: 'n2', title: 'Trip reassigned', message: 'Booking NT-2', time: '2 min ago', read: false, createdAtMs: Date.now(), category: 'trips', severity: 'info', sound: 'general', bookingId: '', bookingCode: 'NT-2', ctaLabel: '', ctaPage: '', popup: false },
        { id: 'n3', title: 'Payout sent', message: '₹2,000 to your bank', time: '2 min ago', read: false, createdAtMs: Date.now(), category: 'payments', severity: 'info', sound: 'general', bookingId: '', bookingCode: '', ctaLabel: '', ctaPage: '', popup: false }],
      penalties: [],
      deviceWarning: '',
      unreadCount: 1,
      earnings: { todayEarnings: 4900, thisWeekEarnings: 8150, thisMonthEarnings: 8150, lifetimeEarnings: 31000, totalTripsCompleted: 12, tollReimbursements: 420 },
      wallet: { available: 8450, pending: 4900, reserved: 2000, paidOut: 15000, cashCollected: 3000, tripEarnings: 31000, tollReimbursements: 600 },
      ledger: [{ id: 'l1', type: 'trip_earning', direction: 'credit', amount: 4900, status: 'available', bookingId: 't3', bookingCode: 'NT-0990', createdAt: new Date() }],
      walletError: '',
      rules: mockRules,
      cancellations: [],
      cancelPolicy: { lastMinuteHours: 4, lastMinuteCharge: 1000, graceHours: 4, afterGraceCharge: 500 },
    };
  },
}));

import { HomeScreen } from '../src/screens/HomeScreen';
import { ProfileSectionScreen } from '../src/screens/ProfileSectionScreen';
import MarketplaceScreen from '../src/screens/MarketplaceScreen';
import { TripsScreen } from '../src/screens/TripsScreen';
import { TripFlowScreen } from '../src/screens/TripFlowScreen';
import { arrivalWindow } from '../src/components/nx/tripFormat';
import { EarningsScreen } from '../src/screens/EarningsScreen';
import { ProfileScreen } from '../src/screens/ProfileScreen';
import { NotificationsScreen } from '../src/screens/NotificationsScreen';
import { NxSwipe } from '../src/components/nx/Swipe';
import { ShellProvider } from '../src/components/nx/Shell';
import { NxBrand } from '../src/components/nx/Brand';
import { navItemsFor, navOwner, setAutoOrBikeNav } from '../src/navigation/navItems';

const mountedTrees: renderer.ReactTestRenderer[] = [];
afterEach(() => {
  act(() => {
    for (const tree of mountedTrees.splice(0)) tree.unmount();
  });
});

function mount(el: React.ReactElement) {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<ShellProvider>{el}</ShellProvider>);
  });
  mountedTrees.push(tree);
  return tree;
}

const textOf = (tree: renderer.ReactTestRenderer) => {
  const out: string[] = [];
  const walk = (n: unknown) => {
    if (n == null) return;
    if (typeof n === 'string') {
      out.push(n);
      return;
    }
    if (Array.isArray(n)) return n.forEach(walk);
    const node = n as { children?: unknown };
    walk(node.children);
  };
  walk(tree.toJSON());
  return out.join(' ');
};

describe('tab screens render', () => {
  beforeEach(() => {
    mockRules = null;
    mockBookings = [trip({}), trip({ id: 't2', bookingId: 'NT-1002', pickupAt: at(1.5) }), trip({ id: 't3', bookingId: 'NT-0990', status: 'Completed', subStatus: 'Trip Ended', completedAt: at(-30) }), trip({ id: 't4', bookingId: 'NT-0975', status: 'Cancelled' })];
    mockActiveTrip = mockBookings[0]!;
  });

  it('Home shows the next trip and the Start Trip action for a near pickup, without the duties list', () => {
    const text = textOf(mount(<HomeScreen />));
    expect(text).toContain('Your next trip');
    expect(text).not.toContain('Available duties');
    expect(text).toContain('Start trip');
  });

  it('Home shows an empty state, not the duties list, when no trip is assigned', () => {
    mockBookings = [];
    mockActiveTrip = null;
    const text = textOf(mount(<HomeScreen />));
    expect(text).toContain('No active assigned trips');
    expect(text).not.toContain('Available duties');
  });

  it('My Trips shows the tabs with counts, every detail on the card, without trip-start buttons', () => {
    mockBookings = [trip({}), trip({ id: 't2', bookingId: 'NT-1002', fleetTrip: true, pickupAt: at(1.5) }), trip({ id: 't3', bookingId: 'NT-0990', status: 'Completed', subStatus: 'Trip Ended', completedAt: at(-30) }), trip({ id: 't4', bookingId: 'NT-0975', status: 'Cancelled' })];
    const tree = mount(<TripsScreen />);
    // Each stop of the road is named with its list and count.
    for (const label of ['Upcoming, 2', 'Active, 0', 'Completed, 1', 'Cancelled, 1']) {
      expect(tree.root.findAll((n) => n.props.accessibilityRole === 'tab' && n.props.accessibilityLabel === label).length).toBeGreaterThan(0);
    }
    const text = textOf(tree);
    expect(text).toContain('Sample Customer');
    expect(text).toContain('Help / Cancel');
    expect(text).not.toContain('View Details');
    expect(text).toContain('Collect ');
    expect(text).toContain('Advance paid ');
    expect(text).not.toContain('Start trip');
    expect(text).not.toContain('Continue trip');
  });

  it('Earnings, Wallet, Profile and Notifications render their sections', () => {
    // Money is split in two: Earnings (credited, activity) and the Wallet page (balance, recharge), opened from Profile.
    const money = textOf(mount(<EarningsScreen />));
    expect(money).toContain("TODAY'S TRIPS");
    expect(money).toContain("TODAY'S CREDIT");
    expect(money).toContain('Last 7 days');
    expect(money).not.toContain('Under review');
    expect(money).toContain('Trips ');
    expect(money).toContain('Payouts ');
    expect(money).toContain('Open wallet');
    // The ledger is on the Wallet page, not here.
    expect(money).not.toContain('Ledger');
    expect(money).not.toContain('WORKING WALLET');
    const walletPage = mount(<ProfileSectionScreen {...({ route: { params: { section: 'wallet' } } } as unknown as React.ComponentProps<typeof ProfileSectionScreen>)} />);
    const wallet = textOf(walletPage);
    // The ledger is a drop-down: closed at first, its lines show once tapped.
    expect(wallet).toContain('Ledger');
    expect(wallet).not.toContain('NT-0990');
    act(() => {
      walletPage.root.findAll((n) => n.props.accessibilityLabel === 'Ledger' && typeof n.props.onPress === 'function')[0].props.onPress();
    });
    expect(textOf(walletPage)).toContain('NT-0990');
    // The recharge is the office's fixed amount: there is no box to type one.
    for (const t of ['SECURITY DEPOSIT', 'Withdraw', 'Deposit']) expect(wallet).toContain(t);
    expect(wallet).not.toContain('Add to deposit');
    expect(wallet).toContain('₹8,450');
    // The payout account is part of the Wallet page.
    for (const t of ['Payout account', 'Account holder']) expect(wallet).toContain(t);
    // Profile only links to the wallet; what the header used to hold, and the account actions, are on it.
    const profile = textOf(mount(<ProfileScreen />));
    for (const t of ['Wallet', 'Balance ₹8,450', 'Personal details', 'Notifications', 'Support', 'Delete my account']) expect(profile).toContain(t);
    expect(profile).not.toContain('WORKING WALLET');
    expect(profile).not.toContain('SECURITY DEPOSIT');
    // The duty switch is on the Drive page only.
    expect(profile).not.toContain('Duty status');
    // Booking and trip notices have their own pages, so the inbox lists neither them nor their filters.
    const inbox = textOf(mount(<NotificationsScreen />));
    expect(inbox).toContain('Payout sent');
    expect(inbox).toContain('Read all');
    expect(inbox).not.toContain('unread update');
    for (const gone of ['New duty', 'Trip reassigned', 'Bookings', 'Trips']) expect(inbox).not.toContain(gone);
  });

  it('MarketplaceScreen renders open duties and bidding for driver', () => {
    mockActiveTrip = null;
    const text = textOf(mount(<MarketplaceScreen />));
    // One toolbar: trip type, pickup date and My bids (the category pills were removed by the redesign).
    expect(text).toContain('2 open duties for you.');
    for (const tool of ['All trips', 'All dates', 'My bids']) expect(text).toContain(tool);
    expect(text).toContain('Place bid');
    expect(text).toContain('Accept');
  });

  it('Profile is a short menu; each option opens its own page', () => {
    const menu = textOf(mount(<ProfileScreen />));
    for (const t of ['Personal details', 'Vehicle', 'Penalties', 'Log out']) expect(menu).toContain(t);
    // the long detail rows live on their own pages now
    expect(menu).not.toContain('Registration');
    expect(menu).not.toContain('Contact & payout account');
    const page = (section: 'details' | 'vehicle' | 'penalties') =>
      textOf(mount(<ProfileSectionScreen {...({ route: { params: { section } } } as unknown as React.ComponentProps<typeof ProfileSectionScreen>)} />));
    expect(page('vehicle')).toContain('Registration');
    expect(page('details')).not.toContain('Registration');
    // An owner driver's payout account is on the Wallet page, not here.
    expect(page('details')).not.toContain('Account holder');
    // Each page carries its own papers; there is no separate Document verification page.
    expect(menu).not.toContain('Document verification');
    expect(page('details')).toContain('Driving licence (front)');
    expect(page('details')).not.toContain('Vehicle documents');
    expect(page('vehicle')).toContain('Vehicle documents');
    expect(page('details')).toContain('Licence no.');
    expect(page('details')).toContain('Sample Driver');
  });

  it('NxBrand shows the NESAM DRIVER banner, and only the emblem on the tablet rail', () => {
    const full = mount(<NxBrand />).root.findByProps({ accessibilityLabel: 'NESAM Driver' });
    const rail = mount(<NxBrand iconOnly />).root.findByProps({ accessibilityLabel: 'NESAM Driver' });
    const imageWidth = (t: renderer.ReactTestInstance) => StyleSheet.flatten(t.findByType(Image).props.style).width as number;
    expect(imageWidth(full)).toBeGreaterThan(imageWidth(rail) * 2);
  });

  it('navigation: owner-drivers and fleet drivers get the same five pages (8 Dec: fleet drivers have Earnings too); trip pages highlight My Trips', () => {
    // Drive · Bookings · My Trips · Earnings · Profile (+ the sidebar-only Overview).
    expect(navItemsFor(false).map((i) => i.id)).toEqual(['Local', 'Marketplace', 'Trip', 'Earnings', 'Home', 'Profile']);
    expect(navItemsFor(false).filter((i) => i.phone).map((i) => i.label)).toEqual(['Drive', 'Bookings', 'My Trips', 'Earnings', 'Profile']);
    expect(navItemsFor(true).filter((i) => i.phone).map((i) => i.label)).toEqual(['Drive', 'Bookings', 'My Trips', 'Earnings', 'Profile']);
    expect(navItemsFor(true).map((i) => i.id)).toEqual(['Local', 'Marketplace', 'Trip', 'Earnings', 'Home', 'Profile']);
    expect(navOwner('TripFlow')).toBe('Trip');
    expect(navOwner('PreTrip')).toBe('Trip');
    expect(navOwner('Notifications')).toBeNull();
  });

  it('navigation: only auto and bike lose the Bookings and My Trips buttons; My Trips then sits under Profile', () => {
    expect(navItemsFor(false, true).filter((i) => i.phone).map((i) => i.label)).toEqual(['Drive', 'Earnings', 'Profile']);
    expect(navItemsFor(true, true).filter((i) => i.phone).map((i) => i.label)).toEqual(['Drive', 'Earnings', 'Profile']);
    // A car driver's bar is as it was.
    expect(navItemsFor(false, false).filter((i) => i.phone).map((i) => i.label)).toEqual(['Drive', 'Bookings', 'My Trips', 'Earnings', 'Profile']);
    expect(navItemsFor(true, false).filter((i) => i.phone).map((i) => i.label)).toEqual(['Drive', 'Bookings', 'My Trips', 'Earnings', 'Profile']);
    setAutoOrBikeNav(true);
    expect(navOwner('Trip')).toBe('Profile');
    expect(navOwner('TripFlow')).toBe('Local');
    expect(navOwner('Marketplace')).toBe('Local');
    setAutoOrBikeNav(false);
    expect(navOwner('Trip')).toBe('Trip');
    expect(navOwner('TripFlow')).toBe('Trip');
    expect(navOwner('Marketplace')).toBe('Marketplace');
  });

  it('Profile offers My Trips to auto and bike drivers only', () => {
    const rows = () => mount(<ProfileScreen />).root.findAll((n) => n.props.title === 'My Trips' && typeof n.props.onPress === 'function');
    expect(rows()).toHaveLength(0);
    mockAutoOrBike = true;
    try {
      expect(rows().length).toBeGreaterThan(0);
    } finally {
      mockAutoOrBike = false;
    }
  });
});

describe('trip flow stages', () => {
  const flow = (t: TripDetails) => {
    mockBookings = [t];
    mockActiveTrip = t.status === 'Assigned' || t.status === 'Ongoing' ? t : null;
    return textOf(mount(<TripFlowScreen {...({ route: { params: { bookingId: t.id } }, navigation: {} } as never)} />));
  };

  it('before the photos: asks for the live photo check', () => {
    const text = flow(trip({}));
    expect(text).toContain('Take Selfie Photo');
    expect(text).not.toContain('Driver Selfie');
    expect(text).not.toContain('Start · Step');
    expect(text).not.toContain('Starting odometer reading');
  });

  it('photos done: offers the arrival button, the OTP boxes and navigation', () => {
    const text = flow(trip({ verificationSubmitted: true }));
    expect(text).not.toContain('Reached the location?');
    expect(text).toContain('I Have Arrived at Pickup');
    expect(text).toContain('OTP opens after you arrive');
    expect(text).toContain('Map');
  });

  it('at pickup without the OTP: asks for the boarding OTP, which starts the trip', () => {
    const text = flow(trip({ verificationSubmitted: true, subStatus: 'Reached Pickup', status: 'Ongoing' }));
    expect(text).toContain('Boarding OTP');
    expect(text).toContain('Verify');
    expect(text).not.toContain('I Have Arrived at Pickup');
  });

  it('a Local ride has no start window, whatever the pickup time', () => {
    const rules = { startWindowMs: 5 * 3600000 };
    expect(arrivalWindow(trip({ localMode: 'pickup_drop', pickupAt: at(20) }), rules, Date.now()).open).toBe(true);
    expect(arrivalWindow(trip({ pickupAt: at(20) }), rules, Date.now()).open).toBe(false);
  });

  it('on the trip: no "On trip" slide; the page is the closing form with the drop navigation', () => {
    const text = flow(trip({ verificationSubmitted: true, boardingVerified: true, subStatus: 'Trip Started', status: 'Ongoing' }));
    expect(text).not.toContain('Slide to End Trip');
    // Three folder tabs, no "On trip" tab.
    expect(text).toContain('Start Pickup Close');
    expect(text).toContain('Total running KM');
    expect(text).toContain('Navigate');
  });

  it('a completed trip shows the receipt, a cancelled one the cancellation notice', () => {
    expect(flow(trip({ status: 'Completed', subStatus: 'Trip Ended', balanceDue: 0 }))).toContain('Trip completed');
    expect(flow(trip({ status: 'Cancelled' }))).toContain('Duty cancelled');
  });

  it('does not invent a start window: with no server rules the arrival button is never blocked', () => {
    mockRules = null;
    const text = flow(trip({ verificationSubmitted: true, pickupAt: at(20) }));
    expect(text).toContain('I Have Arrived at Pickup');
    expect(text).not.toContain('Marking arrival opens');
  });

  it('explains accurately when the server will not yet accept the arrival check-in', () => {
    mockRules = { startWindowMs: 6 * 3600000, pickupRadiusKm: 3 };
    const text = flow(trip({ verificationSubmitted: true, pickupAt: at(20) }));
    expect(text).toContain('Marking arrival opens');
    expect(text).toContain('6 hours before the pickup time');
    mockRules = null;
  });

  it('before the start window the page is the booking alone: no photos, no sliders', () => {
    mockRules = { startWindowMs: 5 * 3600000, pickupRadiusKm: 3 };
    const early = flow(trip({ pickupAt: at(20) }));
    expect(early).toContain('Report by');
    expect(early).toContain('Trip start opens on the Drive tab');
    expect(early).toContain('5 hours before pickup');
    expect(early).not.toContain('Take Selfie Photo');
    expect(early).not.toContain('I Have Arrived at Pickup');
    expect(early).not.toContain('Go to Drive');
    // inside the window the trip-start steps are there
    expect(flow(trip({ pickupAt: at(4) }))).toContain('Take Selfie Photo');
    mockRules = null;
  });

  it('opens the arrival button once inside the configured window', () => {
    mockRules = { startWindowMs: 6 * 3600000, pickupRadiusKm: 3 };
    const text = flow(trip({ verificationSubmitted: true, pickupAt: at(2) }));
    expect(text).not.toContain('Marking arrival opens');
    mockRules = null;
  });

  it('a trip that no longer exists says so', () => {
    mockBookings = [];
    mockActiveTrip = null;
    const text = textOf(mount(<TripFlowScreen {...({ route: { params: { bookingId: 'gone' } }, navigation: {} } as never)} />));
    expect(text).toContain('no longer available');
  });

  it('detailsOnly shows customer & route details without trip-start controls', () => {
    const t = trip({ verificationSubmitted: true, subStatus: 'Reached Pickup', status: 'Ongoing' });
    mockBookings = [t];
    mockActiveTrip = t;
    const text = textOf(mount(<TripFlowScreen {...({ route: { params: { bookingId: t.id, detailsOnly: true } }, navigation: {} } as never)} />));
    for (const part of ['Report by', 'Driver payout']) expect(text).toContain(part);
    // Details only: nothing is navigated or started from here.
    for (const part of ['Go to Drive', 'Navigate', 'Route & schedule', 'Fare & collection']) expect(text).not.toContain(part);
    expect(text).not.toContain('I Have Arrived at Pickup');
    expect(text).not.toContain('Start Journey');
  });
});

function mountBare(el: React.ReactElement) {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(el);
  });
  mountedTrees.push(tree);
  return tree;
}

describe('NxSwipe', () => {
  const find = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityRole: 'adjustable' });
  const activate = async (tree: renderer.ReactTestRenderer) => {
    await act(async () => {
      find(tree).props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
    });
  };

  it('runs the action on the accessibility "activate" gesture and stays down on success', async () => {
    const onCommit = jest.fn().mockResolvedValue(true);
    const tree = mountBare(<NxSwipe label="Slide to Start Trip" onCommit={onCommit} />);
    await activate(tree);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(textOf(tree)).toContain('Working…');
  });

  it('puts the knob back when the action fails, so it can be tried again', async () => {
    const onCommit = jest.fn().mockResolvedValue(false);
    const tree = mountBare(<NxSwipe label="Slide to Start Trip" onCommit={onCommit} />);
    await activate(tree);
    expect(textOf(tree)).toContain('Slide to Start Trip');
    await activate(tree);
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it('ignores a thrown error the same way', async () => {
    const onCommit = jest.fn().mockRejectedValue(new Error('network'));
    const tree = mountBare(<NxSwipe label="Slide to End Trip" onCommit={onCommit} />);
    await activate(tree);
    expect(textOf(tree)).toContain('Slide to End Trip');
  });

  it('does nothing while disabled', async () => {
    const onCommit = jest.fn().mockResolvedValue(true);
    const tree = mountBare(<NxSwipe label="Slide to Start Trip" onCommit={onCommit} disabled />);
    await activate(tree);
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('NxSwipe drag', () => {
  // A one-finger touch history in the shape PanResponder reads.
  const ev = (startX: number, x: number, prevX = x) => ({
    touchHistory: {
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: 2,
      numberActiveTouches: 1,
      touchBank: [{ touchActive: true, startPageX: startX, startPageY: 0, startTimeStamp: 1, currentPageX: x, currentPageY: 0, currentTimeStamp: 2, previousPageX: prevX, previousPageY: 0, previousTimeStamp: 2 }],
    },
    nativeEvent: { locationX: startX, locationY: 20, pageX: x, pageY: 0, timestamp: 2 },
  });
  const setup = (onCommit: () => Promise<boolean | void>) => {
    const tree = mountBare(<NxSwipe label="Slide to Start Trip" onCommit={onCommit} />);
    const track = () => tree.root.findByProps({ accessibilityRole: 'adjustable' });
    act(() => {
      track().props.onLayout({ nativeEvent: { layout: { width: 318, height: 58, x: 0, y: 0 } } });
    });
    return { tree, track };
  };
  const drag = async (track: () => renderer.ReactTestInstance, from: number, by: number) => {
    const p = track().props;
    if (!p.onStartShouldSetResponder(ev(from, from))) return false;
    await act(async () => {
      p.onResponderGrant(ev(from, from));
      p.onResponderMove(ev(from, from + by, from));
      p.onResponderRelease(ev(from, from + by));
    });
    return true;
  };

  it('commits when released at the end of the track, animating only native-driver-safe properties', async () => {
    // React Native logs an error if a layout property (width, height...) is animated with the native driver.
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const onCommit = jest.fn().mockResolvedValue(true);
    const { track } = setup(onCommit);
    expect(await drag(track, 20, 262)).toBe(true);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(errors.mock.calls.filter((c) => /native animated module/.test(String(c[0])))).toEqual([]);
    errors.mockRestore();
  });

  it('springs back and does not commit on a short drag', async () => {
    const onCommit = jest.fn().mockResolvedValue(true);
    const { track } = setup(onCommit);
    expect(await drag(track, 20, 200)).toBe(true);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('only starts from the knob end of the track', async () => {
    const onCommit = jest.fn().mockResolvedValue(true);
    const { track } = setup(onCommit);
    expect(await drag(track, 200, 100)).toBe(false);
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('Poppins', () => {
  const fonts = require('../src/theme/fonts');
  const { Text: NxText, TextInput: NxTextInput } = require('../src/components/nx/Text');
  const styleOf = (el: React.ReactElement) => {
    const tree = mountBare(el);
    const host = tree.root.findAll((n) => typeof n.type === 'string' && (n.type === 'Text' || n.type === 'TextInput'))[0]!;
    return StyleSheetFlatten(host.props.style);
  };
  const StyleSheetFlatten = (s: unknown) => require('react-native').StyleSheet.flatten(s) as Record<string, unknown>;

  afterEach(() => fonts.setPoppinsReady(false));

  it('maps font weights to the matching Poppins family and resets fontWeight', () => {
    fonts.setPoppinsReady(true);
    expect(styleOf(<NxText style={{ fontWeight: '700' }}>x</NxText>)).toMatchObject({ fontFamily: 'Poppins_700Bold', fontWeight: 'normal' });
    expect(styleOf(<NxText style={{ fontWeight: '800' }}>x</NxText>)).toMatchObject({ fontFamily: 'Poppins_700Bold' });
    expect(styleOf(<NxText style={{ fontWeight: '600' }}>x</NxText>)).toMatchObject({ fontFamily: 'Poppins_600SemiBold' });
    expect(styleOf(<NxText style={{ fontWeight: '500' }}>x</NxText>)).toMatchObject({ fontFamily: 'Poppins_500Medium' });
    expect(styleOf(<NxText>x</NxText>)).toMatchObject({ fontFamily: 'Poppins_400Regular' });
  });

  it('covers text inputs too (placeholders share the input face)', () => {
    fonts.setPoppinsReady(true);
    expect(styleOf(<NxTextInput placeholder="p" />)).toMatchObject({ fontFamily: 'Poppins_400Regular' });
  });

  it('respects an explicit family (the NESAM wordmark) and nested text inherits its parent', () => {
    fonts.setPoppinsReady(true);
    expect(styleOf(<NxText style={{ fontFamily: 'NesamWordmark' }}>x</NxText>)).toMatchObject({ fontFamily: 'NesamWordmark' });
    const tree = mountBare(
      <NxText style={{ fontWeight: '700' }}>
        a<NxText>b</NxText>
      </NxText>,
    );
    const RNText = require('react-native').Text;
    const faces = tree.root.findAll((n) => n.type === RNText).map((n) => (StyleSheetFlatten(n.props.style) ?? {}).fontFamily);
    expect(faces).toEqual(['Poppins_700Bold', undefined]);
  });

  it('falls back to the system font if Poppins could not be loaded', () => {
    fonts.setPoppinsReady(false);
    expect(styleOf(<NxText style={{ fontWeight: '700' }}>x</NxText>).fontFamily).toBeUndefined();
  });
});
