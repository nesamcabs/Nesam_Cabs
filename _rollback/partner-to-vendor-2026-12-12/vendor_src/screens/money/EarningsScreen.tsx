// Earnings, set out as the driver app's account statement: one white sheet with the Local | Outstation tabs, today's
// trips and credit, the last seven days, the totals and the activity table. A trip row opens its duty statement.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { useVendorData } from '../../context/VendorData';
import { useInbox } from '../../context/Inbox';
import { Page } from '../../components/shell/Page';
import { Sheet } from '../../components/ui';
import { Badge, Btn } from '../../components/kit/core';
import { dayText, dayTime, firstPart, rupees } from '../../components/kit/format';
import { navigationRef } from '../../navigation/navigationRef';
import { payoutOf, SETTLEMENT_LABEL } from '../bookings/logic';
import { isEarning, monthEarnings } from '../../utils/wallet';
import { type DutyArea, dutyAreaOf } from '../../utils/dutyArea';
import { DutyStatement } from './DutyStatement';
import { colors, fontFamily } from '../../theme';
import { useLayout } from '../../theme/responsive';

type Filter = 'All' | 'Wallet posted' | 'Bank settled' | 'Processing';
const GROUP: Record<string, Filter> = { Wallet: 'Wallet posted', Paid: 'Bank settled', Due: 'Processing', Processing: 'Processing', 'On Hold': 'Processing', Failed: 'Processing' };
type Activity = 'trips' | 'payouts';
/** Rows shown before "Show all". */
const PREVIEW = 6;

const money = (v: number) => (v < 0 ? `−${rupees(Math.abs(v))}` : rupees(v));

/** "₹850", "₹4.9k", "₹1.2L": short enough to sit above a chart bar on a phone. */
function compactINR(v: number): string {
  const trim = (n: number) => n.toFixed(1).replace(/\.0$/, '');
  if (v >= 100000) return `₹${trim(v / 100000)}L`;
  if (v >= 1000) return `₹${v >= 10000 ? Math.round(v / 1000) : trim(v / 1000)}k`;
  return `₹${Math.round(v)}`;
}

