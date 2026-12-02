// My Trips (reference "My Trips"): upcoming, completed and cancelled duties. Every card opens the trip page.
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { Text } from '../components/nx/Text';
import { CancelledRequestCard } from '../components/nx/Cancellation';
import { useNow } from '../hooks/useNow';
import { useDriverData } from '../context/DriverData';
import { NxScreen } from '../components/nx/Shell';
import { NxGrid } from '../components/nx/layout';
import { NxButton, NxTextButton, placeName } from '../components/nx/primitives';
import { EmptyRoad, PastTrips, StageRoad, type TripStage } from '../components/nx/TripRoad';
import { TripTicket } from '../components/nx/TripTicket';
import { NxIcon } from '../components/nx/Icon';
import { TripCard } from '../components/nx/TripCard';
import { payoutLabel, tripIsActive, tripStageLabel, tripWhen } from '../components/nx/tripFormat';
import { goTab } from '../navigation/navItems';
import type { TabParamList } from '../navigation/types';
import type { TripDetails } from '../types/driver';
import { tripEarningStatus } from '../utils/ledger';
import { AreaSwitch } from '../components/nx/AreaSwitch';
import { type DutyArea, dutyAreaOf } from '../utils/dutyArea';
import { formatINR } from '../utils/format';
import { formatDate } from '../utils/time';
import { nx } from '../theme/nx';

type Tab = TripStage;
/** Each list's heading. */
const SECTION: Record<Tab, string> = { upcoming: 'Scheduled trips', active: 'Trips in progress', completed: 'Completed trips', cancelled: 'Cancelled trips' };
const SETTLED: Record<string, string> = { pending: 'Settlement pending', available: 'Settled', cancelled: 'Reversed' };

export function TripsScreen({ route }: Partial<BottomTabScreenProps<TabParamList, 'Trip'>>) {
  const navigation = useNavigation();
  const { upcomingTrips: assigned, completedTrips: allCompleted, cancelledTrips: allCancelled, ledger, cancellations, autoOrBike } = useDriverData();
  // A trip that has been started (photos, heading to pickup, on trip) sits under Active; the rest are upcoming.
  const allActive = assigned.filter(tripIsActive);
  const allUpcoming = assigned.filter((t) => !tripIsActive(t));
  // A released duty's record does not say its trip type, so it is listed on both sides.
  const released = cancellations.filter((r) => r.status === 'Approved' && !allCancelled.some((t) => t.id === r.bookingId));
  const wanted = route?.params?.tab;
  const [tab, setTab] = useState<Tab>(wanted ?? 'upcoming');
  const [seen, setSeen] = useState(wanted);
  // A Home tile can ask for a tab; follow it each time it changes.
  if (wanted !== seen) {
    setSeen(wanted);
    if (wanted) setTab(wanted);
  }
  const now = useNow();
  const open = (t: TripDetails) => navigation.navigate('TripFlow', { bookingId: t.id });

  // Local | Outstation. Until the driver picks a side, the page opens on the one that has trips in this list, so an
  // assigned trip is never hidden behind the switch. An auto or a bike takes local rides only: no switch.
  const [picked, setPicked] = useState<DutyArea | null>(null);
  const stageList: Record<Tab, TripDetails[]> = { upcoming: allUpcoming, active: allActive, completed: allCompleted, cancelled: allCancelled };
  const inArea = (list: TripDetails[], a: DutyArea) => list.filter((t) => dutyAreaOf(t) === a);
  const area: DutyArea = picked ?? (!inArea(stageList[tab], 'Local').length && inArea(stageList[tab], 'Outstation').length ? 'Outstation' : 'Local');
  const shown = (list: TripDetails[]) => (autoOrBike ? list : inArea(list, area));
  const activeTrips = shown(allActive);
  const upcomingTrips = shown(allUpcoming);
  const completedTrips = shown(allCompleted);
  const cancelledTrips = shown(allCancelled);
  const extra = tab === 'cancelled' ? released.length : 0;
  const areaCounts: Record<DutyArea, number> = { Local: inArea(stageList[tab], 'Local').length + extra, Outstation: inArea(stageList[tab], 'Outstation').length + extra };

  const counts: Record<Tab, number> = { upcoming: upcomingTrips.length, active: activeTrips.length, completed: completedTrips.length, cancelled: cancelledTrips.length + released.length };
  const total = counts[tab];

  let body: React.ReactNode;
  if (tab === 'active') {
    body = activeTrips.length ? (
      <NxGrid columns={2} gap={8}>
        {activeTrips.map((t) => (
          <TripCard key={t.id} trip={t} now={now} onOpen={() => open(t)} />
        ))}
      </NxGrid>
    ) : (
      <EmptyRoad title="No active trip" text="A trip you have started will appear here until it is completed." />
    );
  } else if (tab === 'upcoming') {
    body = upcomingTrips.length ? (
      <NxGrid columns={2} gap={8}>
        {upcomingTrips.map((t) => (
          <TripCard key={t.id} trip={t} now={now} onOpen={() => open(t)} />
        ))}
      </NxGrid>
    ) : (
      <EmptyRoad title="No upcoming duties" text="Accepted duties will appear here." action={<NxButton title="Find a duty" trailingIcon="arrow" compact onPress={() => goTab('Marketplace')} />} />
    );
  } else if (tab === 'completed') {
    body = completedTrips.length ? (
      <NxGrid columns={2} gap={8}>
        {completedTrips.map((t) => (
          <CompletedCard key={t.id} trip={t} status={tripEarningStatus(ledger, t.id)} onOpen={() => open(t)} />
        ))}
      </NxGrid>
    ) : (
      <EmptyRoad title="No completed trips yet" text="Finished trips and their settlement status will appear here." />
    );
  } else {
    body = total ? (
      <NxGrid columns={2} gap={8}>
        {cancelledTrips.map((t) => (
          <CancelledCard key={t.id} trip={t} onOpen={() => open(t)} />
        ))}
        {released.map((r) => (
          <CancelledRequestCard key={r.id} request={r} />
        ))}
      </NxGrid>
    ) : (
      <EmptyRoad title="No cancelled duties" text="Admin-approved cancellations will appear here." />
    );
  }

  return (
    <NxScreen>
      {autoOrBike ? null : <AreaSwitch value={area} counts={areaCounts} onChange={setPicked} />}
      <StageRoad value={tab} counts={counts} onChange={setTab} />
      {/* A running trip is shown whichever side is open. */}
      {allActive[0] && tab === 'upcoming' ? (
        <View style={styles.strip}>
          <NxIcon name="navigate" size={18} color={nx.green} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.stripTitle}>You have a trip in progress</Text>
            <Text style={styles.stripSub} numberOfLines={1}>
              {tripStageLabel(allActive[0])} · {placeName(allActive[0].pickup.address)} → {placeName(allActive[0].drop.address)}
            </Text>
          </View>
          <NxTextButton title="Resume" trailingIcon="chevron" color={nx.green} onPress={() => open(allActive[0]!)} />
        </View>
      ) : null}
      <View style={styles.head}>
        <Text style={styles.headTitle} accessibilityRole="header">{SECTION[tab]}</Text>
        {total ? <Text style={styles.headMeta}>{total} {total === 1 ? 'trip' : 'trips'}</Text> : null}
      </View>
      {body}
      {/* An empty current list still leads to the past trips. */}
      {!total && (tab === 'upcoming' || tab === 'active') ? <PastTrips counts={counts} onChange={setTab} /> : null}
      <Text style={styles.foot}>Need a change or cancellation? Call the office from Help.</Text>
    </NxScreen>
  );
}

