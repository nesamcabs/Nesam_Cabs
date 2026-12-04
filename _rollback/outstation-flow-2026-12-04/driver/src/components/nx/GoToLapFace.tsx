// The face of the Drive page's Go-To button: a pin, and a little car driving round the button's edge with a yellow
// trail behind it. White button while Go-To is off, red while heading. It stands still for people who have turned
// animations off. The "Go-To" word is the button's own.
import React, { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { nx } from '../../theme/nx';

const NATIVE = Platform.OS !== 'web';
const YELLOW = '#FFC531';
const LAP_MS = 2600;
/** How far inside the button the car's road runs. */
const INSET = 5;
/** Points sampled round the road; between two of them the car moves in a straight line. */
const STEPS = 96;
/** The trail: short bars, this far behind the car's middle and this far apart. */
const TRAIL = [4, 9, 14, 19, 24, 29, 34, 39, 44, 49];
const CAR = { width: 12, height: 8 };
const BAR = { width: 6, height: 2 };

/** Where the road is `d` along it (clockwise from the start of the top side), and which way it points there. */
function roadAt(d: number, width: number, height: number) {
  const r = (height - INSET * 2) / 2;
  const left = INSET + r;
  const right = width - left;
  const straight = right - left;
  const bend = Math.PI * r;
  const lap = 2 * (straight + bend);
  // The angle keeps growing lap after lap, so it never spins back between two samples.
  const turns = Math.floor(d / lap);
  let s = d - turns * lap;
  const at = (x: number, y: number, angle: number) => ({ x, y, angle: angle + turns * 360 });
  if (s < straight) return at(left + s, INSET, 0);
  s -= straight;
  if (s < bend) return at(right + r * Math.sin(s / r), height / 2 - r * Math.cos(s / r), (s / bend) * 180);
  s -= bend;
  if (s < straight) return at(right - s, height - INSET, 180);
  s -= straight;
  return at(left - r * Math.sin(s / r), height / 2 + r * Math.cos(s / r), 180 + (s / bend) * 180);
}

interface Props {
  on: boolean;
  /** The button's own size; on the narrowest phones it is round, with no word. */
  width: number;
  height: number;
  moving?: boolean;
}

export function GoToLapFace({ on, width, height, moving = true }: Props) {
  const [time] = useState(() => new Animated.Value(0));
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()?.then((reduce) => { if (alive) setAllowed(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!moving || !allowed) return undefined;
    const loop = Animated.loop(Animated.timing(time, { toValue: 1, duration: LAP_MS, easing: Easing.linear, useNativeDriver: NATIVE }));
    loop.start();
    return () => {
      loop.stop();
      time.setValue(0);
    };
  }, [moving, allowed, time]);

  // One path for the car and one for each bar of the trail, which runs the same road a little behind it.
  const { car, trail } = useMemo(() => {
    const lap = 2 * (width - height + Math.PI * (height / 2 - INSET));
    const inputRange = Array.from({ length: STEPS + 1 }, (_, i) => i / STEPS);
    const follow = (behind: number, size: { width: number; height: number }) => {
      const points = inputRange.map((t) => roadAt(t * lap - behind, width, height));
      return {
        transform: [
          { translateX: time.interpolate({ inputRange, outputRange: points.map((p) => p.x - size.width / 2) }) },
          { translateY: time.interpolate({ inputRange, outputRange: points.map((p) => p.y - size.height / 2) }) },
          { rotate: time.interpolate({ inputRange, outputRange: points.map((p) => `${p.angle}deg`) }) },
        ],
      };
    };
    return { car: follow(0, CAR), trail: TRAIL.map((behind) => follow(behind, BAR)) };
  }, [time, width, height]);

  const main = on ? nx.white : nx.red;
  const under = on ? nx.red : nx.white;
  // The pin sits at the start of the button, or in the middle when there is no word beside it.
  const pinX = width > height ? 26 : width / 2;

  return (
    <View style={styles.face} pointerEvents="none">
      <Svg width={width} height={height}>
        <Rect x={INSET} y={INSET} width={width - INSET * 2} height={height - INSET * 2} rx={height / 2 - INSET} fill="none" stroke={main} strokeOpacity={0.18} strokeWidth={2} />
      </Svg>
      <View style={[styles.pin, { left: pinX - 7 }]}>
        <Svg width={14} height={18} viewBox="0 0 14 18">
          <Path d="M7 18s-7-5.8-7-11a7 7 0 0 1 14 0c0 5.2-7 11-7 11z" fill={main} />
          <Circle cx={7} cy={7} r={2.6} fill={YELLOW} />
        </Svg>
      </View>
      {trail.map((bar, i) => <Animated.View key={TRAIL[i]} style={[styles.bar, bar]} />)}
      <Animated.View style={[styles.car, { backgroundColor: main, borderColor: under }, car]}>
        <View style={[styles.window, { backgroundColor: under }]} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  face: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
  pin: { position: 'absolute', top: 10 },
  bar: { position: 'absolute', left: 0, top: 0, width: BAR.width, height: BAR.height, borderRadius: 1, backgroundColor: YELLOW },
  car: { position: 'absolute', left: 0, top: 0, width: CAR.width, height: CAR.height, borderRadius: 3, borderWidth: 1 },
  window: { position: 'absolute', left: 6, top: 0.4, width: 2.2, height: 5.2, borderRadius: 0.7 },
});
