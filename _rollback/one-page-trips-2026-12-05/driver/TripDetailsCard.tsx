// A booking as My Trips shows it: one card with only the details — code and status, route and times, the two places, the
// customer, and the money. Nothing is started or navigated from here (that is the Drive tab).
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { NxBadge, NxSheet, placeName } from './primitives';
import { payoutLabel, tripStageLabel, tripWhen } from './tripFormat';
import { formatINR } from '../../utils/format';
import { formatTime12 } from '../../utils/time';
import { timePackageLine } from '../../utils/timePackage';
import type { TripDetails } from '../../types/driver';
import { nx } from '../../theme/nx';

export function TripDetailsCard({
  trip,
  contact,
  toCollect,
  startNote,
}: {
  trip: TripDetails;
  contact: { phone: string; open: boolean; calling: boolean; opensText: string; onCall: () => void };
  toCollect: number;
  /** When the start opens, for a trip that cannot be started yet. */
  startNote?: string;
}) {
  const when = tripWhen(trip);
  const rental = trip.localMode === 'rental';
  const stops = [trip.pickup.address, ...(trip.via ?? []), ...(rental ? [] : [trip.drop.address])];
  const times = [when.time ? `Report by ${when.time}` : '', trip.pickupAt ? `Pickup ${formatTime12(trip.pickupAt)}` : ''].filter(Boolean).join(' · ');
  return (
    <NxSheet style={styles.card}>
      <View style={styles.top}>
        <Text style={styles.code} numberOfLines={1}>
          {[trip.bookingId, trip.serviceType?.toUpperCase()].filter(Boolean).join(' · ')}
        </Text>
        <NxBadge label={tripStageLabel(trip)} tone="green" />
      </View>
      <Text style={styles.date}>{[when.date, trip.paymentMode].filter(Boolean).join(' · ')}</Text>
      {times ? <Text style={styles.times}>{times} IST</Text> : null}
      {trip.timePackage ? <Text style={styles.sub}>{timePackageLine(trip.timePackage)}</Text> : null}

      <View style={styles.part}>
        {stops.map((address, i) => {
          const first = i === 0;
          const last = i === stops.length - 1 && !rental;
          return (
            <View key={i} style={[styles.stop, !first && { marginTop: 10 }]}>
              <View style={[styles.dot, { backgroundColor: first ? nx.green : last ? nx.red : nx.faint }]} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.label}>{first ? 'Pickup' : last ? 'Drop' : placeName(address)}</Text>
                <Text style={styles.address}>{address || '—'}</Text>
              </View>
            </View>
          );
        })}
        {rental ? <Text style={[styles.sub, { marginTop: 8 }]}>Hourly rental: the vehicle stays with the customer.</Text> : null}
      </View>

      <View style={[styles.part, styles.customer]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.name} numberOfLines={1}>
            {trip.customerName || 'Customer'}
          </Text>
          <Text style={styles.sub}>{contact.open ? contact.phone : `${contact.phone} · opens ${contact.opensText}`}</Text>
        </View>
        {contact.open ? (
          <Pressable style={styles.call} disabled={contact.calling} onPress={contact.onCall} accessibilityRole="button" accessibilityLabel="Call customer" hitSlop={6}>
            <NxIcon name="phone" size={15} color={nx.tripRed} />
          </Pressable>
        ) : null}
      </View>

      {trip.notes ? <Text style={[styles.part, styles.sub]}>Customer note: {trip.notes}</Text> : null}

      <View style={[styles.part, styles.money]}>
        <View style={styles.cell}>
          <Text style={styles.label}>Collect from customer</Text>
          <Text style={styles.amount}>{formatINR(toCollect)}</Text>
        </View>
        {trip.fleetTrip ? null : (
          <View style={styles.cell}>
            <Text style={styles.label}>Your payout</Text>
            <Text style={styles.amount}>{payoutLabel(trip)}</Text>
          </View>
        )}
      </View>

      {startNote ? <Text style={[styles.part, styles.sub, { textAlign: 'center' }]}>{startNote}</Text> : null}
    </NxSheet>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 12 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  code: { flexShrink: 1, fontSize: 11, color: nx.tripMuted },
  date: { marginTop: 8, fontSize: 11.5, color: nx.tripMuted },
  times: { marginTop: 2, fontSize: 13, fontWeight: '700', color: nx.tripInk },
  part: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: nx.line },
  stop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 4 },
  label: { fontSize: 10.5, color: nx.tripMuted },
  address: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: nx.tripInk },
  sub: { fontSize: 11.5, lineHeight: 16, color: nx.tripMuted },
  customer: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 13.5, fontWeight: '700', color: nx.tripInk },
  call: { width: 38, height: 38, borderRadius: 11, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  money: { flexDirection: 'row', gap: 12 },
  cell: { flex: 1, minWidth: 0 },
  amount: { fontSize: 15, fontWeight: '700', color: nx.tripInk, marginTop: 2 },
});