function CompletedCard({ trip, status, onOpen }: { trip: TripDetails; status: string; onOpen: () => void }) {
  const settled = status === 'available';
  const badge = trip.fleetTrip ? 'Settled by fleet' : status ? SETTLED[status] || status : 'Settlement pending';
  const date = trip.completedAt ? formatDate(trip.completedAt) : tripWhen(trip).date;
  return (
    <TripTicket
      tone={settled || trip.fleetTrip ? 'green' : 'amber'}
      time={date}
      from={placeName(trip.pickup.address)}
      to={placeName(trip.drop.address)}
      meta="Completed"
      status={badge}
      code={trip.bookingId}
      caption={trip.fleetTrip ? 'Paid by your fleet' : settled ? 'Driver earnings credited' : 'Driver payout under review'}
      amount={payoutLabel(trip)}
      action="Trip summary"
      onPress={onOpen}
    />
  );
}

function CancelledCard({ trip, onOpen }: { trip: TripDetails; onOpen: () => void }) {
  const when = tripWhen(trip);
  return (
    <TripTicket
      tone="neutral"
      time={when.date}
      date={when.time || undefined}
      from={placeName(trip.pickup.address)}
      to={placeName(trip.drop.address)}
      status="Cancelled"
      code={trip.bookingId}
      caption="Cancelled by NESAM"
      amount={formatINR(0)}
      action="View details"
      onPress={onOpen}
    />
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 13, marginBottom: 17, borderRadius: 13, borderWidth: 1, borderColor: '#D6EEE2', backgroundColor: nx.greenSoft },
  stripTitle: { fontSize: 12, fontWeight: '700', color: nx.green },
  stripSub: { fontSize: 10.5, color: nx.green, marginTop: 1 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 },
  headTitle: { flexShrink: 1, fontSize: 15, fontWeight: '700', color: nx.ink, letterSpacing: -0.3 },
  headMeta: { fontSize: 11.5, color: nx.muted },
  foot: { fontSize: 11, lineHeight: 17, color: nx.muted, textAlign: 'center', marginTop: 12 },
});
