/* eslint-disable react-hooks/refs --
   PanResponder handlers are created once and must read live values (track width, busy flag, commit callback) through
   refs; this is the documented React Native gesture pattern, and every ref is updated in an effect, never during render. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityActionEvent, Animated, Easing, GestureResponderEvent, LayoutChangeEvent, PanResponder, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { nx } from '../../theme/nx';
import { NxIcon } from './Icon';

const KNOB = 48;
const INSET = 5;
/** The capsule's edge line, and the room left inside it around the knob. */
const PILL_EDGE = 1.5;
const PILL_INSET = 3.5;
/** Release at 96% of the track or beyond commits; anything shorter springs back (as in the reference). */
const THRESHOLD = 0.96;
/** A drag only starts if the finger lands on the knob (the reference allows the first 60px). */
const GRAB_ZONE = 60;
/** The width of the light that runs across the words of a hinting slider. */
const SHINE = 36;
const ORANGE = '#F26A00';

interface Props {
  label: string;
  /** Resolve true (or nothing) when the action succeeded; false — or a thrown error — puts the knob back. */
  onCommit: () => Promise<boolean | void>;
  disabled?: boolean;
  /** Another action is already running on the screen. */
  busy?: boolean;
  /** Green for starting a trip; red otherwise. Orange (with `finish`) is always the `solid` look. */
  tone?: 'red' | 'green' | 'orange';
  /** A white, thin-edged capsule with a round knob (the Drive page's start slider), in either tone. */
  pill?: boolean;
  /** No gap above: the slider is the first thing in its card. */
  flush?: boolean;
  /** "Slide me": the knob pulses and a light runs over the words until it is touched. Use with the pill. */
  hint?: boolean;
  /** "Start to finish": the edged capsule of the Local / Rental ride. No flag at the far end. */
  finish?: boolean;
  /** With `finish`, in green: a solid bar, white knob and running chevrons. A locked slider stays grey. */
  solid?: boolean;
  /** With `finish`: what the greyed slider says (under a lock) while it is disabled. Screen readers keep `label`. */
  lockedText?: string;
  /** The Drive page's start slider ("Ignition"): a white capsule with a green edge and a power-button knob in a glow ring. Use with `pill` and tone="green". */
  ignition?: boolean;
  /** With `ignition`: the bold words on the track (the screen reader still hears `label`), and the small line under them. */
  shortLabel?: string;
  subLabel?: string;
}

/**
 * The reference's slide-to-confirm control, built from PanResponder + Animated. TalkBack / VoiceOver users get an
 * "activate" action on the same element, so the gesture is never the only way in.
 */
