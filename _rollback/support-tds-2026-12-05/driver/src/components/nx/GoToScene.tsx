// The moving parts of the Go-To popup. At the top, one red line draws the journey: a cab, the road and then home, where
// the window lights up and a pin pops over the roof; the line then runs off and starts again. At the bottom the Start
// button, where a cab dashes across once Go-To has started. Both stand still for people who have turned animations off.
import React, { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Platform, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path, Rect, type PathProps } from 'react-native-svg';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { nx } from '../../theme/nx';

const NATIVE = Platform.OS !== 'web';
/** The drawing's width, and the part of its height that shows; it is scaled to the popup's width. */
const W = 360;
const TOP = 34;
const H = 158;
/** The height left while the driver is typing, so the keyboard does not hide the boxes. */
const SHORT = 48;
const FILL = '#FFDFE5';
const LAMP = '#FFC531';
const GHOST = '#FBE4E9';

/** The one line: straight stretches (4 numbers), soft corners (6) and curves (8), each from where the last one ended. */
const LINE = [
  [-6, 168, 30, 168], [30, 168, 30, 150], [30, 150, 30, 140, 36, 136, 48, 135], [48, 135, 66, 112], [66, 112, 69, 108, 73, 106, 79, 106],
  [79, 106, 112, 106], [112, 106, 118, 106, 122, 108, 126, 113], [126, 113, 141, 133], [141, 133, 155, 135, 162, 141, 162, 152],
  [162, 152, 162, 168], [162, 168, 196, 168], [196, 168, 214, 168, 214, 146, 232, 146], [232, 146, 246, 146, 244, 168, 262, 168],
  [262, 168, 262, 122], [262, 122, 254, 129], [254, 129, 294, 90], [294, 90, 309, 105], [309, 105, 309, 94], [309, 94, 318, 94],
  [318, 94, 318, 114], [318, 114, 334, 129], [334, 129, 326, 122], [326, 122, 326, 168], [326, 168, 366, 168],
];
const LINE_D = `M${LINE[0]![0]} ${LINE[0]![1]}` + LINE.map((p) => (p.length === 4 ? `L${p[2]} ${p[3]}` : p.length === 6 ? `Q${p[2]} ${p[3]} ${p[4]} ${p[5]}` : `C${p.slice(2).join(' ')}`)).join('');

/** The line as many short steps, with how far along each one is: for its length and the dot that draws it. */
const POINTS = (() => {
  const points: { x: number; y: number; d: number }[] = [{ x: LINE[0]![0]!, y: LINE[0]![1]!, d: 0 }];
  // A point t of the way along a stretch, whatever its number of bends.
  const at = (values: number[], t: number): number => (values.length === 1 ? values[0]! : at(values.slice(1).map((v, i) => values[i]! + (v - values[i]!) * t), t));
  for (const p of LINE) {
    for (let i = 1; i <= 10; i++) {
      const x = at(p.filter((_, n) => n % 2 === 0), i / 10);
      const y = at(p.filter((_, n) => n % 2 === 1), i / 10);
      const last = points[points.length - 1]!;
      points.push({ x, y, d: last.d + Math.hypot(x - last.x, y - last.y) });
    }
  }
  return points;
})();
const LENGTH = POINTS[POINTS.length - 1]!.d;
function onLine(distance: number) {
  const i = Math.max(1, POINTS.findIndex((p) => p.d >= distance));
  const a = POINTS[i - 1]!;
  const b = POINTS[i]!;
  const t = b.d === a.d ? 0 : Math.min(1, Math.max(0, (distance - a.d) / (b.d - a.d)));
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** One round, in seconds; every movement below is written against it. */
const ROUND = 6.4;
/** The moment shown to people who have turned animations off: everything drawn. */
const STILL = 4.8 / ROUND;
const TIMES = Array.from({ length: 129 }, (_, i) => i / 128);
const part = (k: number, from: number, to: number) => Math.min(1, Math.max(0, (k - from) / (to - from)));
const smooth = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (2 - 2 * p) ** 3 / 2);
/** Grows a little past full size and settles back. */
const pop = (p: number) => (p <= 0 ? 0 : 1 + 2.9 * (p - 1) ** 3 + 1.9 * (p - 1) ** 2);
const drawn = (k: number) => smooth(part(k, 0.1, 3.2));
const erased = (k: number) => smooth(part(k, 5.4, 6.35));

