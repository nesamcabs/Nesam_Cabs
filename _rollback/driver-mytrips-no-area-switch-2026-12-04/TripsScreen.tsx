// My Trips: view scheduled, active, completed and cancelled duties with customer info and 'View Details'.
// Trip start, photos, OTP and closing procedures stay on the Drive tab.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import { Text } from '../components/nx/Text';
import { CancelledRequestCard } from '../components/nx/Cancellation';
import { useNow } from '../hooks/useNow';
import { useDriverData } from '../context/DriverData';
import { NxScreen } from '../components/nx/Shell';
import { NxGrid } from '../components/nx/layout';
import { NxButton, isHovered, placeName } from '../components/nx/primitives';
import { EmptyRoad, StageRoad, type TripStage } from '../components/nx/TripRoad';
import { NxIcon } from '../components/nx/Icon';
import { NxStrip } from '../components/nx/NxStrip';
import { dayLabel, kmText, payoutCaption, payoutLabel, shortDate, tripIsActive, tripStageLabel, tripWhen } from '../components/nx/tripFormat';
import { goTab } from '../navigation/navItems';
import type { TabParamList } from '../navigation/types';
import type { TripDetails } from '../types/driver';
import { tripEarningStatus } from '../utils/ledger';
import { DUTY_AREAS, type DutyArea, dutyAreaOf } from '../utils/dutyArea';
import { formatINR, formatPhone, localMobile } from '../utils/format';
import { shownAt } from '../utils/reporting';
import { formatDate } from '../utils/time';
import { nx } from '../theme/nx';

type Tab = TripStage;
type Tone = 'green' | 'red' | 'amber' | 'neutral';

/** Each list's heading. */
const SECTION: Record<Tab, string> = { upcoming: 'Scheduled trips', active: 'Trips in progress', completed: 'Completed trips', cancelled: 'Cancelled trips' };
const SETTLED: Record<string, string> = { pending: 'Settlement pending', available: 'Settled', cancelled: 'Reversed' };

const TONE: Record<Tone, { accent: string; bg: string; fg: string; border: string }> = {
  green: { accent: nx.green, bg: nx.greenSoft, fg: nx.green, border: '#D6EEE2' },
  red: { accent: nx.red, bg: nx.redSoft, fg: nx.redDark, border: '#F7CDD3' },
  amber: { accent: nx.amber, bg: nx.amberSoft, fg: nx.amber, border: '#F3DFAE' },
  neutral: { accent: nx.faint, bg: nx.page, fg: nx.muted, border: '#E4E7EC' },
};

