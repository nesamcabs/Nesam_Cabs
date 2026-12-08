// My Trips — accepted duties and the assigned team: the stages as stops on one road (Accepted · Upcoming · On Trip ·
// Completed · Cancelled), the service filter, and one card per booking (BookingTicket).
import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { DutyPayBar } from '../../components/DutyPay';
import { Page } from '../../components/shell/Page';
import { Btn, Dropdown, Feedback, Grid, Strip } from '../../components/kit/core';
import { dayTime, fullStop, numericDate, placeTitle, plate, rupees, stateRoute, timeText, tripTypeLabel } from '../../components/kit/format';
import { goSection } from '../../navigation/navigationRef';
import { assignDeadline, opsFor, serviceKindOf } from '../../services/partnerOps';
import type { VendorBooking } from '../../types/operations';
import type { BookingTab, RootStackParamList } from '../../navigation/types';
import { useNow } from '../trips/parts';
import { BookingTicket, ReleasedCard, type Status } from './BookingTicket';
import { OpenBookingCard } from './OpenBookingCard';
import { liveLabel } from './TripTimeline';
import { EmptyRoad, PastTrips, StageRoad } from './TripRoad';
import { payoutOf, STAGE_BADGE, stageOf, type Stage } from './logic';
import { colors } from '../../theme';
import { useWindowWidth } from '../../theme/responsive';

const SERVICES = ['All', 'Local', 'Rental', 'One Way', 'Round Trip', 'Multicity', 'Airport'];
/** Each stage's heading, and what its empty list says. */
const SECTION: Record<Stage, { title: string; empty: string; hint: string }> = {
  Accepted: { title: 'To be assigned', empty: 'No duties awaiting assignment', hint: 'Accept a duty, then assign your driver and car here.' },
  Upcoming: { title: 'Scheduled trips', empty: 'No scheduled trips', hint: 'Duties with a confirmed driver and vehicle appear here.' },
  'On Trip': { title: 'Trips in progress', empty: 'No trips in progress', hint: 'A trip appears here once the driver reaches the pickup.' },
  Completed: { title: 'Completed trips', empty: 'No completed trips', hint: 'Finished trips and their statements appear here.' },
  Cancelled: { title: 'Cancelled trips', empty: 'No cancelled trips', hint: 'Cancelled duties and any charges appear here.' },
};

