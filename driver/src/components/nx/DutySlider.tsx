/* eslint-disable react-hooks/refs --
   PanResponder handlers are created once and must read live values through refs; every ref is updated in an effect,
   never during render (the same pattern as Swipe.tsx). */
// The Drive page's duty switch: a pill as tall as the buttons beside it, grey while off duty and green while on duty, with a
// white power knob inside. The knob sits at the start while off duty and moves to the end while on duty. A tap or a slide
// asks for the change; the knob moves only when the duty status really changes. On duty, the pill also says for how long.
// Green means orders can reach the driver; on duty with something still missing it is amber and says "Not ready".
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Animated, PanResponder, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { nx } from '../../theme/nx';

/** The size every control on the Drive page's top line shares; the switch and Go-To are both this wide. */
export const TOP_HEIGHT = 40;
export const TOP_PILL_WIDTH = 112;
const WIDTH = TOP_PILL_WIDTH;
const KNOB = 32;
const INSET = (TOP_HEIGHT - KNOB) / 2;
/** How far the knob moves between off and on. */
const TRAVEL = WIDTH - KNOB - INSET * 2;
const OFF = '#6B7280';
const ON = '#12A150';
const NATIVE = Platform.OS !== 'web';

interface Props {
  on: boolean;
  /** A trip is running: the status follows the trip. */
  onTrip: boolean;
  busy: boolean;
  onToggle: () => void;
  /** How long the driver has been on duty ("2 h 15 m"); empty while off duty. */
  time?: string;
  /** On duty, but orders cannot reach the driver yet (the Drive page says why). */
  notReady?: boolean;
}

export function DutySlider({ on, onTrip, busy, onToggle, time, notReady }: Props) {
  const [x] = useState(() => new Animated.Value(on ? TRAVEL : 0));

  const live = useRef({ on, busy, toggle: onToggle });
  useEffect(() => {
    live.current = { on, busy, toggle: onToggle };
  });
  // The web also reports a click when a slide ends over the switch: that click is not a second request.
  const slid = useRef(false);
  const tap = () => {
    if (!slid.current) onToggle();
  };
  const rest = () => {
    slid.current = true;
    setTimeout(() => {
      slid.current = false;
    }, 350);
    Animated.spring(x, { toValue: live.current.on ? TRAVEL : 0, useNativeDriver: NATIVE, bounciness: 7 }).start();
  };
  useEffect(() => {
    Animated.spring(x, { toValue: on ? TRAVEL : 0, useNativeDriver: NATIVE, bounciness: 7 }).start();
  }, [on, x]);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_e, g) => !live.current.busy && Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy),
        onPanResponderMove: (_e, g) => {
          x.setValue(Math.min(TRAVEL, Math.max(0, (live.current.on ? TRAVEL : 0) + g.dx)));
        },
        onPanResponderRelease: (_e, g) => {
          const s = live.current;
          // Past half way in the right direction asks for the change; the knob rests where the status says.
          if ((s.on ? -g.dx : g.dx) > TRAVEL / 2) s.toggle();
          rest();
        },
        onPanResponderTerminate: () => rest(),
        onPanResponderTerminationRequest: () => false,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const word = busy ? 'UPDATING' : onTrip ? 'ON TRIP' : on ? 'ON DUTY' : 'OFF DUTY';
  const waiting = on && !onTrip && !busy && !!notReady;
  const detail = waiting ? 'Not ready' : time;
  const tint = waiting ? nx.amber : ON;
  return (
    <View style={styles.wrap} {...responder.panHandlers}>
      <Pressable
        onPress={tap}
        disabled={busy}
        hitSlop={6}
        style={({ pressed }) => [styles.bar, on && { backgroundColor: tint }, pressed && { opacity: 0.92 }]}
        accessibilityRole="switch"
        accessibilityState={{ checked: on, disabled: busy, busy }}
        accessibilityLabel={onTrip ? `On trip${time ? `, on duty for ${time}` : ''}. Duty status is locked` : waiting ? 'On duty, not ready for orders yet. Go offline' : on ? `On duty${time ? ` for ${time}` : ''}. Go offline` : 'Off duty. Go online'}
      >
        {/* The word sits on the side the knob is not on. */}
        <View style={on ? { paddingRight: KNOB + INSET } : { paddingLeft: KNOB + INSET }} pointerEvents="none">
          <Text style={[styles.word, on && !!detail && styles.wordSmall]} numberOfLines={1} maxFontSizeMultiplier={1.15}>{word}</Text>
          {on && detail ? <Text style={[styles.time, waiting && styles.waiting]} numberOfLines={1} maxFontSizeMultiplier={1.1}>{detail}</Text> : null}
        </View>
        <Animated.View style={[styles.knob, { transform: [{ translateX: x }] }]} pointerEvents="none">
          {busy ? <ActivityIndicator size="small" color={on ? ON : OFF} /> : <NxIcon name="power" size={16} color={on ? tint : OFF} strokeWidth={2.6} />}
        </Animated.View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: WIDTH, ...(Platform.OS === 'web' ? ({ touchAction: 'pan-y' } as object) : null) },
  bar: { height: TOP_HEIGHT, borderRadius: TOP_HEIGHT / 2, backgroundColor: OFF, justifyContent: 'center', shadowColor: '#162033', shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 5 },
  waiting: { fontSize: 9.5 },
  word: { textAlign: 'center', fontSize: 10, lineHeight: 14, fontWeight: '800', letterSpacing: 0.6, color: nx.white },
  // With the time under it, the status word gets smaller so both fit the bar.
  wordSmall: { fontSize: 8, lineHeight: 10, opacity: 0.85 },
  time: { textAlign: 'center', fontSize: 11.5, lineHeight: 14, fontWeight: '800', color: nx.white },
  knob: { position: 'absolute', left: INSET, top: INSET, width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center' },
});
