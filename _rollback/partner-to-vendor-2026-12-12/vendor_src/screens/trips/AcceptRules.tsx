// The rules a vendor agrees to by accepting a duty: what costs money, then what the driver has to do. Every line comes from
// the office's settings or the server's own rules, so a rule that is switched off is not shown as a charge.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { dayText, rupees, timeText } from '../../components/kit/format';
import { opsFor, serviceKindOf, type OperationsConfig } from '../../services/partnerOps';
import type { MarketTrip } from '../../types/operations';
import { colors, fontFamily } from '../../theme';

type IconName = React.ComponentProps<typeof Ionicons>['name'];
export interface PenaltyLine { title: string; when: string; amount: string; note?: string; free?: boolean }

const hr = (h: number) => `${h} ${h === 1 ? 'hour' : 'hours'}`;

/** "09:10 PM", with the date when it is not the pickup's own day. */
const clock = (at: Date, pickup: Date) => (dayText(at) === dayText(pickup) ? timeText(at) : `${timeText(at)}, ${dayText(at)}`);

/** When the driver has to be at the pickup: the reporting minutes ahead of it, or that long from now for a late accept. */
export const reportingBy = (pickup: Date, minutes: number, now: number) => new Date(Math.max(pickup.getTime() - minutes * 60000, now + minutes * 60000));

export function penaltyLines(all: OperationsConfig, trip: MarketTrip, pickup: Date | null, assignBy: Date, now: number): PenaltyLine[] {
  const ops = opsFor(all, serviceKindOf(trip.tripType, trip.service));
  const lines: PenaltyLine[] = [];
  const missed = ops.missedAssignmentPenalty;
  lines.push({
    title: 'Driver & vehicle not assigned',
    when: `Not assigned by ${timeText(assignBy)}, ${dayText(assignBy)}`,
    amount: missed > 0 ? rupees(missed) : 'No charge',
    note: missed > 0 ? (ops.missedPenaltyAutomatic ? undefined : 'After office review') : undefined,
    free: !(missed > 0),
  });
  if (ops.noShowPenalty > 0) {
    // A "Ride now" taken after its booked time gets the full wait from the moment it is taken.
    const from = pickup ? (trip.rideNow ? Math.max(pickup.getTime(), now) : pickup.getTime()) : 0;
    const at = pickup ? ` (${clock(new Date(from + ops.noShowWaitMinutes * 60000), pickup)})` : '';
    lines.push({ title: 'Driver no-show', when: `“Reached pickup” not marked ${ops.noShowWaitMinutes} min after pickup${at}`, amount: rupees(ops.noShowPenalty) });
  }
  // A service with its reporting time switched off reports at the pickup time and has no Late Arrival.
  const minutes = ops.reportingOff?.includes(serviceKindOf(trip.tripType, trip.service)) ? 0 : ops.reportingMinutes;
  const late = ops.reportingOff?.includes(serviceKindOf(trip.tripType, trip.service)) ? null : ops.lateArrival;
  if (late && (late.tripTypes.includes('all') || late.tripTypes.includes(serviceKindOf(trip.tripType, trip.service)))) {
    lines.push({
      title: 'Late arrival at pickup',
      when: pickup ? `Driver reaches after ${clock(reportingBy(pickup, minutes, now), pickup)}` : 'Driver reaches after the reporting time',
      amount: rupees(late.amount),
    });
  }
  return lines;
}

export interface CancelTier { when: string; amount: string; now: boolean }

