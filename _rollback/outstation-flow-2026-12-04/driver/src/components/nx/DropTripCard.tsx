// Beside the route on a ringing duty: a little car driving to the drop, how long that ride takes and how far it is. The car
// stands still for people who have turned animations off.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { Text } from './Text';
import { nx } from '../../theme/nx';

const NATIVE = Platform.OS !== 'web';
const DRIVE_MS = 2400;
const CARD = 114;
const ROAD = CARD - 20;
const CAR = 30;
/** How far the car travels: up to the drop mark at the road's end. */
const RUN = ROAD - CAR - 9;

interface Props {
  /** "16 min", "1 hr 10 min", or "≈16 min" when worked out from the km. */
  time: string;
  /** "7 km", or '' when the duty has no distance. */
  km: string;
  label: string;
}

export function DropTripCard({ time, km, label }: Props) {
  const [drive] = useState(() => new Animated.Value(0));
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()?.then((reduce) => { if (alive) setMoving(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!moving) return undefined;
    const loop = Animated.loop(Animated.timing(drive, { toValue: 1, duration: DRIVE_MS, easing: Easing.linear, useNativeDriver: NATIVE }));
    loop.start();
    return () => {
      loop.stop();
      drive.setValue(0);
    };
  }, [moving, drive]);

  // Sets off, reaches the drop, waits there a moment, then fades and starts again.
  const car = moving
    ? {
        opacity: drive.interpolate({ inputRange: [0, 0.08, 0.9, 1], outputRange: [0, 1, 1, 0] }),
        transform: [{ translateX: drive.interpolate({ inputRange: [0, 0.75, 1], outputRange: [0, RUN, RUN] }) }],
      }
    : { transform: [{ translateX: RUN / 2 }] };

  return (
    <View style={styles.card} accessible accessibilityLabel={label}>
      <View style={styles.road} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={styles.dashes}>{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <View key={i} style={styles.dash} />)}</View>
        <View style={styles.drop} />
        <Animated.View style={[styles.car, car]}>
          <Svg width={CAR} height={18} viewBox="0 0 30 18">
            <Path d="M2 14v-4.2c0-.9.6-1.6 1.4-1.8L7 7.2l3-3.6c.5-.6 1.2-1 2-1h6.5c.8 0 1.5.3 2 .9l3 3.7 3.2.8c.9.2 1.5 1 1.5 1.9V14H2z" fill={nx.red} />
            <Path d="M9.4 7.4l2.4-2.9h2.7v2.9zM16.2 4.5h2.7l2.4 2.9h-5.1z" fill={nx.white} />
            <Circle cx="8" cy="14" r="3.2" fill={nx.redDark} stroke={nx.white} strokeWidth="1.2" />
            <Circle cx="22" cy="14" r="3.2" fill={nx.redDark} stroke={nx.white} strokeWidth="1.2" />
          </Svg>
        </Animated.View>
      </View>
      <Text style={styles.time} numberOfLines={1} adjustsFontSizeToFit>{time}</Text>
      <Text style={styles.km} numberOfLines={1}>{km ? `${km} to drop` : 'to drop'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: CARD, alignItems: 'center', paddingHorizontal: 9, paddingTop: 8, paddingBottom: 9, borderRadius: 16, borderWidth: 1, borderColor: nx.redBar, backgroundColor: nx.redSoft },
  road: { width: ROAD, height: 22, marginBottom: 5 },
  dashes: { position: 'absolute', left: 0, right: 8, bottom: 1, flexDirection: 'row', justifyContent: 'space-between' },
  dash: { width: 6, height: 2, borderRadius: 1, backgroundColor: '#F2B8C1' },
  drop: { position: 'absolute', right: 0, bottom: 0, width: 8, height: 8, borderRadius: 2, borderWidth: 2, borderColor: nx.red, backgroundColor: nx.white },
  car: { position: 'absolute', left: 0, bottom: 2, width: CAR, height: 18 },
  time: { fontSize: 18, lineHeight: 23, fontWeight: '900', color: nx.ink, textAlign: 'center', fontVariant: ['tabular-nums'] },
  km: { fontSize: 11.5, lineHeight: 15, fontWeight: '800', color: nx.red, textAlign: 'center' },
});
