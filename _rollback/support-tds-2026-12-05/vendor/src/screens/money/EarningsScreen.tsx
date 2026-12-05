// Earnings — duty payouts, verified collections and statements (reference qEarnings + duty statement).
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text }from '../../components/kit/Text';
import { useVendorData } from '../../context/VendorData';
import { useInbox } from '../../context/Inbox';
import { Page } from '../../components/shell/Page';
import { Sheet } from '../../components/ui';
import { Btn, Empty } from '../../components/kit/core';
import { dayText, dayTime, firstPart, rupees, timeText } from '../../components/kit/format';
import { navigationRef } from '../../navigation/navigationRef';
import { payoutOf, SETTLEMENT_LABEL } from '../bookings/logic';
import { monthEarnings } from '../../utils/wallet';
import { type DutyArea, dutyAreaOf } from '../../utils/dutyArea';
import { DutyStatement } from './DutyStatement';
import { colors, fontFamily } from '../../theme';
import { useLayout } from '../../theme/responsive';

type Tab = 'All' | 'Wallet posted' | 'Bank settled' | 'Processing';
const GROUP: Record<string, Tab> = { Wallet: 'Wallet posted', Paid: 'Bank settled', Due: 'Processing', Processing: 'Processing', 'On Hold': 'Processing', Failed: 'Processing' };

