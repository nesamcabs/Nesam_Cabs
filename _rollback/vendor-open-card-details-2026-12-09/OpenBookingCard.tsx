// A duty still to be done, complete on its one My Trips card — no second "booking details" page: times, places, the trip,
// Assign / Reassign. The rest (trip facts, the customer — the number is never shown to a vendor, only ********** — the team,
// the deadline, duty terms, call office and a cancellation request) opens under "View details".
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../../components/kit/Text';
import { Btn, TextLink } from '../../components/kit/core';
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

  return (
    <View style={[s.card, { borderLeftColor: TONE[status.tone] }]}>
      <View style={s.top}>
        <Text style={[s.time, { flex: 1 }]} numberOfLines={1}>{time}<Text style={s.date}>  {date}</Text></Text>
        <Text style={s.pay} accessibilityLabel={`Vendor payout ${payout}`}>{payout}</Text>
      </View>
      <View style={s.statusRow}>
        <Text style={[s.status, { color: TONE[status.tone] }]}>{status.title}</Text>
        <Text style={s.code}>{b.bookingId}</Text>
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
        <Text style={s.meta}>{[meta, b.paymentMethod ? `Customer pays by ${b.paymentMethod}` : ''].filter(Boolean).join(' · ')}</Text>
        <Text style={[s.meta, { marginTop: 4 }]}>Customer: <Text style={s.strong}>{b.customerName || '—'}</Text> · {HIDDEN_NUMBER}</Text>
        {team ? (
          <View style={s.teamRow}>
            <Text style={[s.meta, { flex: 1 }]}>Driver: <Text style={s.strong}>{team}</Text></Text>
            {!toAssign && b.driverPhone ? (
              <Pressable onPress={() => void Linking.openURL(`tel:${b.driverPhone}`)} accessibilityRole="button" accessibilityLabel="Call driver" hitSlop={8} style={s.call}>
                <Ionicons name="call-outline" size={15} color={colors.ink} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {deadline ? <Text style={s.deadline}>{deadline}</Text> : null}
      </View>

      <View style={s.links}>
        <TextLink compact title="Duty terms" onPress={() => setSheet('terms')} />
        <TextLink compact title="Call office" icon="call-outline" onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} />
        {changeable && !cancelPending ? <TextLink compact title="Request cancellation" icon="close-circle-outline" onPress={() => setSheet('cancel')} /> : null}
        {fine ? <TextLink compact title="Penalty notice" onPress={() => navigation.navigate('Penalty', { id: fine.id })} /> : null}
      </View>
      </> : null}

      {sheet === 'cancel' ? <CancellationSheet booking={b} onClose={() => setSheet('')} /> : null}
      {sheet === 'terms' ? <DutyTermsSheet booking={b} onClose={() => setSheet('')} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: { flexGrow: 1, padding: 12, backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderLeftWidth: 4, borderColor: '#E4E7EC' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  time: { fontSize: 14, lineHeight: 19, fontWeight: '700', color: colors.ink },
  date: { fontSize: 11, fontWeight: '500', color: colors.muted },
  pay: { fontSize: 16, fontWeight: '700', color: colors.primaryDark },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 2 },
  status: { flexShrink: 1, fontSize: 11, lineHeight: 16, fontWeight: '700' },
  code: { fontSize: 10, fontWeight: '600', color: colors.faint },
  part: { marginTop: 9, paddingTop: 9, borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  stop: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 5 },
  place: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.ink },
  meta: { fontSize: 11.5, lineHeight: 17, color: colors.muted },
  strong: { fontSize: 11.5, fontWeight: '700', color: colors.ink },
  teamRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  call: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: colors.field, alignItems: 'center', justifyContent: 'center' },
  deadline: { marginTop: 6, fontSize: 11.5, lineHeight: 17, fontWeight: '600', color: colors.warning },
  toggle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, alignSelf: 'center', minHeight: 32, marginTop: 4 },
  toggleText: { fontSize: 12.5, fontWeight: '700', color: colors.primary },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 8, rowGap: 0, marginTop: 8 },
});