/** True or false once the phone has said whether animations are wanted; null until then. */
function useMotion(): boolean | null {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()?.then((reduce) => { if (alive) setAllowed(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  return allowed;
}

// The web adds a `collapsable` flag to anything it animates, which an SVG path in a browser does not know.
const Trail = React.forwardRef<Path, PathProps & { collapsable?: boolean }>(function Trail({ collapsable, ...props }, ref) {
  return <Path ref={ref} {...props} />;
});
const AnimatedTrail = Animated.createAnimatedComponent(Trail);

/** A drawing laid over the whole scene, on the scene's own coordinates. */
function Layer({ width, scale, children }: { width: number; scale: number; children: React.ReactNode }) {
  return (
    <Svg width={width} height={H * scale} viewBox={`0 ${TOP} ${W} ${H}`} style={styles.layer}>
      {children}
    </Svg>
  );
}

function Wheel({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="-14 -14 28 28">
      <Circle r={12} fill={nx.white} stroke={nx.red} strokeWidth={4} />
      <Circle r={3} fill={nx.red} />
      <Path d="M0-9V-4M0 4V9M-9 0H-4M4 0H9" stroke={nx.red} strokeWidth={2} />
    </Svg>
  );
}

export function GoToRouteScene({ short, locked, onClose }: { /** Only the title and the close button: the driver is typing. */ short: boolean; locked: boolean; onClose: () => void }) {
  const [width, setWidth] = useState(W);
  const [time] = useState(() => new Animated.Value(0));
  const allowed = useMotion();
  const running = allowed === true && !short;

  useEffect(() => {
    if (!running) {
      time.setValue(allowed === false ? STILL : 0);
      return undefined;
    }
    time.setValue(0);
    // The line itself cannot be animated by the native side, so the whole drawing runs on one clock here.
    const loop = Animated.loop(Animated.timing(time, { toValue: 1, duration: ROUND * 1000, easing: Easing.linear, useNativeDriver: false }));
    loop.start();
    return () => loop.stop();
  }, [running, allowed, time]);

  const scale = width / W;
  const move = useMemo(() => {
    const over = (value: (k: number) => number) => time.interpolate({ inputRange: TIMES, outputRange: TIMES.map((t) => value(t * ROUND)) });
    const turn = time.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '1800deg'] });
    const wheel = (x: number, from: number) => ({
      left: x * scale - 14 * scale,
      top: (168 - TOP) * scale - 14 * scale,
      style: { transform: [{ scale: over((k) => pop(part(k, from, from + 0.45)) * (1 - part(k, 5.5, 5.9))) }, { rotate: turn }] },
    });
    // The dot that does the drawing: there only while the line is growing.
    const tip = TIMES.map((t) => onLine(drawn(t * ROUND) * LENGTH));
    return {
      line: over((k) => LENGTH * (1 - drawn(k) - erased(k))),
      fill: over((k) => part(k, 3.1, 3.7) * (1 - part(k, 5.3, 5.7))),
      lit: over((k) => part(k, 3.35, 3.6) * (1 - part(k, 5.3, 5.6))),
      wheels: [wheel(58, 0.75), wheel(134, 1.45)],
      tip: {
        opacity: over((k) => (k > 0.12 && k < 3.1 ? 1 : 0)),
        transform: [
          { translateX: time.interpolate({ inputRange: TIMES, outputRange: tip.map((p) => p.x * scale - 9) }) },
          { translateY: time.interpolate({ inputRange: TIMES, outputRange: tip.map((p) => (p.y - TOP) * scale - 9) }) },
        ],
      },
      pin: { transform: [{ scale: over((k) => pop(part(k, 3.7, 4.2)) * (1 - part(k, 5.2, 5.6))) }] },
      // Little dots hop from the cab to the house, one after another.
      dots: [0, 1, 2, 3].map((n) => ({ left: (178 + n * 16) * scale - 3, top: (124 - Math.sin(((n + 1) / 5) * Math.PI) * 20 - TOP) * scale - 3, scale: over((k) => part(k, 3.5 + n * 0.14, 3.75 + n * 0.14) * (1 - part(k, 5.2, 5.5))) })),
      // Smoke from the chimney while someone is home.
      smoke: [0, 1, 2].map((n) => {
        const q = (k: number) => (((k - 3.5) * 0.7 + n / 3) % 1 + 1) % 1;
        const shown = (k: number) => k > 3.5 && k < 5.4;
        return {
          opacity: over((k) => (shown(k) ? (1 - q(k)) * 0.7 : 0)),
          transform: [{ translateX: over((k) => q(k) * 14 * scale) }, { translateY: over((k) => -q(k) * 30 * scale) }, { scale: over((k) => 0.35 + q(k) * 0.65) }],
        };
      }),
    };
  }, [time, scale]);

  return (
    <View style={[styles.scene, { height: short ? SHORT : H * scale }]} onLayout={(e) => setWidth(e.nativeEvent.layout.width || W)}>
      {short ? null : (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Layer width={width} scale={scale}>
            <Rect x={0} y={182} width={W} height={1.5} fill="#F3E3E6" />
            {/* The whole journey in a faint line, so the picture is never empty while the red one is still on its way. */}
            <Path d={LINE_D} fill="none" stroke={GHOST} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" />
          </Layer>
          {/* Colour that arrives once the line is whole: soft rounds, the windows' glass, the house and its door. */}
          <Animated.View style={[styles.layer, { opacity: move.fill }]}>
            <Layer width={width} scale={scale}>
              <Circle cx={292} cy={132} r={52} fill={nx.redSoft} />
              <Circle cx={96} cy={140} r={52} fill={nx.redSoft} />
              <Path d="M262 168V122L294 90L326 122V168z" fill={FILL} />
              <Path d="M72 128L82 115q2-3 5-3h8v16zM101 112h11q3 0 5 3l9 13h-25z" fill={FILL} stroke={nx.red} strokeWidth={2.5} strokeLinejoin="round" />
              <Path d="M298 168v-24q0-4 4-4h10q4 0 4 4v24" fill="none" stroke={nx.red} strokeWidth={3.5} />
            </Layer>
          </Animated.View>
          {/* The lights: the house window and the cab's roof lamp. */}
          <Animated.View style={[styles.layer, { opacity: move.lit }]}>
            <Layer width={width} scale={scale}>
              <Rect x={272} y={128} width={17} height={15} rx={3} fill={LAMP} />
              <Path d="M280.5 128v15M272 135.5h17" stroke={nx.white} strokeWidth={1.6} />
              <Rect x={86} y={97} width={22} height={9} rx={4} fill={LAMP} />
            </Layer>
          </Animated.View>
          <Layer width={width} scale={scale}>
            <AnimatedTrail d={LINE_D} fill="none" stroke={nx.red} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={`${LENGTH} ${LENGTH * 2}`} strokeDashoffset={move.line} />
          </Layer>
          {move.wheels.map((w, i) => (
            <Animated.View key={i} style={[styles.over, { left: w.left, top: w.top }, w.style]}>
              <Wheel size={28 * scale} />
            </Animated.View>
          ))}
          {move.smoke.map((puff, i) => (
            <Animated.View key={i} style={[styles.smoke, { left: 314 * scale - 7, top: (88 - TOP) * scale - 7 }, puff]} />
          ))}
          {move.dots.map((dot, i) => (
            <Animated.View key={i} style={[styles.dot, { left: dot.left, top: dot.top, transform: [{ scale: dot.scale }] }]} />
          ))}
          <Animated.View style={[styles.over, { left: 294 * scale - 13 * scale, top: (66 - TOP - 18) * scale }, move.pin]}>
            <Svg width={26 * scale} height={32 * scale} viewBox="-13 -18 26 32">
              <Path d="M0 13C0 13-12 2-12-6a12 12 0 0 1 24 0C12 2 0 13 0 13z" fill={nx.red} />
              <Circle cy={-6} r={4.5} fill={nx.white} />
            </Svg>
          </Animated.View>
          <Animated.View style={[styles.tip, move.tip]}>
            <View style={styles.tipDot} />
          </Animated.View>
        </View>
      )}

      <View style={styles.title}>
        <Text style={styles.titleText} accessibilityRole="header">Go-To</Text>
      </View>
      <Pressable onPress={() => { if (!locked) onClose(); }} disabled={locked} hitSlop={8} style={[styles.close, locked && { opacity: 0.4 }]} accessibilityRole="button" accessibilityLabel="Close dialog">
        <NxIcon name="close" size={15} color={nx.red} strokeWidth={2.6} />
      </Pressable>
    </View>
  );
}

