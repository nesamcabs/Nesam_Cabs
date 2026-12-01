/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock() calls must precede the imports they replace, and mocks need require() */
// The photo check screen, driven with a fake camera: the server is asked to check a photo only AFTER its upload has
// finished, never after a failed upload; a local duty takes the selfie alone (no instruction, code or odometer) and a trip
// still takes four photos and the odometer reading.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

const mockCalls: string[] = [];
let mockFinishUpload: () => void = () => undefined;
let mockFailUpload: (e: Error) => void = () => undefined;

jest.mock('expo-camera', () => {
  const R = require('react');
  return {
    CameraView: R.forwardRef(({ onCameraReady }: { onCameraReady: () => void }, ref: unknown) => {
      R.useImperativeHandle(ref, () => ({ takePictureAsync: async () => { mockCalls.push('takePicture'); return { uri: 'data:image/jpeg;base64,AAAA' }; } }));
      R.useEffect(() => onCameraReady(), [onCameraReady]);
      return null;
    }),
    useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
  };
});
jest.mock('react-native-safe-area-context', () => {
  const R = require('react');
  const { View } = require('react-native');
  return { SafeAreaView: ({ children }: { children: React.ReactNode }) => R.createElement(View, null, children), useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../src/components/nx/Shell', () => {
  const R = require('react');
  const { View } = require('react-native');
  return { NxScreen: ({ children }: { children: React.ReactNode }) => R.createElement(View, null, children), useShell: () => ({ notify: (...a: unknown[]) => mockNotify(...a) }) };
});
const mockNotify = jest.fn();
const mockSetPresence = jest.fn(async (_uid: string, _status: string) => { mockCalls.push('online'); });
jest.mock('../src/services/driverService', () => ({ setDriverPresence: (uid: string, status: string) => mockSetPresence(uid, status) }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));
jest.mock('../src/services/locationService', () => ({ getCurrentPosition: async () => null }));
jest.mock('../src/services/callables', () => ({ ActionError: class ActionError extends Error {} }));
const mockStartDuty = jest.fn(async (_shiftId: string) => { mockCalls.push('startDuty'); });
jest.mock('../src/services/dutySwitch', () => ({ startDutyShift: (id: string) => mockStartDuty(id) }));
jest.mock('../src/services/verificationService', () => ({
  SLOTS: [
    { slot: 'selfie', label: 'Driver Selfie', hint: 'Face the camera.' },
    { slot: 'front', label: 'Vehicle Front', hint: 'Front.' },
    { slot: 'rear', label: 'Vehicle Rear', hint: 'Rear.' },
    { slot: 'interior', label: 'Dashboard / Interior', hint: 'Dashboard.' },
  ],
  createCaptureSession: jest.fn(async () => ({ sessionId: 'sess1', expiresAtMs: Date.now() + 900000, vehicleNumber: 'TN00AB0000' })),
  getSlotChallenge: jest.fn(async (_session: string, slot: string) => {
    mockCalls.push('getSlotChallenge');
    return { slot, instruction: 'Hold the phone at eye level', code: '4321', expiresAtMs: Date.now() + 180000, storagePath: `drivers/d/x/${slot}.jpg` };
  }),
  uploadCapture: jest.fn(() => {
    mockCalls.push('upload:start');
    return new Promise<void>((resolve, reject) => {
      mockFinishUpload = () => { mockCalls.push('upload:done'); resolve(); };
      mockFailUpload = reject;
    });
  }),
  submitCapturePhoto: jest.fn(async () => { mockCalls.push('submit'); return { accepted: true, flagged: false }; }),
  finalizeVehicleVerification: jest.fn(async () => ({ ok: true, flagged: false })),
}));

let mockShifts: unknown[] = [];
let mockBookings: unknown[] = [];
jest.mock('../src/context/DriverData', () => ({ useDriverData: () => ({ shifts: mockShifts, bookings: mockBookings, account: { driver: { id: 'd1' } } }) }));

import { PreTripScreen } from '../src/screens/PreTripScreen';
const service = require('../src/services/verificationService');

type Tree = renderer.ReactTestRenderer;
const flush = () => act(async () => { await new Promise((r) => setImmediate(r)); });
const textOf = (tree: Tree) => tree.root.findAll((n) => (n.type as unknown) === 'Text').map((n) => [n.props.children].flat().filter((c) => typeof c === 'string' || typeof c === 'number').join('')).join(' | ');
const pressable = (tree: Tree, match: (p: Record<string, any>) => boolean) => tree.root.findAll((n) => typeof n.props.onPress === 'function' && match(n.props))[0]!;
const button = (tree: Tree, title: string) => pressable(tree, (p) => p.title === title);

const mounted: Tree[] = [];
async function mount(params: { shiftId?: string; bookingId?: string }) {
  const navigation = { navigate: jest.fn(), goBack: jest.fn(), canGoBack: () => true };
  let tree!: Tree;
  await act(async () => { tree = renderer.create(<PreTripScreen route={{ key: 'k', name: 'PreTrip', params } as never} navigation={navigation as never} />); });
  mounted.push(tree);
  return { tree, navigation };
}

/** Start the check, open the selfie camera and press the shutter; the upload is left unfinished. */
async function shootSelfie(tree: Tree) {
  await act(async () => { button(tree, 'Start photo check').props.onPress(); });
  await flush();
  await act(async () => { pressable(tree, (p) => p.accessibilityLabel === 'Take Driver Selfie photo').props.onPress(); });
  await flush();
  const cameraText = textOf(tree);
  await act(async () => { button(tree, 'Capture selfie').props.onPress(); });
  await flush();
  return cameraText;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCalls.length = 0;
  mockShifts = [{ id: 'sh1', status: 'Scheduled', verified: false, cityName: 'Theni', vehicleNumber: 'TN00AB0000' }];
  mockBookings = [{ id: 't1', bookingId: 'NT-1', status: 'Assigned', subStatus: 'Not Started', verificationSubmitted: false, pickup: { address: 'Theni' } }];
});

