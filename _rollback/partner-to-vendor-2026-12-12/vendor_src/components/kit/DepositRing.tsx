// The wallet cards' ring ("Ring + celebration"), the same as in the NESAM Driver app: it fills to the paid share of the
// security deposit and, when it is full, a small burst of colour goes off around it. It repeats every five seconds and
// stands still, already filled, for people who have turned animations off.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { RingFace } from './RingFace';
import type { IconName } from './core';
import { colors } from '../../theme';

const LOOP_MS = 5000;
const SIZE = 64;
const OUTER = 62;
const LINE = 6.5;
const BITS = Array.from({ length: 8 }, (_, k) => ({ angle: `${k * 45}deg`, color: [colors.primary, '#FFC53D', colors.success, colors.info][k % 4] }));

export function DepositRing({ share, color, celebrate, label, icon, still }: {
  /** How much of the deposit is paid, from 0 to 1. */
  share: number;
  color: string;
  /** The deposit is fully paid. */
  celebrate: boolean;
  label: string;
  /** Drawn in the middle instead of the rupee sign. */
  icon?: IconName;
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
    const loop = Animated.loop(Animated.timing(clock, { toValue: 1, duration: LOOP_MS, easing: Easing.linear, useNativeDriver: false }));
    clock.setValue(0);
    loop.start();
    return () => {
      loop.stop();
      clock.setValue(1);
    };
  }, [allowed, clock, share, still]);

  const filled = Math.min(1, Math.max(0, share));
  // How far round the line has got, from 0 to 1.
  const drawn = clock.interpolate({ inputRange: [0, 0.32, 1], outputRange: [0, filled, filled], easing: Easing.out(Easing.quad) });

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
        <RingFace size={OUTER} line={LINE} color={color} track="#EEF0F3" drawn={drawn} />
        <View style={styles.center}>
          {icon ? <Ionicons name={icon} size={22} color={color} /> : <Text style={[styles.rupee, { color }]}>₹</Text>}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { height: 80, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  ring: { width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
  center: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  rupee: { fontSize: 21, lineHeight: 27, fontWeight: '900' },
  bit: { position: 'absolute', top: 37.5, left: '50%', marginLeft: -2.5, width: 5, height: 5, borderRadius: 1.5 },
});