/** The popup's main button. `launched`: Go-To has started, so a cab crosses the button and it says so. */
export function GoToStartButton({ label, icon, busy, disabled, launched, onPress, accessibilityLabel }: {
  label: string;
  icon: 'navigate' | 'check';
  busy: boolean;
  disabled: boolean;
  launched: boolean;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  const [width, setWidth] = useState(300);
  const [dash] = useState(() => new Animated.Value(0));
  const allowed = useMotion();

  useEffect(() => {
    if (!launched || allowed !== true) return undefined;
    const run = Animated.timing(dash, { toValue: 1, duration: 1000, easing: Easing.bezier(0.5, 0, 0.3, 1), useNativeDriver: NATIVE });
    run.start();
    return () => run.stop();
  }, [launched, allowed, dash]);

  return (
    <Pressable onPress={onPress} disabled={disabled} onLayout={(e) => setWidth(e.nativeEvent.layout.width || 300)} style={({ pressed }) => [styles.start, pressed && { opacity: 0.9 }]} accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled, busy }}>
      {busy && !launched ? <ActivityIndicator size="small" color={nx.white} /> : (
        <View style={styles.startRow}>
          <NxIcon name={launched ? 'check' : icon} size={18} color={nx.white} strokeWidth={2.4} />
          <Text style={styles.startText} numberOfLines={1}>{launched ? 'On the way' : label}</Text>
        </View>
      )}
      {launched && allowed ? (
        <Animated.View pointerEvents="none" style={[styles.runner, { transform: [{ translateX: dash.interpolate({ inputRange: [0, 1], outputRange: [-50, width + 10] }) }] }]}>
          <Svg width={38} height={28} viewBox="0 0 26 19">
            <Path d="M2 15V11.4c0-1 .7-1.8 1.7-2l2.8-.5 2.6-3.8C9.6 4.4 10.3 4 11.1 4h4.6c.8 0 1.5.4 2 1l2.8 3.8 2 .6c.9.3 1.5 1.1 1.5 2V14c0 .6-.4 1-1 1z" fill={nx.white} />
            <Rect x={10.5} y={1.5} width={5} height={2.5} rx={1.2} fill={LAMP} />
            {[7, 19].map((cx) => <Circle key={cx} cx={cx} cy={15} r={3} fill={nx.white} stroke={nx.red} strokeWidth={1.4} />)}
          </Svg>
        </Animated.View>
      ) : null}
    </Pressable>
  );
}

