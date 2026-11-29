// The cards of the My Trips page. A booking reads top to bottom: status and reference, pickup time, route, trip facts, the
// assigned driver, what is due, then the payout beside the one action. Colour is kept for the status and for what needs action.
import React from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { Avatar, Btn } from '../../components/kit/core';
import { NesamStrip } from '../../components/kit/NesamStrip';
import { colors } from '../../theme';
import { useWindowWidth } from '../../theme/responsive';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
export type StatusTone = 'amber' | 'red' | 'blue' | 'green' | 'neutral';

const TONE: Record<StatusTone, { bg: string; fg: string }> = {
  amber: { bg: colors.warningSoft, fg: colors.warning },
  red: { bg: colors.primarySoft, fg: colors.primaryDark },
  blue: { bg: colors.infoSoft, fg: colors.info },
  green: { bg: colors.successSoft, fg: colors.success },
  neutral: { bg: '#EEF0F4', fg: colors.muted },
};

export interface Status { tone: StatusTone; title: string }

/** The top line of every card: where the booking stands, and its reference. */
function Head({ status, code }: { status: Status; code: string }) {
  const tone = TONE[status.tone];
  return (
    <View style={s.head}>
      <View style={[s.pill, { backgroundColor: tone.bg, borderColor: `${tone.fg}40` }]}>
        <View style={[s.pillDot, { backgroundColor: tone.fg }]} />
        <Text style={[s.pillText, { color: tone.fg }]} numberOfLines={1}>{status.title}</Text>
      </View>
      <Text style={s.code} numberOfLines={1}>{code}</Text>
    </View>
  );
}

export interface BookingTicketProps {
  status: Status;
  code: string;
  /** "05:55 PM" and "Today · 28/11/2026". */
  time: string;
  date: string;
  from: string;
  to: string;
  /** "TN-KL" (pickup state, drop state); '' when the addresses do not say. */
  region?: string;
  via?: string;
  /** The trip facts, left to right; one with no value is left out. */
  facts: { label: string; value: string }[];
  /** The assigned driver and the trip's progress. */
  children?: React.ReactNode;
  /** What is due before this booking can run (the assignment deadline), shown just above the action. */
  due?: { tone: StatusTone; text: string; note?: string };
  payoutLabel: string;
  payout: string;
  /** `primary` when the vendor has something to do; otherwise the button is outlined. */
  action: { label: string; onPress: () => void; icon?: IconName; primary?: boolean };
  onPress: () => void;
  accessibilityLabel: string;
}

export function BookingTicket(p: BookingTicketProps) {
  const facts = p.facts.filter((f) => !!f.value);
  // Very small phones: the facts go two to a row and the button goes under the payout, so nothing is cut off.
  const xs = useWindowWidth() < 360;
  return (
    // With a button of its own inside, the card is not itself a "button" (on the web that would be a <button> in a <button>).
    <Pressable onPress={p.onPress} accessibilityLabel={p.accessibilityLabel}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [s.card, hovered && s.hover]}>
      <NesamStrip />
      <Head status={p.status} code={p.code} />

      <View style={s.body}>
        <View style={s.when}>
          <View style={s.whenTile}><Ionicons name="calendar-outline" size={16} color="#2F5BD3" /></View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.time} numberOfLines={1}>{p.time}</Text>
            <Text style={s.date} numberOfLines={1}>{p.date}</Text>
          </View>
          {p.region ? <View style={s.region}><Text style={s.regionText}>{p.region}</Text></View> : null}
        </View>

        <View style={s.route}>
          <View style={s.stop}>
            <View style={s.rail}><View style={s.dotFrom} /><View style={s.line} /></View>
            <View style={s.placeWrap}>
              <Text style={s.stopLabel}>Pickup</Text>
              <Text style={s.place} numberOfLines={2}>{p.from}</Text>
              {p.via ? <Text style={s.via} numberOfLines={2}>{p.via}</Text> : null}
            </View>
          </View>
          <View style={s.stop}>
            <View style={s.rail}><View style={s.dotTo} /></View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.stopLabel}>Drop</Text>
              <Text style={s.place} numberOfLines={2}>{p.to}</Text>
            </View>
          </View>
        </View>

        <View style={[s.facts, xs && x.facts]}>
          {facts.map((f, i) => (
            <View key={f.label} style={[s.fact, i > 0 && s.factSplit, i > 0 && i < facts.length - 1 && s.factKeep, xs && x.fact]}>
              <Text style={s.factLabel} numberOfLines={1}>{f.label}</Text>
              <Text style={s.factValue} numberOfLines={2}>{f.value}</Text>
            </View>
          ))}
        </View>

        {p.children}

        <View style={s.bottom}>
          {p.due ? (
            <View style={[s.due, { backgroundColor: TONE[p.due.tone].bg }]}>
              <Ionicons name={p.due.tone === 'red' ? 'alert-circle-outline' : 'time-outline'} size={15} color={TONE[p.due.tone].fg} />
              <Text style={[s.dueText, { color: TONE[p.due.tone].fg }]}>{p.due.text}</Text>
              {p.due.note ? <Text style={[s.dueNote, { color: TONE[p.due.tone].fg }]} numberOfLines={1}>{p.due.note}</Text> : null}
            </View>
          ) : null}
          {/* The tear line, as on a duty card. */}
          <View style={s.tear}>{Array.from({ length: 60 }, (_, i) => <View key={i} style={s.dash} />)}</View>
          <View style={[s.foot, xs && x.foot]}>
            <View style={[s.payBox, !xs && { flex: 1, minWidth: 0 }]}>
              <View style={s.payHead}><Text style={s.payLabel} numberOfLines={2}>{p.payoutLabel}</Text></View>
              <View style={s.payAmount}><Text style={s.pay} numberOfLines={1} adjustsFontSizeToFit>{p.payout}</Text></View>
            </View>
            <Btn kind={p.action.primary ? 'primary' : 'secondary'} title={p.action.label} icon={p.action.icon} iconRight="chevron-forward" onPress={p.action.onPress} full={xs} style={{ flexShrink: 0 }} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}

