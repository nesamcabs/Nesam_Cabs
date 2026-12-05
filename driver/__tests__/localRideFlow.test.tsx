/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock() calls must precede the imports they replace, and mocks need require() */
// The Local / Rental ride screen: what each step shows, and that one slide checks the OTP before the trip starts.
// Outstation duties must keep the ordinary trip page.
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import type { TripDetails } from '../src/types/driver';

const base = {
  id: 't1', bookingId: 'NT-2001', customerName: 'Divya Sample', customerPhone: '', customerPhoneMasked: '98•••••210',
  pickup: { address: 'Erode Bus Stand, Erode' }, drop: { address: 'Surampatti, Erode' }, distanceKm: 5.4, vehicleType: 'Sedan', serviceType: 'Local',
  fareAmount: 240, driverEarnings: 200, payoutRecorded: true, payoutFinalized: false, fleetTrip: false, tollCharges: 0, status: 'Assigned', stage: 'Assigned',
  subStatus: 'Not Started', verificationSubmitted: true, boardingVerified: false, balanceDue: 240, totalPaid: 0, fareLines: [], pickupAt: new Date(),
  scheduledDate: '', scheduledTime: '', paymentMode: 'Cash', notes: '', tolls: [], localMode: 'pickup_drop',
} as unknown as TripDetails;

let mockBookings: TripDetails[] = [];
const mockCalls: string[] = [];
const mockVerify = jest.fn((..._a: unknown[]) => { mockCalls.push('verify'); return Promise.resolve(); });

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn(), canGoBack: () => true }),
  useIsFocused: () => true,
  createNavigationContainerRef: () => ({ isReady: () => false, addListener: () => () => undefined, navigate: jest.fn(), dispatch: jest.fn() }),
  StackActions: { popToTop: () => ({}) },
}));
jest.mock('react-native-safe-area-context', () => {
  const R = require('react');
  const { View } = require('react-native');
  return {
    SafeAreaView: ({ children, style }: { children: React.ReactNode; style?: unknown }) => R.createElement(View, { style }, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});
let mockPreview: () => Promise<unknown> = () => Promise.resolve({ endAtMs: Date.now(), km: 46.2, usedMinutes: 290, packageHours: 4, extraHours: 1, fare: 1143, toCollect: 1143, review: false });
const mockAdvance = jest.fn();
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('../src/services/callables', () => ({
  ActionError: class ActionError extends Error {},
  callFunction: (name: string) => { mockCalls.push(name); return name === 'previewTripEnd' ? mockPreview() : Promise.resolve({ ok: true }); },
  newId: () => 'id',
}));
jest.mock('../src/components/nx/LiveMap', () => ({ LiveMap: () => null }));
jest.mock('../src/services/deviceSecurity', () => ({ refreshDeviceIntegrity: jest.fn() }));
jest.mock('../src/services/locationService', () => ({ getCurrentPosition: () => Promise.reject(new Error('none')), watchPosition: () => () => undefined, LocationError: class extends Error {} }));
jest.mock('../src/services/partnerRequests', () => ({ acknowledgeAssignment: jest.fn() }));
jest.mock('../src/services/tripService', () => ({
  advanceTrip: (args: { to: string }) => { mockCalls.push(args.to); mockAdvance(args); return Promise.resolve(); },
  verifyBoarding: (...a: unknown[]) => mockVerify(...a),
  newRequestId: () => 'r1', recordCollection: jest.fn(), revealCustomerContact: jest.fn(),
}));
jest.mock('../src/services/verificationService', () => ({ SLOTS: [{ slot: 'selfie', label: 'Driver Selfie', hint: '' }] }));
jest.mock('firebase/storage', () => ({ ref: jest.fn(), uploadBytes: jest.fn(), getDownloadURL: jest.fn() }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0' } } }));
jest.mock('../src/components/forms', () => ({ PhotoField: () => null }));
jest.mock('../src/navigation/MainNavigator', () => ({ useSignOut: () => jest.fn() }));
jest.mock('../src/context/DriverData', () => ({
  useDriverData: () => ({ account: { driver: { id: 'd1' }, vehicle: {} }, bookings: mockBookings, rules: null, cancellations: [], cancelPolicy: {}, notifications: [], unreadCount: 0 }),
}));

import { TripFlowScreen } from '../src/screens/TripFlowScreen';

const trees: renderer.ReactTestRenderer[] = [];
const open = (over: Record<string, unknown>) => {
  mockBookings = [{ ...base, ...over } as TripDetails];
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<TripFlowScreen {...({ route: { params: { bookingId: 't1' } }, navigation: {} } as never)} />); });
  trees.push(tree);
  return tree;
};
const textOf = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());
const slide = (tree: renderer.ReactTestRenderer, label: string) =>
  tree.root.findAll((n) => n.props.accessibilityLabel === label && typeof n.props.onAccessibilityAction === 'function')[0]!;
const atPickup = { subStatus: 'Reached Pickup', status: 'Ongoing' };

afterEach(() => {
  act(() => trees.splice(0).forEach((t) => t.unmount()));
  mockCalls.length = 0;
  mockVerify.mockClear();
  mockAdvance.mockClear();
});

