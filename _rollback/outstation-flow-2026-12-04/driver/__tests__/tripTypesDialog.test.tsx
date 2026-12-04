/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
import React from 'react';
import renderer, { act } from 'react-test-renderer';

let mockDriverData: Record<string, unknown> = {};
let mockOff: string[] = [];
const mockUpdateDrivePrefs = jest.fn((_driverId: string, change: (p: { off: string[]; places: unknown[] }) => { off: string[] }) => {
  mockOff = change({ off: mockOff, places: [] }).off;
  return Promise.resolve();
});

jest.mock('../src/context/DriverData', () => ({ useDriverData: () => mockDriverData }));
jest.mock('../src/services/drivePrefs', () => ({
  useDrivePrefs: () => ({ off: mockOff, places: [] }),
  updateDrivePrefs: (driverId: string, change: (p: { off: string[]; places: unknown[] }) => { off: string[] }) => mockUpdateDrivePrefs(driverId, change),
}));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../src/components/nx/Dialog', () => ({
  NxDialog: ({ eyebrow, title, children, footer }: { eyebrow?: string; title: string; children: React.ReactNode; footer?: React.ReactNode }) => {
    const { View, Text } = jest.requireActual('react-native');
    return (
      <View>
        {eyebrow ? <Text>{eyebrow}</Text> : null}
        <Text>{title}</Text>
        {children}
        {footer}
      </View>
    );
  },
}));

import { TripTypesDialog } from '../src/components/nx/TripTypesDialog';
import { TRIP_NAMES } from '../src/utils/tripName';

const textOf = (root: renderer.ReactTestInstance) =>
  root
    .findAll((n) => typeof n.type === 'string' && n.type === 'Text')
    .map((n) => (Array.isArray(n.props.children) ? n.props.children.join('') : String(n.props.children ?? '')))
    .join('\n');

beforeEach(() => {
  mockOff = [];
  mockUpdateDrivePrefs.mockClear();
});