export function EarningsScreen() {
  const d = useVendorData();
  const { penalties } = useInbox();
  const { wide } = useLayout();
  const [area, setArea] = useState<DutyArea>('Local');
  const [activity, setActivity] = useState<Activity>('trips');
  const [filter, setFilter] = useState<Filter>('All');
  const [all, setAll] = useState(false);
  const [help, setHelp] = useState(false);
  const [open, setOpen] = useState('');

  const allCompleted = d.bookings.filter((b) => b.status === 'Completed').sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0));
  // Everything under the Local | Outstation tabs covers only the chosen side.
  const completed = allCompleted.filter((x) => dutyAreaOf(x) === area);
  const ids = new Set(completed.map((x) => x.id));
  const codes = new Set(completed.map((x) => x.bookingId));
  const areaDues = d.dues.filter((x) => ids.has(x.id));
  const credited = d.ledger.filter((e) => codes.has(e.bookingCode));
  const earned = credited.filter(isEarning);

  // Trips count by the day they were completed; credit by the day NESAM posted it to the wallet.
  const now = new Date();
  const today = now.toDateString();
  const todayTrips = completed.filter((x) => x.completedAt?.toDateString() === today).length;
  const days = [6, 5, 4, 3, 2, 1, 0].map((back) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
    const key = day.toDateString();
    return { key, date: day, label: day.toLocaleDateString('en-IN', { weekday: 'short' }), amount: earned.filter((e) => e.createdAt?.toDateString() === key).reduce((s, e) => s + e.amount, 0) };
  });
  const todayCredit = days[6]!.amount;
  const week = days.reduce((s, x) => s + x.amount, 0);
  const max = Math.max(0, ...days.map((x) => x.amount));
  const shortDay = (day: Date) => day.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

  const stats: [string, number][][] = [
    [
      ['This month', monthEarnings(credited)],
      ['Lifetime', earned.reduce((s, e) => s + e.amount, 0)],
      ['Toll refunds', earned.filter((e) => e.type === 'toll_reimbursement').reduce((s, e) => s + e.amount, 0)],
    ],
    [
      ['Vendor payout', completed.reduce((s, x) => s + (payoutOf(x) ?? 0), 0)],
      ['Fare collected', areaDues.reduce((s, x) => s + x.collectedByPartner, 0)],
      ['Trip adjustment', areaDues.reduce((s, x) => s + x.amount, 0)],
    ],
  ];

  // No settlement record is created when your driver collected the whole fare (nothing to pay out): once finance has
  // finalised the trip, the adjustment is a wallet entry.
  const groupOf = (id: string): Filter => {
    const due = d.dues.find((x) => x.id === id);
    if (due) return GROUP[due.status] ?? 'Processing';
    return d.bookings.find((x) => x.id === id)?.payoutFinalized ? 'Wallet posted' : 'Processing';
  };
  const list = completed.filter((b) => filter === 'All' || groupOf(b.id) === filter);
  const count = (f: Filter) => completed.filter((b) => f === 'All' || groupOf(b.id) === f).length;
  const rows = activity === 'trips' ? list.length : d.payouts.length;
  const limit = all ? rows : PREVIEW;

  const b = completed.find((x) => x.id === open) ?? null;
  const due = b ? d.dues.find((x) => x.id === b.id) ?? null : null;
  const fines = b ? penalties.filter((p) => p.bookingId === b.id && p.status === 'Deducted').reduce((s, p) => s + p.amount, 0) : 0;

  return (
    <Page>
      <View style={[styles.sheet, wide && styles.sheetWide]}>
        <View style={styles.areas} accessibilityRole="tablist" accessibilityLabel="Local or Outstation">
          {(['Local', 'Outstation'] as DutyArea[]).map((id) => {
            const on = id === area;
            const n = allCompleted.filter((x) => dutyAreaOf(x) === id).length;
            return (
              <Pressable key={id} onPress={() => { setArea(id); setFilter('All'); setAll(false); }} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${id}, ${n}`}
                style={({ pressed }) => [styles.area, on && styles.areaOn, pressed && { opacity: 0.85 }]}>
                <Text style={[styles.areaText, on && { color: colors.ink }]} numberOfLines={1}>{id}</Text>
                <View style={styles.areaCount}><Text style={styles.areaCountText}>{n > 99 ? '99+' : n}</Text></View>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.today}>
          <View style={styles.todayCell}>
            <Text style={styles.caps} numberOfLines={1} adjustsFontSizeToFit>{"TODAY'S TRIPS"}</Text>
            <Text style={[styles.todayValue, { color: colors.primary }]} numberOfLines={1}>{todayTrips}</Text>
          </View>
          <View style={[styles.todayCell, styles.todayCellNext]}>
            <Text style={styles.caps} numberOfLines={1} adjustsFontSizeToFit>{"TODAY'S CREDIT"}</Text>
            <Text style={styles.todayValue} numberOfLines={1} adjustsFontSizeToFit>{money(todayCredit)}</Text>
          </View>
        </View>

        <View style={styles.week}>
          <View style={styles.weekLine}>
            <Text style={styles.weekText} numberOfLines={2}>
              Last 7 days <Text style={styles.weekValue}>{money(week)}</Text> · {shortDay(days[0]!.date)} – {shortDay(now)}
            </Text>
            <Pressable onPress={() => setHelp((v) => !v)} accessibilityRole="button" accessibilityLabel="About credited earnings" accessibilityState={{ expanded: help }} hitSlop={10} style={[styles.info, help && styles.infoOn]}>
              <Text style={[styles.infoText, help && { color: colors.white }]}>i</Text>
            </Pressable>
          </View>
          {help ? <Text style={styles.note}>Credit is what NESAM posts to your wallet once it has verified the trip fare. Fare your driver collected stays with you and is shown on each statement.</Text> : null}
        </View>

        {stats.map((line, i) => (
          <View key={line[0]![0]} style={[styles.stats, i > 0 && { borderTopWidth: 0 }]}>
            {line.map(([label, value], j) => (
              <View key={label} style={[styles.stat, j === line.length - 1 && { borderRightWidth: 0 }]}>
                <Text style={styles.statLabel} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>
                <Text style={[styles.statValue, value < 0 && { color: colors.danger }]} numberOfLines={1} adjustsFontSizeToFit>{money(value)}</Text>
              </View>
            ))}
          </View>
        ))}

        <View style={[styles.chart, wide ? { height: 148, gap: 10 } : { height: 112, gap: 4 }]} accessible accessibilityRole="image"
          accessibilityLabel={`Credited daily earnings: ${days.map((x) => `${x.label} ${money(x.amount)}`).join(', ')}`}>
          {days.map((x, i) => {
            const isToday = i === days.length - 1;
            return (
              <View key={x.key} style={styles.col}>
                <Text style={[styles.barValue, isToday && { color: colors.primary }]} numberOfLines={1}>{x.amount > 0 ? compactINR(x.amount) : ' '}</Text>
                <View style={styles.track}>
                  <View style={[styles.bar, isToday && styles.barNow, { height: `${max > 0 ? Math.max(3, (x.amount / max) * 100) : 3}%` }]} />
                </View>
                <Text style={[styles.day, isToday && styles.dayNow]} numberOfLines={1}>{isToday ? 'Today' : x.label}</Text>
              </View>
            );
          })}
          {max === 0 ? (
            <View style={styles.chartEmpty} pointerEvents="none">
              <Text style={styles.chartEmptyText}>No credited earnings in the last 7 days</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.activityHead}>
          <Text style={styles.activityTitle} accessibilityRole="header">Activity</Text>
          <Text style={styles.range} numberOfLines={1}>{activity === 'trips' ? `${completed.length} ${completed.length === 1 ? 'duty' : 'duties'} done` : 'Reviewed by NESAM finance'}</Text>
        </View>
        <View style={styles.chips} accessibilityRole="tablist" accessibilityLabel="Activity type">
          {([['trips', `Trips ${completed.length}`], ['payouts', `Payouts ${d.payouts.length}`]] as [Activity, string][]).map(([id, label]) => {
            const on = id === activity;
            return (
              <Pressable key={id} onPress={() => { setActivity(id); setAll(false); }} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[styles.chip, on && styles.chipOn]}>
                <Text style={[styles.chipText, on && { color: colors.primary }]} numberOfLines={1}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
        {activity === 'trips' && completed.length ? (
          <View style={styles.filters} accessibilityRole="tablist" accessibilityLabel="Settlement status">
            {(['All', 'Wallet posted', 'Bank settled', 'Processing'] as Filter[]).map((id) => {
              const on = id === filter;
              return (
                <Pressable key={id} onPress={() => { setFilter(id); setAll(false); }} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${id}, ${count(id)}`} style={styles.filter}>
                  <Text style={[styles.filterText, on && styles.filterTextOn]} numberOfLines={1}>{id} {count(id)}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {rows ? (
          <View style={styles.columnsRow}>
            <Text style={styles.columnName}>{activity === 'trips' ? 'TRIP' : 'REQUEST'}</Text>
            <Text style={styles.columnName}>{activity === 'trips' ? 'PAYOUT' : 'STATUS'}</Text>
          </View>
        ) : (
          <Text style={styles.empty}>
            {activity === 'payouts' ? 'No payout requests yet.' : completed.length ? 'No duties here.' : `Statements appear after your first completed ${area.toLowerCase()} trip.`}
          </Text>
        )}

        {activity === 'trips'
          ? list.slice(0, limit).map((x) => {
              const g = groupOf(x.id);
              const when = x.completedAt ?? x.pickupAt;
              return (
                <Pressable key={x.id} onPress={() => setOpen(x.id)} accessibilityRole="button" accessibilityLabel={`Statement ${x.bookingId}`}
                  style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.row, (pressed || hovered) && { backgroundColor: colors.primarySoft }]}>
                  <View style={styles.rowWords}>
                    <Text style={styles.rowTitle} numberOfLines={2}>{firstPart(x.pickupAddress)} → {firstPart(x.dropAddress)}</Text>
                    <Text style={styles.rowCaption} numberOfLines={1}>{x.bookingId}{when ? ` · ${dayText(when)}` : ''}</Text>
                  </View>
                  <View style={styles.rowEnd}>
                    <Text style={styles.rowValue} numberOfLines={1}>{rupees(payoutOf(x))}</Text>
                    <Text style={[styles.rowCaption, { color: g === 'Processing' ? colors.warning : colors.success }]} numberOfLines={1}>{g}</Text>
                  </View>
                </Pressable>
              );
            })
          : d.payouts.slice(0, limit).map((p) => (
              <View key={p.id} style={styles.row}>
                <View style={styles.rowWords}>
                  <Text style={styles.rowTitle} numberOfLines={1}>{p.method} · {rupees(p.amount)}</Text>
                  <Text style={styles.rowCaption} numberOfLines={3}>
                    {[p.createdMs ? dayTime(new Date(p.createdMs)) : p.requestedAt, p.tdsAmount ? `TDS ${rupees(p.tdsAmount)} · Sent ${rupees(p.amount - p.tdsAmount)}` : '', p.utr ? `UTR ${p.utr}` : ''].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Badge label={p.status} tone={p.status === 'Paid' ? 'green' : p.status === 'Pending' ? 'amber' : p.status === 'Rejected' ? 'red' : 'neutral'} />
              </View>
            ))}
        {rows > PREVIEW ? <Btn kind="secondary" small title={all ? 'Show less' : `Show all ${rows}`} onPress={() => setAll((v) => !v)} style={styles.more} /> : null}

        <View style={styles.walletLink}>
          <Btn kind="secondary" icon="wallet-outline" title="Open wallet" full onPress={() => { if (navigationRef.isReady()) navigationRef.navigate('Wallet'); }} />
        </View>
      </View>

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

const RULE = '#E8EBF0';

const styles = StyleSheet.create({
  // The statement sheet: full-width sections split by thin rules.
  sheet: { overflow: 'hidden', backgroundColor: colors.white, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: 16, marginBottom: 12, minWidth: 0 },
  sheetWide: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  areas: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: RULE },
  area: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  areaOn: { borderBottomColor: colors.primary },
  areaText: { flexShrink: 1, fontFamily, fontSize: 12.5, fontWeight: '700', color: colors.muted },
  areaCount: { minWidth: 20, alignItems: 'center', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 10, backgroundColor: colors.primarySoft },
  areaCountText: { fontFamily, fontSize: 10, lineHeight: 14, fontWeight: '700', color: colors.primary },
  today: { flexDirection: 'row' },
  todayCell: { flex: 1, minWidth: 0, alignItems: 'center', paddingHorizontal: 8, paddingTop: 13, paddingBottom: 11 },
  todayCellNext: { borderLeftWidth: 1, borderLeftColor: RULE },
  caps: { flexShrink: 1, fontFamily, fontSize: 10, lineHeight: 14, fontWeight: '700', letterSpacing: 0.9, color: colors.muted },
  todayValue: { fontFamily, fontSize: 28, lineHeight: 36, fontWeight: '700', letterSpacing: -0.9, color: colors.ink, textAlign: 'center', marginTop: 4 },
  week: { paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#FAFBFC', borderTopWidth: 1, borderTopColor: RULE },
  weekLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  weekText: { flexShrink: 1, fontFamily, fontSize: 11, lineHeight: 16, color: colors.muted, textAlign: 'center' },
  weekValue: { fontWeight: '700', color: colors.ink },
  info: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.4, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  infoOn: { backgroundColor: colors.primary },
  infoText: { fontFamily, fontSize: 9.5, lineHeight: 12, fontWeight: '700', color: colors.primary },
  note: { fontFamily, fontSize: 11, lineHeight: 17, color: colors.muted, marginTop: 8, textAlign: 'center' },
  stats: { flexDirection: 'row', borderTopWidth: 1, borderBottomWidth: 1, borderColor: RULE },
  stat: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 9, paddingHorizontal: 3, borderRightWidth: 1, borderRightColor: RULE },
  statLabel: { fontFamily, fontSize: 10, lineHeight: 14, color: colors.muted },
  statValue: { fontFamily, fontSize: 12.5, lineHeight: 18, fontWeight: '700', color: colors.ink },
  // chart
  chart: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 14, marginVertical: 12 },
  col: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'flex-end', gap: 5, minWidth: 0 },
  barValue: { fontFamily, fontSize: 9.5, fontWeight: '600', color: colors.muted, height: 14 },
  track: { flex: 1, width: '100%', justifyContent: 'flex-end', alignItems: 'center' },
  bar: { width: '100%', maxWidth: 20, minHeight: 3, backgroundColor: colors.primaryBorder, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  barNow: { backgroundColor: colors.primary },
  day: { fontFamily, fontSize: 10, color: colors.muted },
  dayNow: { color: colors.primary, fontWeight: '700' },
  chartEmpty: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 24, alignItems: 'center', justifyContent: 'center' },
  chartEmptyText: { fontFamily, fontSize: 11.5, color: colors.muted, backgroundColor: colors.white, paddingHorizontal: 10, paddingVertical: 4, textAlign: 'center' },
  // activity table
  activityHead: { alignItems: 'center', paddingHorizontal: 14, paddingTop: 12, paddingBottom: 9, borderTopWidth: 1, borderTopColor: RULE },
  activityTitle: { fontFamily, fontSize: 13.5, lineHeight: 19, fontWeight: '700', color: colors.ink },
  range: { flexShrink: 1, fontFamily, fontSize: 10.5, lineHeight: 14, color: colors.muted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, paddingHorizontal: 14, paddingBottom: 10 },
  chip: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: '#E4E7EC' },
  chipOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  chipText: { fontFamily, fontSize: 11, lineHeight: 15, fontWeight: '700', color: colors.muted },
  filters: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 12, rowGap: 4, paddingHorizontal: 10, paddingBottom: 9 },
  filter: { paddingVertical: 2 },
  filterText: { fontFamily, fontSize: 10.5, lineHeight: 15, color: colors.muted },
  filterTextOn: { fontWeight: '700', color: colors.primary, textDecorationLine: 'underline' },
  columnsRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 5, backgroundColor: '#FAFBFC', borderTopWidth: 1, borderBottomWidth: 1, borderColor: RULE },
  columnName: { fontFamily, fontSize: 9.5, lineHeight: 13, fontWeight: '700', letterSpacing: 0.8, color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingHorizontal: 14, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: RULE },
  rowWords: { flex: 1, minWidth: 0 },
  rowTitle: { fontFamily, fontSize: 12, lineHeight: 17, fontWeight: '600', color: colors.ink },
  rowCaption: { fontFamily, fontSize: 10, lineHeight: 15, color: colors.muted },
  rowEnd: { alignItems: 'flex-end', maxWidth: '42%' },
  rowValue: { fontFamily, fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: colors.ink },
  empty: { fontFamily, fontSize: 12, lineHeight: 19, color: colors.muted, paddingVertical: 18, paddingHorizontal: 14, textAlign: 'center', borderTopWidth: 1, borderTopColor: RULE },
  more: { marginTop: 10, marginHorizontal: 14 },
  walletLink: { padding: 12 },
});