afterEach(() => {
  while (mounted.length) {
    const t = mounted.pop()!;
    act(() => t.unmount());
  }
});

it('local duty: the photo is submitted only after the upload has finished', async () => {
  const { tree } = await mount({ shiftId: 'sh1' });
  const camera = await shootSelfie(tree);
  expect(camera).toContain('Take your selfie');
  expect(camera).not.toMatch(/Live camera|STEP|4321|Hold the phone|s left/);
  expect(mockCalls).toEqual(['getSlotChallenge', 'takePicture', 'upload:start']);
  expect(service.submitCapturePhoto).not.toHaveBeenCalled();

  await act(async () => { mockFinishUpload(); });
  await flush();
  expect(mockCalls).toEqual(['getSlotChallenge', 'takePicture', 'upload:start', 'upload:done', 'submit']);
  expect(service.submitCapturePhoto).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'sess1', slot: 'selfie', storagePath: 'drivers/d/x/selfie.jpg' }));
  act(() => tree.unmount());
});

it('a failed upload is never submitted, and the retake uses a new upload path', async () => {
  const { tree } = await mount({ shiftId: 'sh1' });
  await shootSelfie(tree);
  await act(async () => { mockFailUpload(Object.assign(new Error('denied'), { code: 'storage/unauthorized' })); });
  await flush();
  expect(service.submitCapturePhoto).not.toHaveBeenCalled();

  await act(async () => { button(tree, 'Capture selfie').props.onPress(); });
  await flush();
  expect(service.getSlotChallenge).toHaveBeenCalledTimes(2);
  await act(async () => { mockFinishUpload(); });
  await flush();
  expect(service.submitCapturePhoto).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
});

it('local duty: one selfie finishes the check, with no odometer field and none sent', async () => {
  const { tree, navigation } = await mount({ shiftId: 'sh1' });
  await shootSelfie(tree);
  await act(async () => { mockFinishUpload(); });
  await flush();
  expect(textOf(tree)).toContain('1 of 1 photo');
  expect(textOf(tree)).not.toMatch(/odometer|Vehicle Front/i);
  await act(async () => { button(tree, 'Submit verification').props.onPress(); });
  await flush();
  expect(service.finalizeVehicleVerification).toHaveBeenCalledWith('sess1', undefined);
  expect(mockStartDuty).toHaveBeenCalledWith('sh1');
  // The selfie was asked by the On Duty switch: once it is in, the duty starts and the driver is on duty.
  expect(mockSetPresence).toHaveBeenCalledWith('d1', 'Online');
  expect(mockCalls.slice(-2)).toEqual(['startDuty', 'online']);
  expect(mockNotify).not.toHaveBeenCalled();
  expect(navigation.navigate).toHaveBeenCalledWith('Tabs', { screen: 'Local' });
  act(() => tree.unmount());
});

it('local duty: a duty the server refuses still puts the driver on duty, and says why orders cannot reach them', async () => {
  mockStartDuty.mockImplementationOnce(async () => { throw new (require('../src/services/callables').ActionError)('Your fleet partner account is not active.'); });
  const { tree, navigation } = await mount({ shiftId: 'sh1' });
  await shootSelfie(tree);
  await act(async () => { mockFinishUpload(); });
  await flush();
  await act(async () => { button(tree, 'Submit verification').props.onPress(); });
  await flush();
  expect(mockSetPresence).toHaveBeenCalledWith('d1', 'Online');
  expect(mockNotify).toHaveBeenCalledWith('error', 'You are on duty, but orders cannot reach you yet: Your fleet partner account is not active.');
  expect(navigation.navigate).toHaveBeenCalledWith('Tabs', { screen: 'Local' });
  act(() => tree.unmount());
});

it('a trip still asks for four photos and the odometer, and still shows the instruction and code', async () => {
  const { tree } = await mount({ bookingId: 't1' });
  const camera = await shootSelfie(tree);
  expect(camera).toContain('Live camera');
  expect(camera).toContain('4321');
  expect(camera).toMatch(/STEP .*1.* OF .*4|STEP 1 OF 4/);
  await act(async () => { mockFinishUpload(); });
  await flush();
  const text = textOf(tree);
  expect(text).toContain('Vehicle Front');
  expect(text).toContain('Starting odometer reading');
  expect(button(tree, 'Submit verification').props.disabled).toBe(true);
  act(() => tree.unmount());
});