describe('Local and Rental ride screen', () => {
  it('on the way: customer, places, cash to collect and the mark-reached slide', () => {
    const text = textOf(open({}));
    for (const part of ['COLLECT CASH', 'Navigate to pickup in Google Maps', 'Divya Sample', 'Surampatti', 'Slide to Mark Reached']) expect(text).toContain(part);
    expect(text).not.toContain('SOS');
  });

  it('at the pickup the slide waits for four digits, then checks the OTP and starts the trip', async () => {
    const tree = open(atPickup);
    expect(textOf(tree)).toContain('Boarding OTP');
    expect(slide(tree, 'Slide to Start Trip').props.accessibilityState.disabled).toBe(true);
    const field = tree.root.findAll((n) => n.props.accessibilityLabel === 'Boarding OTP' && typeof n.props.onChangeText === 'function')[0]!;
    act(() => field.props.onChangeText('4829'));
    expect(slide(tree, 'Slide to Start Trip').props.accessibilityState.disabled).toBe(false);
    await act(async () => { slide(tree, 'Slide to Start Trip').props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }); });
    expect(mockVerify).toHaveBeenCalledWith('t1', '4829');
    expect(mockCalls).toEqual(['verify', 'Trip Started']);
  });

  it('a refused OTP does not start the trip', async () => {
    mockVerify.mockImplementationOnce(() => Promise.reject(new Error('Wrong OTP')));
    const tree = open(atPickup);
    const field = tree.root.findAll((n) => n.props.accessibilityLabel === 'Boarding OTP' && typeof n.props.onChangeText === 'function')[0]!;
    act(() => field.props.onChangeText('1111'));
    await act(async () => { slide(tree, 'Slide to Start Trip').props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }); });
    expect(mockCalls).toEqual([]);
  });

  it('without the photos the trip cannot be started even with the OTP typed', () => {
    const tree = open({ ...atPickup, verificationSubmitted: false });
    const field = tree.root.findAll((n) => n.props.accessibilityLabel === 'Boarding OTP' && typeof n.props.onChangeText === 'function')[0]!;
    act(() => field.props.onChangeText('4829'));
    expect(slide(tree, 'Slide to Start Trip').props.accessibilityState.disabled).toBe(true);
  });

  it('Local ride: the 5-minute wait runs after "Reached", then the driver may cancel', () => {
    const waiting = textOf(open({ ...atPickup, reachedPickupAt: new Date(Date.now() - 60000), pickupAt: new Date(Date.now() - 60000) }));
    expect(waiting).toMatch(/Cancel ride in (3:5[0-9]|4:00)/);
    const over = textOf(open({ ...atPickup, reachedPickupAt: new Date(Date.now() - 6 * 60000), pickupAt: new Date(Date.now() - 6 * 60000) }));
    expect(over).toContain('Cancel ride');
    expect(over).not.toContain('Cancel ride in');
  });

  it('no cancel for a rental, or once the customer is verified', () => {
    const past = new Date(Date.now() - 6 * 60000);
    for (const extra of [{ localMode: 'rental' }, { boardingVerified: true }]) {
      expect(textOf(open({ ...atPickup, reachedPickupAt: past, pickupAt: past, ...extra }))).not.toContain('Cancel ride');
    }
  });

  it('on a rental: the package, no running timer, and the end slide', () => {
    const text = textOf(open({ localMode: 'rental', rentalHours: 4, includedKm: 40, status: 'Ongoing', subStatus: 'Trip Started', boardingVerified: true, tripStartedAt: new Date() }));
    for (const part of ['Rental in progress', '40 km', 'COLLECT CASH', 'Slide to End Trip', 'SOS']) expect(text).toContain(part);
    expect(text).not.toContain('Time left');
    expect(text).not.toContain('Head to drop');
  });

  const onRental = { localMode: 'rental', rentalHours: 4, includedKm: 40, status: 'Ongoing', subStatus: 'Trip Started', boardingVerified: true, tripStartedAt: new Date() };
  const endSlide = async (tree: renderer.ReactTestRenderer) => {
    await act(async () => { slide(tree, 'Slide to End Trip').props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }); });
  };
  const press = async (tree: renderer.ReactTestRenderer, title: string) => {
    await act(async () => { tree.root.findAll((n) => n.props.title === title && typeof n.props.onPress === 'function')[0]!.props.onPress(); });
  };

  it('ending shows the server’s bill with nothing to type, and only Confirm ends the trip', async () => {
    const tree = open(onRental);
    await endSlide(tree);
    const text = textOf(tree);
    for (const part of ['Trip bill', '₹1,143', '46.2 km', 'Extra hours', 'Confirm & End Trip']) expect(text).toContain(part);
    expect(text).not.toContain('Total running KM');
    expect(tree.root.findAll((n) => typeof n.props.onChangeText === 'function')).toHaveLength(0);
    expect(mockAdvance).not.toHaveBeenCalled();
    await press(tree, 'Confirm & End Trip');
    expect(mockAdvance).toHaveBeenCalledWith(expect.objectContaining({ to: 'Trip Ended', meter: { endAtMs: expect.any(Number) } }));
    expect(mockAdvance.mock.calls[0]![0]).not.toHaveProperty('totalKm', expect.anything());
  });

  it('with a server that has no meter yet, the trip is closed the earlier way', async () => {
    const before = mockPreview;
    mockPreview = () => Promise.reject(new Error('Unknown function.'));
    try {
      const tree = open(onRental);
      await endSlide(tree);
      expect(textOf(tree)).toContain('Total running KM');
    } finally {
      mockPreview = before;
    }
  });

  it('an outstation duty keeps the ordinary trip page', () => {
    const text = textOf(open({ localMode: null, serviceType: 'One way', distanceKm: 300 }));
    expect(text).toContain('I Have Arrived at Pickup');
    expect(text).not.toContain('COLLECT CASH');
  });
});
