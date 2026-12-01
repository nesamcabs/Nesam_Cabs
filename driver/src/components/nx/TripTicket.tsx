// The compact trip card, kept short so many duties fit on one screen: the time, the route, the trip facts and where it
// stands on the left; the payout over the one action on the right. The edge takes the status colour.
import React from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { NxButton, isHovered } from './primitives';
import { nx } from '../../theme/nx';

export type TicketTone = 'red' | 'green' | 'amber' | 'neutral';

const TONE: Record<TicketTone, string> = { red: nx.redDark, green: nx.green, amber: nx.amber, neutral: nx.muted };

export function TripTicket(p: {
  tone: TicketTone;
  /** "Report by 07:45 AM", or the day of a finished trip. */
  time: string;
  date?: string;
  from: string;
  to: string;
  via?: string[];
  /** "Sedan · 462 km · One way". */
  meta?: string;
  status: string;
  code?: string;
  /** What the amount is: "Agreed payout". */
  caption: string;
  amount: string;
  action: string;
  onPress: () => void;
}) {
  return (
    // With a button of its own inside, the card is not itself a "button" (on the web that would be a <button> in a <button>).
    <Pressable onPress={p.onPress} style={(s) => [styles.card, isHovered(s) && styles.hover, { borderLeftColor: TONE[p.tone] }]}>
      <Text style={styles.time} numberOfLines={2}>
        {p.time}
        {p.date ? <Text style={styles.date}>{`  ${p.date}`}</Text> : null}
      </Text>
      <View style={styles.route}>
        <Text style={styles.place} numberOfLines={1}>{p.from}</Text>
        <NxIcon name="arrow" size={13} color={nx.red} strokeWidth={2.2} />
        <Text style={styles.place} numberOfLines={1}>{p.to}</Text>
      </View>
      {p.via?.length ? <Text style={styles.meta} numberOfLines={1}>Via {p.via.map((v) => v.split(',')[0]).join(', ')}</Text> : null}
      {p.meta ? <Text style={styles.meta} numberOfLines={1}>{p.meta}</Text> : null}
      <View style={styles.statusRow}>
        <Text style={[styles.status, { color: TONE[p.tone] }]} numberOfLines={2}>{p.status}</Text>
        {p.code ? <Text style={styles.code} numberOfLines={1}>{p.code}</Text> : null}
      </View>
      <View style={styles.foot}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>{p.amount}</Text>
          <Text style={styles.caption} numberOfLines={2}>{p.caption}</Text>
        </View>
        <NxButton title={p.action} trailingIcon="arrow" compact onPress={p.onPress} style={styles.button} />
      </View>
    </Pressable>
  );
}

const shadow = Platform.select({ web: { boxShadow: '0 1px 6px rgba(22,32,51,0.05)' } as object, default: { shadowColor: '#162033', shadowOpacity: 0.05, shadowRadius: 5, shadowOffset: { width: 0, height: 1 }, elevation: 1 } });

const styles = StyleSheet.create({
  card: { flexGrow: 1, paddingTop: 8, paddingBottom: 9, paddingHorizontal: 11, backgroundColor: nx.white, borderRadius: 12, borderWidth: 1, borderLeftWidth: 4, borderColor: '#E4E7EC', ...shadow },
  hover: { borderColor: '#C9D7FA' },
  time: { fontSize: 13, fontWeight: '700', color: nx.ink, lineHeight: 18 },
  date: { fontSize: 11, fontWeight: '500', color: nx.muted, lineHeight: 17 },
  route: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  // Both ends may shorten, so a long pickup never pushes the drop off the card.
  place: { flexShrink: 1, minWidth: 0, fontSize: 14, fontWeight: '700', color: nx.ink, letterSpacing: -0.2, lineHeight: 20 },
  meta: { fontSize: 11, color: nx.muted, lineHeight: 16 },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 8, marginTop: 1 },
  status: { flexShrink: 1, fontSize: 11, fontWeight: '700', lineHeight: 16 },
  code: { fontSize: 10, fontWeight: '600', color: nx.faint, lineHeight: 16 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: '#F1F2F5' },
  amount: { fontSize: 15.5, fontWeight: '700', color: nx.redDark, letterSpacing: -0.4, lineHeight: 20 },
  caption: { fontSize: 10, color: nx.muted, lineHeight: 14 },
  button: { minHeight: 32, paddingVertical: 4, paddingHorizontal: 14, borderRadius: 8 },
});
