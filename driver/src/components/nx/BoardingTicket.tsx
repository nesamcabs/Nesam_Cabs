// The My Trips ticket: time and status, the customer, the two places, the trip facts, then the payout and one button.
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { isHovered } from './primitives';
import { nx } from '../../theme/nx';

type Tone = 'green' | 'red' | 'amber' | 'neutral';

const TONE: Record<Tone, { accent: string; bg: string; fg: string; border: string }> = {
  green: { accent: nx.green, bg: nx.greenSoft, fg: nx.green, border: '#D6EEE2' },
  red: { accent: nx.red, bg: nx.redSoft, fg: nx.redDark, border: '#F7CDD3' },
  amber: { accent: nx.amber, bg: nx.amberSoft, fg: nx.amber, border: '#F3DFAE' },
  neutral: { accent: nx.faint, bg: nx.page, fg: nx.muted, border: '#E4E7EC' },
};

/** Perforated ticket line drawn with small bars so it renders crisply on Android, iOS and Web. */
function StubDivider() {
  return (
    <View style={styles.stubCut} pointerEvents="none">
      <View style={styles.notchLeft} />
      <View style={styles.stubDashes}>
        {Array.from({ length: 48 }, (_, i) => (
          <View key={i} style={styles.stubDash} />
        ))}
      </View>
      <View style={styles.notchRight} />
    </View>
  );
}

/**
 * Option 1 Boarding Pass card: customer details, vertical Pickup -> Drop rail, payout and one button. With `onPress` the whole
 * card opens the booking ("View Details"); without it the card is all there is, with its own `action` and call button.
 */
