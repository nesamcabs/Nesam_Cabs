/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// A whole trip runs inside the Drive tab: the map until the driver starts it, then its steps until the summary is closed.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

const mockGoTab = jest.fn();
let mockTrip: Record<string, unknown>;
jest.mock('../src/navigation/navItems', () => ({ goTab: (...a: unknown[]) => mockGoTab(...a) }));
jest.mock('../src/context/DriverData', () => ({ useDriverData: () => ({ bookings: [mockTrip], upcomingTrips: mockTrip.status === 'Completed' ? [] : [mockTrip], activeTrip: mockTrip.status === 'Completed' ? null : mockTrip, rules: { startWindowMs: 3 * 3600000 } }) }));
jest.mock('../src/hooks/useNow', () => ({ useNow: () => Date.now() }));
jest.mock('../src/components/nx/DriveHome', () => ({ DriveHome: 'DriveMap' }));
jest.mock('../src/screens/TripFlowScreen', () => ({ DriveTrip: 'DriveTrip', TripFlowScreen: 'TripFlowScreen' }));

import { DriveScreen, TripPage } from '../src/screens/DriveScreen';
import { closeDriveTrip, openOnDrive } from '../src/services/driveTrip';

let tree: renderer.ReactTestRenderer;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const shows = (name: string) => tree.root.findAll((n) => (n.type as unknown) === name).length === 1;
const duty = (over: Record<string, unknown> = {}) => ({ id: 't1', status: 'Assigned', subStatus: 'Not Started', verificationSubmitted: false, localMode: null, pickupAt: new Date(Date.now() + 3600000), ...over });
const draw = async () => {
  await act(async () => { tree = renderer.create(<DriveScreen />); });
  await flush();
};

afterEach(async () => {
  await act(async () => {
    closeDriveTrip();
    tree.unmount();
  });
});

it('is the map until the trip is started, then the trip, through to its closed summary', async () => {
  mockTrip = duty();
  await draw();
  expect(shows('DriveMap')).toBe(true);

  await act(async () => openOnDrive('t1'));
  expect(shows('DriveTrip')).toBe(true);

  // Ended: the summary stays on Drive until the driver closes it.
  mockTrip = duty({ status: 'Completed', subStatus: 'Trip Ended' });
  await act(async () => { tree.update(<DriveScreen />); });
  expect(shows('DriveTrip')).toBe(true);
  await act(async () => closeDriveTrip());
  expect(shows('DriveMap')).toBe(true);
});

it('keeps the "Slide to Start Trip" panel first even once the pickup time has come', async () => {
  mockTrip = duty({ pickupAt: new Date(Date.now() - 60000) });
  await draw();
  expect(shows('DriveMap')).toBe(true);
  // The start steps open only after the slide.
  await act(async () => openOnDrive('t1'));
  expect(shows('DriveTrip')).toBe(true);
});

it('shows a trip already under way without being asked', async () => {
  mockTrip = duty({ status: 'Ongoing', subStatus: 'Trip Started', verificationSubmitted: true });
  await draw();
  expect(shows('DriveTrip')).toBe(true);
});

it('has no second page for an open duty: Drive for the one it runs, else its card on My Trips', async () => {
  mockTrip = duty();
  const page = (params: object) => <TripPage {...({ route: { params }, navigation: {} } as never)} />;
  await act(async () => { tree = renderer.create(page({ bookingId: 't1' })); });
  expect(mockGoTab).toHaveBeenCalledWith('Local');
  mockGoTab.mockClear();
  await act(async () => { tree.update(page({ bookingId: 't1', detailsOnly: true })); });
  expect(mockGoTab).toHaveBeenCalledWith('Trip', { tab: 'upcoming' });
  expect(shows('TripFlowScreen')).toBe(false);
});
