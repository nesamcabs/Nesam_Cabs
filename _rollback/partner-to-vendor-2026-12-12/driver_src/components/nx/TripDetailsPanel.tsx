// What sits under "View details" on a My Trips duty card — the same look as the partner app's duty card: small label / value rows
// (full pickup and drop, the trip), then white action tiles two to a row (Duty terms, Call office, Penalty notice). Help and
// cancellation stay on the card's own Help button. Red + white only.
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { Text } from './Text';
import { NxDialog } from './Dialog';
import { NxButton } from './primitives';
import { PolicyTable } from './Cancellation';
import { kmText, payoutCaption, payoutLabel } from './tripFormat';
import { useDriverData } from '../../context/DriverData';
import { SUPPORT } from '../../config/constants';
import { formatINR } from '../../utils/format';
import type { TripDetails } from '../../types/driver';
import { nx } from '../../theme/nx';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const when = (d: Date | null | undefined) =>
  d ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(d) : '';

export function TripDetailsPanel({ trip }: { trip: TripDetails }) {
  const navigation = useNavigation<{ navigate: (route: string, params?: object) => void }>();
  const { penalties } = useDriverData();
  const [terms, setTerms] = useState(false);
  const fine = penalties.find((p) => p.bookingId === trip.id && !p.fleetCharge);
  const rental = trip.localMode === 'rental' || !trip.drop.address;
  const kind = [trip.serviceType, trip.vehicleType, trip.fuelType === 'cng' ? 'CNG' : 'Diesel / Petrol', kmText(trip.distanceKm)].filter(Boolean);
  const rows: { label: string; parts: string[] }[] = [
    { label: 'Pickup', parts: [trip.pickup.address] },
    ...(trip.via?.length ? [{ label: 'Via', parts: [trip.via.join(' → ')] }] : []),
    { label: 'Drop', parts: [rental ? 'Hourly Rental' : trip.drop.address] },
    { label: 'Trip', parts: kind },
    ...(trip.acceptedAt ? [{ label: 'Accepted', parts: [when(trip.acceptedAt)] }] : []),
  ].filter((r) => r.parts.some(Boolean));

  // What the customer pays, for every duty: the fare, what was paid online (to NESAM), the cash a partner already took, and what is left.
  const paid = trip.totalPaid ?? 0;
  const cash = Math.min(paid, trip.paidCash ?? 0);
  const online = trip.paidOnline ?? Math.max(0, paid - cash);
  const balance = trip.balanceDue ?? Math.max(0, trip.fareAmount - paid);
  const done = trip.status === 'Completed' || trip.subStatus === 'Trip Ended';
  const money: { label: string; value: string; strong?: boolean; tone?: string }[] = trip.fareAmount > 0 || paid > 0 ? [
    ...(trip.fareAmount > 0 ? [{ label: 'Customer fare', value: formatINR(trip.fareAmount) }] : []),
    { label: 'Paid online', value: formatINR(online) },
    { label: 'Cash collected', value: formatINR(cash) },
    { label: done ? 'Balance' : 'Balance to collect', value: balance > 0 ? formatINR(balance) : 'Nil', strong: true, tone: balance > 0 ? nx.red : nx.green },
  ] : [];

  return (
    <View style={styles.panel}>
      <View style={styles.facts}>
        {rows.map((r) => (
          <View key={r.label} style={styles.factRow}>
            <Text style={styles.factLabel}>{r.label}</Text>
            {/* A long value breaks only between its " · " parts, never inside one ("TN-AP" stays whole). */}
            <View style={styles.parts}>
              {r.parts.map((p, i) => <Text key={i} style={styles.factValue}>{i < r.parts.length - 1 ? `${p} ·` : p}</Text>)}
            </View>
          </View>
        ))}
      </View>

      {money.length ? (
        <View style={styles.pay}>
          <Text style={styles.payTitle}>Customer payment</Text>
          {money.map((m) => (
            <View key={m.label} style={[styles.payRow, m.strong && styles.payTotal]}>
              <Text style={[styles.payLabel, m.strong && styles.payStrong]}>{m.label}</Text>
              <Text style={[styles.payValue, m.strong && styles.payStrong, m.tone ? { color: m.tone } : null]}>{m.value}</Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.actions}>
        <Action title="Duty terms" icon="document-text-outline" onPress={() => setTerms(true)} />
        <Action title="Call office" icon="call-outline" onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} />
        {fine ? <Action wide title="Penalty notice" icon="alert-circle-outline" onPress={() => navigation.navigate('ProfileSection', { section: 'penalties' })} /> : null}
      </View>

      {terms ? <DutyTermsDialog trip={trip} onClose={() => setTerms(false)} /> : null}
    </View>
  );
}

/** A white tile with an icon and a red label. */
function Action({ title, icon, onPress, wide }: { title: string; icon: IconName; onPress: () => void; wide?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={title} hitSlop={4}
      style={({ pressed }) => [styles.action, wide && styles.actionWide, pressed && { opacity: 0.7 }]}>
      <Ionicons name={icon} size={13} color={nx.red} />
      <Text style={styles.actionLabel} numberOfLines={1}>{title}</Text>
    </Pressable>
  );
}

/** The terms this duty was taken on: the payout and distance, the cancellation charges, and the short rules. */
function DutyTermsDialog({ trip, onClose }: { trip: TripDetails; onClose: () => void }) {
  const { cancelPolicy } = useDriverData();
  return (
    <NxDialog visible onClose={onClose} compact centred eyebrow={trip.bookingId} title="Duty terms" footer={<NxButton title="Understood" compact onPress={onClose} />}>
      <View style={styles.hero}>
        <View style={styles.heroMain}>
          <Text style={styles.heroLabel}>{trip.fleetTrip ? 'Fleet duty' : 'Your payout'}</Text>
          <Text style={styles.heroAmount} numberOfLines={1} adjustsFontSizeToFit>{payoutLabel(trip)}</Text>
          <Text style={styles.heroNote}>{payoutCaption(trip)}</Text>
        </View>
        {trip.distanceKm > 0 ? (
          <View style={styles.km}>
            <Text style={styles.heroLabel}>Distance</Text>
            <Text style={styles.kmValue}>{kmText(trip.distanceKm)}</Text>
          </View>
        ) : null}
      </View>

      {trip.fleetTrip ? null : (
        <>
          <Text style={styles.section}>If you cancel</Text>
          <PolicyTable policy={cancelPolicy} />
        </>
      )}

      <View style={styles.notes}>
        <Text style={styles.note}>• Toll, parking and state tax are extra: collect them with receipts and record them at trip end.</Text>
        <Text style={styles.note}>• Valid reasons may be waived by the NESAM office.</Text>
        {trip.fleetTrip ? <Text style={styles.note}>• Cancellations on a fleet duty go through your fleet or the office.</Text> : null}
      </View>
    </NxDialog>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 8, paddingTop: 7, borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  facts: { gap: 5 },
  factRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  factLabel: { width: 44, fontSize: 9, lineHeight: 13, color: nx.faint },
  parts: { flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', columnGap: 4 },
  factValue: { fontSize: 9.5, lineHeight: 13, fontWeight: '600', color: nx.ink },
  pay: { gap: 4, padding: 8, borderRadius: 9, backgroundColor: '#FFF9FA', borderWidth: 1, borderColor: '#F7CDD3' },
  payTitle: { fontSize: 9, lineHeight: 13, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase', color: nx.faint, textAlign: 'center' },
  payRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  payTotal: { marginTop: 2, paddingTop: 4, borderTopWidth: 1, borderTopColor: '#F7CDD3' },
  payLabel: { fontSize: 10, lineHeight: 14, color: nx.muted },
  payValue: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: nx.ink },
  payStrong: { fontSize: 11.5, lineHeight: 16, fontWeight: '700' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  action: { flexGrow: 1, flexBasis: '45%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 30, paddingHorizontal: 5, borderRadius: 9, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: nx.white },
  actionWide: { flexBasis: '100%' },
  actionLabel: { fontSize: 10, lineHeight: 14, fontWeight: '700', color: nx.red },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 11, borderRadius: 12, backgroundColor: nx.redSoft, borderWidth: 1, borderColor: nx.redBar },
  heroMain: { flex: 1, minWidth: 0 },
  heroLabel: { fontSize: 11, lineHeight: 15, color: '#6F7785' },
  heroAmount: { marginTop: 1, fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.5, color: nx.red },
  heroNote: { fontSize: 10.5, lineHeight: 15, color: '#A6515A' },
  km: { alignItems: 'flex-end', paddingLeft: 12, borderLeftWidth: 1, borderLeftColor: nx.redBar },
  kmValue: { marginTop: 1, fontSize: 15, lineHeight: 21, fontWeight: '700', color: nx.ink },
  section: { marginTop: 12, marginBottom: 4, fontSize: 10.5, lineHeight: 15, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase', color: nx.faint, textAlign: 'center' },
  notes: { marginTop: 12, gap: 4 },
  note: { fontSize: 11, lineHeight: 16, color: nx.muted },
});