/** The assigned driver and vehicle, a call button while the duty is live, and one line on how the trip is going. */
export function TeamBlock({ driver, vehicle, phone, progress, live }: { driver: string; vehicle: string; /** Given only while the driver may need to be reached. */ phone?: string; progress?: string; live?: boolean }) {
  return (
    <View style={s.team}>
      <View style={s.teamRow}>
        <Avatar name={driver || '?'} size={38} tone="blue" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.teamName} numberOfLines={1}>{driver || 'Driver pending'}</Text>
          <Text style={s.teamSub} numberOfLines={1}>{vehicle || 'Vehicle pending'}</Text>
        </View>
        {phone ? (
          <Pressable onPress={() => void Linking.openURL(`tel:${phone}`)} accessibilityRole="button" accessibilityLabel={`Call ${driver || 'driver'}`} hitSlop={6}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [s.call, (pressed || hovered) && { backgroundColor: colors.bg }]}>
            <Ionicons name="call-outline" size={17} color={colors.ink} />
          </Pressable>
        ) : null}
      </View>
      {progress ? <Progress text={progress} live={live} /> : null}
    </View>
  );
}

/** One line on how a trip is going, or what it ran. */
export function Progress({ text, live }: { text: string; live?: boolean }) {
  return (
    <View style={s.progress}>
      <View style={[s.progressDot, live && { backgroundColor: colors.primary }]} />
      <Text style={[s.progressText, live && { color: colors.primaryDark }]}>{text}</Text>
    </View>
  );
}

