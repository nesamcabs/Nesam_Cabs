/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock() calls must precede the imports they replace */
// The Drive page's bottom panel for a duty in hand: a start slider until the trip has started (the trip then takes over
// the Drive tab), then "Resume duty". The same duty is not repeated in a card on top.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

const HOUR = 3600000;
const mockNavigate = jest.fn();
let mockTrip: Record<string, unknown>;
let mockHeld = true;
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }), useIsFocused: () => false }));
jest.mock('../src/components/nx/Shell', () => {
  const R = require('react');
  return { NxMapScreen: ({ overlay, children }: { overlay: React.ReactNode; children: React.ReactNode }) => R.createElement(R.Fragment, null, overlay, children), useShell: () => ({ notify: jest.fn() }) };
});
jest.mock('../src/components/nx/DutySlider', () => ({ DutySlider: () => null, TOP_HEIGHT: 40, TOP_PILL_WIDTH: 100 }));
jest.mock('../src/components/nx/DriveCarIcon', () => ({ DriveCarIcon: () => null }));
jest.mock('../src/components/nx/TripTypesDialog', () => ({ TripTypesDialog: () => null }));
jest.mock('../src/components/nx/GoToDialog', () => ({ GoToDialog: () => null }));
jest.mock('../src/components/nx/GoToLapFace', () => ({ GoToLapFace: () => null }));
jest.mock('../src/components/nx/GoToHeadingCard', () => ({ GoToHeadingCard: () => null }));
jest.mock('../src/components/nx/LiveMap', () => ({ LiveMap: () => null }));
jest.mock('../src/services/drivePrefs', () => ({ goToPlace: () => null, updateDrivePrefs: jest.fn(), useDrivePrefs: () => ({}) }));
const mockOpen = jest.fn();
jest.mock('../src/services/driveTrip', () => ({ openOnDrive: (id: string) => mockOpen(id) }));
jest.mock('../src/services/dutySwitch', () => ({ runningDuty: () => null }));
jest.mock('../src/services/dutyState', () => ({ retryDuty: jest.fn(), useDutyState: () => ({ phase: 'starting' }) }));
jest.mock('../src/navigation/openDutySelfie', () => ({ openDutySelfie: jest.fn() }));
jest.mock('../src/services/localDutyService', () => ({ pingDuty: jest.fn() }));
// The customer chat under the route listens to Firestore; no chat here.
jest.mock('../src/services/tripChat', () => ({ CHAT_MAX_LENGTH: 300, subscribeToChatUnread: () => () => undefined, subscribeToTripMessages: () => () => undefined, sendTripMessage: jest.fn(), markTripChatRead: jest.fn() }));
jest.mock('../src/hooks/usePresence', () => ({ usePresence: () => ({ online: true, busy: false, locked: false, toggle: jest.fn() }) }));
jest.mock('../src/services/riderVisibility', () => ({ useRiderVisibility: () => ({ state: 'visible' }) }));
jest.mock('../src/services/locationService', () => ({ getCurrentPosition: jest.fn(), getLocationPermission: jest.fn(), watchPosition: jest.fn(() => () => undefined) }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));
jest.mock('../src/context/DriverData', () => ({
  useDriverData: () => ({ account: { driver: { id: 'd1', docStatus: 'Approved' } }, nextTrip: mockTrip, upcomingTrips: [mockTrip], activeTrip: mockTrip, requestsPaused: mockHeld, unreadCount: 0, shifts: [], shiftsLoaded: true, refreshShifts: () => undefined, dutyTypesOff: [], rules: { startWindowMs: 5 * 3600000 } }),
}));

import { DriveHome } from '../src/components/nx/DriveHome';

let tree: renderer.ReactTestRenderer;
const duty = (over: Record<string, unknown> = {}) => ({
  id: 't1', status: 'Assigned', subStatus: 'Not Started', verificationSubmitted: false, localMode: null,
  pickup: { address: '77/B, Theni' }, drop: { address: 'Coimbatore' }, pickupAt: new Date(Date.now() + HOUR), ...over,
});
const open = (trip: Record<string, unknown>) => {
  mockTrip = trip;
  act(() => { tree = renderer.create(<DriveHome />); });
  return JSON.stringify(tree.toJSON());
};
const slider = () => tree.root.findAll((n) => n.props.accessibilityRole === 'adjustable' && n.props.accessibilityLabel === 'Slide to Start Trip')[0];

beforeEach(() => {
  mockNavigate.mockClear();
  mockOpen.mockClear();
  mockHeld = true;
});
afterEach(() => act(() => tree.unmount()));

it('a duty not yet started: slide to open the trip start steps, and the duty is named once', async () => {
  const text = open(duty());
  expect(text).toContain('Your duty');
  expect(text).not.toContain('Resume duty');
  expect(text).not.toContain('Next assigned duty');
  await act(async () => { slider()!.props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }); });
  expect(mockOpen).toHaveBeenCalledWith('t1');
  expect(mockNavigate).not.toHaveBeenCalled();
});

it('before the start window the slider is off and says when it opens', async () => {
  const text = open(duty({ pickupAt: new Date(Date.now() + 8 * HOUR) }));
  expect(text).toContain('Trip start opens');
  await act(async () => { slider()!.props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }); });
  expect(mockOpen).not.toHaveBeenCalled();
});

it('the slider is there once the start window is open, even before the duty holds the driver', async () => {
  mockHeld = false;
  const text = open(duty({ pickupAt: new Date(Date.now() + 2 * HOUR) }));
  expect(text).not.toContain('Local requests are paused');
  await act(async () => { slider()!.props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }); });
  expect(mockOpen).toHaveBeenCalledWith('t1');
});

it('a started trip offers Resume duty, with no start slider', () => {
  const text = open(duty({ status: 'Ongoing', subStatus: 'Trip Started', verificationSubmitted: true }));
  expect(text).toContain('Duty in progress');
  expect(text).toContain('Resume duty');
  expect(slider()).toBeUndefined();
});
