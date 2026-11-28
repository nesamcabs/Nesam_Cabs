// The "~5 km away" chip on duty cards: what it says, and that the vendor's location is never asked for on its own.
import { Platform } from 'react-native';

type Hook = typeof import('../src/hooks/useOwnPosition');

/** A fresh copy of the module with a browser whose location permission is in the given state. */
function browser(permission: 'granted' | 'prompt' | 'denied', answer: 'allow' | 'block' = 'allow') {
  const getCurrentPosition = jest.fn((ok: (p: unknown) => void, fail: (e: unknown) => void) =>
    (answer === 'allow' ? ok({ coords: { latitude: 10.0104, longitude: 77.4768 } }) : fail({ code: 1 })));
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { geolocation: { getCurrentPosition }, permissions: { query: async () => ({ state: permission }) } } });
  let hook!: Hook;
  jest.isolateModules(() => {
    hook = require('../src/hooks/useOwnPosition');
  });
  return { hook, getCurrentPosition };
}

const realOS = Platform.OS;
beforeAll(() => {
  Platform.OS = 'web';
});
afterAll(() => {
  Platform.OS = realOS;
});

describe('pickup distance', () => {
  it('says how far the pickup is as a whole number', () => {
    const { hook } = browser('granted');
    const here = { lat: 10.0104, lng: 77.4768 };
    expect(hook.distanceAway(here, { lat: 10.055, lng: 77.4768 })?.distance).toBe('~5 km');
    expect(hook.distanceAway(here, { lat: 10.012, lng: 77.477 })?.distance).toBe('< 1 km');
    expect(hook.distanceAway(here, {})).toBeUndefined();
    expect(hook.distanceAway(null, { lat: 10, lng: 77 })).toBeUndefined();
  });

  it('does not ask for the location until the vendor presses the button', async () => {
    const { hook, getCurrentPosition } = browser('prompt');
    await hook.lookForPosition();
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(hook.ownPosition()).toEqual({ position: null, canAsk: true });
    hook.askForPosition();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(hook.ownPosition().position).toEqual({ lat: 10.0104, lng: 77.4768 });
  });

  it('reads the location by itself once it is already allowed', async () => {
    const { hook, getCurrentPosition } = browser('granted');
    await hook.lookForPosition();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(hook.ownPosition().position).not.toBeNull();
  });

  it('offers nothing when location is blocked, and says why after a refusal', async () => {
    const blocked = browser('denied');
    await blocked.hook.lookForPosition();
    expect(blocked.getCurrentPosition).not.toHaveBeenCalled();
    expect(blocked.hook.ownPosition()).toEqual({ position: null, canAsk: false });

    const refused = browser('prompt', 'block');
    await refused.hook.lookForPosition();
    const told = jest.fn();
    refused.hook.askForPosition(told);
    expect(told).toHaveBeenCalledWith(expect.stringContaining('Location is blocked'));
    expect(refused.hook.ownPosition()).toEqual({ position: null, canAsk: false });
  });

  it('does nothing in the Android app, which has no location permission', async () => {
    const { hook, getCurrentPosition } = browser('granted');
    Platform.OS = 'android';
    await hook.lookForPosition();
    hook.askForPosition();
    Platform.OS = 'web';
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(hook.ownPosition()).toEqual({ position: null, canAsk: false });
  });
});