export function BookingsScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<RootStackParamList, 'Bookings'>>();
  const d = useVendorData();
  const [tab, setTab] = useState<BookingTab>(route.params?.tab ?? 'Accepted');
  const [seen, setSeen] = useState(route.params?.tab);
  if (route.params?.tab !== seen) { setSeen(route.params?.tab); if (route.params?.tab) setTab(route.params.tab); }
  const [service, setService] = useState('All');
  const now = useNow(30000);

  const counts = useMemo(() => {
    const c: Record<Stage, number> = { Accepted: 0, Upcoming: 0, 'On Trip': 0, Completed: 0, Cancelled: 0 };
    for (const b of d.bookings) c[stageOf(b)]++;
    return c;
  }, [d.bookings]);

  const list = d.bookings
    .filter((b) => stageOf(b) === tab)
    .filter((b) => service === 'All' || tripTypeLabel(b.tripType) === service)
    .sort((a, b) => (tab === 'Completed' || tab === 'Cancelled' ? -1 : 1) * ((a.pickupAt?.getTime() ?? 0) - (b.pickupAt?.getTime() ?? 0)));
  const released = tab === 'Cancelled' ? d.requests.filter((r) => r.type === 'cancellation' && r.status === 'Approved' && !d.bookings.some((b) => b.id === r.bookingId)) : [];
  const total = list.length + released.length;
  const newestFirst = tab === 'Completed' || tab === 'Cancelled';
  const xs = useWindowWidth() < 360;

  return (
    <Page>
      <DutyPayBar />
      <StageRoad value={tab} counts={counts} onChange={setTab} />
      {d.openTripRequests.length ? (
        <View style={{ marginBottom: 14 }}>
          <Strip icon="hand-right-outline" title={`${d.openTripRequests.length} Round Trip ${d.openTripRequests.length === 1 ? 'request' : 'requests'} from your drivers`}
            sub="Approve or decline before the pickup window closes." onPress={() => navigation.navigate('DriverTripRequests')} />
        </View>
      ) : null}
      <View style={styles.head}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.headTitle, xs && { fontSize: 14.5 }]} accessibilityRole="header">{SECTION[tab].title}</Text>
          {total ? <Text style={styles.headMeta}>{total} {total === 1 ? 'booking' : 'bookings'}{total > 1 ? (newestFirst ? ' · Latest first' : ' · Earliest first') : ''}</Text> : null}
        </View>
        <Dropdown label="Service type" icon="options-outline" value={service} onChange={setService} options={SERVICES.map((x) => ({ value: x, label: x === 'All' ? 'All services' : x }))} style={styles.filter} />
      </View>
      {d.errors.bookings ? <Feedback tone="error" message={d.errors.bookings} /> : null}
      {total ? (
        <Grid gap={8}>
          {[
            ...list.map((b) => <BookingCard key={b.id} b={b} now={now} />),
            ...released.map((r) => (
              <ReleasedCard key={r.id} code={r.bookingCode} when={`Cancelled on ${dayTime(r.decidedAt)}`} route={r.route} remarks={r.adminReason || undefined}
                rows={[['Reason', r.reasonLabel || '—'], ['Cancellation charge', r.finalPenalty ? rupees(r.finalPenalty) : 'No charge']]} />
            )),
          ]}
        </Grid>
      ) : (
        <>
          <EmptyRoad
            title={service === 'All' ? SECTION[tab].empty : `No ${service} bookings here`}
            text={service === 'All' ? SECTION[tab].hint : 'Choose All services to see every booking in this list.'}
            action={service !== 'All' ? <Btn kind="secondary" title="Show all services" onPress={() => setService('All')} small />
              : tab === 'Accepted' ? <Btn icon="search" title="Find a duty" onPress={() => goSection('Trips')} small /> : undefined}
          />
          {tab === 'Completed' || tab === 'Cancelled' ? null : <PastTrips counts={counts} onChange={setTab} />}
        </>
      )}
    </Page>
  );
}

