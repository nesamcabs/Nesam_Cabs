import { gateDecision, gateRules, rideRunning } from '../src/utils/deviceGate';

const ok = { developerOn: false, permitted: true, locationOn: true };
const idle = { running: false, onDuty: false };
const both = gateRules({ requireLocation: true, blockDeveloperOptions: true });

test('both checks are off until the office switches them on', () => {
  const d = gateDecision(gateRules(undefined), { developerOn: true, permitted: false, locationOn: false }, idle);
  expect(d).toEqual({ block: null, logout: false, askLocation: false });
});

test('location off blocks the app and asks Android to switch it on', () => {
  expect(gateDecision(both, { ...ok, locationOn: false }, idle)).toEqual({ block: 'location', logout: false, askLocation: true });
  expect(gateDecision(both, { ...ok, permitted: false }, idle).block).toBe('permission');
});

test('"only on duty" leaves an offline driver alone', () => {
  const duty = gateRules({ requireLocation: true, locationCheck: 'duty' });
  const off = { ...ok, locationOn: false };
  expect(gateDecision(duty, off, idle).block).toBeNull();
  expect(gateDecision(duty, off, { running: false, onDuty: true }).block).toBe('location');
});

test('developer options block, or log out when the office chose that', () => {
  const on = { ...ok, developerOn: true };
  expect(gateDecision(both, on, idle)).toMatchObject({ block: 'developer', logout: false });
  const logout = gateRules({ blockDeveloperOptions: true, developerOptionsAction: 'logout' });
  expect(gateDecision(logout, on, idle)).toMatchObject({ block: null, logout: true });
});

test('a ride in progress is never blocked or logged out', () => {
  const logout = gateRules({ requireLocation: true, blockDeveloperOptions: true, developerOptionsAction: 'logout' });
  const d = gateDecision(logout, { developerOn: true, permitted: true, locationOn: false }, { running: true, onDuty: true });
  expect(d).toEqual({ block: null, logout: false, askLocation: true });
});

test('an assigned ride not yet started is not in progress', () => {
  expect(rideRunning([{ status: 'Assigned', subStatus: 'Not Started' }, { status: 'Completed' }])).toBe(false);
  expect(rideRunning([{ status: 'Assigned', subStatus: 'Reached Pickup' }])).toBe(true);
  expect(rideRunning([{ status: 'Ongoing' }])).toBe(true);
});
