// My Trips: scheduled and active duties, each complete on its own card (MyTripCard); completed and cancelled ones open.
// Trip start, photos, OTP and closing procedures stay on the Drive tab.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { Text } from '../components/nx/Text';
import { CancelledRequestCard } from '../components/nx/Cancellation';
import { useNow } from '../hooks/useNow';
import { DutyPayBar } from '../components/nx/DutyPay';
import { useDriverData } from '../context/DriverData';
import { NxScreen } from '../components/nx/Shell';
import { NxGrid } from '../components/nx/layout';
import { NxButton, placeName } from '../components/nx/primitives';
import { EmptyRoad, StageRoad, type TripStage } from '../components/nx/TripRoad';
import { NxIcon } from '../components/nx/Icon';
import { NxStrip } from '../components/nx/NxStrip';
import { MyTripCard } from '../components/nx/MyTripCard';
import { BoardingTicket } from '../components/nx/BoardingTicket';
import { CompletedTripCard, shortPlace } from '../components/nx/CompletedTripCard';
import { kmText, payoutCaption, payoutLabel, pickupTimeCame, tripIsActive, tripWhen } from '../components/nx/tripFormat';
import { goTab } from '../navigation/navItems';
import type { TabParamList } from '../navigation/types';
import type { TripDetails } from '../types/driver';
import { tripEarningStatus } from '../utils/ledger';
import { formatINR, formatPhone, localMobile } from '../utils/format';
import { formatDate, formatTime12 } from '../utils/time';
import { nx } from '../theme/nx';

type Tab = TripStage;

/** Each list's heading. */
const SECTION: Record<Tab, string> = { upcoming: 'Scheduled trips', active: 'Trips in progress', completed: 'Completed trips', cancelled: 'Cancelled trips' };
const SETTLED: Record<string, string> = { pending: 'Settlement pending', available: 'Settled', cancelled: 'Reversed' };

