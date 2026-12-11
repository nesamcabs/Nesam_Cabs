import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NavigationContext } from '@react-navigation/native';

/** The current time, refreshed on an interval, so day labels ("Today") and time-gated actions stay correct while the app is open. */
export function useNow(intervalMs = 30000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/**
 * Like useNow, but it only ticks while its screen is in front: a page that is open in the background is not redrawn every
 * second, and the moment it comes back the time is brought up to date before it is drawn. Outside a navigator it never pauses.
 */
export function useFocusedNow(intervalMs = 30000): number {
  const navigation = useContext(NavigationContext);
  const [now, setNow] = useState(() => Date.now());
  // Outside a navigator (no screen to be hidden) it always runs.
  const [active, setActive] = useState(() => (navigation ? navigation.isFocused() : true));
  const was = useRef(active);
  useEffect(() => {
    if (!navigation) return undefined;
    const sync = () => setActive(navigation.isFocused());
    sync();
    const offFocus = navigation.addListener('focus', sync);
    const offBlur = navigation.addListener('blur', sync);
    return () => {
      offFocus();
      offBlur();
    };
  }, [navigation]);
  // Coming back to the screen, the time is current before the first frame is drawn.
  useLayoutEffect(() => {
    if (active && !was.current) setNow(Date.now());
    was.current = active;
  }, [active]);
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [active, intervalMs]);
  return now;
}
