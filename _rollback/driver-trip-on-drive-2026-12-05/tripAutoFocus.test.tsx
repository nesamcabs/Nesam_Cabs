/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// An assigned duty never opens its trip page by itself; a refresh keeps the driver on the page they were on.
import React from 'react';
import renderer, { act } from 'react-test-renderer';

let mockRoute: { name: string; params?: object } = { name: 'Local' };
let mockListener: () => void = () => undefined;
const mockNavigate = jest.fn((name: string, params: object) => {
  mockRoute = { name, params };
  mockListener();
});
jest.mock('../src/navigation/navigationRef', () => ({
  navigationRef: {
    isReady: () => true,
    getCurrentRoute: () => mockRoute,
    navigate: (name: string, params: object) => mockNavigate(name, params),
    addListener: (_event: string, listener: () => void) => {
      mockListener = listener;
      return () => undefined;
    },
  },
}));
jest.mock('../src/context/DriverData', () => ({ useDriverData: () => ({ nextTrip: { id: 't1' } }) }));

import { TripAutoFocus } from '../src/navigation/TripAutoFocus';

let tree: renderer.ReactTestRenderer | null = null;
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
// A page load always starts on Drive.
const load = async () => {
  if (tree) await act(async () => tree!.unmount());
  mockRoute = { name: 'Local' };
  mockNavigate.mockClear();
  await act(async () => { tree = renderer.create(<TripAutoFocus />); });
  await wait();
};
const goTo = async (name: string, params?: object) => {
  await act(async () => {
    mockRoute = { name, params };
    mockListener();
  });
  await wait();
};

it('leaves an assigned duty on Drive until the driver starts it, and keeps the page over a refresh', async () => {
  await load();
  expect(mockNavigate).not.toHaveBeenCalled();

  // Slid to start on Drive, then refreshed on the trip page: back to it.
  await goTo('TripFlow', { bookingId: 't1' });
  await load();
  expect(mockNavigate).toHaveBeenCalledWith('TripFlow', { bookingId: 't1' });

  // Left for Drive, then refreshed: stays on Drive.
  await goTo('Local');
  await load();
  expect(mockNavigate).not.toHaveBeenCalled();
});
