/* eslint-disable import/first, @typescript-eslint/no-require-imports -- jest.mock() calls must precede the imports they replace, and mocks need require() */
// The sign-up: what do you drive → driver → vehicle → agreement. A bike is asked for no permit or FC, a fleet's driver for
// no vehicle, and nothing is sent until the agreement is ticked.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

jest.mock('react-native-safe-area-context', () => {
  const R = require('react');
  const { View } = require('react-native');
  return { SafeAreaView: ({ children }: { children: React.ReactNode }) => R.createElement(View, null, children) };
});
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../src/components/KeyboardAvoid', () => ({ KeyboardAvoid: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../src/components/nx/Brand', () => ({ NxBrand: () => null, NxLogo: () => null }));
jest.mock('../src/services/callables', () => ({ ActionError: class ActionError extends Error {}, callFunction: jest.fn(async () => ({ missing: [] })) }));
jest.mock('../src/services/driverService', () => ({ registerDriver: jest.fn(), resubmitDriverDocuments: jest.fn() }));
jest.mock('../src/services/backend', () => ({ callPublicBackend: jest.fn(async () => { throw new Error('not published'); }) }));
jest.mock('../src/services/storageService', () => ({ pickImage: jest.fn(), uploadDriverImage: jest.fn(), describeUploadError: () => '', uriToBlob: jest.fn() }));

import { RegistrationScreen } from '../src/screens/RegistrationScreen';
import type { RegistrationData } from '../src/types/driver';

const blank = (): RegistrationData => ({
  profile: { name: '', phone: '+91 98765 43210', email: '', photoUrl: '', dob: '', gender: '', address: '', city: '', pincode: '', emergencyContactName: '', emergencyContact: '' },
  identity: { aadhaarNumber: '', aadhaarFrontUrl: '', aadhaarBackUrl: '', panNumber: '', panPhotoUrl: '' },
  license: { number: '', expiryDate: '', frontPhotoUrl: '', backPhotoUrl: '' },
  vehicle: { vehicleNumber: '', vehicleType: 'Sedan', make: '', model: '', year: '', color: '', capacity: 4, fuelType: 'Diesel', rcNumber: '', rcDocUrl: '', rcBackDocUrl: '', insuranceNumber: '', insuranceExpiry: '', insuranceDocUrl: '', fitnessExpiry: '', fitnessDocUrl: '', statePermitNumber: '', permitExpiry: '', statePermitDocUrl: '', frontPhotoUrl: '', rearPhotoUrl: '', sidePhotoUrl: '', interiorPhotoUrl: '', roofCarrierPhotoUrl: '' },
  bank: { accountHolder: '', accountNumber: '', ifsc: '', bankName: '', upiId: '' },
});

const flush = () => act(async () => { await new Promise((r) => setImmediate(r)); });
let tree: renderer.ReactTestRenderer;
const words = () => JSON.stringify(tree.toJSON());
const press = async (label: string) => {
  const hit = tree.root.findAll((n) => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0];
  if (!hit) throw new Error(`No button "${label}"`);
  await act(async () => { hit.props.onPress(); });
  await flush();
};
const open = async (extra: Partial<React.ComponentProps<typeof RegistrationScreen>> = {}) => {
  await act(async () => { tree = renderer.create(<RegistrationScreen uid="d1" mode="signup" initial={blank()} {...extra} />); });
  await flush();
};

afterEach(async () => {
  await act(async () => { tree.unmount(); });
  await require('@react-native-async-storage/async-storage').clear();
});

it('asks what the driver drives first, then shows the driver form with the licence front and back', async () => {
  await open();
  expect(words()).toContain('What do you drive?');
  await press('Cab');
  expect(words()).toContain('Add driver');
  for (const label of ['Camera Driver selfie', 'Scan Driving licence front', 'Scan Driving licence back']) {
    expect(tree.root.findAll((n) => n.props.accessibilityLabel === label).length).toBeGreaterThan(0);
  }
  // Nothing filled: the next step is not opened.
  await press('Next: Vehicle');
  expect(words()).toContain('Please fix the fields marked in red.');
}, 60000);

it('a bike is asked for no permit or FC; a cab is', async () => {
  const filled = blank();
  filled.profile = { ...filled.profile, name: 'Test Rider', photoUrl: 'u' };
  filled.license = { number: 'TN01 20190012345', expiryDate: '2099-01-01', frontPhotoUrl: 'u', backPhotoUrl: 'u' };
  filled.identity = { ...filled.identity, aadhaarNumber: '234123412346', aadhaarFrontUrl: 'u', aadhaarBackUrl: 'u' };
  for (const [kind, asked] of [['Bike', false], ['Cab', true]] as const) {
    await open({ initial: filled });
    await press(kind);
    await press('Next: Vehicle');
    expect(words()).toContain('Register new vehicle');
    expect(words().includes('Fitness certificate (FC)')).toBe(asked);
    expect(words().includes('Permit valid till')).toBe(asked);
    expect(words().includes('Back photo')).toBe(!asked);
    await act(async () => { tree.unmount(); });
    await require('@react-native-async-storage/async-storage').clear();
  }
  await open();
}, 60000);

it('a fleet driver has no bike / auto / cab question and no vehicle step', async () => {
  await open({ fleetDriver: true });
  expect(words()).not.toContain('What do you drive?');
  expect(words()).toContain('Add driver');
  expect(words()).not.toContain('Next: Vehicle');
  expect(words()).toContain('Next: Agreement');
}, 60000);