/** The cancellation charges, in the order they apply from now, with the one in force at this moment marked. */
export function cancelTiers(ops: OperationsConfig, pickup: Date | null, now: number): CancelTier[] {
  if (!ops.cancellationCharges) return [];
  const c = ops.cancellation;
  if (!(c.lastMinuteCharge > 0 || c.afterGraceCharge > 0)) return [];
  const money = (n: number) => (n > 0 ? rupees(n) : 'Free');
  const lastMinute = !!pickup && now >= pickup.getTime() - c.lastMinuteHours * 3600000;
  const last = { when: `Within ${hr(c.lastMinuteHours)} of pickup`, amount: money(c.lastMinuteCharge), now: lastMinute };
  // Pickup already that close: the last-minute charge outranks the free window, so it is the only one left to show.
  if (lastMinute) return [last];
  return [
    { when: `Within ${hr(c.graceHours)} of accepting`, amount: 'Free', now: c.graceHours > 0 },
    { when: 'After that', amount: money(c.afterGraceCharge), now: !(c.graceHours > 0) },
    last,
  ];
}

export function dutyRules(all: OperationsConfig, trip: MarketTrip, pickup: Date | null, tags: { included: string; extras: string }, now: number): { icon: IconName; text: string }[] {
  const ops = opsFor(all, serviceKindOf(trip.tripType, trip.service));
  const car = trip.vehicleCategory ? `${trip.vehicleCategory} ` : '';
  const rules: { icon: IconName; text: string }[] = [
    { icon: 'car-outline', text: `Send only an approved driver and an approved ${car}vehicle with valid documents.` },
  ];
  const reportMinutes = ops.reportingOff?.includes(serviceKindOf(trip.tripType, trip.service)) ? 0 : ops.reportingMinutes;
  if (pickup) rules.push({ icon: 'time-outline', text: `Driver must reach the pickup by ${clock(reportingBy(pickup, reportMinutes, now), pickup)} (reporting time).` });
  rules.push({ icon: 'camera-outline', text: 'Before starting, the driver takes the vehicle photos and verifies the customer’s boarding OTP.' });
  if (ops.customerWaitMinutes > 0) rules.push({ icon: 'person-outline', text: `If the customer does not board within ${ops.customerWaitMinutes} min after the driver reaches (counted from pickup time at the earliest), it is a customer no-show. No penalty for you.` });
  if (tags.included) rules.push({ icon: 'wallet-outline', text: `${tags.included.replace(/ Included$/, '')}: included in the payout.` });
  if (tags.extras) rules.push({ icon: 'receipt-outline', text: `${tags.extras}: the driver collects them from the customer and gives a receipt.` });
  rules.push({ icon: 'ban-outline', text: 'No extra money, different vehicle category or off-app trip with the customer.' });
  return rules;
}

function Head({ icon, title, tone }: { icon: IconName; title: string; tone: 'red' | 'grey' }) {
  const red = tone === 'red';
  const ink = red ? '#B4232F' : '#4B5565';
  return (
    <View style={[s.head, red ? s.headRed : s.headGrey]}>
      <Ionicons name={icon} size={14} color={ink} />
      <Text style={[s.headText, { color: ink }]} accessibilityRole="header">{title}</Text>
    </View>
  );
}

