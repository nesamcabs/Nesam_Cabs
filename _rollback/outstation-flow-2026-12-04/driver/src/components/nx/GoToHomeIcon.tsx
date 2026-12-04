// The Go-To button's icon: a little home with a light in the window. While the driver is heading there (on), the light
// breathes and smoke rises from the chimney. It stands still for people who have turned animations off.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { nx } from '../../theme/nx';

const NATIVE = Platform.OS !== 'web';
const LIGHT = '#FFC531';
const ROSE = '#F4A9BA';
const SMOKE = '#E7A9B6';

export function GoToHomeIcon({ on, moving = true }: { on: boolean; moving?: boolean }) {
  const [time] = useState(() => new Animated.Value(0));
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()?.then((reduce) => { if (alive) setAllowed(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const running = on && moving && allowed;
  useEffect(() => {
    if (!running) return undefined;
    const loop = Animated.loop(Animated.timing(time, { toValue: 1, duration: 1800, easing: Easing.linear, useNativeDriver: NATIVE }));
    loop.start();
    return () => {
      loop.stop();
      time.setValue(0);
    };
  }, [running, time]);

  const wall = on ? nx.white : nx.red;
  const along = (inputRange: number[], outputRange: number[]) => time.interpolate({ inputRange, outputRange });
  // Two puffs of smoke, half a turn apart: each rises from the chimney and fades.
  const puffs = running
    ? [
        { opacity: along([0, 0.2, 1], [0, 0.95, 0]), transform: [{ translateX: along([0, 1], [0, 4]) }, { translateY: along([0, 1], [0, -7]) }] },
        {
          opacity: along([0, 0.4999, 0.5, 0.7, 1], [0.59, 0, 0, 0.95, 0.59]),
          transform: [{ translateX: along([0, 0.4999, 0.5, 1], [2, 4, 0, 2]) }, { translateY: along([0, 0.4999, 0.5, 1], [-3.5, -7, 0, -3.5]) }],
        },
      ]
    : [{ opacity: 0.55 }];

  return (
    <View style={styles.box} pointerEvents="none">
      <Svg width={30} height={30} viewBox="0 0 30 30">
        <Path d="M20 8h4v7h-4z" fill={wall} />
        <Path d="M5 14v13h20V14L15 6z" fill={nx.white} stroke={wall} strokeWidth={1.6} strokeLinejoin="round" />
        <Path d="M2.5 15 15 5l12.5 10" fill="none" stroke={on ? ROSE : nx.red} strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M17 27v-9h5v9z" fill={nx.red} />
      </Svg>
      <Animated.View style={[styles.window, running && { opacity: along([0, 0.5, 1], [1, 0.55, 1]) }]} />
      {puffs.map((puff, i) => <Animated.View key={i} style={[styles.puff, { backgroundColor: on ? nx.white : SMOKE }, puff]} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: 30, height: 30 },
  window: { position: 'absolute', left: 8, top: 17, width: 6, height: 5.5, borderRadius: 1, backgroundColor: LIGHT },
  puff: { position: 'absolute', left: 20, top: 3, width: 4, height: 4, borderRadius: 2 },
});
