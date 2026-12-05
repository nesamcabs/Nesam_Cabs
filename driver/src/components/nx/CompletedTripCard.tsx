// One finished trip on My Trips → Completed, kept short: who and how much, the two places, then the booking code and where
// the payment stands. The whole card opens the trip.
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { isHovered, placeName } from './primitives';
import { nx } from '../../theme/nx';

/** A map plus code ("XF9V+P3M"), with whatever space follows it. */
const PLUS_CODE = /^[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3}\s*/i;
/** A door number or PIN code on its own: "311", "77/B", "No. 4". */
const NUMBER_ONLY = /^(?:(?:door\s*)?no\.?\s*)?#?\d[\d\s/\-#]*[a-z]?$/i;

/** The first part of an address that names a place; the plain first part when none does. */
export function shortPlace(address: string | undefined): string {
  const parts = (address ?? '').split(',').map((p) => p.trim().replace(PLUS_CODE, '')).filter(Boolean);
  return parts.find((p) => !NUMBER_ONLY.test(p)) ?? placeName(address);
}

interface Props {
  customerName: string;
  /** Completion time, car and distance. */
  meta: string;
  from: string;
  to: string;
  code: string;
  amount: string;
  /** Said under the amount (a fleet driver's collection line); the status chip says the rest. */
  caption?: string;
  status: string;
  paid: boolean;
  onPress: () => void;
}

export function CompletedTripCard({ customerName, meta, from, to, code, amount, caption, status, paid, onPress }: Props) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`View Details for ${code || 'trip'}, ${from} to ${to}`}
      style={(s) => [styles.card, isHovered(s) && styles.hover, s.pressed && { opacity: 0.95 }]}
    >
      <View style={styles.top}>
        <View style={styles.who}>
          <Text style={styles.name} numberOfLines={1}>{customerName}</Text>
          {meta ? <Text style={styles.small} numberOfLines={1}>{meta}</Text> : null}
        </View>
        <View style={styles.money}>
          <Text style={[styles.amount, !!caption && styles.amountLong]} numberOfLines={1}>{amount}</Text>
          {caption ? <Text style={styles.small} numberOfLines={1}>{caption}</Text> : null}
        </View>
      </View>

      <View style={styles.route}>
        <View style={styles.stop}>
          <View style={[styles.dot, { backgroundColor: nx.green }]} />
          <Text style={styles.place} numberOfLines={1}>{from}</Text>
        </View>
        <View style={styles.link} />
        <View style={styles.stop}>
          <View style={[styles.dot, { backgroundColor: nx.red }]} />
          <Text style={styles.place} numberOfLines={1}>{to}</Text>
        </View>
      </View>

      <View style={styles.foot}>
        <Text style={styles.code} numberOfLines={1}>{code}</Text>
        <View style={[styles.chip, { backgroundColor: paid ? nx.greenSoft : nx.amberSoft }]}>
          <Text style={[styles.chipText, { color: paid ? nx.green : nx.amber }]} numberOfLines={1}>{status}</Text>
        </View>
        <NxIcon name="chevron" size={13} color={nx.muted} strokeWidth={2.2} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexGrow: 1, backgroundColor: nx.white, borderRadius: 16, borderWidth: 1, borderColor: nx.line, paddingHorizontal: 14, paddingTop: 12 },
  hover: { borderColor: '#C9D7FA' },
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  who: { flex: 1, minWidth: 0 },
  name: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: nx.ink },
  small: { fontSize: 11, lineHeight: 16, color: nx.muted },
  money: { flexShrink: 0, maxWidth: '55%', alignItems: 'flex-end' },
  amount: { fontSize: 18, lineHeight: 24, fontWeight: '800', color: nx.ink, letterSpacing: -0.3 },
  amountLong: { fontSize: 13.5, lineHeight: 20 },
  route: { marginTop: 10, marginBottom: 11 },
  stop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  link: { width: 1, height: 8, marginLeft: 3, backgroundColor: nx.fieldLine },
  place: { flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: nx.ink },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, borderTopWidth: 1, borderTopColor: nx.line },
  code: { flex: 1, minWidth: 0, fontSize: 11, fontWeight: '600', color: nx.muted },
  chip: { paddingHorizontal: 8, paddingVertical: 2.5, borderRadius: 999 },
  chipText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700' },
});