export function NxSwipe({ label, onCommit, disabled = false, busy = false, tone = 'red', pill: asPill = false, flush = false, hint = false, finish = false, solid: asSolid = false, lockedText, ignition = false, shortLabel, subLabel }: Props) {
  const pill = asPill || finish || ignition;
  const green = tone === 'green';
  const orange = tone === 'orange';
  const [x] = useState(() => new Animated.Value(0));
  const [trackWidth, setTrackWidth] = useState(0);
  const [complete, setComplete] = useState(false);
  const [touched, setTouched] = useState(false);
  const [pulse] = useState(() => new Animated.Value(0));
  const [shine] = useState(() => new Animated.Value(0));
  const [run3] = useState(() => new Animated.Value(0));
  const locked = finish && !!lockedText && disabled && !complete;
  const solid = (orange || (green && asSolid)) && !locked;
  const solidColor = orange ? ORANGE : nx.green;
  const inset = pill ? PILL_INSET : INSET;
  // The width measured includes the capsule's edge line.
  const travel = Math.max(0, trackWidth - KNOB - inset * 2 - (pill ? PILL_EDGE * 2 : 0));

  // The responder is created once, so everything it reads lives in refs.
  const live = useRef({ travel, inactive: disabled || busy, running: false, commit: onCommit, grabbed: false, pos: 0 });
  useEffect(() => {
    live.current.travel = travel;
    live.current.inactive = disabled || busy;
    live.current.commit = onCommit;
  });

  const hinting = hint && !disabled && !busy && !complete && !touched && trackWidth > 0;
  useEffect(() => {
    if (!hinting) return undefined;
    pulse.setValue(0);
    shine.setValue(0);
    const loops = [
      Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 1400, easing: Easing.out(Easing.quad), useNativeDriver: true })),
      Animated.loop(Animated.timing(shine, { toValue: 1, duration: 1800, easing: Easing.linear, useNativeDriver: true })),
    ];
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [hinting, pulse, shine]);

  const chevroning = solid && !disabled && !busy && !complete && !touched;
  useEffect(() => {
    if (!chevroning) return undefined;
    run3.setValue(0);
    const loop = Animated.loop(Animated.timing(run3, { toValue: 1, duration: 1200, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [chevroning, run3]);

  const back = () => {
    live.current.pos = 0;
    setTouched(false);
    Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 6 }).start();
  };

  const run = async () => {
    const s = live.current;
    if (s.running || s.inactive) return;
    s.running = true;
    setComplete(true);
    Animated.timing(x, { toValue: s.travel, duration: 90, useNativeDriver: true }).start();
    let ok = false;
    try {
      ok = (await s.commit()) !== false;
    } catch {
      ok = false;
    }
    if (!ok) {
      s.running = false;
      setComplete(false);
      back();
    }
    // On success the screen moves on (or re-renders this control) — the knob stays down meanwhile.
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: (e: GestureResponderEvent) => !live.current.inactive && !live.current.running && e.nativeEvent.locationX <= GRAB_ZONE + INSET,
        onMoveShouldSetPanResponder: () => live.current.grabbed,
        onPanResponderGrant: () => {
          live.current.grabbed = true;
          setTouched(true);
        },
        onPanResponderMove: (_e, g) => {
          const s = live.current;
          if (!s.grabbed || s.running || s.inactive) return;
          const v = Math.min(Math.max(g.dx, 0), s.travel);
          s.pos = v;
          x.setValue(v);
        },
        onPanResponderRelease: () => {
          const s = live.current;
          s.grabbed = false;
          if (s.running || s.inactive) return;
          if (s.travel > 0 && s.pos / s.travel >= THRESHOLD) void run();
          else back();
        },
        onPanResponderTerminate: () => {
          live.current.grabbed = false;
          if (!live.current.running) back();
        },
        onPanResponderTerminationRequest: () => false,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const onLayout = (e: LayoutChangeEvent) => setTrackWidth(e.nativeEvent.layout.width);
  const inner = Math.max(0, trackWidth - (pill ? PILL_EDGE * 2 : 0));
  const shineX = shine.interpolate({ inputRange: [0, 1], outputRange: [-SHINE, inner] });
  const inactive = disabled || busy;
  const onAction = (e: AccessibilityActionEvent) => {
    if (e.nativeEvent.actionName === 'activate') void run();
  };

  return (
    <View
      onLayout={onLayout}
      style={[styles.track, green && styles.trackDone, complete && styles.trackDone, pill && styles.trackPill, pill && !green && styles.trackPillRed, finish && styles.trackFinish, (finish || ignition) && green && styles.trackFinishGreen, inactive && !complete && styles.trackOff, locked && styles.trackLocked, solid && [styles.trackSolid, { backgroundColor: solidColor, borderColor: solidColor, shadowColor: solidColor }], solid && inactive && !complete && styles.trackSolidOff, flush && { marginTop: 0 }]}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityHint="Drag the knob to the end, or double tap to confirm."
      accessibilityState={{ disabled: inactive, busy }}
      accessibilityActions={[{ name: 'activate', label }]}
      onAccessibilityAction={onAction}
      {...responder.panHandlers}
    >
      {/* The fill is a full-width bar slid in from the left with the knob (translateX only — width cannot use the native driver). */}
      <Animated.View style={[styles.fill, green && styles.fillDone, complete && styles.fillDone, pill && styles.round, solid && { backgroundColor: orange ? '#D95A00' : '#126A41' }, { width: trackWidth, left: KNOB + inset * 2 - trackWidth, transform: [{ translateX: x }] }, pill && { opacity: x.interpolate({ inputRange: [0, 12], outputRange: [0, 1], extrapolate: 'clamp' }) }]} pointerEvents="none" />
      {solid ? (
        <View style={styles.solidRow} pointerEvents="none">
          <Text style={styles.solidText}>{complete ? 'Working…' : label}</Text>
          {complete ? null : (
            <View style={styles.chevrons} importantForAccessibility="no-hide-descendants" aria-hidden>
              {[0, 0.15, 0.3].map((from) => (
                <Animated.View key={from} style={{ opacity: run3.interpolate({ inputRange: [from, from + 0.3, from + 0.6], outputRange: [0.25, 1, 0.25], extrapolate: 'clamp' }) }}>
                  <Ionicons name="chevron-forward" size={14} color={nx.white} style={styles.chevron} />
                </Animated.View>
              ))}
            </View>
          )}
        </View>
      ) : ignition && !complete ? (
        <View style={styles.ignitionLabel} pointerEvents="none">
          <Text style={[styles.ignitionTitle, inactive && { color: '#8FC3A9' }]}>{shortLabel ?? label}</Text>
          {subLabel ? <Text style={styles.ignitionSub}>{subLabel}</Text> : null}
        </View>
      ) : (
        <Text style={[styles.label, pill && styles.labelPill, finish && styles.labelFinish, green && { color: nx.green }, complete && { color: nx.green }, inactive && !complete && { color: green ? '#8FC3A9' : '#E6A1A9' }, locked && styles.labelLocked]} pointerEvents="none">
          {complete ? 'Working…' : locked ? lockedText : label}
        </Text>
      )}
      {hinting ? (
        <>
          {/* A narrow window moves across; the light copy inside moves the other way, so it stays over the words. */}
          <Animated.View style={[styles.shine, { transform: [{ translateX: shineX }] }]} pointerEvents="none" importantForAccessibility="no-hide-descendants" aria-hidden>
            <Animated.View style={[styles.shineCopy, { width: inner, transform: [{ translateX: Animated.multiply(shineX, -1) }] }]}>
              <Text style={[styles.label, pill && styles.labelPill, styles.shineText, !green && styles.shineTextRed]}>{label}</Text>
            </Animated.View>
          </Animated.View>
          <Animated.View style={[styles.pulse, !green && styles.pulseRed, { left: inset, top: inset, opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] }), transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45] }) }] }]} pointerEvents="none" />
        </>
      ) : null}
      <Animated.View style={[styles.knob, green && styles.knobGreen, complete && styles.knobDone, inactive && !complete && (green ? styles.knobGreenOff : styles.knobOff), pill && styles.knobPill, ignition && styles.knobIgnition, locked && styles.knobLocked, solid && styles.knobSolid, { transform: [{ translateX: x }] }]} pointerEvents="none">
        {locked ? <Ionicons name="lock-closed-outline" size={21} color={nx.white} /> : ignition && !complete ? <Ionicons name="power" size={20} color={nx.white} /> : <NxIcon name={complete ? 'check' : pill ? 'arrow' : 'chevron'} size={22} color={solid ? solidColor : nx.white} />}
      </Animated.View>
    </View>
  );
}

