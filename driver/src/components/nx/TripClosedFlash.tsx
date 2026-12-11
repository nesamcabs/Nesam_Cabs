// The moment a One Way, Round Trip, Multicity or Airport trip is closed ("Burst"): a green disc pops, its tick draws itself
// and red, gold and green sparks fly out; then "Trip closed" and what to collect rise in. It covers the screen for about two
// seconds, or until it is tapped.
import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, Modal, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path, type PathProps } from 'react-native-svg';
import { Text } from './Text';
import { formatINR } from '../../utils/format';
import { nx } from '../../theme/nx';

const GREEN = '#0E8540';
const GOLD = '#F5B301';
const TICK = 70;
const RUN_MS = 1700;
const HOLD_MS = 900;
const SPARKS = Array.from({ length: 24 }, (_, i) => {
  const angle = (i / 24) * Math.PI * 2;
  const reach = 100 + (i % 3) * 30;
  return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach, delay: (i % 4) * 0.02, color: [nx.red, GOLD, GREEN][i % 3]! };
});

// The web adds a `collapsable` flag to anything it animates, which an SVG shape in a browser does not know.
const TickShape = React.forwardRef<Path, PathProps & { collapsable?: boolean }>(function TickShape({ collapsable, ...props }, ref) {
  return <Path ref={ref} {...props} />;
});
const AnimatedTick = Animated.createAnimatedComponent(TickShape);

export function TripClosedFlash({ amount, onDone }: { amount: number; onDone: () => void }) {
  const t = useRef(new Animated.Value(0)).current;
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);

  useEffect(() => {
    let alive = true;
    let hold: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      hold = setTimeout(() => alive && done.current(), HOLD_MS);
    };
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!alive) return;
      if (reduce) {
        t.setValue(1);
        finish();
        return;
      }
      Animated.timing(t, { toValue: 1, duration: RUN_MS, easing: Easing.linear, useNativeDriver: false }).start(({ finished }) => finished && finish());
    });
    return () => {
      alive = false;
      if (hold) clearTimeout(hold);
    };
  }, [t]);

  const at = (from: number, to: number, out: [number, number]) => t.interpolate({ inputRange: [from, to], outputRange: out, extrapolate: 'clamp' });
  const rise = { opacity: at(0.42, 0.6, [0, 1]), transform: [{ translateY: at(0.42, 0.6, [10, 0]) }] };
  // The disc overshoots a little, then settles.
  const pop = t.interpolate({ inputRange: [0.02, 0.1, 0.17], outputRange: [0, 1.25, 1], extrapolate: 'clamp' });

  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible transparent animationType="fade" onRequestClose={onDone} statusBarTranslucent>
      <Pressable style={styles.screen} onPress={onDone} accessibilityRole="button" accessibilityLabel="Trip closed. Tap to continue">
        <View style={styles.burstBox}>
          {SPARKS.map((s, i) => {
            const from = 0.1 + s.delay;
            return (
              <Animated.View
                key={i}
                pointerEvents="none"
                style={[
                  styles.spark,
                  {
                    backgroundColor: s.color,
                    opacity: t.interpolate({ inputRange: [from, from + 0.02, from + 0.4], outputRange: [0, 1, 0], extrapolate: 'clamp' }),
                    transform: [{ translateX: at(from, from + 0.4, [0, s.x]) }, { translateY: at(from, from + 0.4, [0, s.y]) }],
                  },
                ]}
              />
            );
          })}
          <Animated.View style={[styles.disc, { transform: [{ scale: pop }] }]}>
            <Svg width={46} height={46} viewBox="0 0 46 46">
              <AnimatedTick d="M10 24 L20 34 L37 13" fill="none" stroke={nx.white} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={[TICK, TICK]} strokeDashoffset={at(0.17, 0.32, [TICK, 0])} />
            </Svg>
          </Animated.View>
        </View>
        <Animated.Text style={[styles.title, rise]}>Trip closed</Animated.Text>
        <Animated.View style={rise}>
          {amount > 0 ? <Text style={styles.amount}>{formatINR(amount)}</Text> : null}
          <Text style={styles.sub}>{amount > 0 ? 'Collect from customer' : 'Nothing to collect'}</Text>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 24 },
  burstBox: { width: 84, height: 84, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 64, height: 64, borderRadius: 32, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center' },
  disc: { width: 84, height: 84, borderRadius: 42, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center' },
  spark: { position: 'absolute', width: 7, height: 7, borderRadius: 4 },
  title: { marginTop: 26, fontSize: 24, lineHeight: 30, fontWeight: '800', color: GREEN, textAlign: 'center' },
  amount: { fontSize: 34, lineHeight: 42, fontWeight: '800', color: nx.red, textAlign: 'center' },
  sub: { fontSize: 13, color: nx.muted, textAlign: 'center' },
});

/** The green disc with a tick at the head of the Trip completed page: it pops in and the tick draws itself once. */
export function CompletedMark({ settled = false }: { settled?: boolean }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!alive) return;
      if (reduce) t.setValue(1);
      else Animated.timing(t, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: false }).start();
    });
    return () => {
      alive = false;
    };
  }, [t]);
  const pop = t.interpolate({ inputRange: [0, 0.3, 0.5], outputRange: [0, 1.15, 1], extrapolate: 'clamp' });
  const draw = t.interpolate({ inputRange: [0.4, 1], outputRange: [TICK, 0], extrapolate: 'clamp' });
  return (
    <Animated.View style={[styles.mark, !settled && { backgroundColor: GREEN }, { transform: [{ scale: pop }] }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={34} height={34} viewBox="0 0 46 46">
        <AnimatedTick d="M10 24 L20 34 L37 13" fill="none" stroke={nx.white} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={[TICK, TICK]} strokeDashoffset={draw} />
      </Svg>
    </Animated.View>
  );
}
