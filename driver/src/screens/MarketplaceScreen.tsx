// Bookings, laid out like NESAM Partner's duty list: one toolbar (trip type, pickup date, My bids), then every open duty
// as a ticket, earliest pickup first. Advance bookings are listed online or offline; on-demand local duties join them
// only while the driver can take one. A vendor driver sees the Outstation Round Trips they may request from their fleet.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/nx/Text';
import { NxIcon, type NxIconName } from '../components/nx/Icon';
import { nx } from '../theme/nx';
import { useNavigation } from '@react-navigation/native';
import { useDriverData } from '../context/DriverData';
import { NxScreen, useShell } from '../components/nx/Shell';
import { NxGrid, useLayout } from '../components/nx/layout';
import { NxButton, NxEmpty, NxInfo, NxTextButton, isHovered } from '../components/nx/primitives';
import { DateFilterDialog, DutyCard, DutyDialog, MyBidsDialog, TypeFilterDialog, useDutyFeed, type DutyIntent } from '../components/nx/Duties';
import { useMyBids } from '../hooks/useMyBids';
import { usePresence } from '../hooks/usePresence';
import type { MarketplaceOffer } from '../types/driver';
import { isVendorDriver } from '../utils/driverRole';
import { goTab } from '../navigation/navItems';

export default function MarketplaceScreen() {
  const navigation = useNavigation();
  const { notify } = useShell();
  const { account, activeTrip, offersError, myBookingsOffers, pendingTripRequestBookingIds } = useDriverData();
  const { driver, vehicle } = account;
  const presence = usePresence(notify);
  const { mode } = useLayout();
  const phone = mode !== 'sidebar' && mode !== 'rail';
  const vendorDriver = isVendorDriver(driver);
  const [showAll, setShowAll] = useState(false);
  const [dateFilter, setDateFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  const [bidsOpen, setBidsOpen] = useState(false);
  const myBids = useMyBids(driver.id);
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
  const feed = useDutyFeed(showAll, dateFilter, typeFilter);
  const filtered = dateFilter !== 'all' || typeFilter !== 'all';
  const clear = () => { setDateFilter('all'); setTypeFilter('all'); };
  const goOnline = () => void presence.change('Online');
  const openTrip = () => { if (activeTrip) navigation.navigate('TripFlow', { bookingId: activeTrip.id }); };

  // Why on-demand duties are missing from the list, with the way to get them.
  const gate = vendorDriver ? (
    <Strip icon="car" text="Local pickups and hourly rentals run from Local Duty." action="Open" onPress={() => goTab('Local')} />
  ) : !presence.online ? (
    <Strip icon="power" text="You’re offline. Go online to see local duties." action="Go online" busy={presence.busy} onPress={goOnline} />
  ) : activeTrip ? (
    <Strip icon="trip" text="Local duties return after your current trip." action="Open trip" onPress={openTrip} />
  ) : null;

  let body: React.ReactNode;
  if (feed.visible.length) {
    body = (
      <NxGrid columns={phone ? 1 : 2} gap={14}>
        {feed.visible.map((o) => (
          <DutyCard key={o.id} offer={o} pending={pendingTripRequestBookingIds.has(o.id)} requestOnly={vendorDriver} onOpen={(i) => openDuty(o, i)} />
        ))}
      </NxGrid>
    );
  } else if (filtered && feed.pool.length) {
    body = <NoDuties title="No duties match your filters" message="Choose another trip type or pickup date." live={false} action={<NxButton title="Clear filters" variant="secondary" compact onPress={clear} />} />;
  } else if (vendorDriver) {
    body = <NxEmpty icon="trip" title="No round trips open to request" message="An Outstation Round Trip your fleet has not yet assigned appears here. Request it and your fleet decides." />;
  } else if (!presence.online) {
    body = <NxEmpty icon="power" title="You’re offline" message="Go online to view, bid on and accept duties in real time. Your assigned trips stay available." action={<NxButton title="Go online" trailingIcon="arrow" loading={presence.busy} onPress={goOnline} />} />;
  } else if (activeTrip) {
    body = <NxEmpty icon="trip" title="Finish your current trip" message="Open duties appear here again once your active trip is complete." action={<NxButton title="Open current trip" trailingIcon="arrow" onPress={openTrip} />} />;
  } else {
    body = <NoDuties title="No duties available at present" message="New duties will appear here automatically. Please keep the app open and stay online." live={!offersError} />;
  }

  return (
    <NxScreen subtitle={vendorDriver ? `${feed.visible.length} round trip${feed.visible.length === 1 ? '' : 's'} open to request.` : `${feed.visible.length} open dut${feed.visible.length === 1 ? 'y' : 'ies'} for you.`}>
      {/* One toolbar: trip type, pickup date and My bids, so the first duty starts near the top. */}
      <View style={[styles.toolbar, phone && styles.toolbarPhone]}>
        <ToolSelect icon={phone ? undefined : 'list'} label={typeFilter === 'all' ? 'All trips' : typeFilter} accessibilityLabel="Filter duties by trip type" onPress={() => setTypeOpen(true)} style={phone ? styles.fill : styles.wide} />
        <ToolSelect icon={phone ? undefined : 'calendar'} label={dateFilter === 'all' ? 'All dates' : dateFilter} accessibilityLabel="Filter duties by pickup date" onPress={() => setFilterOpen(true)} style={phone ? styles.fill : styles.wide} />
        {phone ? null : <View style={{ flex: 1 }} />}
        {/* A vendor driver only requests trips; bidding is for owner-drivers. */}
        {vendorDriver ? null : (
          <Pressable onPress={() => setBidsOpen(true)} accessibilityRole="button" style={(s) => [styles.control, isHovered(s) && styles.controlHover]}>
            <Text style={styles.controlText} numberOfLines={1}>{`My bids${myBids.pending.length ? ` (${myBids.pending.length})` : ''}`}</Text>
          </Pressable>
        )}
      </View>
      {filtered ? <View style={styles.link}><NxTextButton title="Clear filters" onPress={clear} /></View> : null}
      {gate && (vendorDriver || feed.visible.length) ? gate : null}
      {offersError ? <NxInfo tone="red" style={{ marginTop: 0, marginBottom: 14 }}>{offersError}</NxInfo> : null}
      {body}
      {/* Duties for other vehicle categories stay one tap away. */}
      {!vendorDriver && feed.otherCategories > 0 ? (
        <View style={styles.more}>
          <NxTextButton
            title={showAll ? `Show only ${vehicle.vehicleType || 'my vehicle'} duties` : `Show other vehicle categories (${feed.otherCategories})`}
            onPress={() => { setShowAll((v) => !v); clear(); }}
          />
        </View>
      ) : null}
      <DutyDialog
        offer={detail}
        scheduled={vendorDriver || scheduled}
        requestOnly={vendorDriver}
        pending={detail ? pendingTripRequestBookingIds.has(detail.id) : false}
        intent={intent}
        onClose={() => setDetail(null)}
        onAccepted={vendorDriver ? undefined : (o) => navigation.navigate('TripFlow', { bookingId: o.bookingId || o.id })}
      />
      <TypeFilterDialog visible={typeOpen} onClose={() => setTypeOpen(false)} types={feed.types} value={typeFilter} onChange={setTypeFilter} />
      <MyBidsDialog visible={bidsOpen} onClose={() => setBidsOpen(false)} bids={myBids.bids} loaded={myBids.loaded} />
      <DateFilterDialog visible={filterOpen} onClose={() => setFilterOpen(false)} dates={feed.dates} value={dateFilter} onChange={setDateFilter} />
    </NxScreen>
  );
}

/** A slim toolbar field that opens its pick-one list. Phones drop the icon. */
function ToolSelect({ icon, label, onPress, accessibilityLabel, style }: { icon?: NxIconName; label: string; onPress: () => void; accessibilityLabel: string; style: object }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${accessibilityLabel}: ${label}`} style={(s) => [styles.control, style, isHovered(s) && styles.controlHover]}>
      {icon ? <NxIcon name={icon} size={15} color={nx.muted} /> : null}
      <Text style={[styles.controlText, styles.grow]} numberOfLines={1}>{label}</Text>
      <View style={{ transform: [{ rotate: '90deg' }] }}>
        <NxIcon name="chevron" size={12} color={nx.muted} />
      </View>
    </Pressable>
  );
}

/** One slim line above the list: what is missing from it and the button that brings it. */
function Strip({ icon, text, action, onPress, busy }: { icon: NxIconName; text: string; action: string; onPress: () => void; busy?: boolean }) {
  return (
    <View style={styles.strip}>
      <NxIcon name={icon} size={15} color={nx.red} />
      <Text style={styles.stripText}>{text}</Text>
      <NxButton title={action} variant="secondary" compact loading={busy} onPress={onPress} />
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
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  // The page pads 18 above its content on phones; the toolbar sits close under the header.
  toolbarPhone: { marginTop: -10 },
  fill: { flex: 1, minWidth: 0 },
  wide: { width: 170 },
  grow: { flex: 1, minWidth: 0 },
  control: { minHeight: 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingHorizontal: 11, borderRadius: 10, borderWidth: 1, borderColor: nx.line, backgroundColor: nx.white },
  controlHover: { backgroundColor: nx.page },
  controlText: { fontSize: 12.5, fontWeight: '600', color: nx.ink },
  link: { alignItems: 'flex-end', marginTop: -4, marginBottom: 8 },
  strip: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 6, paddingLeft: 11, paddingRight: 6, marginBottom: 10, borderRadius: 10, borderWidth: 1, borderColor: nx.line, backgroundColor: nx.white },
  stripText: { flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 17, color: nx.muted },
  more: { alignItems: 'center', marginTop: 14 },
  none: { alignItems: 'center', paddingVertical: 36, paddingHorizontal: 24 },
  noneRing: { width: 76, height: 76, borderRadius: 38, borderWidth: 1, borderColor: nx.redBar, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  noneCore: { width: 56, height: 56, borderRadius: 28, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  noneTitle: { fontSize: 15, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  noneText: { fontSize: 12, lineHeight: 19, color: nx.muted, textAlign: 'center', maxWidth: 280, marginTop: 6 },
  live: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 16, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 20, backgroundColor: nx.greenSoft },
  liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: nx.green },
  liveText: { fontSize: 11, fontWeight: '700', color: nx.green },
});
