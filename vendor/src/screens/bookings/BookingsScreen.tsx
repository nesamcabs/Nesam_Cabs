// My Trips — accepted duties and the assigned team: one row of stages (Accepted · Upcoming · On Trip · Completed ·
// Cancelled), the service filter, and one card per booking (BookingTicket).
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { Page } from '../../components/shell/Page';
import { Btn, Dropdown, Empty, Feedback, Grid, Strip } from '../../components/kit/core';
import { dayTime, firstPart, numericDate, plate, rupees, stateRoute, timeText, tripTypeLabel } from '../../components/kit/format';
import { goSection } from '../../navigation/navigationRef';
import { assignDeadline } from '../../services/partnerOps';
import type { VendorBooking } from '../../types/operations';
import type { BookingTab, RootStackParamList } from '../../navigation/types';
import { useNow } from '../trips/parts';
import { BookingTicket, Progress, ReleasedCard, TeamBlock, type BookingTicketProps, type Status } from './BookingTicket';
import { liveLabel } from './TripTimeline';
import { payoutOf, STAGE_BADGE, stageOf, type Stage } from './logic';
import { colors } from '../../theme';
import { useWindowWidth } from '../../theme/responsive';

const SERVICES = ['All', 'One Way', 'Round Trip', 'Airport', 'Multicity', 'Local Rental', 'Pickup & Drop'];
const TABS: Stage[] = ['Accepted', 'Upcoming', 'On Trip', 'Completed', 'Cancelled'];
/** Each stage's heading, and what its empty list says. */
const SECTION: Record<Stage, { title: string; empty: string; hint: string }> = {
  Accepted: { title: 'To be assigned', empty: 'No duties awaiting assignment', hint: 'Accepted duties appear here until you assign a driver and a vehicle.' },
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
      <StageRail value={tab} counts={counts} onChange={setTab} />
      {d.openTripRequests.length ? (
        <View style={{ marginBottom: 14 }}>
          <Strip icon="hand-right-outline" title={`${d.openTripRequests.length} round trip ${d.openTripRequests.length === 1 ? 'request' : 'requests'} from your drivers`}
            sub="Approve or decline before the pickup window closes." onPress={() => navigation.navigate('DriverTripRequests')} />
        </View>
      ) : null}
      <View style={styles.head}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.headTitle, xs && { fontSize: 14.5 }]} accessibilityRole="header">{SECTION[tab].title}</Text>
          <Text style={styles.headMeta}>{total} {total === 1 ? 'booking' : 'bookings'}{total > 1 ? (newestFirst ? ' · Latest first' : ' · Earliest first') : ''}</Text>
        </View>
        <Dropdown label="Service type" icon="options-outline" value={service} onChange={setService} options={SERVICES.map((x) => ({ value: x, label: x === 'All' ? 'All services' : x }))} style={styles.filter} />
      </View>
      {d.errors.bookings ? <Feedback tone="error" message={d.errors.bookings} /> : null}
      {total ? (
        <Grid gap={16}>
          {[
            ...list.map((b) => <BookingCard key={b.id} b={b} now={now} />),
            ...released.map((r) => (
              <ReleasedCard key={r.id} code={r.bookingCode} when={`Cancelled on ${dayTime(r.decidedAt)}`} route={r.route} remarks={r.adminReason || undefined}
                rows={[['Reason', r.reasonLabel || '—'], ['Cancellation charge', r.finalPenalty ? rupees(r.finalPenalty) : 'No charge']]} />
            )),
          ]}
        </Grid>
      ) : (
        <Empty
          icon="ticket-outline"
          title={service === 'All' ? SECTION[tab].empty : `No ${service} bookings here`}
          text={service === 'All' ? SECTION[tab].hint : 'Choose All services to see every booking in this list.'}
          action={service !== 'All' ? <Btn kind="secondary" title="Show all services" onPress={() => setService('All')} />
            : tab === 'Accepted' ? <Btn kind="secondary" icon="map-outline" title="Find a duty" onPress={() => goSection('Trips')} /> : undefined}
        />
      )}
    </Page>
  );
}

