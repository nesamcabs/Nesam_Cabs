// The Security Deposit card's ring ("Ring + celebration"): it fills to the paid share of the deposit and, when it is
// full, a small burst of colour goes off around it. It repeats every five seconds and stands still, already filled, for
// people who have turned animations off.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, type PathProps } from 'react-native-svg';
import { Text } from './Text';
import { NxIcon, type NxIconName } from './Icon';
import { nx } from '../../theme/nx';

const LOOP_MS = 5000;
// The ring on screen; its drawing is laid out on a 96-unit square and scales to this.
const SIZE = 64;
const RADIUS = 42;
const ROUND = 2 * Math.PI * RADIUS;
// A circle drawn from twelve o'clock, so the fill starts at the top.
const CIRCLE = `M48 ${48 - RADIUS}a${RADIUS} ${RADIUS} 0 1 1 0 ${2 * RADIUS}a${RADIUS} ${RADIUS} 0 1 1 0 ${-2 * RADIUS}`;
const BITS = Array.from({ length: 8 }, (_, k) => ({ angle: `${k * 45}deg`, color: [nx.red, '#FFC53D', nx.green, '#2F5BD3'][k % 4] }));

// The web adds a `collapsable` flag to anything it animates, which an SVG path in a browser does not know.
const Stroke = React.forwardRef<Path, PathProps & { collapsable?: boolean }>(function Stroke({ collapsable, ...props }, ref) {
  return <Path ref={ref} {...props} />;
});
const AnimatedStroke = Animated.createAnimatedComponent(Stroke);

export function DepositRing({ share, color, celebrate, label, icon, still }: {
  /** How much of the deposit is paid, from 0 to 1. */
  share: number;
  color: string;
  /** The deposit is fully paid. */
  celebrate: boolean;
  label: string;
  /** Drawn in the middle instead of the rupee sign. */
  icon?: NxIconName;
  /** A ring that never moves. */
  still?: boolean;
}) {
  // Starts at the end of a round: the filled ring, which is also what stays when animations are off.
  const [clock] = useState(() => new Animated.Value(1));
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()?.then((reduce) => { if (alive) setAllowed(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!allowed || still) return undefined;
    // A line's length cannot be animated by the native side.
    const loop = Animated.loop(Animated.timing(clock, { toValue: 1, duration: LOOP_MS, easing: Easing.linear, useNativeDriver: false }));
    clock.setValue(0);
    loop.start();
    return () => {
      loop.stop();
      clock.setValue(1);
    };
  }, [allowed, clock, share, still]);

  const filled = Math.min(1, Math.max(0, share));
  const offset = ROUND * (1 - filled);

  return (
    <View style={styles.box} accessible accessibilityLabel={label}>
      {celebrate ? BITS.map((bit) => (
        <Animated.View
          key={bit.angle}
          pointerEvents="none"
          style={[styles.bit, {
            backgroundColor: bit.color,
            opacity: clock.interpolate({ inputRange: [0, 0.3, 0.33, 0.55, 1], outputRange: [0, 0, 1, 0, 0] }),
            transform: [{ rotate: bit.angle }, { translateX: clock.interpolate({ inputRange: [0, 0.3, 0.55, 1], outputRange: [22, 22, 48, 48] }) }],
          }]}
        />
      )) : null}
      <View style={styles.ring}>
        <Svg width={SIZE} height={SIZE} viewBox="0 0 96 96">
          <Circle cx={48} cy={48} r={RADIUS} fill="none" stroke="#EEF0F3" strokeWidth={10} />
          {filled > 0 ? (
            <AnimatedStroke
              d={CIRCLE}
              fill="none"
              stroke={color}
              strokeWidth={10}
              strokeLinecap="round"
              strokeDasharray={[ROUND, ROUND]}
              strokeDashoffset={clock.interpolate({ inputRange: [0, 0.32, 1], outputRange: [ROUND, offset, offset], easing: Easing.out(Easing.quad) })}
            />
          ) : null}
        </Svg>
        <View style={styles.center}>
          {icon ? <NxIcon name={icon} size={22} color={color} /> : <Text style={[styles.rupee, { color }]}>₹</Text>}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { height: 80, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  ring: { width: SIZE, height: SIZE },
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  rupee: { fontSize: 21, lineHeight: 27, fontWeight: '900' },
  bit: { position: 'absolute', top: 37.5, left: '50%', marginLeft: -2.5, width: 5, height: 5, borderRadius: 1.5 },
});