export function TripsScreen({ route }: Partial<BottomTabScreenProps<TabParamList, 'Trip'>>) {
  const navigation = useNavigation();
  const { upcomingTrips: assigned, completedTrips, cancelledTrips, ledger, cancellations } = useDriverData();
  const now = useNow();
  // A trip that has been started, or whose pickup time has come, sits under Active; the rest are upcoming.
  const isActive = (t: TripDetails) => tripIsActive(t) || pickupTimeCame(t, now);
  const activeTrips = assigned.filter(isActive);
  const upcomingTrips = assigned.filter((t) => !isActive(t));
  const released = cancellations.filter((r) => r.status === 'Approved' && !cancelledTrips.some((t) => t.id === r.bookingId));
  const wanted = route?.params?.tab;
  const [tab, setTab] = useState<Tab>(wanted ?? 'upcoming');
  const [seen, setSeen] = useState(wanted);
  // A Home tile can ask for a tab; follow it each time it changes.
  if (wanted !== seen) {
    setSeen(wanted);
    if (wanted) setTab(wanted);
  }
  // Opening from My Trips shows read-only customer & trip details (trip-start steps stay on Drive).
  const open = (t: TripDetails) => navigation.navigate('TripFlow', { bookingId: t.id, detailsOnly: true });

  const counts: Record<Tab, number> = { upcoming: upcomingTrips.length, active: activeTrips.length, completed: completedTrips.length, cancelled: cancelledTrips.length + released.length };
  const total = counts[tab];

  let body: React.ReactNode;
  if (tab === 'active') {
    body = activeTrips.length ? (
      <NxGrid columns={2} gap={12}>
        {activeTrips.map((t) => (
          <MyTripCard key={t.id} trip={t} />
        ))}
      </NxGrid>
    ) : (
      <EmptyRoad title="No active trip" text="Trips started from the Drive tab will appear here until completed." />
    );
  } else if (tab === 'upcoming') {
    body = upcomingTrips.length ? (
      <NxGrid columns={2} gap={12}>
        {upcomingTrips.map((t) => (
          <MyTripCard key={t.id} trip={t} />
        ))}
      </NxGrid>
    ) : (
      <EmptyRoad title="No upcoming duties" text="Accepted duties and customer details will appear here." action={<NxButton title="Find a duty" trailingIcon="arrow" compact onPress={() => goTab('Marketplace')} />} />
    );
  } else if (tab === 'completed') {
    body = completedTrips.length ? (
      byDay(completedTrips).map(({ day, trips }) => (
        <View key={trips[0]!.id} style={styles.day}>
          {day ? <Text style={styles.dayText}>{day}</Text> : null}
          <NxGrid columns={2} gap={10}>
            {trips.map((t) => (
              <CompletedCard key={t.id} trip={t} status={tripEarningStatus(ledger, t.id)} onOpen={() => open(t)} />
            ))}
          </NxGrid>
        </View>
      ))
    ) : (
      <EmptyRoad title="No completed trips yet" text="Finished trips and their settlement status will appear here." />
    );
  } else {
    body = total ? (
      <NxGrid columns={2} gap={12}>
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
      <DutyPayBar />
      <View style={styles.hubCard}>
        <NxStrip height={3} />
        <View style={styles.hubInner}>
          <StageRoad value={tab} counts={counts} onChange={setTab} />
        </View>
      </View>

      {/* A running trip notice; its controls are on Drive. */}
      {activeTrips[0] && tab === 'upcoming' ? (
        <View style={styles.strip}>
          <View style={styles.stripIcon}>
            <NxIcon name="navigate" size={15} color={nx.white} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.stripTitle}>Trip running on Drive tab</Text>
            <Text style={styles.stripSub} numberOfLines={1}>
              {(activeTrips[0].customerName || 'Customer')} · {placeName(activeTrips[0].pickup.address)} → {placeName(activeTrips[0].drop.address)}
            </Text>
          </View>
          <Pressable
            onPress={() => goTab('Local')}
            accessibilityRole="button"
            accessibilityLabel="Open the Drive tab"
            style={(s) => [styles.stripBtn, s.pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.stripBtnText}>Open Drive</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.head}>
        <View style={styles.headLeft}>
          <View style={styles.sectionMark}>
            <View style={styles.sectionMarkTop} />
            <View style={styles.sectionMarkEnd} />
          </View>
          <Text style={styles.headTitle} accessibilityRole="header">{SECTION[tab]}</Text>
        </View>
        {total && tab !== 'completed' ? (
          <View style={styles.headCount}>
            <Text style={styles.headMeta}>{total} {total === 1 ? 'trip' : 'trips'}</Text>
          </View>
        ) : null}
      </View>
      {body}
    </NxScreen>
  );
}

function customerContact(trip: TripDetails): string {
  const digits = localMobile(trip.customerPhone);
  if (digits) return formatPhone(digits);
  return trip.customerPhoneMasked || 'Contact opens near pickup';
}

function dropTitle(trip: TripDetails): string {
  if (trip.localMode === 'rental' || !trip.drop.address) return 'Hourly Rental';
  return placeName(trip.drop.address);
}

const completedDay = (t: TripDetails) => (t.completedAt ? formatDate(t.completedAt) : tripWhen(t).date);

/** Trips in the order given, grouped while the day stays the same. */
function byDay(trips: TripDetails[]) {
  const groups: { day: string; trips: TripDetails[] }[] = [];
  for (const t of trips) {
    const day = completedDay(t);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.trips.push(t);
    else groups.push({ day, trips: [t] });
  }
  return groups;
}

function CompletedCard({ trip, status, onOpen }: { trip: TripDetails; status: string; onOpen: () => void }) {
  const settled = status === 'available';
  const badge = trip.fleetTrip ? 'Completed' : status ? SETTLED[status] || status : 'Settlement pending';
  return (
    <CompletedTripCard
      paid={settled || !!trip.fleetTrip}
      status={badge}
      customerName={trip.customerName || 'Customer'}
      from={shortPlace(trip.pickup.address)}
      to={trip.localMode === 'rental' || !trip.drop.address ? 'Hourly Rental' : shortPlace(trip.drop.address)}
      meta={[trip.completedAt ? formatTime12(trip.completedAt) : '', trip.vehicleType || 'Cab', kmText(trip.distanceKm)].filter(Boolean).join(' · ')}
      code={trip.bookingId}
      amount={payoutLabel(trip)}
      caption={trip.fleetTrip ? payoutCaption(trip) : undefined}
      onPress={onOpen}
    />
  );
}

function CancelledCard({ trip, onOpen }: { trip: TripDetails; onOpen: () => void }) {
  const when = tripWhen(trip);
  return (
    <BoardingTicket
      tone="neutral"
      time={when.date}
      date={when.time || undefined}
      status="Cancelled"
      customerName={trip.customerName || 'Customer'}
      customerPhone={customerContact(trip)}
      from={placeName(trip.pickup.address)}
      to={dropTitle(trip)}
      meta={[trip.vehicleType || 'Cab', trip.serviceType].filter(Boolean).join(' · ')}
      code={trip.bookingId}
      fleetTrip={trip.fleetTrip}
      amount={formatINR(0)}
      caption="Cancelled by NESAM"
      onPress={onOpen}
    />
  );
}

const styles = StyleSheet.create({
  hubCard: {
    overflow: 'hidden',
    backgroundColor: nx.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    marginBottom: 14,
    shadowColor: '#162033',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  hubInner: { padding: 10 },
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    marginBottom: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#C9E9D7',
    backgroundColor: nx.greenSoft,
  },
  stripIcon: { width: 30, height: 30, borderRadius: 9, backgroundColor: nx.green, alignItems: 'center', justifyContent: 'center' },
  stripTitle: { fontSize: 12, fontWeight: '700', color: nx.green },
  stripSub: { fontSize: 11, color: '#147648', marginTop: 1 },
  stripBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, backgroundColor: nx.white, borderWidth: 1, borderColor: '#BFE9D0' },
  stripBtnText: { fontSize: 11, fontWeight: '700', color: nx.green },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 2, marginBottom: 10 },
  headLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionMark: { width: 4, height: 15, borderRadius: 2, overflow: 'hidden' },
  sectionMarkTop: { flex: 1, backgroundColor: nx.red },
  sectionMarkEnd: { flex: 1, backgroundColor: '#2F5BD3' },
  headTitle: { fontSize: 13.5, fontWeight: '700', color: nx.ink, letterSpacing: 0.2 },
  headCount: { paddingHorizontal: 8, paddingVertical: 2.5, borderRadius: 999, backgroundColor: nx.white, borderWidth: 1, borderColor: '#E4E7EC' },
  headMeta: { fontSize: 11, fontWeight: '600', color: nx.muted },
  day: { marginBottom: 14 },
  dayText: { textAlign: 'center', fontSize: 11, fontWeight: '600', color: nx.muted, marginBottom: 8 },

});
