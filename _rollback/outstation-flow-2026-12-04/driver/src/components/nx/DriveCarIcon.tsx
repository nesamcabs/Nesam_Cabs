// The car on the Drive page's trip types button (a white button): a small red cab with the road running under its wheels, and above it
// the trip types taking turns (Local, Rental, One Way, Round Trip). It stands still for people who have turned
// animations off.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { nx } from '../../theme/nx';

const NATIVE = Platform.OS !== 'web';
/** How long each trip type's mark stays up. */
const TURN_MS = 1200;
/** One road dash and its gap: the road slides this far and starts again unseen. */
const STEP = 8;
// The marks, on a 12 x 12 grid: Local (pin), Rental (clock), One Way (arrow), Round Trip (there and back).
const MARKS = [
  'M6 11S2 7.7 2 4.8a4 4 0 0 1 8 0C10 7.7 6 11 6 11zM4.8 4.8a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0-2.4 0',
  'M1 6a5 5 0 1 0 10 0a5 5 0 1 0-10 0M6 3.2V6l2 1.4',
  'M1.5 6h9M7 2.5 10.5 6 7 9.5',
  'M1.5 4h8M7 1.5 9.5 4 7 6.5M10.5 8.5h-8M5 6 2.5 8.5 5 11',
];
// Facing right, on a 26 x 19 grid.
const BODY = 'M2 15V11.4c0-1 .7-1.8 1.7-2l2.8-.5 2.6-3.8C9.6 4.4 10.3 4 11.1 4h4.6c.8 0 1.5.4 2 1l2.8 3.8 2 .6c.9.3 1.5 1.1 1.5 2V14c0 .6-.4 1-1 1z';
const WINDOWS = 'M8.3 8.8 10.4 5.8h2.5v3zM14.2 5.8h1.6l2.3 3h-3.9z';

/** `localOnly`: an auto or bike, which has only Local and Rental. */
export function DriveCarIcon({ moving = true, localOnly = false }: { moving?: boolean; localOnly?: boolean }) {
  const [road] = useState(() => new Animated.Value(0));
  const [turn, setTurn] = useState(0);
  const [allowed, setAllowed] = useState(false);
  const marks = localOnly ? MARKS.slice(0, 2) : MARKS;

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()?.then((reduce) => { if (alive) setAllowed(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!moving || !allowed) return undefined;
    const loop = Animated.loop(Animated.timing(road, { toValue: 1, duration: 500, easing: Easing.linear, useNativeDriver: NATIVE }));
    loop.start();
    const timer = setInterval(() => setTurn((n) => n + 1), TURN_MS);
    return () => {
      clearInterval(timer);
      loop.stop();
      road.setValue(0);
    };
  }, [moving, allowed, road]);

  return (
    <View style={styles.box} pointerEvents="none">
      <View style={styles.mark}>
        <Svg width={12} height={12} viewBox="0 0 12 12" fill="none" stroke={nx.red} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
          <Path d={marks[turn % marks.length]} />
        </Svg>
      </View>
      <View style={styles.car}>
        <Svg width={26} height={19} viewBox="0 0 26 19">
          <Path d={BODY} fill={nx.red} />
          <Path d={WINDOWS} fill={nx.white} />
          {[7, 19].map((cx) => (
            <React.Fragment key={cx}>
              <Circle cx={cx} cy={15} r={3.3} fill={nx.white} />
              <Circle cx={cx} cy={15} r={2.2} fill={nx.red} />
              <Circle cx={cx} cy={15} r={0.8} fill={nx.white} />
            </React.Fragment>
          ))}
        </Svg>
      </View>
      <View style={styles.road}>
        <Animated.View style={[styles.dashes, { transform: [{ translateX: road.interpolate({ inputRange: [0, 1], outputRange: [0, -STEP] }) }] }]}>
          {[0, 1, 2, 3, 4].map((i) => <View key={i} style={styles.dash} />)}
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: 40, height: 40 },
  mark: { position: 'absolute', left: 14, top: 5 },
  car: { position: 'absolute', left: 7, top: 14.5 },
  road: { position: 'absolute', left: 7, top: 34, width: 26, height: 1.6, overflow: 'hidden' },
  dashes: { flexDirection: 'row', width: STEP * 5 },
  dash: { width: STEP - 4, height: 1.6, marginRight: 4, borderRadius: 1, backgroundColor: nx.red, opacity: 0.45 },
});
