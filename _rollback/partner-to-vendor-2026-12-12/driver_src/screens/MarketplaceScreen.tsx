// Bookings, laid out like NESAM Partner's duty list: one toolbar (trip type, pickup date, My bids), then every open duty
// as a ticket, earliest pickup first. Advance bookings are listed online or offline; on-demand local duties join them
// only while the driver can take one. A vendor driver sees the same duties and accepts them for their fleet.
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/nx/Text';
import { NxIcon, type NxIconName } from '../components/nx/Icon';
import { nx } from '../theme/nx';
import { useNavigation } from '@react-navigation/native';
import { AccountAlerts } from '../components/nx/AccountAlerts';
import { useDriverData } from '../context/DriverData';
import { NxScreen, useShell } from '../components/nx/Shell';
import { NxGrid, useLayout } from '../components/nx/layout';
import { NxButton, NxEmpty, NxInfo, NxTextButton, isHovered } from '../components/nx/primitives';
import { DateFilterDialog, DutyCard, DutyDialog, MyBidsDialog, TypeFilterDialog, useDutyFeed, type DutyIntent } from '../components/nx/Duties';
import { useMyBids } from '../hooks/useMyBids';
import { usePresence } from '../hooks/usePresence';
import type { MarketplaceOffer } from '../types/driver';
import { isVendorDriver, takesDirectly } from '../utils/driverRole';
import { goToPlace, updateDrivePrefs, useDrivePrefs } from '../services/drivePrefs';
import { byTripOrder } from '../utils/tripName';
import { goTab } from '../navigation/navItems';
import { afterAccept } from '../navigation/afterAccept';