describe('TripTypesDialog', () => {
  it('keeps owner-drivers on the simple Trip types list and saves toggled preferences', () => {
    mockDriverData = {
      account: {
        driver: { id: 'owner1', vendorId: '', presenceStatus: 'Online', fleetSuspended: false },
        vehicle: { vehicleNumber: 'TN33AA1111', vehicleType: 'Sedan' },
      },
      vehicleMissing: false,
    };
    const onClose = jest.fn();
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<TripTypesDialog driverId="owner1" onClose={onClose} />);
    });

    const body = textOf(tree.root);
    expect(body).toContain('Trip types');
    expect(body).not.toContain('Fleet Drive Controls');

    const localSwitch = tree.root.findByProps({ accessibilityLabel: 'Local trips' });
    act(() => { localSwitch.props.onPress(); });

    const saveBtn = tree.root.findByProps({ accessibilityLabel: 'Save' });
    act(() => { saveBtn.props.onPress(); });

    expect(mockUpdateDrivePrefs).toHaveBeenCalledTimes(1);
    expect(mockOff).toEqual(['Local']);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows a vendor driver which duty types the office has on or off, with nothing to change', () => {
    // Switches once saved on the phone: they must not count for a vendor driver any more.
    mockOff = [...TRIP_NAMES];
    mockDriverData = {
      account: {
        driver: { id: 'drv1', vendorId: 'ven1', vendorName: 'Sri Murugan Travels', presenceStatus: 'Online', fleetSuspended: false },
        // A vendor driver registers no vehicle of their own: the profile is blank, with Sedan filled in by default.
        vehicle: { vehicleNumber: '', vehicleType: 'Sedan' },
      },
      pairedCar: { number: 'TN38CD4321', category: 'SUV', model: 'Toyota Innova', seats: 7, fuel: 'Diesel' },
      vehicleMissing: false,
      dutyTypesOff: ['Local', 'Airport'],
    };
    const onClose = jest.fn();
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<TripTypesDialog driverId="drv1" onClose={onClose} />);
    });

    const body = textOf(tree.root);
    // No heading over the card: neither the fleet's name nor the popup's title is shown (the title is only read out).
    expect(body).not.toContain('Sri Murugan Travels');
    // The paired car is shown, never the blank profile's default.
    expect(body).toContain('TN38CD4321');
    expect(body).toContain('SUV');
    expect(body).not.toContain('Sedan');
    for (const gone of ['ACTIVE SERVICES', 'LIVE RINGING', 'BOOKINGS']) expect(body).not.toContain(gone);
    expect(body).not.toContain('The NESAM office sets these.');
    for (const name of TRIP_NAMES) {
      const state = ['Local', 'Airport'].includes(name) ? 'off' : 'on';
      expect(tree.root.findAll((n) => typeof n.type === 'string' && n.props.accessibilityLabel === `${name} trips: ${state}`)).toHaveLength(1);
    }
    expect(tree.root.findAll((n) => n.props?.accessibilityRole === 'switch' || n.props?.accessibilityRole === 'radio')).toHaveLength(0);
    for (const gone of ['QUICK MODE', 'Fleet Only', 'Duty city', 'Fleet cash', 'Save preferences']) expect(body).not.toContain(gone);

    act(() => { tree.root.findByProps({ accessibilityLabel: 'Done' }).props.onPress(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockUpdateDrivePrefs).not.toHaveBeenCalled();
  });

  it('tells a vendor driver with every type off that fleet trips still arrive', () => {
    mockDriverData = {
      account: {
        driver: { id: 'drv3', vendorId: 'ven1', vendorName: 'Kovai Cabs', presenceStatus: 'Online', fleetSuspended: false },
        vehicle: { vehicleNumber: '', vehicleType: 'Sedan' },
      },
      pairedCar: { number: 'TN38CD4321', category: 'SUV', model: '', seats: 7, fuel: '' },
      vehicleMissing: false,
      dutyTypesOff: [...TRIP_NAMES],
    };
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<TripTypesDialog driverId="drv3" onClose={jest.fn()} />);
    });
    expect(textOf(tree.root)).toContain('No duty type is on for you. Trips assigned directly by Kovai Cabs still arrive in My Trips.');
  });

  it('shows an auto or bike driver no Bookings types', () => {
    mockDriverData = {
      account: { driver: { id: 'drv4', vendorId: 'ven1', vendorName: 'Kovai Cabs', presenceStatus: 'Online', fleetSuspended: false }, vehicle: { vehicleNumber: '', vehicleType: 'Sedan' } },
      pairedCar: { number: 'TN38AU1111', category: 'Auto', model: 'Bajaj RE', seats: 3, fuel: 'CNG' },
      vehicleMissing: false,
      dutyTypesOff: [],
      autoOrBike: true,
    };
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<TripTypesDialog driverId="drv4" onClose={jest.fn()} />);
    });
    const body = textOf(tree.root);
    expect(body).toContain('Local');
    for (const gone of ['One Way', 'Round Trip', 'Multicity', 'Airport']) expect(body).not.toContain(gone);
  });

  it('warns a vendor driver who has no paired vehicle', () => {
    mockDriverData = {
      account: {
        driver: { id: 'drv2', vendorId: 'ven1', vendorName: 'Kovai Cabs', presenceStatus: 'Offline', fleetSuspended: false },
        vehicle: { vehicleNumber: '', vehicleType: 'Sedan' },
      },
      pairedCar: null,
      vehicleMissing: true,
      dutyTypesOff: [],
    };
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<TripTypesDialog driverId="drv2" onClose={jest.fn()} />);
    });

    const body = textOf(tree.root);
    expect(body).toContain('No vehicle paired');
    expect(body).toContain('Ask Kovai Cabs to pair a vehicle with you.');
    expect(body).not.toContain('Sedan');
  });
});
