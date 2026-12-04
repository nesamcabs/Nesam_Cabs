/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// Notice popups and the ride request: a duty that rings on the request has no popup or tone of its own, and other popups wait
// until the request closes.
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import type { DriverNotification } from '../src/types/driver';

const mockTone = jest.fn();
jest.mock('../src/services/notificationService', () => ({ playTone: (...a: unknown[]) => mockTone(...a) }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));

import { NO_REQUESTS, NotificationPopups, type RideRequests } from '../src/components/NotificationPopups';

const notice = (over: Partial<DriverNotification> = {}): DriverNotification => ({
  id: 'n1', title: 'New trip available', message: 'A → B', time: '', read: false, createdAtMs: Date.now(), category: 'bookings', severity: 'info', sound: 'new_booking',
  bookingId: 'b1', bookingCode: 'NT-1', ctaLabel: 'View trip', ctaPage: 'marketplace', popup: true, ...over,
});

describe('popups while a ride request is on', () => {
  let tree: renderer.ReactTestRenderer;
  const page = (notifications: DriverNotification[], requests: RideRequests) => <NotificationPopups notifications={notifications} requests={requests} onOpen={() => undefined} onRead={() => undefined} />;
  const draw = (notifications: DriverNotification[], requests: RideRequests = NO_REQUESTS) => act(() => tree.update(page(notifications, requests)));
  const text = () => JSON.stringify(tree.toJSON() ?? '');
  beforeEach(() => {
    jest.useFakeTimers();
    mockTone.mockClear();
    act(() => {
      tree = renderer.create(page([], NO_REQUESTS));
    });
  });
  afterEach(() => {
    act(() => tree.unmount());
    jest.useRealTimers();
  });

  it('shows a new duty that does not ring', () => {
    draw([notice()]);
    expect(text()).toContain('New trip available');
    expect(mockTone).toHaveBeenCalledTimes(1);
  });

  it('shows a quiet inbox entry too', () => {
    draw([notice({ popup: false, title: 'Office message' })]);
    expect(text()).toContain('Office message');
  });

  it('is silent about a duty that rings on the request, also just after it is answered', () => {
    const on: RideRequests = { open: true, duties: ['b1'] };
    draw([], on);
    draw([notice()], on);
    expect(text()).not.toContain('New trip available');
    draw([notice()], NO_REQUESTS);
    expect(text()).not.toContain('New trip available');
    // The notice of a duty answered a moment ago arrives late.
    draw([notice({ id: 'n2' }), notice()], NO_REQUESTS);
    expect(text()).not.toContain('New trip available');
    expect(mockTone).not.toHaveBeenCalled();
  });

  it('is silent while the duty waits for its turn to ring', () => {
    const waiting: RideRequests = { open: false, duties: ['b1'] };
    draw([], waiting);
    draw([notice()], waiting);
    expect(text()).not.toContain('New trip available');
    expect(mockTone).not.toHaveBeenCalled();
  });

  it('drops a popup whose duty starts to ring', () => {
    draw([notice()]);
    expect(text()).toContain('New trip available');
    draw([notice()], { open: true, duties: ['b1'] });
    draw([notice()], NO_REQUESTS);
    expect(text()).not.toContain('New trip available');
  });

  it('keeps every other popup for when the request closes', () => {
    const on: RideRequests = { open: true, duties: ['b1'] };
    const other = [notice({ id: 'n2', title: 'New airport duty', bookingId: 'b2' }), notice({ id: 'n3', title: 'Trip cancelled', category: 'trips', severity: 'warning', ctaPage: 'trip', bookingId: 'b3' })];
    draw([], on);
    draw(other, on);
    expect(text()).not.toContain('Trip cancelled');
    expect(text()).not.toContain('New airport duty');
    draw(other, NO_REQUESTS);
    expect(text()).toContain('Trip cancelled');
    expect(text()).toContain('New airport duty');
  });

  it('still says when the same duty is given to this driver', () => {
    draw([], { open: true, duties: ['b1'] });
    draw([], NO_REQUESTS);
    draw([notice({ id: 'n2', title: 'Trip assigned to you', ctaPage: 'trip' })], NO_REQUESTS);
    expect(text()).toContain('Trip assigned to you');
  });
});
