/* eslint-disable import/first -- jest.mock() calls must precede the imports they replace */
// What the On Duty switch asks the server for, in each state a driver's duty can be in. Every call is checked again by the
// server (functions/test/autoDuty.e2e.test.js runs the same steps there).
const mockCalls: string[] = [];
let mockMade = { shiftId: 'new', verified: false };
let mockEndStatus = 'Ended';
jest.mock('../src/services/localDutyService', () => ({
  createAutoDuty: jest.fn(async (city: string) => { mockCalls.push(`create:${city}`); return mockMade; }),
  localShiftAction: jest.fn(async (id: string, action: string) => { mockCalls.push(`${action}:${id}`); return { ok: true }; }),
  endLocalShift: jest.fn(async (id: string) => { mockCalls.push(`end:${id}`); return { status: mockEndStatus }; }),
}));
jest.mock('../src/services/locationService', () => ({ getCurrentPosition: jest.fn(async () => ({ lat: 10, lng: 77, accuracy: 10 })) }));
jest.mock('../src/services/callables', () => ({ ActionError: class ActionError extends Error {} }));

import { runningDuty, switchDutyOff, switchDutyOn } from '../src/services/dutySwitch';
import type { LocalShift } from '../src/types/driver';
import { selfieValid } from '../src/utils/selfieDue';

const NOW = Date.now();
const HOUR = 3600000;
const duty = (over: Partial<LocalShift>): LocalShift => ({
  id: 's1', status: 'Active', paused: false, endRequested: false, verified: true, startsAt: new Date(NOW - HOUR), endsAt: new Date(NOW + 8 * HOUR), ...over,
} as LocalShift);

beforeEach(() => {
  mockCalls.length = 0;
  mockMade = { shiftId: 'new', verified: false };
  mockEndStatus = 'Ended';
});

it('first On Duty of the day: a duty is made and the selfie is asked before anything starts', async () => {
  expect(await switchDutyOn([], 'Theni', NOW)).toEqual({ kind: 'selfie', shiftId: 'new' });
  expect(mockCalls).toEqual(['create:Theni']);
});

it('later the same day: the new duty already has the selfie and starts at once', async () => {
  mockMade = { shiftId: 'new', verified: true };
  expect(await switchDutyOn([duty({ status: 'Ended' })], '', NOW)).toEqual({ kind: 'on' });
  expect(mockCalls).toEqual(['create:Local area', 'start:new']);
});

it('Off Duty pauses the running duty, and On Duty resumes it with no selfie and no new duty', async () => {
  await switchDutyOff([duty({})], NOW);
  expect(await switchDutyOn([duty({ paused: true })], 'Theni', NOW)).toEqual({ kind: 'on' });
  expect(mockCalls).toEqual(['pause:s1', 'resume:s1']);
});

it('a duty already running is left as it is; Off Duty with none running asks nothing', async () => {
  expect(await switchDutyOn([duty({})], 'Theni', NOW)).toEqual({ kind: 'on' });
  await switchDutyOff([duty({ paused: true })], NOW);
  expect(mockCalls).toEqual([]);
});

it('a planned duty that is due is used instead of making one; one planned for later is left alone', async () => {
  expect(await switchDutyOn([duty({ id: 'p', status: 'Scheduled', verified: false, startsAt: new Date(NOW + 10 * 60000) })], 'Theni', NOW)).toEqual({ kind: 'selfie', shiftId: 'p' });
  expect(mockCalls).toEqual([]);
  await switchDutyOn([duty({ id: 'later', status: 'Scheduled', startsAt: new Date(NOW + 5 * HOUR), endsAt: new Date(NOW + 9 * HOUR) })], 'Theni', NOW);
  expect(mockCalls).toEqual(['create:Theni']);
});

it('a duty whose time is over is closed first; with an order still in hand the driver is told to finish it', async () => {
  const old = duty({ endsAt: new Date(NOW - HOUR) });
  expect(runningDuty([old], NOW)).toBeNull();
  await switchDutyOn([old], 'Theni', NOW);
  expect(mockCalls).toEqual(['end:s1', 'create:Theni']);
  mockCalls.length = 0;
  mockEndStatus = 'Ending';
  await expect(switchDutyOn([old], 'Theni', NOW)).rejects.toThrow('Finish the orders in hand');
  expect(mockCalls).toEqual(['end:s1']);
});

// Admin → Driver verification: more than one selfie a day.
it('a running duty whose selfie has run out asks for a new one before going back on duty', async () => {
  const stale = duty({ paused: true, selfieDueAt: new Date(NOW - 60000) });
  expect(await switchDutyOn([stale], 'Theni', NOW)).toEqual({ kind: 'selfie', shiftId: 's1' });
  expect(mockCalls).toEqual([]);
  const fresh = duty({ paused: true, selfieDueAt: new Date(NOW + HOUR) });
  expect(await switchDutyOn([fresh], 'Theni', NOW)).toEqual({ kind: 'on' });
  expect(mockCalls).toEqual(['resume:s1']);
});

it('with the selfie switched off a duty needs none; an older duty without a due time keeps the old rule', () => {
  expect(selfieValid({ verified: false, selfieDueAt: null }, NOW)).toBe(true);
  expect(selfieValid({ verified: true, selfieDueAt: undefined }, NOW)).toBe(true);
  expect(selfieValid({ verified: false, selfieDueAt: undefined }, NOW)).toBe(false);
  expect(selfieValid({ verified: true, selfieDueAt: new Date(NOW - 1) }, NOW)).toBe(false);
});
