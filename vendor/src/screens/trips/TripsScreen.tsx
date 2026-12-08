// Trips — available duties ordered by pickup time (reference qTrips): attention banners,
// trip type / date filters, then duties grouped by pickup day with Accept and Bid actions.
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { useNavigation } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { DutyPayBar } from '../../components/DutyPay';
import { useInbox } from '../../context/Inbox';
import { Page } from '../../components/shell/Page';
import { Btn, Dropdown, Empty, Feedback, Notice, TextLink } from '../../components/kit/core';
import { isoDay, marketType, rupees, weekdayText } from '../../components/kit/format';
import { goSection, openWallet } from '../../navigation/navigationRef';
import { DutyDialogs, DutyRow, OPEN_BID, useNow, type DutyAction } from './parts';
import { useLayout } from '../../theme/responsive';
import { colors } from '../../theme';
import { offerKind, partnerShows } from '../../utils/dutyVisibility';

const TYPES = ['All', 'Local', 'Rental', 'One Way', 'Round Trip', 'Multicity', 'Airport'];

export function TripsScreen() {
  const navigation = useNavigation();
  const d = useVendorData();
  const [listWidth, setListWidth] = useState(0);
  const columns = listWidth >= 1260 ? 3 : listWidth >= 720 ? 2 : 1;
  const { unacknowledged } = useInbox();
  const { wide } = useLayout();
  const [type, setType] = useState('All');
  const [date, setDate] = useState('All');
  const [action, setAction] = useState<DutyAction | null>(null);
  const now = useNow(60000);

  // Every kind of duty the office shows to partners (Rules & Limits). Unless it switches them on, immediate Local and Rental
  // orders go to drivers on duty only.
  const open = useMemo(() => d.marketTrips.filter((t) => partnerShows(d.dutyVisibility, offerKind(t, now))), [d.marketTrips, d.dutyVisibility, now]);
  const dates = useMemo(() => [...new Set(open.map((t) => isoDay(t.pickupMs)).filter(Boolean))].sort().slice(0, 14), [open]);

  const groups = useMemo(() => {
    const list = open
      // Pickup passed or the offer closed: the server refuses these as expired.
      .filter((t) => (!t.pickupMs || t.pickupMs > now || t.rideNow === true) && !(t.cutoffMs && t.cutoffMs < now && t.mode !== 'bid_review'))
      .filter((t) => type === 'All' || marketType(t) === type)
      .filter((t) => date === 'All' || isoDay(t.pickupMs) === date)
      .sort((a, b) => (a.pickupMs || Infinity) - (b.pickupMs || Infinity) || a.bookingId.localeCompare(b.bookingId));
    const map = new Map<string, typeof list>();
    for (const t of list) {
      const k = isoDay(t.pickupMs) || 'later';
      map.set(k, [...(map.get(k) ?? []), t]);
    }
    return [...map.entries()];
  }, [open, type, date, now]);

  const openBids = d.bids.filter((b) => b.status === OPEN_BID);
  const gate = unacknowledged[0] ?? null;
  const pendingAssign = d.awaitingDispatch.length;
  const docAlerts = d.vehicles.filter((v) => v.docStatus === 'Rejected').length + d.drivers.filter((x) => x.docStatus === 'Rejected' || x.approvalStatus === 'Rejected').length;
  const filtered = type !== 'All' || date !== 'All';
  const clear = () => { setType('All'); setDate('All'); };

  return (
    <Page controls={false}>
      <DutyPayBar />
      {gate ? (
        <Notice tone="amber" icon="alert-circle-outline" title="New duty acceptance needs attention" text={`Acknowledge the ${rupees(gate.amount)} penalty notice before accepting a new duty.`} style={{ marginBottom: 12 }}
          action={<Btn kind="secondary" small icon="checkmark-done" title="Acknowledge" onPress={() => navigation.navigate('Penalty', { id: gate.id })} />} />
      ) : null}
      {d.wallet.available < 0 ? (
        <Notice tone="red" icon="wallet-outline" title="Outstanding balance" text={`Your working wallet is ${rupees(d.wallet.available)}. Upcoming earnings settle this first, or pay your dues now.`} style={{ marginBottom: 12 }}
          action={<Btn kind="secondary" small icon="card-outline" title="Pay dues" onPress={() => openWallet()} />} />
      ) : null}
      {pendingAssign || docAlerts ? (
        <View style={styles.quick}>
          {pendingAssign ? <TextLink title={`${pendingAssign} assignment${pendingAssign === 1 ? '' : 's'} pending`} onPress={() => goSection('Bookings', { tab: 'Accepted' })} /> : null}
          {docAlerts ? <TextLink title={`${docAlerts} document alert${docAlerts === 1 ? '' : 's'}`} onPress={() => navigation.navigate('Documents')} /> : null}
        </View>
      ) : null}

      {/* Equal blocks on one track: trip type, pickup date and My bids, each label centred. A chosen filter is outlined. */}
      <View style={[styles.bar, wide && styles.barWide]}>
        <Dropdown bare label="Trip type" value={type} onChange={setType} options={TYPES.map((t) => ({ value: t, label: t === 'All' ? 'All trips' : t }))} style={[styles.segment, type !== 'All' && styles.segmentOn]} />
        <Dropdown bare label="Pickup date" value={date} onChange={setDate} options={[{ value: 'All', label: 'All dates' }, ...dates.map((k) => ({ value: k, label: weekdayText(new Date(`${k}T12:00:00+05:30`)) }))]} style={[styles.segment, date !== 'All' && styles.segmentOn]} />
        <Pressable onPress={() => navigation.navigate('MyBids')} accessibilityRole="button" accessibilityLabel={openBids.length ? `My bids, ${openBids.length}` : 'My bids'} hitSlop={4}
          style={({ pressed }) => [styles.segment, styles.bids, pressed && { opacity: 0.85 }]}>
          <Text style={styles.bidsText} numberOfLines={1}>My bids</Text>
          {openBids.length ? <View style={styles.count}><Text style={styles.countText}>{openBids.length > 99 ? '99+' : openBids.length}</Text></View> : null}
        </Pressable>
      </View>
      {filtered ? <View style={{ marginTop: -4, marginBottom: 8, alignItems: 'flex-end' }}><TextLink title="Clear filters" icon="close" onPress={clear} /></View> : null}

      {d.errors.market ? <Feedback tone="error" message={d.errors.market} /> : null}
      {d.takenPriority.length ? <Feedback tone="error" message={`Duty already taken · ${d.takenPriority.map((t) => t.bookingId).join(', ')}`} /> : null}
      {groups.length === 0 ? (
        <Empty icon="map-outline" title={filtered ? 'No duties for this selection' : 'No duties available right now'}
          text={filtered ? 'Choose another trip type or pickup date.' : 'New duties appear here as soon as NESAM publishes them. You will also get a notification.'}
          action={filtered ? <Btn kind="secondary" icon="options-outline" title="Clear filters" onPress={clear} /> : undefined} />
      ) : (
        // Phones show one ticket to a row; wider screens set them side by side, so a ticket never stretches across the page.
        <View style={styles.list} onLayout={(e) => setListWidth(e.nativeEvent.layout.width)}>
          {groups.flatMap(([, list]) => list).map((t) => (
            <View key={t.id} style={{ width: columns > 1 ? Math.floor((listWidth - 14 * (columns - 1)) / columns) : '100%' }}>
              <DutyRow list trip={t} bid={openBids.find((b) => b.tripId === t.id)} onAction={setAction} />
            </View>
          ))}
        </View>
      )}
      <DutyDialogs action={action} setAction={setAction} onAccepted={() => goSection('Bookings', { tab: 'Accepted' })} />
    </Page>
  );
}

const styles = StyleSheet.create({
  list: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 14 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, padding: 4, marginTop: -2, marginBottom: 8, borderRadius: 13, backgroundColor: '#E9ECF2' },
  barWide: { width: '100%', maxWidth: 440, marginTop: 0 },
  segment: { flex: 1, flexBasis: 0, minWidth: 0 },
  segmentOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  bids: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, height: 32, borderRadius: 9, backgroundColor: colors.primary },
  bidsText: { fontSize: 11.5, lineHeight: 16, fontWeight: '700', color: colors.white, textAlign: 'center', includeFontPadding: false },
  count: { minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  countText: { fontSize: 9.5, lineHeight: 13, fontWeight: '700', color: colors.primary, textAlign: 'center', includeFontPadding: false },
  quick: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 20, marginBottom: 6 },
});