export function BoardingTicket({
  tone,
  time,
  date,
  status,
  customerName,
  customerPhone,
  from,
  to,
  via,
  meta,
  code,
  fleetTrip,
  amount,
  caption,
  onPress,
  action,
  onCall,
  calling,
  note,
}: {
  tone: Tone;
  time: string;
  date?: string;
  status: string;
  customerName: string;
  /** Left out on a finished trip: the driver has no more need of the number. */
  customerPhone?: string;
  from: string;
  to: string;
  via?: string[];
  meta?: string;
  code?: string;
  fleetTrip?: boolean;
  amount: string;
  caption: string;
  onPress?: () => void;
  action?: { label: string; accessibilityLabel: string; onPress: () => void };
  onCall?: () => void;
  calling?: boolean;
  note?: string;
}) {
  const ts = TONE[tone];
  const inside = (hovered: boolean) => (
    <>
      <View style={[styles.cardAccent, { backgroundColor: ts.accent }]} />
      <View style={styles.cardBody}>
        <View style={styles.cardTop}>
          <View style={styles.timeCol}>
            <Text style={styles.time} numberOfLines={1}>{time}</Text>
            {date ? <Text style={styles.date} numberOfLines={1}>{date}</Text> : null}
          </View>
          <View style={[styles.statusChip, { backgroundColor: ts.bg, borderColor: ts.border }]}>
            <Text style={[styles.statusText, { color: ts.fg }]} numberOfLines={2}>{status}</Text>
          </View>
        </View>

        <View style={styles.customerStrip}>
          <View style={styles.customerIcon}>
            <NxIcon name="user" size={12} color={nx.red} />
          </View>
          <Text style={styles.customerName} numberOfLines={1}>
            {customerName}
          </Text>
          {customerPhone ? (
            <Text style={styles.customerPhone} numberOfLines={1}>
              {customerPhone}
            </Text>
          ) : null}
          {onCall ? (
            <Pressable style={styles.callBtn} disabled={calling} onPress={onCall} accessibilityRole="button" accessibilityLabel="Call customer" hitSlop={8}>
              <NxIcon name="phone" size={13} color={nx.red} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.routeBox}>
          <View style={styles.rail}>
            <View style={styles.dotPickup} />
            <View style={styles.railDashes}>
              {Array.from({ length: 6 }, (_, i) => (
                <View key={i} style={styles.railDash} />
              ))}
            </View>
            <View style={styles.dotDrop} />
          </View>
          <View style={styles.stops}>
            <View>
              <Text style={styles.stopText} numberOfLines={1}>{from}</Text>
              {via?.length ? (
                <Text style={styles.viaText} numberOfLines={1}>
                  Via {via.map((v) => v.split(',')[0]).join(', ')}
                </Text>
              ) : null}
            </View>
            <Text style={styles.stopText} numberOfLines={1}>{to}</Text>
          </View>
        </View>

        <View style={styles.facts}>
          <Text style={styles.meta} numberOfLines={2}>{meta ?? ''}</Text>
          <View style={styles.factBadges}>
            {fleetTrip ? (
              <View style={styles.fleetPill}>
                <Text style={styles.fleetPillText} numberOfLines={1}>Fleet</Text>
              </View>
            ) : null}
            {code ? (
              <View style={styles.codePill}>
                <Text style={styles.codeText} numberOfLines={1}>{code}</Text>
              </View>
            ) : null}
          </View>
        </View>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>

      <View style={styles.stub}>
        <StubDivider />
        <View style={styles.stubRow}>
          <View style={styles.payoutCol}>
            <Text style={[styles.amount, fleetTrip && styles.amountFleet]} numberOfLines={1} adjustsFontSizeToFit>{amount}</Text>
            <Text style={styles.caption} numberOfLines={1}>{caption}</Text>
          </View>
          {action ? (
            <Pressable style={styles.detailsBtn} onPress={action.onPress} accessibilityRole="button" accessibilityLabel={action.accessibilityLabel}>
              <NxIcon name="help" size={13} color={nx.red} />
              <Text style={styles.detailsBtnText}>{action.label}</Text>
            </Pressable>
          ) : (
            <View style={[styles.detailsBtn, hovered && styles.detailsBtnHover]}>
              <Text style={styles.detailsBtnText}>View Details</Text>
              <NxIcon name="chevron" size={12} color={nx.red} strokeWidth={2.4} />
            </View>
          )}
        </View>
      </View>
    </>
  );
  // A card with a button of its own is not itself a button (on the web that would be a button inside a button).
  if (!onPress) return <View style={styles.card}>{inside(false)}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`View Details for ${code || 'trip'}, ${from} to ${to}`}
      style={(s) => [styles.card, isHovered(s) && styles.cardHover, s.pressed && { opacity: 0.96 }]}
    >
      {(s) => inside(isHovered(s))}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Boarding Pass card
  card: {
    flexGrow: 1,
    overflow: 'hidden',
    backgroundColor: nx.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    shadowColor: '#162033',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  cardHover: { borderColor: '#C9D7FA' },
  cardAccent: { height: 3.5, width: '100%' },
  cardBody: { paddingHorizontal: 13, paddingTop: 11, paddingBottom: 11, gap: 9 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  timeCol: { flex: 1, minWidth: 0 },
  time: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: nx.ink },
  date: { fontSize: 11, lineHeight: 15, color: nx.muted, marginTop: 1 },
  statusChip: { maxWidth: '48%', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1 },
  statusText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', textAlign: 'center' },
  customerStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 9,
    paddingVertical: 6.5,
    borderRadius: 10,
    backgroundColor: '#FFF9FA',
    borderWidth: 1,
    borderColor: '#F7CDD3',
  },
  customerIcon: { width: 22, height: 22, borderRadius: 7, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  customerName: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, fontWeight: '700', color: nx.ink },
  customerPhone: { fontSize: 11, lineHeight: 15, fontWeight: '600', color: nx.muted },
  routeBox: {
    flexDirection: 'row',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: nx.page,
    borderWidth: 1,
    borderColor: '#E9ECF1',
  },
  rail: { width: 12, alignItems: 'center', paddingVertical: 3 },
  dotPickup: { width: 9, height: 9, borderRadius: 4.5, backgroundColor: nx.green, borderWidth: 2, borderColor: '#D6EEE2' },
  railDashes: { flex: 1, justifyContent: 'space-evenly', alignItems: 'center', marginVertical: 2 },
  railDash: { width: 2, height: 3, borderRadius: 1, backgroundColor: '#CBD5E1' },
  dotDrop: { width: 9, height: 9, borderRadius: 4.5, backgroundColor: nx.red, borderWidth: 2, borderColor: '#FFE1E2' },
  stops: { flex: 1, minWidth: 0, justifyContent: 'space-between', gap: 10 },
  stopText: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: nx.ink },
  viaText: { fontSize: 11, lineHeight: 15, color: nx.muted, marginTop: 1 },
  facts: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  meta: { flex: 1, minWidth: 0, fontSize: 11, lineHeight: 15, color: nx.muted },
  factBadges: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 0 },
  fleetPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: '#EEF3FF', borderWidth: 1, borderColor: '#C9D7FA' },
  fleetPillText: { fontSize: 10, lineHeight: 14, fontWeight: '700', color: '#2F5BD3' },
  codePill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: nx.page, borderWidth: 1, borderColor: '#E4E7EC' },
  codeText: { fontSize: 10, lineHeight: 14, fontWeight: '700', color: nx.text },
  stub: { backgroundColor: '#FAFAFB' },
  stubCut: { flexDirection: 'row', alignItems: 'center', height: 14, marginTop: -7, overflow: 'visible' },
  notchLeft: { width: 14, height: 14, borderRadius: 7, backgroundColor: nx.page, borderWidth: 1, borderColor: '#E4E7EC', marginLeft: -7 },
  notchRight: { width: 14, height: 14, borderRadius: 7, backgroundColor: nx.page, borderWidth: 1, borderColor: '#E4E7EC', marginRight: -7 },
  stubDashes: { flex: 1, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 6, overflow: 'hidden' },
  stubDash: { width: 4, height: 1, backgroundColor: '#DCE2EC' },
  stubRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 13, paddingTop: 4, paddingBottom: 11 },
  payoutCol: { flex: 1, minWidth: 0 },
  amount: { fontSize: 16, lineHeight: 20, fontWeight: '700', letterSpacing: -0.4, color: nx.ink },
  amountFleet: { fontSize: 13.5, lineHeight: 18, letterSpacing: -0.2, color: nx.green },
  caption: { fontSize: 10.5, lineHeight: 14, color: nx.muted, marginTop: 1 },
  detailsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: nx.redSoft,
    borderWidth: 1,
    borderColor: '#F7CDD3',
  },
  detailsBtnHover: { backgroundColor: '#FFE4E8' },
  detailsBtnText: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: nx.red },
  callBtn: { width: 26, height: 26, borderRadius: 13, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  note: { fontSize: 11, lineHeight: 15, color: nx.muted },
});