export default function MarketplaceScreen() {
  const navigation = useNavigation();
  const { notify } = useShell();
  const { account, activeTrip, requestsPaused, offersError, myBookingsOffers, pendingTripRequestBookingIds, takenPriority, vehicleMissing, dutyTypesOff: typesOff, officeDutyOff = [] } = useDriverData();
  const { driver } = account;
  const presence = usePresence(notify);
  const { mode } = useLayout();
  const phone = mode !== 'sidebar' && mode !== 'rail';
  const vendorDriver = isVendorDriver(driver);
  const prefs = useDrivePrefs(driver.id);
  const heading = vendorDriver ? null : goToPlace(prefs);
  const stopGoTo = () => void updateDrivePrefs(driver.id, (p) => ({ ...p, goTo: '' }));
  const [dateFilter, setDateFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  const [bidsOpen, setBidsOpen] = useState(false);
  const myBids = useMyBids(driver.id, !!driver.vendorId);
  const [detail, setDetail] = useState<MarketplaceOffer | null>(null);
  const [scheduled, setScheduled] = useState(false);
  const [intent, setIntent] = useState<DutyIntent | undefined>(undefined);
  /** Opens a duty: its details, or straight at "Accept duty" / "Place bid". */
  const openDuty = (o: MarketplaceOffer, i?: DutyIntent) => {
    setIntent(i);
    // An advance booking can be taken offline or during a trip; an on-demand duty cannot.
    setScheduled(myBookingsOffers.some((x) => x.id === o.id));
    setDetail(o);
  };
  const feed = useDutyFeed(dateFilter, typeFilter);
  const filtered = dateFilter !== 'all' || typeFilter !== 'all';
  const clear = () => { setDateFilter('all'); setTypeFilter('all'); };
  const goOnline = () => void presence.change('Online');
  const openTrip = () => { if (activeTrip) navigation.navigate('TripFlow', { bookingId: activeTrip.id }); };

  // Why on-demand duties are missing from the list, with the way to get them.
  const localDutyStrip = <Strip icon="car" text="Local & Rental orders ring on duty" action="Open" onPress={() => goTab('Local')} />;
  const tripPauses = !!activeTrip && requestsPaused !== false;
  const gate = vendorDriver && presence.online ? (
    localDutyStrip
  ) : !presence.online ? (
    <Strip icon="power" text="You’re offline. Go online to see local duties." action="Go online" busy={presence.busy} onPress={goOnline} />
  ) : tripPauses ? (
    <Strip icon="trip" text="Local duties return after your current trip." action="Open trip" onPress={openTrip} />
  ) : localDutyStrip;

  let body: React.ReactNode;
  if (feed.visible.length) {
    body = (
      <NxGrid columns={phone ? 1 : 2} gap={14}>
        {feed.visible.map((o) => (
          <DutyCard key={o.id} offer={o} pending={pendingTripRequestBookingIds.has(o.id)} requestOnly={!takesDirectly(driver, o)} onOpen={(i) => openDuty(o, i)} />
        ))}
      </NxGrid>
    );
  } else if (filtered && feed.pool.length) {
    body = <NoDuties title="No duties match your filters" message="Choose another trip type or pickup date." live={false} action={<NxButton title="Clear filters" variant="secondary" compact onPress={clear} />} />;
  } else if (vendorDriver && vehicleMissing) {
    body = <NxEmpty icon="car" title="No vehicle paired" message="Ask your fleet partner to pair a vehicle with you. Duties for that vehicle’s category then appear here." />;
  } else if (vendorDriver) {
    body = <NxEmpty icon="trip" title="No duties open right now" message="Duties you can accept for your fleet appear here." />;
  } else if (!presence.online) {
    body = <NxEmpty icon="power" title="You’re offline" message="Go online to view, bid on and accept duties in real time. Your assigned trips stay available." action={<NxButton title="Go online" trailingIcon="arrow" loading={presence.busy} onPress={goOnline} />} />;
  } else if (activeTrip && requestsPaused !== false) {
    body = <NxEmpty icon="trip" title="Finish your current trip" message="Open duties appear here again once your active trip is complete." action={<NxButton title="Open current trip" trailingIcon="arrow" onPress={openTrip} />} />;
  } else if (heading) {
    body = <NoDuties title={`No duties towards ${heading.name} right now`} message="Duties on your way appear here automatically. Stop Go-To to see every open duty." live={!offersError} action={<NxButton title="Stop Go-To" variant="secondary" compact onPress={stopGoTo} />} />;
  } else {
    body = <NoDuties title="No duties available at present" message="New duties will appear here automatically. Please keep the app open and stay online." live={!offersError} />;
  }

  return (
    <NxScreen subtitle={`${feed.visible.length} open dut${feed.visible.length === 1 ? 'y' : 'ies'} for you.`}>
      {/* A cash duty to pay for and the outstanding balance come up as popups. */}
      <AccountAlerts />
      {/* Equal blocks on one track: trip type, pickup date and My bids, each label centred. A chosen filter is outlined. */}
      <View style={[styles.bar, phone ? styles.barPhone : styles.barWide]}>
        <ToolSelect on={typeFilter !== 'all'} label={typeFilter === 'all' ? 'All trips' : typeFilter} accessibilityLabel="Filter duties by trip type" onPress={() => setTypeOpen(true)} />
        <ToolSelect on={dateFilter !== 'all'} label={dateFilter === 'all' ? 'All dates' : dateFilter} accessibilityLabel="Filter duties by pickup date" onPress={() => setFilterOpen(true)} />
        {/* A vendor driver only requests trips; bidding is for owner-drivers. */}
        {vendorDriver ? null : (
          <Pressable onPress={() => setBidsOpen(true)} accessibilityRole="button" accessibilityLabel={myBids.pending.length ? `My bids, ${myBids.pending.length}` : 'My bids'} hitSlop={4}
            style={(s) => [styles.segment, styles.bids, s.pressed && { opacity: 0.85 }]}>
            <Text style={styles.bidsText} numberOfLines={1}>My bids</Text>
            {myBids.pending.length ? <View style={styles.count}><Text style={styles.countText}>{myBids.pending.length > 99 ? '99+' : myBids.pending.length}</Text></View> : null}
          </Pressable>
        )}
      </View>
      {filtered ? <View style={styles.link}><NxTextButton title="Clear filters" onPress={clear} /></View> : null}
      {vendorDriver || feed.visible.length || (presence.online && !tripPauses) ? gate : null}
      {offersError ? <NxInfo tone="red" style={{ marginTop: 0, marginBottom: 14 }}>{offersError}</NxInfo> : null}
      {takenPriority?.length ? <NxInfo style={{ marginTop: 0, marginBottom: 14 }}>{`Duty already taken · ${takenPriority.map((t) => t.bookingId).join(', ')}`}</NxInfo> : null}
      {heading && feed.visible.length ? <Strip icon="home" text={`Go-To ${heading.name} is on. Only duties on your way are shown.`} action="Stop" onPress={stopGoTo} /> : null}
      {typesOff.length ? (
        <NxInfo style={{ marginTop: 0, marginBottom: 14 }}>
          {vendorDriver
            ? `The NESAM office has switched off ${[...typesOff].sort(byTripOrder).join(', ')} duties for you. Fleet-assigned trips still appear in My Trips.`
            : officeDutyOff.length
              ? `Not showing ${[...typesOff].sort(byTripOrder).join(', ')} trips. The NESAM office has switched off ${[...officeDutyOff].sort(byTripOrder).join(', ')}; call the office to change that.`
              : `Not showing ${[...typesOff].sort(byTripOrder).join(', ')} trips. Change this with the car button on the Drive page.`}
        </NxInfo>
      ) : null}
      {body}
      <DutyDialog
        offer={detail}
        scheduled={(!!detail && !takesDirectly(driver, detail)) || scheduled}
        requestOnly={!!detail && !takesDirectly(driver, detail)}
        pending={detail ? pendingTripRequestBookingIds.has(detail.id) : false}
        intent={intent}
        onClose={() => setDetail(null)}
        onAccepted={detail && !takesDirectly(driver, detail) ? undefined : afterAccept}
      />
      <TypeFilterDialog visible={typeOpen} onClose={() => setTypeOpen(false)} types={feed.types} value={typeFilter} onChange={setTypeFilter} />
      <MyBidsDialog visible={bidsOpen} onClose={() => setBidsOpen(false)} bids={myBids.bids} loaded={myBids.loaded} />
      <DateFilterDialog visible={filterOpen} onClose={() => setFilterOpen(false)} dates={feed.dates} value={dateFilter} onChange={setDateFilter} />
    </NxScreen>
  );
}

/** A block of the toolbar that opens its pick-one list: the label and its chevron centred together. */
function ToolSelect({ label, on, onPress, accessibilityLabel }: { label: string; on: boolean; onPress: () => void; accessibilityLabel: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${accessibilityLabel}: ${label}`} style={(s) => [styles.segment, (on || isHovered(s)) && styles.segmentOn]}>
      <Text style={styles.segmentText} numberOfLines={1}>{label}</Text>
      <View style={{ transform: [{ rotate: '90deg' }] }}>
        <NxIcon name="chevron" size={10} color={nx.muted} />
      </View>
    </Pressable>
  );
}

/** One slim line above the list: what is missing from it and the button that brings it. */
function Strip({ icon, text, action, onPress, busy }: { icon: NxIconName; text: string; action: string; onPress: () => void; busy?: boolean }) {
  return (
    <View style={styles.strip}>
      <View style={styles.stripIcon}><NxIcon name={icon} size={15} color={nx.red} /></View>
      <Text style={styles.stripText}>{text}</Text>
      <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityLabel={action} accessibilityState={{ busy: !!busy }} hitSlop={8}
        style={(s) => [styles.stripAction, s.pressed && { opacity: 0.75 }]}>
        {busy ? <ActivityIndicator size="small" color={nx.red} /> : <Text style={styles.stripActionText} numberOfLines={1}>{action}</Text>}
      </Pressable>
    </View>
  );
}

/** Nothing to show in the list. `live` says the feed is still listening, so an empty list does not look broken. */
function NoDuties({ title, message, live, action }: { title: string; message: string; live: boolean; action?: React.ReactNode }) {
  return (
    <View style={styles.none}>
      <View style={styles.noneRing}>
        <View style={styles.noneCore}>
          <NxIcon name="trip" size={22} color={nx.red} />
        </View>
      </View>
      <Text style={styles.noneTitle}>{title}</Text>
      <Text style={styles.noneText}>{message}</Text>
      {live ? (
        <View style={styles.live}>
          <View style={styles.liveDot} />
          <Text style={styles.liveText}>Live updates on</Text>
        </View>
      ) : null}
      {action ? <View style={{ marginTop: 14 }}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 4, padding: 4, marginBottom: 8, borderRadius: 13, backgroundColor: '#E9ECF2' },
  // The page pads 18 above its content on phones; 8 is enough above the toolbar.
  barPhone: { marginTop: -10 },
  barWide: { width: '100%', maxWidth: 440 },
  segment: { flex: 1, flexBasis: 0, minWidth: 0, height: 32, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 6, borderWidth: 1.5, borderColor: nx.white, borderRadius: 9, backgroundColor: nx.white },
  segmentOn: { borderColor: nx.red, backgroundColor: nx.redSoft },
  segmentText: { flexShrink: 1, fontSize: 11.5, lineHeight: 16, fontWeight: '700', color: nx.ink, textAlign: 'center', includeFontPadding: false },
  bids: { gap: 5, borderColor: nx.red, backgroundColor: nx.red },
  bidsText: { fontSize: 11.5, lineHeight: 16, fontWeight: '700', color: nx.white, textAlign: 'center', includeFontPadding: false },
  count: { minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.white },
  countText: { fontSize: 9.5, lineHeight: 13, fontWeight: '700', color: nx.red, textAlign: 'center', includeFontPadding: false },
  link: { alignItems: 'flex-end', marginTop: -4, marginBottom: 8 },
  strip: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 46, paddingVertical: 7, paddingHorizontal: 8, marginBottom: 10, borderRadius: 12, borderWidth: 1, borderColor: nx.line, backgroundColor: nx.white },
  stripIcon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.redSoft },
  stripText: { flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 16, fontWeight: '600', color: nx.ink },
  stripAction: { minWidth: 58, height: 28, paddingHorizontal: 12, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.red },
  stripActionText: { fontSize: 11, lineHeight: 15, fontWeight: '700', color: nx.white, textAlign: 'center', includeFontPadding: false },
  none: { alignItems: 'center', paddingVertical: 36, paddingHorizontal: 24 },
  noneRing: { width: 76, height: 76, borderRadius: 38, borderWidth: 1, borderColor: nx.redBar, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  noneCore: { width: 56, height: 56, borderRadius: 28, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  noneTitle: { fontSize: 15, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  noneText: { fontSize: 12, lineHeight: 19, color: nx.muted, textAlign: 'center', maxWidth: 280, marginTop: 6 },
  live: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 16, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 20, backgroundColor: nx.greenSoft },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: nx.green },
  liveText: { fontSize: 11, fontWeight: '700', color: nx.green },
});
