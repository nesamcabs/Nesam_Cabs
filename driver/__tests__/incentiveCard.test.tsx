import React from 'react';
import { act, create } from 'react-test-renderer';
import { IncentiveCard, progressLine } from '../src/components/nx/IncentiveCard';
import { callFunction } from '../src/services/callables';

jest.mock('expo-font', () => ({ useFonts: () => [true, null], isLoaded: () => true, isLoading: () => false, loadAsync: jest.fn(), processFontFamily: (f: string) => f }));
jest.mock('../src/services/callables', () => ({ callFunction: jest.fn() }));

const slabs = [{ at: 10, bonus: 500 }, { at: 20, bonus: 1200 }];
const item = { kind: 'trips', title: 'Trips bonus', tiers: slabs, unit: 'trips' as const, done: 12, earned: 500, note: '', services: 'All trips' };

async function show(answer: unknown) {
  (callFunction as jest.Mock).mockImplementation(() => (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)));
  let tree!: ReturnType<typeof create>;
  await act(async () => { tree = create(<IncentiveCard refresh={0} />); });
  const text = JSON.stringify(tree.toJSON());
  await act(async () => tree.unmount());
  return text;
}

it('says how far the next slab is', () => {
  expect(progressLine({ tiers: slabs, unit: 'trips', done: 6 })).toBe('6 of 10 trips · 4 more for ₹500');
  expect(progressLine({ tiers: slabs, unit: 'trips', done: 12 })).toBe('12 of 20 trips · 8 more for ₹1,200');
  expect(progressLine({ tiers: slabs, unit: 'trips', done: 25 })).toBe('25 trips done');
});

it('shows the slabs and what is reached', async () => {
  const text = await show({ week: { startMs: Date.UTC(2026, 11, 6, 18, 30), endMs: Date.UTC(2026, 11, 13, 18, 30), stopped: '', onlyBiggest: false, items: [item] }, month: null });
  expect(text).toContain('Incentives');
  expect(text).toContain('₹1,200');
  expect(text).toContain('so far');
});

it('is not there when there is nothing, or the server is older', async () => {
  expect(await show({ week: null, month: null })).toBe('null');
  expect(await show(new Error('not-found'))).toBe('null');
});
