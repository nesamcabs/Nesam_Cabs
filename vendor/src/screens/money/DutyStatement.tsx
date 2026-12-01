// The body of the "Duty statement" popup: which duty, the agreed payout, the money lines, and how it is settled.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { Badge } from '../../components/kit/core';
import { colors } from '../../theme';

export interface StatementLine {
  label: string;
  /** null: the office has not verified it yet. */
  value: string | null;
  note?: string;
}

export function DutyStatement({ code, status, settled, from, to, pickup, completed, payout, lines }: {
  code: string;
  status: string;
  /** Green when the money has moved, amber while it has not. */
  settled: boolean;
  from: string;
  to: string;
  pickup: string;
  /** '' when the completion time is not recorded. */
  completed: string;
  payout: string;
  lines: StatementLine[];
}) {
  const waiting = lines.some((l) => l.value === null);
  return (
    <View style={{ gap: 12 }}>
      <View style={s.badges}>
        <Badge label={code} />
        <Badge label={status} tone={settled ? 'green' : 'amber'} />
      </View>

      <View style={s.card}>
        <View style={s.trip}>
          <Text style={s.route}>{from} → {to}</Text>
          <View style={s.times}>
            <View style={s.time}>
              <Text style={s.caption}>Pickup</Text>
              <Text style={s.when}>{pickup}</Text>
            </View>
            {completed ? (
              <View style={s.time}>
                <Text style={s.caption}>Completed</Text>
                <Text style={s.when}>{completed}</Text>
              </View>
            ) : null}
          </View>
        </View>
        <View style={s.payout}>
          <Text style={s.payoutLabel}>Agreed vendor payout</Text>
          <Text style={s.payoutValue} numberOfLines={1} adjustsFontSizeToFit>{payout}</Text>
        </View>
      </View>

      <View style={s.lines}>
        {lines.map((l, i) => (
          <View key={l.label} style={[s.line, i > 0 && s.split]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.label}>{l.label}</Text>
              {l.note ? <Text style={s.note}>{l.note}</Text> : null}
            </View>
            {l.value === null ? (
              <View style={s.pending} accessibilityLabel="After office verification">
                <Ionicons name="time-outline" size={12} color={colors.warning} />
                <Text style={s.pendingText}>Pending</Text>
              </View>
            ) : <Text style={s.value}>{l.value}</Text>}
          </View>
        ))}
        {waiting ? <Text style={s.waiting}>Pending amounts show after office verification.</Text> : null}
      </View>

      <View style={s.how}>
        <View style={s.howHead}>
          <Ionicons name="information-circle-outline" size={16} color={colors.primary} />
          <Text style={s.howTitle}>How this is settled</Text>
        </View>
        {[
          'Customer advances paid to NESAM are not counted again as driver collection.',
          'Toll, parking, state permit & hill charges: the driver collects them from the customer and gives a receipt.',
          'Toll and parking follow approved receipts.',
        ].map((t) => (
          <View key={t} style={s.point}>
            <View style={s.dot} />
            <Text style={s.pointText}>{t}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  card: { overflow: 'hidden', borderRadius: 14, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.white },
  trip: { paddingHorizontal: 13, paddingVertical: 11 },
  route: { fontSize: 15.5, fontWeight: '700', color: colors.ink, lineHeight: 22 },
  times: { flexDirection: 'row', gap: 12, marginTop: 7 },
  time: { flex: 1, minWidth: 0 },
  caption: { fontSize: 10, color: colors.faint, lineHeight: 14 },
  when: { fontSize: 11.5, fontWeight: '600', color: colors.text, lineHeight: 17 },
  payout: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 13, paddingVertical: 9, backgroundColor: colors.primary },
  payoutLabel: { flexShrink: 1, fontSize: 12, fontWeight: '600', color: colors.white },
  payoutValue: { fontSize: 21, fontWeight: '700', letterSpacing: -0.4, color: colors.white },
  lines: { borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, paddingHorizontal: 13 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 40, paddingVertical: 8 },
  split: { borderTopWidth: 1, borderTopColor: colors.divider },
  label: { fontSize: 12, color: colors.muted, lineHeight: 18 },
  note: { fontSize: 10.5, color: colors.faint, lineHeight: 15 },
  value: { flexShrink: 0, fontSize: 13, fontWeight: '700', color: colors.ink },
  pending: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 7, backgroundColor: colors.warningSoft, paddingHorizontal: 8, paddingVertical: 3 },
  pendingText: { fontSize: 11, fontWeight: '700', color: colors.warning },
  waiting: { borderTopWidth: 1, borderTopColor: colors.divider, fontSize: 10.5, color: colors.muted, textAlign: 'center', lineHeight: 15, paddingVertical: 8 },
  how: { borderRadius: 12, backgroundColor: colors.bg, paddingHorizontal: 12, paddingVertical: 10, gap: 5 },
  howHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  howTitle: { fontSize: 12, fontWeight: '700', color: colors.ink },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingLeft: 5 },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: colors.primary, marginTop: 7 },
  pointText: { flex: 1, minWidth: 0, fontSize: 11, color: colors.muted, lineHeight: 17 },
});
