// The page a Local or Rental ride ends on ("Success Tick"): the head drops in, the tick draws itself under a little
// confetti, the amount counts up and the bill's lines follow one by one. It only presents; the figures come from the page.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, DimensionValue, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Path, type PathProps } from 'react-native-svg';
import { Text } from './Text';
import { formatINR } from '../../utils/format';
import { nx } from '../../theme/nx';

const NATIVE = Platform.OS !== 'web';
/** Seconds the whole entrance takes; the one clock below runs from 0 to this. */
const END = 3.2;
const TICK = 60;
const COUNT_FROM = 1;
const COUNT_FOR = 0.8;
const BITS = Array.from({ length: 24 }, (_, k) => ({
  left: `${(k * 37) % 100}%` as DimensionValue,
  color: [nx.white, '#FFD24A', '#FFB3B5'][k % 3],
  from: 0.8 + (k % 7) * 0.09,
}));

// The web adds a `collapsable` flag to anything it animates, which an SVG path in a browser does not know.
const Stroke = React.forwardRef<Path, PathProps & { collapsable?: boolean }>(function Stroke({ collapsable, ...props }, ref) {
  return <Path ref={ref} {...props} />;
});
const AnimatedStroke = Animated.createAnimatedComponent(Stroke);

export function TripDone({
  bookingId,
  label,
  amount,
  settled,
  lines,
  payout,
  note,
  action,
}: {
  bookingId: string;
  /** What the amount is: "COLLECT CASH", "RECEIVED BY UPI" … */
  label: string;
  /** Null while the server has not worked out what is due. */
  amount: number | null;
  /** Nothing left to take: the head turns green. */
  settled: boolean;
  lines: React.ReactNode[];
  /** Null for a fleet driver, who is shown no payout. */
  payout: string | null;
  note: string;
  action: React.ReactNode;
}) {
  const [clock] = useState(() => new Animated.Value(0));
  const [ring] = useState(() => new Animated.Value(0));
  const [counted, setCounted] = useState(0);
  const due = amount ?? 0;

  useEffect(() => {
    let alive = true;
    let running: Animated.CompositeAnimation[] = [];
    const listener = clock.addListener(({ value }) => {
      const p = Math.min(1, Math.max(0, (value - COUNT_FROM) / COUNT_FOR));
      setCounted(p >= 1 ? due : Math.round(due * (1 - (1 - p) ** 3)));
    });
    const play = (reduce: boolean) => {
      if (!alive) return;
      if (reduce) {
        clock.setValue(END);
        setCounted(due);
        return;
      }
      clock.setValue(0);
      running = [
        // The tick's line cannot be drawn by the native side, so the entrance runs on one clock here.
        Animated.timing(clock, { toValue: END, duration: END * 1000, easing: Easing.linear, useNativeDriver: false }),
        Animated.sequence([Animated.delay(1000), Animated.loop(Animated.timing(ring, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: NATIVE }), { iterations: 3 })]),
      ];
      running.forEach((a) => a.start());
    };
    const asked = AccessibilityInfo.isReduceMotionEnabled();
    if (asked) asked.then(play).catch(() => play(true));
    else play(true);
    return () => {
      alive = false;
      clock.removeListener(listener);
      running.forEach((a) => a.stop());
    };
  }, [clock, ring, due]);

  const at = (from: number, span: number, output: [number, number], easing: (v: number) => number = Easing.out(Easing.cubic)) =>
    clock.interpolate({ inputRange: [from, from + span], outputRange: output, easing, extrapolate: 'clamp' });
  const up = (from: number) => ({ opacity: at(from, 0.45, [0, 1]), transform: [{ translateY: at(from, 0.45, [16, 0]) }] });

  return (
    <View style={styles.card}>
      <Animated.View style={[styles.head, settled && { backgroundColor: nx.green }, { transform: [{ translateY: at(0, 0.5, [-260, 0]) }] }]}>
        {BITS.map((bit, k) => (
          <Animated.View
            key={k}
            style={[
              styles.bit,
              {
                left: bit.left,
                backgroundColor: bit.color,
                opacity: clock.interpolate({ inputRange: [bit.from - 0.01, bit.from, bit.from + 1.8], outputRange: [0, 1, 0], extrapolate: 'clamp' }),
                transform: [{ translateY: at(bit.from, 1.8, [0, 250], Easing.in(Easing.quad)) }, { rotate: clock.interpolate({ inputRange: [bit.from, bit.from + 1.8], outputRange: ['0deg', '420deg'], extrapolate: 'clamp' }) }],
              },
            ]}
          />
        ))}
        <View style={styles.circle}>
          <Animated.View style={[styles.ring, { opacity: ring.interpolate({ inputRange: [0, 0.01, 1], outputRange: [0, 0.8, 0] }), transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 1.9] }) }] }]} />
          <Animated.View style={[styles.disc, { opacity: at(0.4, 0.15, [0, 1]), transform: [{ scale: at(0.4, 0.5, [0.4, 1], Easing.out(Easing.back(2.5))) }] }]}>
            <Svg width={38} height={38} viewBox="0 0 46 46">
              <AnimatedStroke d="M9 24 L19 34 L37 13" fill="none" stroke={settled ? nx.green : nx.red} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={[TICK, TICK]} strokeDashoffset={at(0.75, 0.45, [TICK, 0])} />
            </Svg>
          </Animated.View>
        </View>
        <Animated.View style={[styles.centre, up(0.8)]}>
          <Text style={styles.title}>Trip completed</Text>
          <Text style={styles.booking}>{bookingId}</Text>
        </Animated.View>
        <Animated.View style={[styles.centre, up(0.95)]} accessible accessibilityLabel={amount == null ? label : `${label} ${formatINR(amount)}`}>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>{amount == null ? 'Pending' : formatINR(counted)}</Text>
        </Animated.View>
      </Animated.View>

      <View style={styles.body}>
        {lines.map((line, i) => (
          <Animated.View key={i} style={up(1.3 + i * 0.12)}>{line}</Animated.View>
        ))}
        {payout ? (
          <Animated.View style={[styles.payout, up(1.85)]}>
            <Text style={styles.payoutLabel}>Your payout</Text>
            <Text style={styles.payoutValue}>{payout}</Text>
          </Animated.View>
        ) : null}
        <Animated.View style={up(2)}>
          <Text style={styles.note}>{note}</Text>
        </Animated.View>
        <Animated.View style={up(2.1)}>{action}</Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 18, overflow: 'hidden', backgroundColor: nx.white, marginBottom: 6 },
  head: { alignItems: 'center', overflow: 'hidden', paddingTop: 16, paddingBottom: 16, paddingHorizontal: 12, borderBottomLeftRadius: 38, borderBottomRightRadius: 38, backgroundColor: nx.red },
  bit: { position: 'absolute', top: -14, width: 6, height: 11, borderRadius: 2 },
  circle: { width: 68, height: 68, marginBottom: 6 },
  ring: { position: 'absolute', width: 68, height: 68, borderRadius: 34, borderWidth: 2, borderColor: nx.white },
  disc: { width: 68, height: 68, borderRadius: 34, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center' },
  centre: { alignSelf: 'stretch', alignItems: 'center' },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '800', color: nx.white },
  booking: { fontSize: 10.5, lineHeight: 14, color: nx.white, opacity: 0.85 },
  label: { marginTop: 7, fontSize: 10.5, lineHeight: 14, fontWeight: '700', letterSpacing: 2, color: nx.white, textAlign: 'center' },
  amount: { alignSelf: 'stretch', fontSize: 40, lineHeight: 48, fontWeight: '800', color: nx.white, textAlign: 'center' },
  body: { paddingTop: 8, paddingHorizontal: 14, paddingBottom: 10 },
  payout: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 8, paddingVertical: 8, paddingHorizontal: 13, borderRadius: 12, backgroundColor: nx.greenSoft },
  payoutLabel: { fontSize: 12, lineHeight: 17, fontWeight: '700', color: nx.green },
  payoutValue: { fontSize: 15, lineHeight: 21, fontWeight: '800', color: nx.green },
  note: { fontSize: 10.5, lineHeight: 15, color: nx.tripMuted, textAlign: 'center', marginVertical: 7 },
});