/** "45 min left", "3 hr 20 min left", "2 days left". */
function leftText(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} min left`;
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 24) return r ? `${h} hr ${r} min left` : `${h} hr left`;
  const days = Math.round(h / 24);
  return `${days} day${days === 1 ? '' : 's'} left`;
}

/** "Hatchback" for a category stored in capitals; any other spelling as it is. */
const carName = (name: string) => (name === name.toUpperCase() ? name.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : name);

export function BookingCard({ b, now }: { b: VendorBooking; now: number }) {
  const navigation = useNavigation();
  const d = useVendorData();
  const st = stageOf(b);
  const deadline = st === 'Accepted' ? assignDeadline(b.acceptedAt, b.pickupAt, opsFor(d.ops, serviceKindOf(b.tripType)), b.assignBy) : null;
  const late = !!deadline && deadline.getTime() < now;
  const cancelPending = b.cancellationRequest?.status === 'Pending' || d.requests.some((r) => r.bookingId === b.id && r.type === 'cancellation' && r.status === 'Pending');
  const atPickup = st === 'On Trip' && !b.trip.startedAt && !!b.trip.reachedPickupAt;

  const status: Status = late ? { tone: 'red', title: 'Assignment overdue' }
    : cancelPending ? { tone: 'amber', title: 'Cancellation under review' }
    : st === 'On Trip' ? (atPickup ? { tone: 'blue', title: 'Driver at pickup' } : { tone: 'red', title: STAGE_BADGE[st][0] })
    : { tone: st === 'Accepted' ? 'amber' : st === 'Completed' ? 'green' : st === 'Upcoming' ? 'blue' : 'neutral', title: STAGE_BADGE[st][0] };

  // A day that is today or tomorrow is named as such.
  const dayWord = (at: Date) => (numericDate(at) === numericDate(new Date(now)) ? 'Today' : numericDate(at) === numericDate(new Date(now + 86_400_000)) ? 'Tomorrow' : '');

  const open = () => navigation.navigate('Booking', { id: b.id });
  // The card's one status line: what needs attention first, else the time left to assign, else how the trip is going.
  const progress = st === 'Upcoming' || st === 'On Trip' ? liveLabel(b)
    : st === 'Completed' && b.trip.totalKm ? `${b.trip.totalKm.toLocaleString('en-IN')} km driven`
    : '';
  const line: Status = late || cancelPending ? status
    : deadline ? { tone: 'amber', title: `${leftText(deadline.getTime() - now)} to assign` }
    : { tone: status.tone, title: progress || status.title };
  const team = [b.driverName, b.vehicleNumber ? plate(b.vehicleNumber) : ''].filter(Boolean).join(' · ');
  // Only an interstate trip needs its states named ("TN-KL").
  const region = stateRoute(b.pickupAddress, b.dropAddress);
  const day = b.pickupAt ? dayWord(b.pickupAt) : '';

  // A duty still to be done is complete on this card; there is no second page to open.
  if (st === 'Accepted' || st === 'Upcoming' || st === 'On Trip') {
    const ops = opsFor(d.ops, serviceKindOf(b.tripType));
    return (
      <OpenBookingCard
        b={b}
        status={line}
        time={b.pickupAt ? timeText(b.pickupAt) : b.time || '—'}
        date={b.pickupAt ? day || numericDate(b.pickupAt) : b.date || '—'}
        stops={[fullStop(b.pickupAddress), ...(b.via ?? []), fullStop(b.dropAddress)]}
        meta={[tripTypeLabel(b.tripType), b.includedKm ? `${b.includedKm.toLocaleString('en-IN')} km` : '', b.duration, carName(b.vehicleCategory || 'Vehicle'), region.includes('-') ? region : ''].filter(Boolean).join(' · ')}
        team={team || undefined}
        payout={rupees(payoutOf(b))}
        deadline={deadline ? `${late ? 'Assignment deadline missed' : `Assign by ${dayTime(deadline)}`}${ops.assignmentDeadlineOn ? ` · Missing it: ${rupees(d.ops.missedAssignmentPenalty)} after office review` : ''}` : undefined}
        cancelPending={cancelPending}
      />
    );
  }

  return (
    <BookingTicket
      status={line}
      code={b.bookingId}
      time={b.pickupAt ? timeText(b.pickupAt) : b.time || '—'}
      date={b.pickupAt ? day || numericDate(b.pickupAt) : b.date || '—'}
      from={placeTitle(b.pickupAddress)}
      to={placeTitle(b.dropAddress)}
      via={b.via?.length ? `Via ${b.via.join(', ')}` : undefined}
      meta={[tripTypeLabel(b.tripType), b.includedKm ? `${b.includedKm.toLocaleString('en-IN')} km` : '', b.duration,
        carName(b.vehicleCategory || 'Vehicle'), region.includes('-') ? region : ''].filter(Boolean).join(' · ')}
      team={team || undefined}
      payoutLabel={st === 'Completed' ? 'Trip payout' : st === 'Cancelled' ? 'Agreed payout' : 'Vendor payout'}
      payout={rupees(payoutOf(b))}
      onPress={open}
      accessibilityLabel={`Open booking ${b.bookingId}`}
    />
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  headTitle: { fontSize: 16, fontWeight: '700', color: colors.ink, letterSpacing: -0.3 },
  headMeta: { fontSize: 11.5, color: colors.muted, marginTop: 1 },
  filter: { minHeight: 38, paddingHorizontal: 11, maxWidth: 170, flexShrink: 0 },
});
