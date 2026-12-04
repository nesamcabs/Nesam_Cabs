// The compact trip card, kept short so many duties fit on one screen: the time with where it stands, the route, the trip
// facts with the booking code, then a tinted foot with the payout and the one action. The edge takes the status colour.
import React from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { NxButton, isHovered } from './primitives';
import { nx } from '../../theme/nx';

export type TicketTone = 'red' | 'green' | 'amber' | 'neutral';

const TONE: Record<TicketTone, string> = { red: nx.redDark, green: nx.green, amber: nx.amber, neutral: nx.muted };
const SOFT: Record<TicketTone, string> = { red: nx.redSoft, green: nx.greenSoft, amber: nx.amberSoft, neutral: nx.page };

export function TripTicket(p: {
  tone: TicketTone;
  /** "Report by 07:45 AM", or the day of a finished trip. */
  time: string;
  date?: string;
  /** "Pickup 08:45 PM": the booked time, under the reporting time. */
  pickup?: string;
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
      <View style={styles.top}>
        <Text style={styles.time} numberOfLines={2}>
          {p.time}
          {p.date ? <Text style={styles.date}>{`  ${p.date}`}</Text> : null}
        </Text>
        <View style={[styles.chip, { backgroundColor: SOFT[p.tone] }]}>
          <Text style={[styles.status, { color: TONE[p.tone] }]} numberOfLines={2}>{p.status}</Text>
        </View>
      </View>
      {p.pickup ? <Text style={styles.pickup} numberOfLines={1}>{p.pickup}</Text> : null}
      <View style={styles.route}>
        <Text style={[styles.place, styles.placeFrom]} numberOfLines={1}>{p.from}</Text>
        <NxIcon name="arrow" size={13} color={nx.red} strokeWidth={2.2} />
        <Text style={styles.place} numberOfLines={1}>{p.to}</Text>
      </View>
      {p.via?.length ? <Text style={styles.meta} numberOfLines={1}>Via {p.via.map((v) => v.split(',')[0]).join(', ')}</Text> : null}
      <View style={styles.facts}>
        <Text style={[styles.meta, { flex: 1, minWidth: 0 }]} numberOfLines={1}>{p.meta ?? ''}</Text>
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
  card: { flexGrow: 1, paddingTop: 9, backgroundColor: nx.white, borderRadius: 12, borderWidth: 1, borderLeftWidth: 4, borderColor: '#E4E7EC', overflow: 'hidden', ...shadow },
  hover: { borderColor: '#C9D7FA' },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 11 },
  time: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: '700', color: nx.ink, lineHeight: 18 },
  date: { fontSize: 11, fontWeight: '500', color: nx.muted, lineHeight: 17 },
  // A long status ("Cancellation under review") wraps inside the chip rather than squeezing the time away.
  chip: { flexShrink: 0, maxWidth: '46%', paddingVertical: 2, paddingHorizontal: 8, borderRadius: 9 },
  pickup: { fontSize: 11, fontWeight: '600', color: nx.muted, lineHeight: 15, paddingHorizontal: 11 },
  route: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 5, paddingHorizontal: 11 },
  // Both ends may shorten, so a long pickup never pushes the drop off the card.
  placeFrom: { flexShrink: 0, maxWidth: '50%' },
  place: { flexShrink: 1, minWidth: 0, fontSize: 14, fontWeight: '700', color: nx.ink, letterSpacing: -0.2, lineHeight: 20 },
  meta: { fontSize: 11, color: nx.muted, lineHeight: 16, paddingHorizontal: 11 },
  facts: { flexDirection: 'row', alignItems: 'center', marginTop: 1 },
  status: { fontSize: 10.5, fontWeight: '700', lineHeight: 15, textAlign: 'center' },
  code: { fontSize: 10, fontWeight: '600', color: nx.faint, lineHeight: 16, paddingRight: 11 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8, paddingVertical: 7, paddingHorizontal: 11, backgroundColor: '#FAFAFB', borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  amount: { fontSize: 15.5, fontWeight: '700', color: nx.redDark, letterSpacing: -0.4, lineHeight: 20 },
  caption: { fontSize: 10, color: nx.muted, lineHeight: 14 },
  button: { minHeight: 32, paddingVertical: 4, paddingHorizontal: 14, borderRadius: 8 },
});
