/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// Priority Dispatch in the vendor app: the vendor's own offers become duties to accept, a decline and the countdown go to the
// server, and a priority duty is open to the vendor at once (the release waves of ordinary posts do not hold it back).
import React from 'react';
import renderer, { act } from 'react-test-renderer';

const mockCall = jest.fn();
const mockWhere = jest.fn((...a: unknown[]) => a);
let mockDocs: Record<string, unknown>[] = [];
let mockListenError = false;

jest.mock('../src/services/callables', () => ({
  callFunction: (...args: unknown[]) => mockCall(...args),
  ActionError: class ActionError extends Error {},
}));
jest.mock('../src/config/firebase', () => ({ auth: { currentUser: { uid: 'ven1' } }, db: {}, storage: {} }));
jest.mock('firebase/firestore', () => ({
  addDoc: jest.fn(), collection: jest.fn(), deleteDoc: jest.fn(), doc: jest.fn(), getDoc: jest.fn(), getDocs: jest.fn(), increment: jest.fn(),
  limit: jest.fn(), orderBy: jest.fn(), query: jest.fn(), runTransaction: jest.fn(), serverTimestamp: jest.fn(), setDoc: jest.fn(),
  updateDoc: jest.fn(), writeBatch: jest.fn(), Timestamp: { fromMillis: jest.fn(), now: jest.fn() },
  where: (...args: unknown[]) => mockWhere(...args),
  onSnapshot: (_q: unknown, next: (s: unknown) => void, error: (e: Error) => void) => {
    if (mockListenError) error(new Error('permission-denied'));
    else next({ docs: mockDocs.map((d) => ({ data: () => d })) });
    return () => undefined;
  },
}));
jest.mock('../src/context/VendorData', () => ({ useVendorData: () => ({ ops: { vendorReleaseSeconds: 900 } }) }));
jest.mock('../src/context/Inbox', () => ({ useInbox: () => ({}) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
jest.mock('../src/hooks/useOwnPosition', () => ({ useOwnPosition: () => ({ position: null }), distanceAway: () => '', askForPosition: jest.fn() }));
jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));

import { ActionError } from '../src/services/callables';
import { declinePriorityOffer, mapMarketTrip, subscribeToMyPriorityOffers, tickPriorityDispatch, type TakenPriorityOffer } from '../src/services/vendorService';
import { DutyRow } from '../src/screens/trips/parts';
import type { MarketTrip } from '../src/types/operations';

const NOW = Date.parse('2026-11-29T12:00:00+05:30');
const stamp = (ms: number) => ({ toDate: () => new Date(ms), toMillis: () => ms });
const card = (id: string) => ({ bookingId: id.toUpperCase(), pickup: { address: 'Theni', city: 'Theni' }, drop: { address: 'Madurai', city: 'Madurai' }, tripType: 'One Way', service: 'Outstation', vehicleCategory: 'Sedan', offeredPayout: 2000, mode: 'accept_offer' });
const offer = (id: string, status: string, over: Record<string, unknown> = {}) => ({ bookingId: id, vendorPartyId: 'ven1', status, stage: 1, cycle: 2, firstStageEndsAt: stamp(NOW + 30_000), updatedAt: stamp(NOW), offer: card(id), ...over });

beforeEach(() => {
  mockCall.mockReset();
  mockWhere.mockClear();
  mockDocs = [];
  mockListenError = false;
});

function listen() {
  let got: { offered: MarketTrip[]; taken: TakenPriorityOffer[] } = { offered: [], taken: [] };
  subscribeToMyPriorityOffers('ven1', (offered, taken) => { got = { offered, taken }; });
  return got;
}

describe('the vendor’s priority offers', () => {
  it('asks for this vendor’s own offers only', () => {
    listen();
    expect(mockWhere).toHaveBeenCalledWith('vendorPartyId', '==', 'ven1');
  });

  it('lists an open offer as a duty to accept, a taken one as taken, and drops the rest', () => {
    mockDocs = [offer('a', 'Offered'), offer('b', 'Offered', { stage: 2 }), offer('c', 'Taken'), offer('d', 'Declined'), offer('e', 'Expired'), offer('f', 'Withdrawn'), offer('g', 'Accepted'), offer('h', 'Offered', { offer: null })];
    const { offered, taken } = listen();
    expect(offered.map((t) => [t.id, t.status, t.offeredPayout, t.priority])).toEqual([
      ['a', 'Open', 2000, { stage: 1, endsAtMs: NOW + 30_000, cycle: 2 }],
      ['b', 'Open', 2000, { stage: 2, endsAtMs: NOW + 30_000, cycle: 2 }],
    ]);
    expect(taken).toEqual([{ id: 'c', bookingId: 'C', atMs: NOW }]);
  });

  it('shows none when the list cannot be read', () => {
    mockListenError = true;
    expect(listen()).toEqual({ offered: [], taken: [] });
  });

  it('a decline goes to the server, and a refusal keeps the server’s words', async () => {
    mockCall.mockResolvedValue({ ok: true });
    await declinePriorityOffer({ id: 'a' });
    expect(mockCall).toHaveBeenCalledWith('declineDispatchOffer', { bookingId: 'a' }, 20000);
    mockCall.mockRejectedValue(new ActionError('Duty already taken.'));
    await expect(declinePriorityOffer({ id: 'a' })).rejects.toThrow('Duty already taken.');
  });

  it('the end of a countdown asks the server to open the duty, and a failure there is not shown', async () => {
    mockCall.mockRejectedValue(new Error('offline'));
    await expect(tickPriorityDispatch('a')).resolves.toBeUndefined();
    expect(mockCall).toHaveBeenCalledWith('priorityDispatchTick', { bookingId: 'a' }, 20000);
  });
});

describe('the duty card', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  // Published just now, with a 15 minute release wave that would hold an ordinary post back from vendors.
  const base = () => mapMarketTrip('a', { ...card('a'), publishedAt: stamp(NOW), pickupAt: stamp(NOW + 5 * 3600_000) });
  const draw = (trip: MarketTrip) => {
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<DutyRow trip={trip} onAction={() => undefined} />); });
    const text = JSON.stringify(tree.toJSON());
    act(() => tree.unmount());
    return text;
  };

  it('a first-group offer counts down and can be accepted or declined at once', () => {
    const text = draw({ ...base(), priority: { stage: 1, endsAtMs: NOW + 30_000, cycle: 1 } });
    expect(text).toContain('Priority duty for you · 30 s before it opens to other partners');
    expect(text).toContain('Decline');
    expect(text).toContain('Accept');
    expect(text).not.toContain('Opens to vendors at');
  });

  it('once open to everyone it has no countdown', () => {
    const text = draw({ ...base(), priority: { stage: 2, endsAtMs: NOW - 1000, cycle: 1 } });
    expect(text).toContain('Priority duty offered to you');
    expect(text).not.toContain('before it opens');
    expect(text).toContain('Accept');
  });

  it('an ordinary post keeps its release wave and has no Decline', () => {
    const text = draw(base());
    expect(text).toContain('Opens to vendors at');
    expect(text).not.toContain('Decline');
    expect(text).not.toContain('Accept');
  });
});
