// The card under the Drive page's top line while Go-To is on: a white pill with a pulsing red arrow, the place and the
// distance left, and a round Stop button. The pulse stands still for people who have turned animations off.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Text } from './Text';
import { nx } from '../../theme/nx';

const NATIVE = Platform.OS !== 'web';
const PULSE_MS = 1800;

interface Props {
  name: string;
  /** Left out while there is no position to measure from. */
  km?: number;
  moving?: boolean;
  onStop: () => void;
}

export function GoToHeadingCard({ name, km, moving = true, onStop }: Props) {
  const [time] = useState(() => new Animated.Value(0));
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()?.then((reduce) => { if (alive) setAllowed(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!moving || !allowed) return undefined;
    const loop = Animated.loop(Animated.timing(time, { toValue: 1, duration: PULSE_MS, easing: Easing.out(Easing.ease), useNativeDriver: NATIVE }));
    loop.start();
    return () => {
      loop.stop();
      time.setValue(0);
    };
  }, [moving, allowed, time]);

  const ring = {
    opacity: moving && allowed ? time.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }) : 0,
    transform: [{ scale: time.interpolate({ inputRange: [0, 1], outputRange: [1, 1.32] }) }],
  };

  return (
    <View style={styles.card} accessibilityLiveRegion="polite">
      <View style={styles.orb}>
        <Animated.View style={[styles.ring, ring]} />
        <Svg width={22} height={22} viewBox="0 0 24 24">
          <Path d="M20 4L4 11l7 2 2 7z" fill={nx.white} />
        </Svg>
      </View>
      <View style={styles.words} accessible accessibilityLabel={`Heading to ${name}${km ? `, about ${km} km left` : ''}. Only duties on your way`}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, styles.name]} numberOfLines={1}>{name}</Text>
          {km ? <Text style={styles.title} numberOfLines={1}> · {km} km</Text> : null}
        </View>
        <Text style={styles.text} numberOfLines={1}>Only duties on your way</Text>
      </View>
      <Pressable onPress={onStop} hitSlop={6} style={({ pressed }) => [styles.stop, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel="Stop Go-To">
        <View style={styles.stopMark} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 7, paddingHorizontal: 8, borderRadius: 32, borderWidth: 1.5, borderColor: nx.redFill, backgroundColor: nx.white, shadowColor: '#162033', shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 5 },
  orb: { width: 46, height: 46, borderRadius: 23, backgroundColor: nx.red, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', left: -1, top: -1, width: 48, height: 48, borderRadius: 24, borderWidth: 2, borderColor: nx.red },
  words: { flex: 1, minWidth: 0 },
  // A long place name is cut short; the distance beside it always shows.
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  name: { flexShrink: 1 },
  title: { fontSize: 14.5, lineHeight: 19, fontWeight: '700', color: nx.ink },
  text: { fontSize: 11.5, lineHeight: 16, color: nx.muted },
  stop: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: nx.redFill, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  stopMark: { width: 12, height: 12, borderRadius: 3, backgroundColor: nx.red },
});
