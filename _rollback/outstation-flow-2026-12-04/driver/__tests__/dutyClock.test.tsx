import React, { useEffect } from 'react';
import renderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useDutySince } from '../src/services/dutyClock';

const KEY = 'nesam.driver.dutySince.d1';
let seen: number | null = null;
function Probe({ online }: { online: boolean }) {
  const since = useDutySince('d1', online);
  useEffect(() => {
    seen = since;
  });
  return null;
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('how long the driver has been on duty', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    seen = null;
  });

  it('starts on going online, survives reopening the app and ends on going offline', async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => { tree = renderer.create(<Probe online={false} />); });
    expect(seen).toBeNull();

    await act(async () => { tree.update(<Probe online />); });
    await settle();
    const started = seen!;
    expect(started).toBeGreaterThan(0);
    expect(await AsyncStorage.getItem(KEY)).toBe(String(started));

    // The app is closed and opened again while still online.
    act(() => tree.unmount());
    seen = null;
    await act(async () => { tree = renderer.create(<Probe online />); });
    await settle();
    expect(seen).toBe(started);

    await act(async () => { tree.update(<Probe online={false} />); });
    await settle();
    expect(seen).toBeNull();
    expect(await AsyncStorage.getItem(KEY)).toBeNull();
    act(() => tree.unmount());
  });

  it('counts again from the start when the driver goes off duty and back on', async () => {
    const earlier = Date.now() - 5 * 3600000;
    await AsyncStorage.setItem(KEY, String(earlier));
    let tree!: renderer.ReactTestRenderer;
    await act(async () => { tree = renderer.create(<Probe online />); });
    await settle();
    expect(seen).toBe(earlier);

    await act(async () => { tree.update(<Probe online={false} />); });
    await settle();
    const before = Date.now();
    await act(async () => { tree.update(<Probe online />); });
    // The five hours of the last duty are never shown again, not even for a moment.
    expect(seen).not.toBe(earlier);
    await settle();
    expect(seen).toBeGreaterThanOrEqual(before);
    expect(await AsyncStorage.getItem(KEY)).toBe(String(seen));
    act(() => tree.unmount());
  });

  it('keeps the earlier start of a duty already running', async () => {
    const earlier = Date.now() - 2 * 3600000;
    await AsyncStorage.setItem(KEY, String(earlier));
    let tree!: renderer.ReactTestRenderer;
    await act(async () => { tree = renderer.create(<Probe online />); });
    await settle();
    expect(seen).toBe(earlier);
    act(() => tree.unmount());
  });
});
