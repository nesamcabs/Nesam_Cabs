// Penalty notice (reference vPenaltyDetails): duty, reason, amount and office remarks, with acknowledge / dispute.
// Acknowledging records that the notice was read — it is not an admission, and it can still be disputed.
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useInbox } from '../../context/Inbox';
import { useVendorData } from '../../context/VendorData';
import { DetailGrid, Page } from '../../components/shell/Page';
import { PenaltyAckModal } from '../../components/PenaltyAckModal';
import { Btn, Empty, Small, type Tone } from '../../components/kit/core';
import { Text } from '../../components/kit/Text';
import { dayText, dayTime, firstPart, rupees } from '../../components/kit/format';
import { flash } from '../../components/kit/flash';
import { goBack, goSection } from '../../navigation/navigationRef';
import { SUPPORT_PHONE } from '../../config/constants';
import type { RootStackParamList } from '../../navigation/types';
import type { PartnerPenalty, PenaltyStatus } from '../../types/notifications';
import { PlainSheet, SHEET_TEXT } from '../bookings/PlainSheet';
import { colors, fontFamily } from '../../theme';

export const penaltyTone = (s: PenaltyStatus, acknowledged: boolean): Tone =>
  s === 'Waived' ? 'green' : s === 'Deducted' || s === 'Paid' ? 'neutral' : s === 'Disputed' ? 'blue' : acknowledged || s === 'Acknowledged' ? 'amber' : 'red';

const DEDUCTION: Record<PenaltyStatus, string> = {
  Pending: 'Not confirmed · no deduction yet',
  Acknowledged: 'Awaiting office confirmation',
  Disputed: 'On hold while the office reviews your dispute',
  Deducted: 'Confirmed amount debited from the working wallet',
  Paid: 'Paid',
  Waived: 'Waived · no deduction',
};

/** An automatic notice stores its explanation twice (inside the reason and again as the description): say it once. */
function reasonLines({ reason, description }: PartnerPenalty): { text: string; note: string } {
  if (!description || !reason.includes(description)) return { text: reason, note: description && description !== reason ? description : '' };
  const terms = /automatic, from the terms [^.]*\./i.exec(reason)?.[0];
  return { text: description, note: terms ? `${terms[0].toUpperCase()}${terms.slice(1)}` : '' };
}