/** A duty the office released from this vendor on an approved cancellation request: it is no longer one of the bookings. */
export function ReleasedCard({ code, when, route, rows, remarks }: { code: string; when: string; route: string; rows: [string, string][]; remarks?: string }) {
  return (
    <View style={s.card}>
      <NesamStrip />
      <Head status={{ tone: 'neutral', title: 'Cancelled by NESAM' }} code={code} />
      <View style={s.body}>
        <View>
          <Text style={s.place}>{route}</Text>
          <Text style={s.date}>{when}</Text>
        </View>
        <View style={s.rows}>
          {rows.map(([k, v], i) => (
            <View key={k} style={[s.row, i > 0 && s.rowSplit]}>
              <Text style={s.rowKey}>{k}</Text>
              <Text style={s.rowValue}>{v}</Text>
            </View>
          ))}
        </View>
        {remarks ? (
          <View style={s.remarks}>
            <Text style={s.factLabel}>Office remarks</Text>
            <Text style={s.remarksText}>{remarks}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const shadow = Platform.select({ web: { boxShadow: '0 2px 10px rgba(22,32,51,0.05)' } as object, default: { shadowColor: '#162033', shadowOpacity: 0.05, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 } });
const PANEL = '#F8F9FB';

const s = StyleSheet.create({
  card: { flexGrow: 1, backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: '#E4E7EC', overflow: 'hidden', ...shadow },
  hover: { borderColor: '#C9D7FA' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 10, rowGap: 6, paddingHorizontal: 12, paddingVertical: 10 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, borderWidth: 1, flexShrink: 0 },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 11, fontWeight: '700', flexShrink: 1 },
  code: { overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderColor: '#DDE2E8', backgroundColor: '#F8FAFC', fontSize: 11, fontWeight: '700', color: '#475569', letterSpacing: 0.2, flexShrink: 0 },
  body: { flexGrow: 1, paddingHorizontal: 12, paddingBottom: 12, gap: 10 },
  when: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  whenTile: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E8EFFF' },
  route: { paddingTop: 8, paddingHorizontal: 11, borderRadius: 11, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: '#FBFCFD' },
  time: { fontSize: 19, fontWeight: '700', color: colors.ink, letterSpacing: -0.5, lineHeight: 25 },
  date: { fontSize: 12, fontWeight: '500', color: colors.muted, lineHeight: 18 },
  region: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderColor: '#DDE2E8', backgroundColor: '#F8FAFC', flexShrink: 0 },
  regionText: { fontSize: 11, fontWeight: '700', color: colors.ink, letterSpacing: 0.6 },
  stop: { flexDirection: 'row', gap: 12 },
  rail: { width: 12, alignItems: 'center' },
  dotFrom: { width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: '#D3F5E0', backgroundColor: '#16A34A', marginTop: 3 },
  dotTo: { width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: '#FDDDE2', backgroundColor: colors.primary, marginTop: 3 },
  line: { flex: 1, width: 2, borderRadius: 1, backgroundColor: '#F2B8C1', marginTop: 3, marginBottom: -1 },
  placeWrap: { flex: 1, minWidth: 0, paddingBottom: 10 },
  stopLabel: { fontSize: 10.5, fontWeight: '500', color: colors.faint, lineHeight: 15 },
  place: { fontSize: 16, fontWeight: '700', color: colors.ink, letterSpacing: -0.3, lineHeight: 22 },
  via: { fontSize: 11.5, color: colors.muted, marginTop: 2, lineHeight: 17 },
  facts: { flexDirection: 'row', alignItems: 'stretch', paddingVertical: 8, borderRadius: 11, backgroundColor: PANEL, borderWidth: 1, borderColor: '#E9ECF1' },
  fact: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0, paddingHorizontal: 3, alignItems: 'center' },
  // The short middle facts (distance, duration) keep their width; the service and car names are the ones that wrap.
  factKeep: { flexShrink: 0 },
  factSplit: { borderLeftWidth: 1, borderLeftColor: colors.border },
  factLabel: { fontSize: 10, fontWeight: '500', color: colors.faint },
  factValue: { marginTop: 2, fontSize: 12, fontWeight: '700', color: colors.ink, textAlign: 'center', lineHeight: 17 },
  // The deadline and payout stay at the foot, so cards that share a row line up.
  bottom: { marginTop: 'auto', gap: 10 },
  tear: { flexDirection: 'row', gap: 5, height: 2, overflow: 'hidden' },
  dash: { width: 7, height: 2, borderRadius: 1, backgroundColor: '#D9DEE5', flexShrink: 0 },
  due: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 9, paddingHorizontal: 11, paddingVertical: 8 },
  dueText: { flex: 1, minWidth: 0, fontSize: 12, fontWeight: '600', lineHeight: 17 },
  dueNote: { fontSize: 11.5, fontWeight: '700', flexShrink: 0 },
  foot: { flexDirection: 'row', alignItems: 'stretch', gap: 9 },
  payBox: { flexDirection: 'row', alignItems: 'stretch', minHeight: 46, overflow: 'hidden', borderRadius: 11, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.white },
  payHead: { flexShrink: 1, justifyContent: 'center', paddingHorizontal: 9, paddingVertical: 4 },
  payAmount: { flexGrow: 1, minWidth: 88, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, backgroundColor: colors.primary },
  payLabel: { fontSize: 10.5, fontWeight: '700', color: colors.ink },
  pay: { fontSize: 16, fontWeight: '700', color: colors.white, letterSpacing: -0.4 },
  team: { borderRadius: 10, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  teamRow: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 11, paddingVertical: 10 },
  teamName: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
  teamSub: { fontSize: 11.5, fontWeight: '500', color: colors.muted, marginTop: 1 },
  call: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, borderColor: colors.field, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  progress: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: PANEL },
  progressDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.faint },
  progressText: { flex: 1, minWidth: 0, fontSize: 11.5, fontWeight: '600', color: colors.muted, lineHeight: 17 },
  rows: { borderRadius: 10, borderWidth: 1, borderColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 14, paddingHorizontal: 12, paddingVertical: 10 },
  rowSplit: { borderTopWidth: 1, borderTopColor: colors.divider },
  rowKey: { fontSize: 12, color: colors.muted, lineHeight: 18 },
  rowValue: { fontSize: 12.5, fontWeight: '600', color: colors.ink, textAlign: 'right', flexShrink: 1, lineHeight: 18 },
  remarks: { borderRadius: 10, backgroundColor: PANEL, paddingHorizontal: 12, paddingVertical: 10 },
  remarksText: { fontSize: 12, color: colors.text, lineHeight: 18, marginTop: 2 },
});

const x = StyleSheet.create({
  facts: { flexWrap: 'wrap', rowGap: 10 },
  fact: { flexGrow: 0, flexBasis: '50%', borderLeftWidth: 0 },
  foot: { flexDirection: 'column', alignItems: 'stretch', gap: 10 },
});
