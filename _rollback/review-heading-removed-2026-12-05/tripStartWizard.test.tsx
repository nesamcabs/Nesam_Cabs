/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// The trip-start steps on the trip page: one step at a time (selfie → vehicle → odometer → confirm), no step can be
// passed unfinished, and only the last button submits the check.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

jest.mock('../src/components/nx/Shell', () => ({ useShell: () => ({ notify: jest.fn() }) }));
jest.mock('../src/screens/PreTripScreen', () => ({ CaptureModal: 'CaptureModal' }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));
jest.mock('../src/services/callables', () => ({ ActionError: class ActionError extends Error {} }));
jest.mock('../src/services/odometerScan', () => ({ canReadOdometer: false, scanOdometer: jest.fn() }));
jest.mock('../src/services/partnerRequests', () => ({ acknowledgeAssignment: jest.fn() }));
jest.mock('../src/context/DriverData', () => ({ useDriverData: () => ({ account: { driver: { id: 'd1' } } }) }));
const mockFinalize = jest.fn(async (..._args: unknown[]) => ({ ok: true }));
jest.mock('../src/services/verificationService', () => ({
  SLOTS: [
    { slot: 'selfie', label: 'Driver Selfie', hint: 'Face the camera.' },
    { slot: 'front', label: 'Vehicle Front', hint: 'Front.' },
    { slot: 'odometer', label: 'Odometer', hint: 'Reading.' },
  ],
  createCaptureSession: jest.fn(async () => ({ sessionId: 'sess1', expiresAtMs: Date.now() + 900000, vehicleNumber: 'TN00AB0000' })),
  getTripCheckPlan: jest.fn(async () => ({ slots: [{ slot: 'selfie' }, { slot: 'front' }, { slot: 'odometer' }] })),
  finalizeVehicleVerification: (...args: unknown[]) => mockFinalize(...args),
  finalizeVehicleVerificationTest: jest.fn(),
}));

import { TripPhotoCheck } from '../src/components/nx/TripPhotoCheck';

let tree!: renderer.ReactTestRenderer;
const flush = () => act(async () => { await new Promise((r) => setImmediate(r)); });
const text = () => tree.root.findAll((n) => (n.type as unknown) === 'Text').map((n) => [n.props.children].flat().filter((c) => typeof c === 'string' || typeof c === 'number').join('')).join(' | ');
const by = (match: (p: Record<string, any>) => boolean) => tree.root.findAll((n) => typeof n.props.onPress === 'function' && match(n.props))[0]!;
const press = async (match: (p: Record<string, any>) => boolean) => {
  await act(async () => { by(match).props.onPress(); });
  await flush();
};
const titled = (title: string) => (p: Record<string, any>) => p.title === title;
const labelled = (label: string) => (p: Record<string, any>) => p.accessibilityLabel === label;
const shoot = async (slot: string) => {
  await act(async () => { tree.root.findByType('CaptureModal' as never).props.onDone(slot, `data:${slot}`); });
  await flush();
};

afterEach(() => act(() => tree.unmount()));

it('goes through the four steps and submits only from the review', async () => {
  await act(async () => { tree = renderer.create(<TripPhotoCheck tripId="t1" />); });
  await flush();
  expect(text()).not.toContain('Driver Selfie');
  // The next step is not offered before the selfie.
  expect(tree.root.findAll((n) => n.props.title === 'Next')).toHaveLength(0);

  await press(titled('Take Selfie Photo'));
  await shoot('selfie');
  await press(titled('Next'));
  expect(text()).toContain('Vehicle Front');

  await press(titled('Take Vehicle Photo'));
  await shoot('front');
  await press(titled('Next: Odometer'));
  expect(by(titled('Next: Review')).props.disabled).toBe(true);

  await press(labelled('Take Odometer photo'));
  await shoot('odometer');
  await act(async () => { tree.root.findAll((n) => n.props.accessibilityLabel === 'Starting odometer reading' && typeof n.props.onChangeText === 'function')[0]!.props.onChangeText('45210'); });
  expect(text()).toContain('Starting Odometer');
  await press(titled('Next: Review'));
  expect(text()).toContain('Review & Start Procedure');
  expect(text()).toContain('45,210 km');
  expect(mockFinalize).not.toHaveBeenCalled();

  await press(titled('Proceed to Pickup'));
  expect(mockFinalize).toHaveBeenCalledWith('sess1', 45210);
});

it('comes back to the same step with the photos after a refresh', async () => {
  await act(async () => { tree = renderer.create(<TripPhotoCheck tripId="t2" />); });
  await flush();
  await press(titled('Take Selfie Photo'));
  await shoot('selfie');
  await press(titled('Next'));
  await press(titled('Take Vehicle Photo'));
  await shoot('front');
  await press(titled('Next: Odometer'));

  await act(async () => tree.unmount());
  await act(async () => { tree = renderer.create(<TripPhotoCheck tripId="t2" />); });
  await flush();
  expect(text()).toContain('Starting Odometer');
  // The vehicle photo was kept: going back shows only Retake and the way forward.
  await press(labelled('Previous step'));
  expect(by(titled('Next: Odometer'))).toBeTruthy();
  expect(by(labelled('Retake Vehicle Front photo'))).toBeTruthy();
  expect(tree.root.findAll((n) => n.props.accessibilityLabel === 'Previous step')).toHaveLength(0);
  expect(text()).not.toContain('Live camera only');
});
