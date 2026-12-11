// The vendor payout amount and the NESAM road between two places, as the Duty details page draws them.
import React, { useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { colors } from '../../theme';

/** "₹6,255.30" as a small ₹, large 6,255 and small .30; any other text ("Your quote") as it is. `big` is the duty page's size. */
export function Amount({ text, sm, big }: { text: string; sm?: boolean; big?: boolean }) {
  const m = /^(₹)([\d,]+)(\.\d+)?$/.exec(text);
  const size = [q.amount, sm && q.amountSm, big && q.amountBig];
  if (!m) return <Text style={size} numberOfLines={1}>{text}</Text>;
  return (
    <Text style={size} numberOfLines={1}>
      <Text style={[q.amountSym, sm && q.amountSymSm, big && q.amountSymBig]}>{m[1]}</Text>{m[2]}{m[3] ? <Text style={[q.amountFrac, sm && q.amountFracSm, big && q.amountFracBig]}>{m[3]}</Text> : null}
    </Text>
  );
}

/** The NESAM road from the pickup (a ring) to the drop (a red dot): dark, with red lane marks and the distance on a tag in the middle. */
export function Road({ distance, style }: { distance?: string; style?: StyleProp<ViewStyle> }) {
  const [width, setWidth] = useState(0);
  const lanes = Math.max(0, Math.floor((width - 16) / 14));
  return (
    <View style={[r.wrap, style]}>
      <View style={r.road} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {Array.from({ length: lanes }, (_, i) => <View key={i} style={r.lane} />)}
      </View>
      <View style={[r.dot, r.start]} />
      <View style={[r.dot, r.end]} />
      {distance ? (
        <View style={r.middle}>
          <View style={r.tag}>
            <Ionicons name="car-sport" size={12} color={colors.ink} />
            <Text style={r.tagText} numberOfLines={1}>{distance}</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

// The amount (Duty details page).
const q = StyleSheet.create({
  amount: { fontSize: 24, fontWeight: '700', color: colors.ink, letterSpacing: -0.6, lineHeight: 30 },
  amountSm: { fontSize: 23, lineHeight: 29 },
  amountSym: { fontSize: 16, fontWeight: '600', color: '#475569', letterSpacing: 0 },
  amountSymSm: { fontSize: 15 },
  amountFrac: { fontSize: 14, fontWeight: '600', color: '#475569', letterSpacing: 0 },
  amountFracSm: { fontSize: 13 },
  amountBig: { fontSize: 32, lineHeight: 40, letterSpacing: -0.9 },
  amountSymBig: { fontSize: 20 },
  amountFracBig: { fontSize: 18 },
});

// The NESAM road between the places (Duty details): the dark road, its red lane marks, the two ends and the distance tag.
const ROAD = '#1D2129';
const r = StyleSheet.create({
  wrap: { height: 22, marginTop: 6, justifyContent: 'center' },
  road: { position: 'absolute', left: 7, right: 7, top: 8, height: 6, borderRadius: 3, backgroundColor: ROAD, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', overflow: 'hidden', paddingHorizontal: 8 },
  lane: { width: 7, height: 2, borderRadius: 1, backgroundColor: colors.primary },
  dot: { position: 'absolute', top: 4, width: 14, height: 14, borderRadius: 7 },
  start: { left: 0, backgroundColor: colors.white, borderWidth: 3.5, borderColor: ROAD },
  end: { right: 0, backgroundColor: colors.primary },
  middle: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 22, paddingHorizontal: 10, borderRadius: 11, backgroundColor: colors.white, borderWidth: 1, borderColor: '#D9DEE6' },
  tagText: { fontSize: 11.5, fontWeight: '700', color: colors.ink },
});