export function PenaltyScreen() {
  const { params } = useRoute<RouteProp<RootStackParamList, 'Penalty'>>();
  const navigation = useNavigation();
  const { penalties } = useInbox();
  const { bookings } = useVendorData();
  const [open, setOpen] = useState(false);
  const p = penalties.find((x) => x.id === params.id);
  if (!p) {
    return <Page title="Penalty notice"><Empty icon="warning-outline" title="Notice unavailable" text="Open a notice from Account → Penalties." action={<Btn kind="secondary" icon="arrow-back" title="Account" onPress={() => goSection('Account', { tab: 'Penalties' })} />} /></Page>;
  }
  const b = bookings.find((x) => x.id === p.bookingId);
  const needsAck = p.status === 'Pending' && !p.acknowledged;
  const label = needsAck ? 'Acknowledgement required' : p.status;
  const { text, note } = reasonLines(p);
  const incident = p.incidentDate ? new Date(`${p.incidentDate}T00:00:00+05:30`) : null;
  // The notice facts, two to a line; the route and the wallet entry take a whole line.
  const facts: { label: string; value: string; wide?: boolean }[] = [
    ...(b ? [
      { label: 'Trip', value: `${firstPart(b.pickupAddress)} → ${firstPart(b.dropAddress)}`, wide: true },
      { label: 'Pickup', value: b.pickupAt ? dayTime(b.pickupAt) : `${b.date} ${b.time}`, wide: true },
    ] : []),
    { label: 'Notice issued', value: dayTime(p.issuedAt), wide: true },
    ...(incident ? [{ label: 'Incident date', value: Number.isNaN(incident.getTime()) ? p.incidentDate : dayText(incident) }] : []),
    { label: 'Issued by', value: p.issuedByName || 'NESAM office' },
    { label: 'Wallet entry', value: DEDUCTION[p.status], wide: true },
  ];

  const main = (
    <>
      <PlainSheet style={styles.sheet}>
        {/* The back arrow sits inside the header, so it takes no line of its own above the card. */}
        <View style={styles.header}>
          <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={({ pressed }) => [styles.back, pressed && { opacity: 0.7 }]}>
            <Ionicons name="arrow-back" size={16} color={colors.primary} />
          </Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.title} accessibilityRole="header">{p.category}</Text>
            <Small style={styles.sub}><Text style={[styles.state, { color: SHEET_TEXT[penaltyTone(p.status, p.acknowledged)] }]}>{label}</Text>{` · ${p.bookingCode || 'General notice'}`}</Small>
          </View>
        </View>
        <View style={[styles.block, styles.payRow]}>
          <Text style={styles.payTitle}>Total penalty</Text>
          <Text style={styles.pay} numberOfLines={1}>{rupees(p.amount)}</Text>
        </View>
        <View style={styles.block}>
          <Text style={styles.reason}>{text}</Text>
          {note ? <Small style={styles.reasonNote}>{note}</Small> : null}
        </View>
        <View style={[styles.block, styles.facts]}>
          {facts.map((f) => (
            <View key={f.label} style={[styles.fact, f.wide && styles.factWide]}>
              <Small style={styles.factLabel}>{f.label}</Small>
              <Text style={styles.factValue}>{f.value}</Text>
            </View>
          ))}
        </View>
      </PlainSheet>
      {p.status === 'Disputed' && p.disputeNote ? (
        <PlainSheet title="Your review request" style={styles.sheet}>
          <Text style={[styles.reason, { marginTop: 4 }]}>{p.disputeNote}</Text>
          <Small style={styles.reasonNote}>The office will update its decision here.</Small>
        </PlainSheet>
      ) : null}
    </>
  );

  const side = (
    <PlainSheet style={styles.sheet}>
      {needsAck ? (
        <>
          <Btn title="Acknowledge or dispute" icon="checkmark-done" full onPress={() => setOpen(true)} />
          <Small style={styles.help}>Acknowledging only records that you viewed this notice. It does not mean you accept the charge.</Small>
        </>
      ) : p.acknowledged || p.status === 'Acknowledged' ? (
        <>
          <View style={styles.done}>
            <Ionicons name="checkmark-circle" size={16} color={SHEET_TEXT.green} />
            <Text style={styles.doneText}>{p.acknowledgedAt ? `Acknowledged ${dayTime(p.acknowledgedAt)}` : 'Acknowledged'}</Text>
          </View>
          <Small style={styles.help}>This records that you viewed the notice, not that you accept the charge.</Small>
        </>
      ) : null}
      <View style={styles.actions}>
        {b ? <Btn small kind="secondary" icon="ticket-outline" title="Open booking" onPress={() => navigation.navigate('Booking', { id: b.id })} style={{ flex: 1 }} /> : null}
        <Btn small kind="secondary" icon="call-outline" title="Call office" label="Questions? Call NESAM office" onPress={() => void Linking.openURL(`tel:${SUPPORT_PHONE}`)} style={{ flex: 1 }} />
      </View>
    </PlainSheet>
  );

  return (
    <Page title="Penalty notice" subtitle={p.bookingCode || p.id.slice(0, 10).toUpperCase()} controls={false}>
      <DetailGrid main={main} side={side} gap={10} />
      {open ? <PenaltyAckModal penalty={p} onDone={(m) => { setOpen(false); flash(m); }} /> : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  back: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  title: { fontFamily, fontSize: 15.5, lineHeight: 22, fontWeight: '700', color: colors.ink },
  sub: { fontSize: 11.5, lineHeight: 17 },
  state: { fontFamily, fontSize: 11.5, lineHeight: 17, fontWeight: '600' },
  block: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  payRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  payTitle: { flexShrink: 1, fontFamily, fontSize: 13.5, lineHeight: 20, fontWeight: '700', color: colors.primary },
  pay: { flexShrink: 0, fontFamily, fontSize: 22, lineHeight: 29, fontWeight: '700', letterSpacing: -0.5, color: colors.ink },
  reason: { fontFamily, fontSize: 13, lineHeight: 19, fontWeight: '500', color: colors.ink },
  reasonNote: { marginTop: 4, fontSize: 11.5, lineHeight: 17 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 },
  fact: { width: '50%', paddingRight: 8 },
  factWide: { width: '100%' },
  factLabel: { fontSize: 11, lineHeight: 16 },
  factValue: { fontFamily, fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.ink },
  done: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  doneText: { flexShrink: 1, fontFamily, fontSize: 13, lineHeight: 19, fontWeight: '600', color: SHEET_TEXT.green },
  help: { marginTop: 6, fontSize: 11.5, lineHeight: 17 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 10 },
});