const SHADOW = { shadowColor: '#162033', shadowOpacity: 0.14, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 3 } as const;

const styles = StyleSheet.create({
  // Edge to edge across the top of the card: the margins undo the compact dialog's content padding (components/nx/Dialog).
  scene: { marginHorizontal: -16, marginTop: -8, marginBottom: 12, overflow: 'hidden', backgroundColor: nx.white },
  layer: { position: 'absolute', left: 0, top: 0 },
  over: { position: 'absolute' },
  smoke: { position: 'absolute', width: 14, height: 14, borderRadius: 7, borderWidth: 1.8, borderColor: nx.red },
  dot: { position: 'absolute', width: 6, height: 6, borderRadius: 3, backgroundColor: nx.red, opacity: 0.55 },
  // The drawing point: a red dot in a soft halo.
  tip: { position: 'absolute', left: 0, top: 0, width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(227,30,36,0.18)' },
  tipDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: nx.red },
  title: { position: 'absolute', left: 11, top: 11, paddingHorizontal: 12, paddingVertical: 3, borderRadius: 15, backgroundColor: nx.white, ...SHADOW },
  titleText: { fontSize: 14, fontWeight: '800', color: nx.ink },
  close: { position: 'absolute', right: 11, top: 11, width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.white, ...SHADOW },
  start: { height: 42, marginTop: 4, borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: nx.red },
  startRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  startText: { fontSize: 13.5, fontWeight: '800', color: nx.white },
  runner: { position: 'absolute', left: 0, bottom: 1 },
});