export function EarningsScreen() {
  const d = useVendorData();
  const { penalties } = useInbox();
  const { wide } = useLayout();
  const [tab, setTab] = useState<Tab>('All');
  const [open, setOpen] = useState('');
  const [area, setArea] = useState<DutyArea>('Local');
  const allCompleted = d.bookings.filter((b) => b.status === 'Completed').sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0));
  // Everything below the switch (totals, status counts and the list) covers only the chosen side.
  const completed = allCompleted.filter((x) => dutyAreaOf(x) === area);
  const ids = new Set(completed.map((x) => x.id));
  const codes = new Set(completed.map((x) => x.bookingId));
  const areaDues = d.dues.filter((x) => ids.has(x.id));
  // No settlement record is created when your driver collected the whole fare (nothing to pay out): once finance has
  // finalised the trip, the adjustment is a wallet entry.
  const groupOf = (id: string): Tab => {
    const due = d.dues.find((x) => x.id === id);
    if (due) return GROUP[due.status] ?? 'Processing';
    return d.bookings.find((x) => x.id === id)?.payoutFinalized ? 'Wallet posted' : 'Processing';
  };
  const list = completed.filter((b) => tab === 'All' || groupOf(b.id) === tab);
  const count = (t: Tab) => completed.filter((b) => t === 'All' || groupOf(b.id) === t).length;
  const b = completed.find((x) => x.id === open) ?? null;
  const due = b ? d.dues.find((x) => x.id === b.id) ?? null : null;
  const fines = b ? penalties.filter((p) => p.bookingId === b.id && p.status === 'Deducted').reduce((s, p) => s + p.amount, 0) : 0;
  const payoutTotal = completed.reduce((s, x) => s + (payoutOf(x) ?? 0), 0);
  const totals = [
    ['Fare collected', areaDues.reduce((s, x) => s + x.collectedByPartner, 0)],
    ['Trip adjustment', areaDues.reduce((s, x) => s + x.amount, 0)],
    ['This month', monthEarnings(d.ledger.filter((e) => codes.has(e.bookingCode)))],
  ] as const;
  const money = (v: number) => (v < 0 ? `−${rupees(Math.abs(v))}` : rupees(v));
  const thisYear = dayText(new Date()).slice(-4);

  return (
    <Page>
      <View style={styles.areas} accessibilityRole="tablist">
        {(['Local', 'Outstation'] as DutyArea[]).map((id) => {
          const on = id === area;
          const n = allCompleted.filter((x) => dutyAreaOf(x) === id).length;
          return (
            <Pressable key={id} onPress={() => { setArea(id); setTab('All'); }} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${id}, ${n}`} style={[styles.area, on && styles.areaOn]}>
              <Ionicons name={id === 'Local' ? 'location-outline' : 'map-outline'} size={15} color={on ? colors.white : colors.primary} />
              <Text style={[styles.areaText, on && { color: colors.white }]} numberOfLines={1}>{id}</Text>
              <View style={[styles.areaCount, on && { backgroundColor: colors.white }]}>
                <Text style={styles.areaCountText}>{n}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.summary}>
        <View style={styles.hero}>
          <Text style={styles.heroLabel} numberOfLines={1}>Vendor payout</Text>
          <Text style={styles.heroValue} numberOfLines={1} adjustsFontSizeToFit>{money(payoutTotal)}</Text>
          <Text style={styles.heroSub} numberOfLines={1}>{completed.length} {completed.length === 1 ? 'duty' : 'duties'} done</Text>
        </View>
        <View style={styles.lines}>
          {totals.map(([k, v], i) => (
            <View key={k} style={[styles.line, i === totals.length - 1 && { borderBottomWidth: 0 }]}>
              <Text style={styles.lineLabel} numberOfLines={1}>{k}</Text>
              <Text style={[styles.lineValue, v < 0 && { color: colors.danger }]} numberOfLines={1}>{money(v)}</Text>
            </View>
          ))}
        </View>
      </View>

      <View style={styles.filters} accessibilityRole="tablist">
        {(['All', 'Wallet posted', 'Bank settled', 'Processing'] as Tab[]).map((id) => {
          const on = id === tab;
          return (
            <Pressable key={id} onPress={() => setTab(id)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${id}, ${count(id)}`} style={[styles.filter, on && styles.filterOn]}>
              <Text style={[styles.filterCount, on && { color: colors.primary }]}>{count(id)}</Text>
              <Text style={[styles.filterText, on && styles.filterTextOn]} numberOfLines={1} adjustsFontSizeToFit>{id}</Text>
            </Pressable>
          );
        })}
      </View>

      {list.length ? (
        <View style={styles.book}>
          {list.map((x, i) => {
            const g = groupOf(x.id);
            const when = x.pickupAt ?? x.completedAt;
            const [day, month, year] = when ? dayText(when).split(' ') : ['—', '', ''];
            const tint = g === 'Processing' ? colors.warning : colors.success;
            return (
              <Pressable key={x.id} onPress={() => setOpen(x.id)} accessibilityRole="button" accessibilityLabel={`Statement ${x.bookingId}`}
                style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.row, i === list.length - 1 && { borderBottomWidth: 0 }, (pressed || hovered) && { backgroundColor: colors.primarySoft }]}>
                <View style={styles.stub}>
                  <Text style={styles.stubDay}>{day}</Text>
                  <Text style={styles.stubMonth} numberOfLines={1}>{year && year !== thisYear ? `${month} ’${year.slice(2)}` : month}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rowRoute} numberOfLines={1}>{firstPart(x.pickupAddress)} → {firstPart(x.dropAddress)}</Text>
                  <Text style={styles.code} numberOfLines={1}>{x.bookingId}{when ? ` · ${timeText(when)}` : ''}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={styles.amount}>{rupees(payoutOf(x))}</Text>
                  <View style={styles.state}>
                    <View style={[styles.stateDot, { backgroundColor: tint }]} />
                    <Text style={[styles.stateText, { color: tint }]}>{g}</Text>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={14} color={colors.primary} />
              </Pressable>
            );
          })}
        </View>
      ) : (
        <Empty icon="stats-chart-outline" title={completed.length ? 'No duties here' : `No ${area.toLowerCase()} duty statements yet`} text={completed.length ? 'Completed duty statements appear here.' : `Statements appear after your first completed ${area.toLowerCase()} trip.`} />
      )}

      {b ? (
        <Sheet visible onClose={() => setOpen('')} title="Duty statement">
          <DutyStatement
            code={b.bookingId}
            status={due ? SETTLEMENT_LABEL[due.status] ?? due.status : b.payoutFinalized ? 'Adjusted in wallet' : 'Settlement pending'}
            settled={!!((due && ['Paid', 'Wallet'].includes(due.status)) || (!due && b.payoutFinalized))}
            from={firstPart(b.pickupAddress)}
            to={firstPart(b.dropAddress)}
            pickup={dayTime(b.pickupAt)}
            completed={b.completedAt ? dayTime(b.completedAt) : ''}
            payout={rupees(payoutOf(b))}
            lines={[
              { label: 'Approved reimbursements', value: rupees(due ? Math.max(0, due.entitlement - (payoutOf(b) ?? 0)) : 0) },
              { label: 'Fare retained by driver / vendor', value: due ? rupees(due.collectedByPartner) : null },
              { label: 'Trip adjustment', value: due ? money(due.amount) : null },
              { label: 'Confirmed penalties', value: rupees(fines), note: 'Separate wallet entries' },
            ]}
          />
          <Btn kind="secondary" icon="ticket-outline" title="Open booking" full style={{ marginTop: 14 }} onPress={() => { setOpen(''); if (navigationRef.isReady()) navigationRef.navigate('Booking', { id: b.id }); }} />
        </Sheet>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  areas: { flexDirection: 'row', gap: 4, padding: 4, marginBottom: 10, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.primaryBorder, borderRadius: 13 },
  area: { flex: 1, minWidth: 0, minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 10 },
  areaOn: { backgroundColor: colors.primary },
  areaText: { flexShrink: 1, fontFamily, fontSize: 12.5, fontWeight: '700', color: colors.ink },
  areaCount: { minWidth: 20, alignItems: 'center', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 10, backgroundColor: colors.primarySoft },
  areaCountText: { fontFamily, fontSize: 10, fontWeight: '700', color: colors.primary },
  summary: { flexDirection: 'row', overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.primaryBorder, borderRadius: 14 },
  hero: { width: '40%', maxWidth: 220, justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 12, backgroundColor: colors.primary },
  heroLabel: { fontFamily, fontSize: 10.5, fontWeight: '600', color: colors.white },
  heroValue: { fontFamily, fontSize: 22, fontWeight: '700', color: colors.white, letterSpacing: -0.5, marginTop: 1 },
  heroSub: { fontFamily, fontSize: 9.5, color: '#FFE3E7', marginTop: 1 },
  lines: { flex: 1, minWidth: 0, justifyContent: 'center', paddingVertical: 4, paddingHorizontal: 12 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 5, borderBottomWidth: 1, borderStyle: 'dashed', borderBottomColor: '#E7EAF0' },
  lineLabel: { flexShrink: 1, fontFamily, fontSize: 11, color: colors.muted },
  lineValue: { fontFamily, fontSize: 12.5, fontWeight: '700', color: colors.ink },
  filters: { flexDirection: 'row', marginTop: 10, marginBottom: 10, backgroundColor: colors.card, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: 12, overflow: 'hidden' },
  filter: { flex: 1, minWidth: 0, minHeight: 42, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3, paddingTop: 4, paddingBottom: 2, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  filterOn: { backgroundColor: colors.primarySoft, borderBottomColor: colors.primary },
  filterCount: { fontFamily, fontSize: 13.5, fontWeight: '700', color: colors.ink, lineHeight: 18 },
  filterText: { fontFamily, fontSize: 10, color: colors.muted },
  filterTextOn: { fontWeight: '700', color: colors.primary },
  book: { overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingLeft: 9, paddingRight: 8, borderBottomWidth: 1, borderStyle: 'dashed', borderBottomColor: '#E1E5EC' },
  stub: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft },
  stubDay: { fontFamily, fontSize: 15, fontWeight: '700', color: colors.primary, lineHeight: 18 },
  stubMonth: { fontFamily, fontSize: 9.5, fontWeight: '700', color: colors.primary, textTransform: 'uppercase', lineHeight: 12 },
  rowRoute: { fontFamily, fontSize: 12.5, fontWeight: '700', color: colors.ink },
  code: { fontFamily, fontSize: 10.5, color: colors.muted, marginTop: 2 },
  amount: { fontFamily, fontSize: 14, fontWeight: '700', color: colors.ink },
  state: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  stateDot: { width: 5, height: 5, borderRadius: 3 },
  stateText: { fontFamily, fontSize: 9.5, fontWeight: '700' },
});
