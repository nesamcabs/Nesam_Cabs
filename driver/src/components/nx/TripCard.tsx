// The assigned-trip card (reference `.nx-compact-trip`), used for the next / current trip on Home and every upcoming trip
// in My Trips.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import type { TripDetails } from '../../types/driver';
import { useDriverData } from '../../context/DriverData';
import { nx } from '../../theme/nx';
import { NxIcon, type NxIconName } from './Icon';
import { NxBadge, NxButton, NxPanel, NxRouteStack } from './primitives';
import { arrivalWindow, dayLabel, kmText, payoutCaption, payoutLabel, shortDate, tripIsActive, tripStageLabel, tripWhen } from './tripFormat';
import { shownAt } from '../../utils/reporting';

export function TripCard({ trip, now, onOpen }: { trip: TripDetails; now: number; onOpen: () => void }) {
  const { cancellations, rules } = useDriverData();
  const pendingCancel = cancellations.some((c) => c.bookingId === trip.id && c.status === 'Pending');
  const when = tripWhen(trip);
  const day = dayLabel(shownAt(trip), now);
  const active = tripIsActive(trip);
  const ready = arrivalWindow(trip, rules, now).open;
  const cta = pendingCancel ? 'View request' : active ? 'Continue trip' : ready ? 'Start trip' : 'View trip';
  const badge = pendingCancel ? 'Cancellation under review' : tripStageLabel(trip);
  const km = kmText(trip.distanceKm);
  return (
    <NxPanel accent style={styles.card}>
      <View style={styles.top}>
        <View style={styles.when}>
          <View style={styles.whenTile}><NxIcon name="calendar" size={15} color="#2F5BD3" /></View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.time}>{when.time ? `Report by ${when.time}` : '—'}</Text>
            <Text style={styles.date}>
              {day || when.date}
              {day === 'Today' || day === 'Tomorrow' ? ` · ${shortDate(shownAt(trip))}` : ''}
            </Text>
          </View>
        </View>
        <NxBadge label={badge} tone={pendingCancel ? 'amber' : active ? 'red' : 'green'} icon={pendingCancel ? 'clock' : active ? 'trip' : 'check'} style={{ maxWidth: 150 }} />
      </View>
      <View style={styles.pad}>
        <NxRouteStack pickup={trip.pickup.address} drop={trip.drop.address} via={trip.via} />
        <View style={styles.facts}>
          <Fact icon="car" text={trip.vehicleType || 'Cab'} />
          {km ? <Fact icon="distance" text={km} /> : null}
          {trip.serviceType ? <Fact icon="clock" text={trip.serviceType} /> : null}
          {trip.bookingId ? <Fact icon="document" text={trip.bookingId} /> : null}
        </View>
      </View>
      <View style={styles.tear}>{Array.from({ length: 60 }, (_, i) => <View key={i} style={styles.dash} />)}</View>
      <View style={styles.bottom}>
        <View style={styles.payout}>
          <View style={styles.payoutHead}>
            <Text style={styles.payoutLabel}>Driver payout</Text>
            <Text style={styles.payoutNote} numberOfLines={2}>
              {payoutCaption(trip)}
            </Text>
          </View>
          <View style={styles.payoutAmount}>
            <Text style={[styles.payoutValue, trip.fleetTrip && { fontSize: 13.5 }]} numberOfLines={1} adjustsFontSizeToFit>
              {payoutLabel(trip)}
            </Text>
          </View>
        </View>
        <NxButton title={cta} trailingIcon="arrow" onPress={onOpen} style={{ borderRadius: 11 }} />
      </View>
    </NxPanel>
  );
}

function Fact({ icon, text }: { icon: NxIconName; text: string }) {
  return (
    <View style={styles.fact}>
      <NxIcon name={icon} size={14} color={nx.muted} />
      <Text style={styles.factText} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 0, marginBottom: 16, overflow: 'hidden' },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingTop: 15, paddingHorizontal: 12 },
  when: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  whenTile: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E8EFFF' },
  date: { fontSize: 11.5, fontWeight: '600', color: nx.muted },
  time: { fontSize: 19, fontWeight: '700', letterSpacing: -0.6, color: nx.ink, lineHeight: 25 },
  pad: { paddingHorizontal: 12 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 6, marginTop: 2, marginBottom: 6 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '100%', paddingVertical: 5, paddingHorizontal: 9, borderRadius: 8, borderWidth: 1, borderColor: '#DDE2E8', backgroundColor: '#F8FAFC' },
  factText: { fontSize: 11, fontWeight: '600', color: '#475569', flexShrink: 1 },
  tear: { flexDirection: 'row', gap: 5, marginHorizontal: 12, height: 2, overflow: 'hidden' },
  dash: { width: 7, height: 2, borderRadius: 1, backgroundColor: '#D9DEE5', flexShrink: 0 },
  bottom: { paddingTop: 11, paddingHorizontal: 12, paddingBottom: 12, gap: 10 },
  payout: { flexDirection: 'row', alignItems: 'stretch', overflow: 'hidden', borderRadius: 11, borderWidth: 1.5, borderColor: nx.red, backgroundColor: nx.white },
  payoutHead: { flex: 1, minWidth: 0, justifyContent: 'center', paddingVertical: 7, paddingHorizontal: 11 },
  payoutAmount: { maxWidth: '58%', minWidth: 112, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, backgroundColor: nx.red },
  payoutLabel: { fontSize: 11.5, fontWeight: '700', color: nx.ink },
  payoutNote: { fontSize: 10, color: nx.muted, marginTop: 1 },
  payoutValue: { fontSize: 18, fontWeight: '700', letterSpacing: -0.5, color: nx.white },
});