/** The five stages as one strip: the count over its name. Each takes the room its name needs, so no name is ever cut off. */
function StageRail({ value, counts, onChange }: { value: Stage; counts: Record<Stage, number>; onChange: (s: Stage) => void }) {
  const xs = useWindowWidth() < 360;
  return (
    <View style={styles.rail} accessibilityRole="tablist">
      {TABS.map((id) => {
        const on = id === value;
        return (
          <Pressable key={id} onPress={() => onChange(id)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${id}, ${counts[id]}`}
            style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.stage, hovered && !on && { backgroundColor: colors.bg }, on && styles.stageOn]}>
            <Text style={[styles.stageCount, !counts[id] && { color: colors.faint }, on && { color: colors.primary }]}>{counts[id]}</Text>
            <Text style={[styles.stageName, xs && styles.stageNameSmall, on && { color: colors.primary, fontWeight: '700' }]} numberOfLines={1}>{id}</Text>
            <View style={[styles.stageMark, on && { backgroundColor: colors.primary }]} />
          </Pressable>
        );
      })}
    </View>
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
  const deadline = st === 'Accepted' ? assignDeadline(b.acceptedAt, b.pickupAt, d.ops, b.assignBy) : null;
  const late = !!deadline && deadline.getTime() < now;
  const cancelPending = b.cancellationRequest?.status === 'Pending' || d.requests.some((r) => r.bookingId === b.id && r.type === 'cancellation' && r.status === 'Pending');
  const atPickup = st === 'On Trip' && !b.trip.startedAt && !!b.trip.reachedPickupAt;

  const status: Status = late ? { tone: 'red', title: 'Assignment overdue' }
    : cancelPending ? { tone: 'amber', title: 'Cancellation under review' }
    : st === 'On Trip' ? (atPickup ? { tone: 'blue', title: 'Driver at pickup' } : { tone: 'red', title: STAGE_BADGE[st][0] })
    : { tone: st === 'Accepted' ? 'amber' : st === 'Completed' ? 'green' : st === 'Upcoming' ? 'blue' : 'neutral', title: STAGE_BADGE[st][0] };

  // A duty still to be staffed shows its deadline beside the action. A day that is today or tomorrow is named as such.
  const dayWord = (at: Date) => (numericDate(at) === numericDate(new Date(now)) ? 'Today' : numericDate(at) === numericDate(new Date(now + 86_400_000)) ? 'Tomorrow' : '');
  const by = deadline ? (dayWord(deadline) === 'Today' ? timeText(deadline) : dayTime(deadline)) : '';
  const due: BookingTicketProps['due'] = !deadline ? undefined
    : late ? { tone: 'red', text: `Assignment was due ${by}` }
    : { tone: 'amber', text: `Assign by ${by}`, note: leftText(deadline.getTime() - now) };

  const open = () => navigation.navigate('Booking', { id: b.id });
  const progress = st === 'Upcoming' || st === 'On Trip' ? liveLabel(b)
    : st === 'Completed' && b.trip.totalKm ? `${b.trip.totalKm.toLocaleString('en-IN')} km driven${b.trip.endedAt ? ` · completed ${dayTime(b.trip.endedAt)}` : ''}`
    : '';
  const team = b.driverName || b.vehicleNumber;
  const running = st === 'Upcoming' || st === 'On Trip';
  const day = b.pickupAt ? dayWord(b.pickupAt) : '';

  return (
    <BookingTicket
      status={status}
      code={b.bookingId}
      time={b.pickupAt ? timeText(b.pickupAt) : b.time || '—'}
      date={b.pickupAt ? [day, numericDate(b.pickupAt)].filter(Boolean).join(' · ') : b.date || '—'}
      from={firstPart(b.pickupAddress)}
      to={firstPart(b.dropAddress)}
      region={stateRoute(b.pickupAddress, b.dropAddress)}
      via={b.via?.length ? `Via ${b.via.join(', ')}` : undefined}
      facts={[
        { label: 'Trip', value: tripTypeLabel(b.tripType) },
        { label: 'Distance', value: b.includedKm ? `${b.includedKm.toLocaleString('en-IN')} km` : '' },
        { label: 'Duration', value: b.duration || '' },
        { label: 'Car', value: carName(b.vehicleCategory || 'Vehicle') },
      ]}
      due={due}
      payoutLabel={st === 'Completed' ? 'Trip payout' : st === 'Cancelled' ? 'Agreed payout' : 'Vendor payout'}
      payout={rupees(payoutOf(b))}
      onPress={open}
      accessibilityLabel={`Open booking ${b.bookingId}`}
      action={st === 'Accepted'
        ? { label: 'Assign driver', icon: 'person-add', primary: true, onPress: () => navigation.navigate('Assign', { id: b.id }) }
        : { label: st === 'Completed' ? 'View statement' : 'View details', onPress: open }}
    >
      {team ? <TeamBlock driver={b.driverName} vehicle={b.vehicleNumber ? plate(b.vehicleNumber) : ''} phone={running ? b.driverPhone : ''} progress={progress} live={st === 'On Trip'} />
        : progress ? <Progress text={progress} live={st === 'On Trip'} /> : null}
    </BookingTicket>
  );
}

const styles = StyleSheet.create({
  rail: { flexDirection: 'row', paddingHorizontal: 4, paddingTop: 4, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, marginBottom: 16, overflow: 'hidden' },
  stage: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', alignItems: 'center', paddingTop: 7, paddingHorizontal: 3, borderTopLeftRadius: 10, borderTopRightRadius: 10 },
  stageOn: { backgroundColor: colors.primarySoft },
  stageCount: { fontSize: 18, fontWeight: '700', color: colors.ink, lineHeight: 23 },
  stageName: { fontSize: 11, fontWeight: '500', color: colors.muted },
  stageNameSmall: { fontSize: 9.5, letterSpacing: -0.2 },
  stageMark: { alignSelf: 'stretch', height: 3, borderTopLeftRadius: 3, borderTopRightRadius: 3, marginTop: 6, marginHorizontal: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12 },
  headTitle: { fontSize: 16, fontWeight: '700', color: colors.ink, letterSpacing: -0.3 },
  headMeta: { fontSize: 11.5, color: colors.muted, marginTop: 1 },
  filter: { minHeight: 38, paddingHorizontal: 11, maxWidth: 170, flexShrink: 0 },
});
