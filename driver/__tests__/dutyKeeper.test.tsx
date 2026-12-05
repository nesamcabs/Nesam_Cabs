/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// One switch: an on-duty driver with no duty behind it is put right by the app, without a second switch.
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import type { LocalShift } from '../src/types/driver';

const mockSwitchOn = jest.fn();
const mockSelfie = jest.fn();
jest.mock('../src/services/dutySwitch', () => ({
  runningDuty: (shifts: { status: string; paused: boolean }[]) => shifts.find((s) => s.status === 'Active' && !s.paused) ?? null,
  switchDutyOn: (...a: unknown[]) => mockSwitchOn(...a),
}));
jest.mock('../src/navigation/openDutySelfie', () => ({ openDutySelfie: (id: string) => mockSelfie(id) }));
jest.mock('../src/services/callables', () => ({ ActionError: class ActionError extends Error {} }));

import { REPAIR_EVERY_MS, SETTLE_MS, useDutyKeeper } from '../src/hooks/useDutyKeeper';
import { dutyState, retryDuty, setAskedOffDuty, setDutyState } from '../src/services/dutyState';
import { ActionError } from '../src/services/callables';

type Input = Parameters<typeof useDutyKeeper>[0];
const base: Input = { status: 'Online', city: 'Erode', shifts: [], shiftsLoaded: true, busyWithTrip: false };
function Keeper(props: Input) {
  useDutyKeeper(props);
  return null;
}
let tree: renderer.ReactTestRenderer;
const mount = (over: Partial<Input> = {}) => act(() => { tree = renderer.create(<Keeper {...base} {...over} />); });
const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  jest.useFakeTimers();
  mockSwitchOn.mockReset().mockResolvedValue({ kind: 'on' });
  mockSelfie.mockReset();
  setAskedOffDuty(false);
  setDutyState({ phase: 'idle' });
});
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

it('starts the duty by itself when the driver is on duty with none running', async () => {
  mount();
  expect(mockSwitchOn).not.toHaveBeenCalled();
  await pass(SETTLE_MS);
  expect(mockSwitchOn).toHaveBeenCalledWith([], 'Erode');
  expect(dutyState()).toEqual({ phase: 'idle' });
});

it('does nothing off duty, with a trip in hand, before the duties are read, or with a duty running', async () => {
  const running = [{ status: 'Active', paused: false } as LocalShift];
  for (const over of [{ status: 'Offline' as const }, { busyWithTrip: true }, { shiftsLoaded: false }, { shifts: running }]) {
    mount(over);
    await pass(SETTLE_MS + REPAIR_EVERY_MS);
    act(() => tree.unmount());
  }
  expect(mockSwitchOn).not.toHaveBeenCalled();
  mount({ status: 'Offline' });
});

it('opens the selfie by itself once, and keeps offering it', async () => {
  mockSwitchOn.mockResolvedValue({ kind: 'selfie', shiftId: 's1' });
  mount();
  await pass(SETTLE_MS);
  await pass(REPAIR_EVERY_MS);
  expect(mockSelfie).toHaveBeenCalledTimes(1);
  expect(dutyState()).toEqual({ phase: 'selfie', shiftId: 's1' });
});

it('offers the selfie again when a running duty’s selfie has been used by a ride', async () => {
  mockSwitchOn.mockResolvedValue({ kind: 'selfie', shiftId: 's1' });
  mount({ shifts: [{ status: 'Active', paused: false, selfieDueAt: new Date(Date.now() - 60000) } as LocalShift] });
  await pass(SETTLE_MS);
  expect(dutyState()).toEqual({ phase: 'selfie', shiftId: 's1' });
  expect(mockSelfie).toHaveBeenCalledTimes(1);
});

it('shows the server’s reason, keeps trying, and tries at once when asked', async () => {
  mockSwitchOn.mockRejectedValue(new ActionError('A local duty already planned for you starts within the hour.'));
  mount();
  await pass(SETTLE_MS);
  expect(dutyState()).toEqual({ phase: 'blocked', reason: 'A duty already planned for you starts within the hour.' });
  await pass(REPAIR_EVERY_MS);
  expect(mockSwitchOn).toHaveBeenCalledTimes(2);
  mockSwitchOn.mockResolvedValue({ kind: 'on' });
  await act(async () => retryDuty());
  await pass(0);
  expect(mockSwitchOn).toHaveBeenCalledTimes(3);
  expect(dutyState()).toEqual({ phase: 'idle' });
});

it('never starts a duty after the driver has asked to go off duty', async () => {
  mount();
  setAskedOffDuty(true);
  await pass(SETTLE_MS);
  expect(mockSwitchOn).not.toHaveBeenCalled();
});
