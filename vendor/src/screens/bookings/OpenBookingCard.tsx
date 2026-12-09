// A duty still to be done, complete on its one My Trips card — no second "booking details" page: times, places, the trip,
// Assign / Reassign. The rest (trip facts, the customer — the number is never shown to a vendor, only ********** — the team,
// the deadline, duty terms, call office and a cancellation request) opens under "View details".
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../../components/kit/Text';
import { Btn } from '../../components/kit/core';
import { SUPPORT } from '../../config/constants';
import { useInbox } from '../../context/Inbox';
import { colors } from '../../theme';
import { CancellationSheet } from './CancellationSheet';
import { DutyTermsSheet } from './DutyTermsSheet';
import { canChange } from './logic';
import type { Status } from './BookingTicket';
import type { VendorBooking } from '../../types/operations';

/** What a vendor sees in place of the customer's number: always this, never any digit of it. */
export const HIDDEN_NUMBER = '**********';

const TONE: Record<Status['tone'], string> = { amber: colors.warning, red: colors.primaryDark, blue: colors.info, green: colors.success, neutral: colors.muted };

export function OpenBookingCard({
  b,
  status,
  time,
  date,
  stops,
  meta,
  team,
  payout,
  deadline,
  cancelPending,
}: {
  b: VendorBooking;
  status: Status;
  time: string;
  date: string;
  /** Pickup, any tour cities, then the drop. */
  stops: string[];
  meta: string;
  team?: string;
  payout: string;
  /** "Assign by …", with the missed-deadline penalty, while it is still to be assigned. */
  deadline?: string;
  cancelPending: boolean;
}) {
  const navigation = useNavigation();
  const { penalties } = useInbox();
  const [sheet, setSheet] = useState<'' | 'cancel' | 'terms'>('');
  const [open, setOpen] = useState(false);
  const toAssign = !b.driverId;
  const changeable = canChange(b);
  const fine = penalties.find((p) => p.bookingId === b.id);
  // "Assign by …" with, after " · Missing it: ", the penalty — shown as two lines.
  const [deadlineTitle, deadlineNote] = (deadline ?? '').split(' · Missing it: ').map((x, i) => (i ? `Missing it: ${x}` : x));
  const missed = deadlineTitle === 'Assignment deadline missed';

  return (
    <View style={[s.card, { borderLeftColor: TONE[status.tone] }]}>
      <View style={s.top}>
        <Text style={[s.time, { flex: 1 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}><Text style={s.date}>{date}  ·  </Text>{time}</Text>
        <Text style={s.code}>{b.bookingId}</Text>
      </View>
      <View style={s.statusRow}>
        <Text style={[s.status, { color: TONE[status.tone] }]}>{status.title}</Text>
        <Text style={s.pay} accessibilityLabel={`Vendor payout ${payout}`}>{payout}</Text>
      </View>

      <View style={s.part}>
        {stops.map((stop, i) => (
          <View key={i} style={[s.stop, i > 0 && { marginTop: 6 }]}>
            <View style={[s.dot, { backgroundColor: i === 0 ? '#16A34A' : i === stops.length - 1 ? colors.primary : colors.faint }]} />
            <Text style={s.place}>{stop}</Text>
          </View>
        ))}
      </View>

      {/* Assign stays on the card; everything else is one tap away under View details. */}
      {changeable ? (
        <Btn
          full
          small
          kind={toAssign ? 'primary' : 'secondary'}
          icon={toAssign ? 'person-add' : 'swap-horizontal'}
          title={toAssign ? 'Assign' : 'Reassign'}
          onPress={() => navigation.navigate('Assign', { id: b.id })}
          style={{ marginTop: 10 }}
        />
      ) : null}

      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={open ? 'Hide details' : 'View details'} hitSlop={6}
        style={({ pressed }) => [s.toggle, pressed && { opacity: 0.7 }]}>
        <Text style={s.toggleText}>{open ? 'Hide details' : 'View details'}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color={colors.primary} />
      </Pressable>

      {open ? <>
      <View style={s.part}>
        <View style={s.facts}>
          <Fact label="Trip" value={meta} wrapParts />
          {b.paymentMethod ? <Fact label="Payment" value={`Customer pays by ${b.paymentMethod}`} /> : null}
          <Fact label="Customer" value={`${b.customerName || '—'} · ${HIDDEN_NUMBER}`} />
          {team ? (
            <View style={s.factRow}>
              <Text style={s.factLabel}>Driver</Text>
              <Text style={[s.factValue, { flex: 1 }]}>{team}</Text>
              {!toAssign && b.driverPhone ? (
                <Pressable onPress={() => void Linking.openURL(`tel:${b.driverPhone}`)} accessibilityRole="button" accessibilityLabel="Call driver" hitSlop={8} style={s.call}>
                  <Ionicons name="call-outline" size={15} color={colors.primary} />
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
        {deadlineTitle ? (
          <View style={[s.deadline, missed && s.deadlineLate]} accessibilityRole={missed ? 'alert' : undefined}>
            <Ionicons name={missed ? 'alert-circle-outline' : 'time-outline'} size={16} color={missed ? colors.primaryDark : colors.warning} style={{ marginTop: 1 }} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[s.deadlineTitle, { color: missed ? colors.primaryDark : colors.warning }]}>{deadlineTitle}</Text>
              {deadlineNote ? <Text style={s.deadlineNote}>{deadlineNote}</Text> : null}
            </View>
          </View>
        ) : null}
      </View>

      <View style={s.actions}>
        <Action title="Duty terms" icon="document-text-outline" onPress={() => setSheet('terms')} />
        <Action title="Call office" icon="call-outline" onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} />
        {fine ? <Action title="Penalty notice" icon="alert-circle-outline" onPress={() => navigation.navigate('Penalty', { id: fine.id })} /> : null}
        {changeable && !cancelPending ? <Action wide danger title="Request cancellation" icon="close-circle-outline" onPress={() => setSheet('cancel')} /> : null}
      </View>
      </> : null}

      {sheet === 'cancel' ? <CancellationSheet booking={b} onClose={() => setSheet('')} /> : null}
      {sheet === 'terms' ? <DutyTermsSheet booking={b} onClose={() => setSheet('')} /> : null}
    </View>
  );
}

/** One labelled fact: a small grey label and the value beside it. */
function Fact({ label, value, wrapParts }: { label: string; value: string; wrapParts?: boolean }) {
  // wrapParts: the value breaks to a new line only between its " · " parts, never inside one ("TN-AP" stays whole).
  const parts = value.split(' · ');
  return (
    <View style={s.factRow}>
      <Text style={s.factLabel}>{label}</Text>
      {wrapParts ? (
        <View style={s.parts}>
          {parts.map((p, i) => <Text key={i} style={[s.factValue, { flexShrink: 0 }]}>{i < parts.length - 1 ? `${p} ·` : p}</Text>)}
        </View>
      ) : <Text style={[s.factValue, { flex: 1 }]}>{value}</Text>}
    </View>
  );
}

/** A white tile with an icon and a red label; the cancellation one spans the row and is tinted. */
function Action({ title, icon, onPress, wide, danger }: { title: string; icon: React.ComponentProps<typeof Ionicons>['name']; onPress: () => void; wide?: boolean; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} hitSlop={4}
      style={({ pressed }) => [s.action, wide && s.actionWide, danger && s.actionDanger, pressed && { opacity: 0.7 }]}>
      <Ionicons name={icon} size={15} color={colors.primary} />
      <Text style={s.actionLabel} numberOfLines={1}>{title}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: { flexGrow: 1, padding: 12, backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderLeftWidth: 4, borderColor: '#E4E7EC' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  time: { fontSize: 14, lineHeight: 19, fontWeight: '700', color: colors.ink },
  date: { fontSize: 12.5, fontWeight: '600', color: colors.ink },
  pay: { fontSize: 16, fontWeight: '700', color: colors.primaryDark },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 2 },
  status: { flexShrink: 1, fontSize: 11, lineHeight: 16, fontWeight: '700' },
  code: { fontSize: 10, fontWeight: '600', color: colors.faint },
  part: { marginTop: 9, paddingTop: 9, borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  stop: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  place: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.ink },
  facts: { gap: 8 },
  factRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  parts: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', columnGap: 5 },
  factLabel: { width: 64, fontSize: 11, lineHeight: 17, color: colors.faint },
  factValue: { minWidth: 0, fontSize: 12, lineHeight: 17, fontWeight: '600', color: colors.ink },
  call: { width: 30, height: 30, marginTop: -6, borderRadius: 15, borderWidth: 1, borderColor: '#F0C9CD', backgroundColor: '#FDF1F2', alignItems: 'center', justifyContent: 'center' },
  deadline: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 10, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, backgroundColor: colors.warningSoft, borderWidth: 1, borderColor: colors.warningBorder },
  deadlineLate: { backgroundColor: '#FDF1F2', borderColor: '#F6D5D8' },
  deadlineTitle: { fontSize: 12, lineHeight: 17, fontWeight: '700' },
  deadlineNote: { marginTop: 1, fontSize: 11, lineHeight: 16, color: colors.muted },
  toggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, alignSelf: 'center', minHeight: 32, marginTop: 4 },
  toggleText: { fontSize: 12.5, fontWeight: '700', color: colors.primary },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  action: { flexGrow: 1, flexBasis: '45%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 38, paddingHorizontal: 8, borderRadius: 10, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.white },
  actionWide: { flexBasis: '100%' },
  actionDanger: { borderColor: '#F6D5D8', backgroundColor: '#FDF1F2' },
  actionLabel: { fontSize: 12, fontWeight: '700', color: colors.primary },
});