/** Spoken hint for screens that show a swipe: the reference keeps this as screen-reader-only text. */
export const SWIPE_HELP = 'Drag right to confirm, or double tap the slider.';

const styles = StyleSheet.create({
  track: { height: 58, borderRadius: 14, backgroundColor: nx.redSoft, marginTop: 19, justifyContent: 'center', overflow: 'hidden' },
  trackDone: { backgroundColor: nx.greenSoft },
  trackOff: { opacity: 0.7 },
  fill: { position: 'absolute', top: 0, bottom: 0, backgroundColor: '#FFE1E2', borderRadius: 14 },
  fillDone: { backgroundColor: '#D5EFE0' },
  label: { textAlign: 'center', fontSize: 12.5, fontWeight: '700', color: nx.tripRed, paddingLeft: KNOB, paddingRight: 8 },
  knob: { position: 'absolute', left: INSET, top: INSET, width: KNOB, height: KNOB, borderRadius: 11, backgroundColor: nx.tripRed, alignItems: 'center', justifyContent: 'center', shadowColor: nx.tripRed, shadowOpacity: 0.15, shadowRadius: 4, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  knobDone: { backgroundColor: nx.green },
  knobOff: { backgroundColor: '#E8A3AB' },
  knobGreen: { backgroundColor: nx.green, shadowColor: nx.green },
  knobGreenOff: { backgroundColor: '#9CCBB3' },
  trackPill: { backgroundColor: nx.white, borderRadius: 29, borderWidth: PILL_EDGE, borderColor: '#CFEBDD' },
  trackPillRed: { borderColor: '#F6C3C5' },
  trackFinish: { borderColor: nx.tripRed },
  trackFinishGreen: { borderColor: nx.green },
  trackLocked: { borderColor: '#D5D9E0', backgroundColor: nx.white, opacity: 1 },
  labelLocked: { color: '#747C89' },
  knobLocked: { backgroundColor: '#C3C8D1', shadowOpacity: 0, elevation: 0 },
  labelFinish: { paddingRight: KNOB },
  round: { borderRadius: 29 },
  labelPill: { fontSize: 14, fontWeight: '600' },
  knobPill: { left: PILL_INSET, top: PILL_INSET, borderRadius: KNOB / 2 },
  shine: { position: 'absolute', left: 0, top: 0, bottom: 0, width: SHINE, overflow: 'hidden' },
  shineCopy: { position: 'absolute', left: 0, top: 0, bottom: 0, justifyContent: 'center' },
  shineText: { color: '#9BE3BA' },
  shineTextRed: { color: '#FFB3B6' },
  pulse: { position: 'absolute', width: KNOB, height: KNOB, borderRadius: KNOB / 2, backgroundColor: nx.green },
  pulseRed: { backgroundColor: nx.tripRed },
  trackSolid: { shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 6 }, elevation: 4 },
  trackSolidOff: { opacity: 0.55, shadowOpacity: 0, elevation: 0 },
  solidRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingLeft: KNOB + 6, paddingRight: 8 },
  solidText: { flexShrink: 1, textAlign: 'center', fontSize: 14, fontWeight: '600', color: nx.white },
  chevrons: { flexDirection: 'row', marginLeft: 6 },
  chevron: { marginRight: -5 },
  knobSolid: { backgroundColor: nx.white, shadowColor: '#1F2937' },
  // The glow ring of the Ignition slider; the knob's own colour (green, or the paler off shade) stays inside it.
  knobIgnition: { borderWidth: 4, borderColor: '#D5EEDF', shadowOpacity: 0, elevation: 0 },
  ignitionLabel: { alignItems: 'center', justifyContent: 'center', paddingLeft: KNOB, paddingRight: 8 },
  ignitionTitle: { fontSize: 14, lineHeight: 17, fontWeight: '700', color: nx.green, textAlign: 'center' },
  ignitionSub: { fontSize: 10.5, lineHeight: 13, fontWeight: '600', color: nx.muted, textAlign: 'center' },
});