/** Compact segmented Local | Outstation toggle inside the unified top hub card. */
function AreaTabs({ value, counts, onChange }: { value: DutyArea; counts: Record<DutyArea, number>; onChange: (a: DutyArea) => void }) {
  return (
    <View style={styles.areas} accessibilityRole="tablist" accessibilityLabel="Local or Outstation">
      {DUTY_AREAS.map((id) => {
        const on = id === value;
        return (
          <Pressable
            key={id}
            onPress={() => onChange(id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${id}, ${counts[id]}`}
            style={(s) => [styles.area, on && styles.areaOn, !on && isHovered(s) && styles.areaHover, s.pressed && { opacity: 0.85 }]}
          >
            <NxIcon name={id === 'Local' ? 'pin' : 'map'} size={14} color={on ? nx.white : nx.red} strokeWidth={2.1} />
            <Text style={[styles.areaText, on && { color: nx.white }]} numberOfLines={1}>
              {id}
            </Text>
            <View style={[styles.areaCount, on && styles.areaCountOn]}>
              <Text style={[styles.areaCountText, on && { color: nx.red }]}>{counts[id] > 99 ? '99+' : counts[id]}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Perforated ticket line drawn with small bars so it renders crisply on Android, iOS and Web. */
function StubDivider() {
  return (
    <View style={styles.stubCut} pointerEvents="none">
      <View style={styles.notchLeft} />
      <View style={styles.stubDashes}>
        {Array.from({ length: 48 }, (_, i) => (
          <View key={i} style={styles.stubDash} />
        ))}
      </View>
      <View style={styles.notchRight} />
    </View>
  );
}

/** Option 1 Boarding Pass card: customer details, vertical Pickup -> Drop rail, and 'View Details' CTA. */
function BoardingTicket({
  tone,
  time,
  date,
  status,
  customerName,
  customerPhone,
  from,
  to,
  via,
  meta,
  code,
  fleetTrip,
  amount,
  caption,
  onPress,
}: {
  tone: Tone;
  time: string;
  date?: string;
  status: string;
  customerName: string;
  customerPhone: string;
  from: string;
  to: string;
  via?: string[];
  meta?: string;
  code?: string;
  fleetTrip?: boolean;
  amount: string;
  caption: string;
  onPress: () => void;
}) {
  const ts = TONE[tone];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`View Details for ${code || 'trip'}, ${from} to ${to}`}
      style={(s) => [styles.card, isHovered(s) && styles.cardHover, s.pressed && { opacity: 0.96 }]}
    >
      {(s) => (
        <>
          <View style={[styles.cardAccent, { backgroundColor: ts.accent }]} />
          <View style={styles.cardBody}>
            <View style={styles.cardTop}>
              <View style={styles.timeCol}>
                <Text style={styles.time} numberOfLines={1}>{time}</Text>
                {date ? <Text style={styles.date} numberOfLines={1}>{date}</Text> : null}
              </View>
              <View style={[styles.statusChip, { backgroundColor: ts.bg, borderColor: ts.border }]}>
                <Text style={[styles.statusText, { color: ts.fg }]} numberOfLines={2}>{status}</Text>
              </View>
            </View>

            <View style={styles.customerStrip}>
              <View style={styles.customerIcon}>
                <NxIcon name="user" size={12} color={nx.red} />
              </View>
              <Text style={styles.customerName} numberOfLines={1}>
                {customerName}
              </Text>
              <Text style={styles.customerPhone} numberOfLines={1}>
                {customerPhone}
              </Text>
            </View>

            <View style={styles.routeBox}>
              <View style={styles.rail}>
                <View style={styles.dotPickup} />
                <View style={styles.railDashes}>
                  {Array.from({ length: 6 }, (_, i) => (
                    <View key={i} style={styles.railDash} />
                  ))}
                </View>
                <View style={styles.dotDrop} />
              </View>
              <View style={styles.stops}>
                <View>
                  <Text style={styles.stopText} numberOfLines={1}>{from}</Text>
                  {via?.length ? (
                    <Text style={styles.viaText} numberOfLines={1}>
                      Via {via.map((v) => v.split(',')[0]).join(', ')}
                    </Text>
                  ) : null}
                </View>
                <Text style={styles.stopText} numberOfLines={1}>{to}</Text>
              </View>
            </View>

            <View style={styles.facts}>
              <Text style={styles.meta} numberOfLines={1}>{meta ?? ''}</Text>
              <View style={styles.factBadges}>
                {fleetTrip ? (
                  <View style={styles.fleetPill}>
                    <Text style={styles.fleetPillText} numberOfLines={1}>Fleet</Text>
                  </View>
                ) : null}
                {code ? (
                  <View style={styles.codePill}>
                    <Text style={styles.codeText} numberOfLines={1}>{code}</Text>
                  </View>
                ) : null}
              </View>
            </View>
          </View>

          <View style={styles.stub}>
            <StubDivider />
            <View style={styles.stubRow}>
              <View style={styles.payoutCol}>
                <Text style={[styles.amount, fleetTrip && styles.amountFleet]} numberOfLines={1} adjustsFontSizeToFit>{amount}</Text>
                <Text style={styles.caption} numberOfLines={1}>{caption}</Text>
              </View>
              <View style={[styles.detailsBtn, isHovered(s) && styles.detailsBtnHover]}>
                <Text style={styles.detailsBtnText}>View Details</Text>
                <NxIcon name="chevron" size={12} color={nx.red} strokeWidth={2.4} />
              </View>
            </View>
          </View>
        </>
      )}
    </Pressable>
  );
}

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
  // Opening from My Trips shows read-only customer & trip details (trip-start steps stay on Drive).
  const open = (t: TripDetails) => navigation.navigate('TripFlow', { bookingId: t.id, detailsOnly: true });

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
      <NxGrid columns={2} gap={12}>
        {activeTrips.map((t) => (
          <DutyTicket key={t.id} trip={t} now={now} pendingCancel={cancellations.some((c) => c.bookingId === t.id && c.status === 'Pending')} onOpen={() => open(t)} />
        ))}
      </NxGrid>
    ) : (
      <EmptyRoad title="No active trip" text="Trips started from the Drive tab will appear here until completed." />
    );
  } else if (tab === 'upcoming') {
    body = upcomingTrips.length ? (
      <NxGrid columns={2} gap={12}>
        {upcomingTrips.map((t) => (
          <DutyTicket key={t.id} trip={t} now={now} pendingCancel={cancellations.some((c) => c.bookingId === t.id && c.status === 'Pending')} onOpen={() => open(t)} />
        ))}
      </NxGrid>
    ) : (
      <EmptyRoad title="No upcoming duties" text="Accepted duties and customer details will appear here." action={<NxButton title="Find a duty" trailingIcon="arrow" compact onPress={() => goTab('Marketplace')} />} />
    );
  } else if (tab === 'completed') {
    body = completedTrips.length ? (
      <NxGrid columns={2} gap={12}>
        {completedTrips.map((t) => (
          <CompletedCard key={t.id} trip={t} status={tripEarningStatus(ledger, t.id)} onOpen={() => open(t)} />
        ))}
      </NxGrid>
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
      <View style={styles.hubCard}>
        <NxStrip height={3} />
        <View style={styles.hubInner}>
          {autoOrBike ? null : <AreaTabs value={area} counts={areaCounts} onChange={setPicked} />}
          <StageRoad value={tab} counts={counts} onChange={setTab} />
        </View>
      </View>

      {/* A running trip notice with quick View Details access (live controls stay on Drive). */}
      {allActive[0] && tab === 'upcoming' ? (
        <View style={styles.strip}>
          <View style={styles.stripIcon}>
            <NxIcon name="navigate" size={15} color={nx.white} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.stripTitle}>Trip running on Drive tab</Text>
            <Text style={styles.stripSub} numberOfLines={1}>
              {(allActive[0].customerName || 'Customer')} · {placeName(allActive[0].pickup.address)} → {placeName(allActive[0].drop.address)}
            </Text>
          </View>
          <Pressable
            onPress={() => open(allActive[0]!)}
            accessibilityRole="button"
            accessibilityLabel="View Details of active trip"
            style={(s) => [styles.stripBtn, s.pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.stripBtnText}>View Details</Text>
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
        {total ? (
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

function DutyTicket({ trip, now, pendingCancel, onOpen }: { trip: TripDetails; now: number; pendingCancel: boolean; onOpen: () => void }) {
  const when = tripWhen(trip);
  const day = dayLabel(shownAt(trip), now);
  const active = tripIsActive(trip);
  return (
    <BoardingTicket
      tone={pendingCancel ? 'amber' : active ? 'red' : 'green'}
      time={when.time ? `Report by ${when.time}` : '—'}
      date={`${day || when.date}${day === 'Today' || day === 'Tomorrow' ? ` · ${shortDate(shownAt(trip))}` : ''}`}
      status={pendingCancel ? 'Cancellation under review' : tripStageLabel(trip)}
      customerName={trip.customerName || 'Customer'}
      customerPhone={customerContact(trip)}
      from={placeName(trip.pickup.address)}
      to={dropTitle(trip)}
      via={trip.via}
      meta={[trip.vehicleType || 'Cab', kmText(trip.distanceKm), trip.serviceType].filter(Boolean).join(' · ')}
      code={trip.bookingId}
      fleetTrip={trip.fleetTrip}
      amount={payoutLabel(trip)}
      caption={trip.fleetTrip ? payoutCaption(trip) : `Driver payout · ${payoutCaption(trip)}`}
      onPress={onOpen}
    />
  );
}

function CompletedCard({ trip, status, onOpen }: { trip: TripDetails; status: string; onOpen: () => void }) {
  const settled = status === 'available';
  const badge = trip.fleetTrip ? 'Settled by fleet' : status ? SETTLED[status] || status : 'Settlement pending';
  const date = trip.completedAt ? formatDate(trip.completedAt) : tripWhen(trip).date;
  return (
    <BoardingTicket
      tone={settled || trip.fleetTrip ? 'green' : 'amber'}
      time={date}
      status={badge}
      customerName={trip.customerName || 'Customer'}
      customerPhone={customerContact(trip)}
      from={placeName(trip.pickup.address)}
      to={dropTitle(trip)}
      via={trip.via}
      meta={[trip.vehicleType || 'Cab', kmText(trip.distanceKm), 'Completed'].filter(Boolean).join(' · ')}
      code={trip.bookingId}
      fleetTrip={trip.fleetTrip}
      amount={payoutLabel(trip)}
      caption={trip.fleetTrip ? 'Settled by your fleet operator' : settled ? 'Driver earnings credited' : 'Driver payout under review'}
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
  hubInner: { padding: 10, gap: 8 },
  areas: {
    flexDirection: 'row',
    gap: 4,
    padding: 4,
    borderRadius: 12,
    backgroundColor: nx.page,
    borderWidth: 1,
    borderColor: '#E7EAF0',
  },
  area: { flex: 1, minWidth: 0, minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 9 },
  areaHover: { backgroundColor: 'rgba(255, 255, 255, 0.7)' },
  areaOn: { backgroundColor: nx.red },
  areaText: { flexShrink: 1, fontSize: 12.5, fontWeight: '700', color: nx.ink },
  areaCount: { minWidth: 20, alignItems: 'center', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 10, backgroundColor: nx.redSoft },
  areaCountOn: { backgroundColor: nx.white },
  areaCountText: { fontSize: 10, lineHeight: 14, fontWeight: '700', color: nx.red },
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
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 2, marginBottom: 10 },
  headLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionMark: { width: 4, height: 15, borderRadius: 2, overflow: 'hidden' },
  sectionMarkTop: { flex: 1, backgroundColor: nx.red },
  sectionMarkEnd: { flex: 1, backgroundColor: '#2F5BD3' },
  headTitle: { fontSize: 13.5, fontWeight: '700', color: nx.ink, letterSpacing: 0.2 },
  headCount: { paddingHorizontal: 8, paddingVertical: 2.5, borderRadius: 999, backgroundColor: nx.white, borderWidth: 1, borderColor: '#E4E7EC' },
  headMeta: { fontSize: 11, fontWeight: '600', color: nx.muted },

  // Boarding Pass card
  card: {
    flexGrow: 1,
    overflow: 'hidden',
    backgroundColor: nx.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    shadowColor: '#162033',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  cardHover: { borderColor: '#C9D7FA' },
  cardAccent: { height: 3.5, width: '100%' },
  cardBody: { paddingHorizontal: 13, paddingTop: 11, paddingBottom: 11, gap: 9 },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  timeCol: { flex: 1, minWidth: 0 },
  time: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: nx.ink },
  date: { fontSize: 11, lineHeight: 15, color: nx.muted, marginTop: 1 },
  statusChip: { maxWidth: '48%', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1 },
  statusText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', textAlign: 'center' },
  customerStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 9,
    paddingVertical: 6.5,
    borderRadius: 10,
    backgroundColor: '#FFF9FA',
    borderWidth: 1,
    borderColor: '#F7CDD3',
  },
  customerIcon: { width: 22, height: 22, borderRadius: 7, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  customerName: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, fontWeight: '700', color: nx.ink },
  customerPhone: { fontSize: 11, lineHeight: 15, fontWeight: '600', color: nx.muted },
  routeBox: {
    flexDirection: 'row',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: nx.page,
    borderWidth: 1,
    borderColor: '#E9ECF1',
  },
  rail: { width: 12, alignItems: 'center', paddingVertical: 3 },
  dotPickup: { width: 9, height: 9, borderRadius: 4.5, backgroundColor: nx.green, borderWidth: 2, borderColor: '#D6EEE2' },
  railDashes: { flex: 1, justifyContent: 'space-evenly', alignItems: 'center', marginVertical: 2 },
  railDash: { width: 2, height: 3, borderRadius: 1, backgroundColor: '#CBD5E1' },
  dotDrop: { width: 9, height: 9, borderRadius: 4.5, backgroundColor: nx.red, borderWidth: 2, borderColor: '#FFE0E4' },
  stops: { flex: 1, minWidth: 0, justifyContent: 'space-between', gap: 10 },
  stopText: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: nx.ink },
  viaText: { fontSize: 11, lineHeight: 15, color: nx.muted, marginTop: 1 },
  facts: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  meta: { flex: 1, minWidth: 0, fontSize: 11, lineHeight: 15, color: nx.muted },
  factBadges: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 0 },
  fleetPill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: '#EEF3FF', borderWidth: 1, borderColor: '#C9D7FA' },
  fleetPillText: { fontSize: 10, lineHeight: 14, fontWeight: '700', color: '#2F5BD3' },
  codePill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, backgroundColor: nx.page, borderWidth: 1, borderColor: '#E4E7EC' },
  codeText: { fontSize: 10, lineHeight: 14, fontWeight: '700', color: nx.text },
  stub: { backgroundColor: '#FAFAFB' },
  stubCut: { flexDirection: 'row', alignItems: 'center', height: 14, marginTop: -7, overflow: 'visible' },
  notchLeft: { width: 14, height: 14, borderRadius: 7, backgroundColor: nx.page, borderWidth: 1, borderColor: '#E4E7EC', marginLeft: -7 },
  notchRight: { width: 14, height: 14, borderRadius: 7, backgroundColor: nx.page, borderWidth: 1, borderColor: '#E4E7EC', marginRight: -7 },
  stubDashes: { flex: 1, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 6, overflow: 'hidden' },
  stubDash: { width: 4, height: 1, backgroundColor: '#DCE2EC' },
  stubRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 13, paddingTop: 4, paddingBottom: 11 },
  payoutCol: { flex: 1, minWidth: 0 },
  amount: { fontSize: 16, lineHeight: 20, fontWeight: '700', letterSpacing: -0.4, color: nx.ink },
  amountFleet: { fontSize: 13.5, lineHeight: 18, letterSpacing: -0.2, color: nx.green },
  caption: { fontSize: 10.5, lineHeight: 14, color: nx.muted, marginTop: 1 },
  detailsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: nx.redSoft,
    borderWidth: 1,
    borderColor: '#F7CDD3',
  },
  detailsBtnHover: { backgroundColor: '#FFE4E8' },
  detailsBtnText: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: nx.red },
});