export function AcceptRules({ ops, trip, pickup, assignBy, tags, now }: { ops: OperationsConfig; trip: MarketTrip; pickup: Date | null; assignBy: Date; tags: { included: string; extras: string }; now: number }) {
  const penalties = penaltyLines(ops, trip, pickup, assignBy, now);
  const tiers = cancelTiers(ops, pickup, now);
  return (
    <>
      <View style={[s.card, s.cardRed]}>
        <Head icon="warning-outline" title="PENALTIES" tone="red" />
        {penalties.map((p, i) => (
          <View key={p.title} style={[s.row, i > 0 && s.line]}>
            <View style={s.main}>
              <Text style={s.title}>{p.title}</Text>
              <Text style={s.when}>{p.when}</Text>
            </View>
            <View style={s.cost}>
              <Text style={[s.amount, p.free && s.amountFree]}>{p.amount}</Text>
              {p.note ? <Text style={s.note}>{p.note}</Text> : null}
            </View>
          </View>
        ))}
        {tiers.length ? (
          <View style={[s.cancel, s.line]}>
            <Text style={s.title}>If you cancel this duty</Text>
            {tiers.map((t) => (
              <View key={t.when} style={[s.tier, t.now && s.tierNow]}>
                <View style={s.tierLeft}>
                  <Text style={[s.tierWhen, t.now && s.tierStrong]}>{t.when}</Text>
                  {t.now ? <View style={s.nowPill}><Text style={s.nowPillText}>Applies now</Text></View> : null}
                </View>
                <Text style={[s.tierAmount, t.amount === 'Free' && s.tierFree]}>{t.amount}</Text>
              </View>
            ))}
            <Text style={s.when}>Request it from the duty before the trip starts. The office decides.</Text>
          </View>
        ) : null}
        <View style={s.foot}>
          <Text style={s.footText}>Penalties, including your driver’s, are charged to your business. Read each notice before accepting another duty; you can dispute it.</Text>
        </View>
      </View>

      <View style={s.card}>
        <Head icon="shield-checkmark-outline" title="DUTY RULES" tone="grey" />
        {dutyRules(ops, trip, pickup, tags, now).map((r, i) => (
          <View key={r.text} style={[s.rule, i > 0 && s.line]}>
            <View style={s.ruleIcon}><Ionicons name={r.icon} size={13} color="#5B6472" /></View>
            <Text style={s.ruleText}>{r.text}</Text>
          </View>
        ))}
      </View>
    </>
  );
}

const s = StyleSheet.create({
  card: { marginBottom: 8, borderRadius: 14, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.white, overflow: 'hidden' },
  cardRed: { borderColor: '#FAD0D7' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7 },
  headRed: { backgroundColor: '#FFF1F3' },
  headGrey: { backgroundColor: '#F4F6F8' },
  headText: { fontFamily, fontSize: 10.5, fontWeight: '700', letterSpacing: 1 },
  line: { borderTopWidth: 1, borderTopColor: '#EEF1F5' },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  main: { flex: 1, minWidth: 0 },
  title: { fontFamily, fontSize: 12.5, fontWeight: '700', color: '#0F172A', lineHeight: 18 },
  when: { fontFamily, marginTop: 1, fontSize: 11, lineHeight: 16, color: '#5B6472' },
  cost: { alignItems: 'flex-end', flexShrink: 0 },
  amount: { fontFamily, fontSize: 14, fontWeight: '700', color: '#B4232F', lineHeight: 18 },
  amountFree: { fontSize: 11.5, color: '#5B6472' },
  note: { fontFamily, marginTop: 1, fontSize: 9.5, fontWeight: '600', color: '#7A8494' },
  cancel: { paddingHorizontal: 12, paddingVertical: 8, gap: 2 },
  tier: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 3 },
  tierNow: {},
  tierLeft: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 7, rowGap: 2 },
  tierWhen: { fontFamily, fontSize: 11.5, lineHeight: 17, color: '#4B5565' },
  tierStrong: { fontWeight: '700', color: '#0F172A' },
  nowPill: { paddingHorizontal: 7, paddingVertical: 1, borderRadius: 999, backgroundColor: '#FFF1F3', borderWidth: 1, borderColor: '#FAD0D7' },
  nowPillText: { fontFamily, fontSize: 9.5, fontWeight: '700', color: '#B4232F' },
  tierAmount: { fontFamily, fontSize: 14, fontWeight: '700', color: '#B4232F', lineHeight: 18, flexShrink: 0 },
  tierFree: { color: '#15803D' },
  foot: { paddingHorizontal: 12, paddingVertical: 7, borderTopWidth: 1, borderTopColor: '#FAD0D7', backgroundColor: '#FFFAFB' },
  footText: { fontFamily, fontSize: 10.5, lineHeight: 15.5, color: '#5B6472' },
  rule: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, paddingHorizontal: 12, paddingVertical: 7 },
  ruleIcon: { width: 22, height: 22, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F4F6F8' },
  ruleText: { fontFamily, flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 17, color: '#333B49' },
});
