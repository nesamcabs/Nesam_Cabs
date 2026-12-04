// The cards of the My Trips page, kept short so many duties fit on one screen: pickup time, route, trip facts, the assigned
// team and where the booking stands on the left; the payout over the one action on the right. The edge takes the status colour.
import React from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { Btn } from '../../components/kit/core';
import { colors } from '../../theme';

export type StatusTone = 'amber' | 'red' | 'blue' | 'green' | 'neutral';

const TONE: Record<StatusTone, string> = {
  amber: colors.warning,
  red: colors.primaryDark,
  blue: colors.info,
  green: colors.success,
  neutral: colors.muted,
};

export interface Status { tone: StatusTone; title: string }

export interface BookingTicketProps {
  /** Where the booking stands, or what is due on it. */
  status: Status;
  code: string;
  /** "05:55 PM" and "Today" (or "28/11/2026"). */
  time: string;
  date: string;
  from: string;
  to: string;
  via?: string;
  /** "One Way · 130 km · Hatchback". */
  meta: string;
  /** "Driver name · TN 60 AB 1234", once assigned. */
  team?: string;
  /** Given only while the driver may need to be reached. */
  phone?: string;
  /** Read out with the amount: "Vendor payout". */
  payoutLabel: string;
  payout: string;
  /** Only when the vendor has something to do; otherwise tapping the card is enough. */
  action?: { label: string; onPress: () => void };
  onPress: () => void;
  accessibilityLabel: string;
}

export function BookingTicket(p: BookingTicketProps) {
  return (
    // With a button of its own inside, the card is not itself a "button" (on the web that would be a <button> in a <button>).
    <Pressable onPress={p.onPress} accessibilityLabel={p.accessibilityLabel}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [s.card, hovered && s.hover, { borderLeftColor: TONE[p.status.tone] }]}>
      <View style={s.main}>
        <Text style={s.time} numberOfLines={1}>{p.time}<Text style={s.date}>  {p.date}</Text></Text>
        <View style={s.route}>
          <Text style={[s.place, s.placeFrom]} numberOfLines={1}>{p.from}</Text>
          <Ionicons name="arrow-forward" size={13} color={colors.primary} />
          <Text style={s.place} numberOfLines={1}>{p.to}</Text>
        </View>
        {p.via ? <Text style={s.meta} numberOfLines={1}>{p.via}</Text> : null}
        <Text style={s.meta} numberOfLines={1}>{p.meta}</Text>
        {p.team ? <Text style={s.team} numberOfLines={1}>{p.team}</Text> : null}
        <View style={s.statusRow}>
          <Text style={[s.status, { color: TONE[p.status.tone] }]} numberOfLines={1}>{p.status.title}</Text>
          <Text style={s.code} numberOfLines={1}>{p.code}</Text>
        </View>
      </View>

      <View style={s.side}>
        <Text style={s.pay} numberOfLines={1} accessibilityLabel={`${p.payoutLabel} ${p.payout}`}>{p.payout}</Text>
        {p.action ? (
          <Btn title={p.action.label} onPress={p.action.onPress} small style={s.button} />
        ) : p.phone ? (
          <Pressable onPress={() => void Linking.openURL(`tel:${p.phone}`)} accessibilityRole="button" accessibilityLabel="Call driver" hitSlop={8}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [s.call, (pressed || hovered) && { backgroundColor: colors.bg }]}>
            <Ionicons name="call-outline" size={15} color={colors.ink} />
          </Pressable>
        ) : (
          <Ionicons name="chevron-forward" size={16} color={colors.faint} />
        )}
      </View>
    </Pressable>
  );
}

/** A duty the office released from this vendor on an approved cancellation request: it is no longer one of the bookings. */
export function ReleasedCard({ code, when, route, rows, remarks }: { code: string; when: string; route: string; rows: [string, string][]; remarks?: string }) {
  return (
    <View style={[s.card, { borderLeftColor: TONE.neutral }]}>
      <View style={s.main}>
        <Text style={s.date} numberOfLines={1}>{when}</Text>
        <Text style={s.released} numberOfLines={2}>{route}</Text>
        {rows.map(([k, v]) => <Text key={k} style={s.meta}>{k}: <Text style={s.metaStrong}>{v}</Text></Text>)}
        {remarks ? <Text style={s.meta}>Office remarks: <Text style={s.metaStrong}>{remarks}</Text></Text> : null}
        <View style={s.statusRow}>
          <Text style={[s.status, { color: TONE.neutral }]} numberOfLines={1}>Cancelled by NESAM</Text>
          <Text style={s.code} numberOfLines={1}>{code}</Text>
        </View>
      </View>
    </View>
  );
}

const shadow = Platform.select({ web: { boxShadow: '0 1px 6px rgba(22,32,51,0.05)' } as object, default: { shadowColor: '#162033', shadowOpacity: 0.05, shadowRadius: 5, shadowOffset: { width: 0, height: 1 }, elevation: 1 } });

const s = StyleSheet.create({
  card: { flexGrow: 1, flexDirection: 'row', alignItems: 'stretch', gap: 8, paddingVertical: 8, paddingLeft: 10, paddingRight: 10, backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderLeftWidth: 4, borderColor: '#E4E7EC', ...shadow },
  hover: { borderColor: '#C9D7FA' },
  main: { flex: 1, minWidth: 0 },
  time: { fontSize: 13, fontWeight: '700', color: colors.ink, lineHeight: 18 },
  date: { fontSize: 11, fontWeight: '500', color: colors.muted, lineHeight: 17 },
  route: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
  // Both ends may shorten, so a long pickup never pushes the drop off the card.
  placeFrom: { flexShrink: 0, maxWidth: '50%' },
  place: { flexShrink: 1, minWidth: 0, fontSize: 14, fontWeight: '700', color: colors.ink, letterSpacing: -0.2, lineHeight: 20 },
  released: { fontSize: 13.5, fontWeight: '700', color: colors.ink, lineHeight: 19 },
  meta: { fontSize: 11, color: colors.muted, lineHeight: 16 },
  metaStrong: { fontSize: 11, fontWeight: '600', color: colors.ink },
  team: { fontSize: 11.5, fontWeight: '600', color: colors.ink, lineHeight: 17 },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 8, marginTop: 1 },
  status: { flexShrink: 1, fontSize: 11, fontWeight: '700', lineHeight: 16 },
  code: { fontSize: 10, fontWeight: '600', color: colors.faint, lineHeight: 16 },
  side: { alignItems: 'flex-end', justifyContent: 'space-between', gap: 6 },
  pay: { fontSize: 15.5, fontWeight: '700', color: colors.primaryDark, letterSpacing: -0.4, lineHeight: 20 },
  button: { minHeight: 30, paddingVertical: 4, paddingHorizontal: 14, borderRadius: 8 },
  call: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: colors.field, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
});
