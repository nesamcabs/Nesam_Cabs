// Fleet — "Drivers and vehicles. One permanent ID each." (reference vVehicles): Vehicles / Drivers tabs with counts,
// search + status filter, linking and document shortcuts, and a card per vehicle or driver. Pending invitations show under Drivers.
import React, { useState } from 'react';
import { Alert, Image, Pressable, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import { Text } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { Page } from '../../components/shell/Page';
import { Avatar, Btn, Dropdown, Empty, Grid, SearchBox, type Tone } from '../../components/kit/core';
import { plate, shortId } from '../../components/kit/format';
import { flash } from '../../components/kit/flash';
import { displayDate } from '../../components/fields';
import { revokeInvite } from '../../services/vendorService';
import { formatPhone } from '../../utils/format';
import { formatName } from '../../utils/names';
import { describeDataError } from '../../utils/retry';
import type { DriverInviteRecord, FleetDriver, FleetVehicle } from '../../types/operations';
import type { FleetTab, RootStackParamList } from '../../navigation/types';
import { docTone, driverDocState, driverMatches, DRIVER_FILTERS, titleCaseName, vehicleDocsFor, vehicleMatches, vehicleState, VEHICLE_FILTERS, type VehicleState } from './logic';
import { daysUntil } from '../../utils/wallet';
import { partnerRules } from '../../utils/partnerRules';
import { SwapPanel } from './LinkingAndDocs';
import { linkIsOpen } from '../../services/partnerLinks';
import { partnerReason } from '../../components/fleet/RejectedDocs';
import { colors, fontFamily } from '../../theme';
import { useLayout } from '../../theme/responsive';

/** Background and text colour of a card's document line, by tone. */
const DOC_COLORS: Record<Tone, [string, string]> = {
  neutral: ['#F6F7F9', '#6F7785'],
  green: ['#E9F7EF', '#167A50'],
  amber: ['#FFF5DE', '#946000'],
  red: ['#FFF1F1', '#C8171D'],
  blue: ['#EEF3FF', '#2F5BD3'],
};

/** Our own red line icons for the four top buttons, each on a white tile. */
const TOP_ICONS = {
  vehicles: require('../../../assets/fleet/vehicles-red.png'),
  drivers: require('../../../assets/fleet/drivers-red.png'),
  add: { vehicle: require('../../../assets/fleet/add-vehicle-red.png'), driver: require('../../../assets/fleet/add-driver-red.png') },
  swap: require('../../../assets/fleet/swap.png'),
};

export function FleetScreen() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<RootStackParamList, 'Fleet'>>();
  const d = useVendorData();
  const { wide } = useLayout();
  const [tab, setTab] = useState<FleetTab>(route.params?.tab ?? 'Vehicles');
  const [seen, setSeen] = useState(route.params?.tab);
  if (route.params?.tab !== seen) { setSeen(route.params?.tab); if (route.params?.tab) setTab(route.params.tab); }
  // The Swap panel opens under the buttons on this page; arriving with a `swap` token (from the Profile / Helpdesk menus) opens it too.
  const [swapOpen, setSwapOpen] = useState(!!route.params?.swap);
  const [swapSeen, setSwapSeen] = useState(route.params?.swap);
  if (route.params?.swap !== swapSeen) {
    setSwapSeen(route.params?.swap);
    if (route.params?.swap) {
      setSwapOpen(true);
      // A "linking requests" link names no kind: when only driver requests are open, it lands on Drivers, where they are listed.
      const openKinds = d.links.filter(linkIsOpen).map((l) => l.kind);
      if (openKinds.length && !openKinds.includes('vehicle')) setTab('Drivers');
    }
  }
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const vehicles = tab === 'Vehicles';

  const vList = d.vehicles.filter((v) => vehicleMatches(v, search, filter));
  const dList = d.drivers.filter((x) => driverMatches(x, search, filter));
  // The server keeps an invitation after the driver signs up: one whose mobile is already in the fleet is not listed again.
  const joined = new Set(d.drivers.map((x) => x.phone.replace(/\D/g, '').slice(-10)));
  const pending = d.invites.filter((i) => !joined.has(i.phone.slice(-10)));
  const invites = !vehicles && filter === 'All' && !search ? pending : [];
  const shown = vehicles ? vList.length : dList.length + invites.length;
  const switchTab = (t: FleetTab) => { setTab(t); setFilter('All'); setSwapOpen(false); };
  const tabItems = [
    { id: 'Vehicles' as const, count: d.vehicles.length, icon: TOP_ICONS.vehicles },
    { id: 'Drivers' as const, count: d.drivers.length + pending.length, icon: TOP_ICONS.drivers },
  ];
  const noun = vehicles ? 'vehicle' : 'driver';
  const waiting = d.actionLinks.filter((l) => l.kind === noun).length;

  // Status filter: a slim button to the right of the search box, the same height as it.
  const statusFilter = (
    <Dropdown pill active={filter !== 'All'} label="Fleet status" icon="funnel-outline" value={filter} onChange={setFilter} options={(vehicles ? VEHICLE_FILTERS : DRIVER_FILTERS).map((x) => ({ value: x, label: x === 'All' ? 'All Status' : x }))} style={{ minHeight: 38 }} />
  );

  const revoke = (phone: string) =>Alert.alert('Withdraw invitation?', `${formatPhone(phone)} will no longer be linked to your fleet when they register.`, [
    { text: 'Keep', style: 'cancel' },
    { text: 'Withdraw', style: 'destructive', onPress: () => { revokeInvite(phone).then(() => flash('Invitation withdrawn.'), (e: unknown) => flash(describeDataError(e), 'error')); } },
  ]);

  return (
    <Page>
      {/* One card, four buttons: the two tabs with their counts, a divider, then Add and Swap for the open tab. */}
      <View style={[styles.topCard, wide && styles.topCardWide]}>
        <View style={styles.topTabs} accessibilityRole="tablist">
          {tabItems.map((t) => (
            <FleetTile key={t.id} role="tab" label={t.id} a11y={`${t.id}, ${t.count}`} icon={t.icon}
              filled={t.id === tab} active={t.id === tab} badge={t.count} onPress={() => switchTab(t.id)} />
          ))}
        </View>
        <View style={styles.topDivider} />
        <FleetTile role="button" label="Add" a11y={`Add ${noun}`} icon={TOP_ICONS.add[noun]}
          onPress={() => navigation.navigate('FleetAdd', { kind: noun })} />
        <FleetTile role="button" label="Swap" a11y={waiting ? `Swap ${noun}, ${waiting} awaiting action` : `Swap ${noun}`} icon={TOP_ICONS.swap}
          open={swapOpen} active={swapOpen} badge={waiting ? (waiting > 9 ? '9+' : waiting) : undefined} alert onPress={() => setSwapOpen((o) => !o)} />
      </View>
      {/* While Swap is open it has the page to itself; closing it brings the fleet's own list back. */}
      {swapOpen ? <SwapPanel kind={vehicles ? 'vehicle' : 'driver'} onClose={() => setSwapOpen(false)} /> : (<>
      {/* Search and the status filter share one line; the counts are already on the tabs above. */}
      <View style={[styles.findRow, wide && { marginBottom: 20 }]}>
        <SearchBox value={search} onChange={setSearch} placeholder={wide ? (vehicles ? 'Registration, Car ID or model' : 'Name, mobile, DL or Driver ID') : vehicles ? 'Search vehicle' : 'Search driver'} />
        <View style={styles.findFilter}>{statusFilter}</View>
      </View>
      {shown === 0 ? (
        <Empty icon={vehicles ? 'car-sport-outline' : 'people-outline'}
          title={search || filter !== 'All' ? `No matching ${vehicles ? 'vehicles' : 'drivers'}` : vehicles ? 'No vehicles in your fleet yet' : 'No drivers in your fleet yet'}
          text={search || filter !== 'All' ? 'Try another search or status. Add a new ID or link an existing one.' : vehicles ? 'Register your vehicle with its documents, or link one already on NESAM.' : 'Invite a new driver by mobile number, or link a driver already on NESAM.'}
          action={<Btn icon="add" title={vehicles ? 'Add vehicle' : 'Add driver'} onPress={() => navigation.navigate('FleetAdd', { kind: vehicles ? 'vehicle' : 'driver' })} />} />
      ) : (
        <Grid gap={10}>
          {vehicles
            ? vList.map((v) => <VehicleCard key={v.id} v={v} />)
            : [
                ...dList.map((x) => <DriverCard key={x.id} x={x} />),
                ...invites.map((i) => <InviteCard key={i.phone} i={i} onRemove={() => revoke(i.phone)} />),
              ]}
        </Grid>
      )}
      </>)}
    </Page>
  );
}

/** One of the four top buttons: an icon tile with its name under it. `badge` is a tab's count, or (with `alert`) what waits in Swap. */
function FleetTile({ label, a11y, icon, filled, active, open, badge, alert, onPress, role }: {
  label: string; a11y: string; icon: ImageSourcePropType; filled?: boolean; active?: boolean; open?: boolean;
  badge?: number | string; alert?: boolean; onPress: () => void; role: 'tab' | 'button';
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole={role} accessibilityState={role === 'tab' ? { selected: filled } : { expanded: open }} accessibilityLabel={a11y}
      style={({ pressed }) => [styles.tile, pressed && { opacity: 0.8 }]}>
      <View style={[styles.tileBox, filled && styles.tileFilled, open && styles.tileOpen]}>
        <Image source={icon} style={styles.tileIcon} accessibilityIgnoresInvertColors />
        {badge !== undefined ? (
          <View style={[styles.tileBadge, alert && styles.tileBadgeAlert]}><Text style={[styles.tileBadgeText, alert && { color: colors.white }]}>{badge}</Text></View>
        ) : null}
      </View>
      <Text style={[styles.tileText, active && { color: colors.primary }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

/** Each vehicle status has one colour (text, soft background) and one icon, used by its seal mark, status chip and reason line. */
const VEHICLE_LOOK: Record<VehicleState, { fg: string; soft: string; icon: React.ComponentProps<typeof Ionicons>['name'] }> = {
  Active: { fg: '#167A50', soft: '#E9F7EF', icon: 'shield-checkmark-outline' },
  Suspended: { fg: '#B4460E', soft: '#FFF0E6', icon: 'ban-outline' },
  Inactive: { fg: '#5F6775', soft: '#F1F2F5', icon: 'pause-circle-outline' },
  Dispute: { fg: '#6D3FC4', soft: '#F3EEFC', icon: 'warning-outline' },
  Rejected: { fg: '#C8171D', soft: '#FFF1F1', icon: 'close-circle-outline' },
  Waiting: { fg: '#2F5BD3', soft: '#EEF3FF', icon: 'hourglass-outline' },
  Expired: { fg: '#C8171D', soft: '#FFF1F1', icon: 'alert-circle-outline' },
  'Expiry soon': { fg: '#946000', soft: '#FFF5DE', icon: 'time-outline' },
};

type MeterTone = 'green' | 'amber' | 'red' | 'blue' | 'grey';
/** The value colour of one paper on the meter. */
const METER_COLORS: Record<MeterTone, string> = { green: '#167A50', amber: '#946000', red: '#C8171D', blue: '#2F5BD3', grey: '#6F7785' };
const METER_URLS = { insuranceExpiry: 'insuranceDocUrl', permitExpiry: 'statePermitDocUrl', fitnessExpiry: 'fitnessDocUrl' } as const;
const daysText = (days: number) => (days === 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`);

/** One cell for each dated paper: what the office decided while it is under review, and the days left once approved. */
function paperMeter(v: FleetVehicle): { label: string; value: string; tone: MeterTone }[] {
  return vehicleDocsFor(v).map((doc) => {
    const label = doc.key === 'fitnessExpiry' ? 'FC' : doc.label;
    if (v.docStatus === 'Rejected') {
      const verdict = v.docVerdicts?.[v[METER_URLS[doc.key]]];
      if (!verdict) return { label, value: 'Not cleared', tone: 'grey' };
      return verdict.ok ? { label, value: 'Checked', tone: 'green' } : { label, value: 'Rejected', tone: 'red' };
    }
    if (v.docStatus !== 'Approved') return { label, value: 'Checking', tone: 'blue' };
    const days = daysUntil(v[doc.key]);
    if (days === null) return { label, value: 'No date', tone: 'grey' };
    if (days < 0) return { label, value: 'Expired', tone: 'red' };
    return { label, value: daysText(days), tone: days <= partnerRules().expiryWarningDays ? 'amber' : 'green' };
  });
}

function VehicleCard({ v }: { v: FleetVehicle }) {
  const navigation = useNavigation();
  const state = vehicleState(v);
  const look = VEHICLE_LOOK[state];
  // Approved and fit for duties. An expired, held or disputed vehicle does not carry the mark.
  const approved = state === 'Active' || state === 'Expiry soon';
  // The amber days already say a paper is expiring, so an approved vehicle just reads Approved.
  const tone = approved ? VEHICLE_LOOK.Active : look;
  const mark = approved ? 'Approved' : state === 'Waiting' ? 'In review' : state;
  // Why a held or rejected vehicle is so; the meter cannot say it. The other statuses need no line.
  const reason = state === 'Suspended' ? (v.status === 'Active' ? 'Suspended by NESAM' : 'Suspended by NESAM · no duties')
    : state === 'Dispute' ? (v.status === 'Active' ? 'Dispute open with NESAM' : 'On hold for a dispute · no duties')
    : state === 'Inactive' ? (v.status === 'Maintenance' ? 'Under repair · no duties' : 'Out of service · no duties')
    : state === 'Rejected' ? partnerReason(v.rejectionReason) || 'Upload a new document for review.'
    : '';
  const papers = paperMeter(v);
  return (
    // The whole card opens the details: a button inside it would be a <button> in a <button> on the web.
    <Pressable onPress={() => navigation.navigate('Vehicle', { id: v.id })} accessibilityRole="button"
      accessibilityLabel={[`Vehicle ${v.vehicleNumber}`, mark, reason, ...papers.map((p) => `${p.label} ${p.value}`)].filter(Boolean).join(', ')}
      style={({ pressed }) => [styles.card, styles.vehicleCard, { borderLeftWidth: 4, borderLeftColor: tone.fg }, pressed && { opacity: 0.85 }]}>
      {/* Dense row: a status-coloured edge and car icon, the number, model and driver, three small bars for the papers, and the status at the right. */}
      <View style={styles.vehicleHead}>
        <View style={[styles.vehicleIcon, { backgroundColor: tone.soft }]}>
          <Ionicons name={v.category === 'Bike' ? 'bicycle' : 'car-sport'} size={24} color={tone.fg} />
        </View>
        <View style={styles.cardInfo}>
          <Text style={styles.vehiclePlate} numberOfLines={1}>{plate(v.vehicleNumber)}</Text>
          <Text style={styles.vehicleSub} numberOfLines={1}>{[[v.make, v.model].filter(Boolean).join(' ') || 'Model not recorded', v.category].filter(Boolean).join(' · ')}</Text>
          <Text style={[styles.vehicleDriver, !v.assignedDriverName && styles.footTextAlone]} numberOfLines={1}>{v.assignedDriverName ? titleCaseName(v.assignedDriverName) : '+ Pair a driver'}</Text>
          <View style={styles.paperBars}>
            {papers.map((p) => <View key={p.label} style={[styles.paperBar, { backgroundColor: METER_COLORS[p.tone] }]} />)}
          </View>
        </View>
        <View style={styles.vehicleSide}>
          <View style={[styles.statusPill, { backgroundColor: tone.soft }]}>
            <Text style={[styles.chipText, { color: tone.fg }]} numberOfLines={1}>{mark}</Text>
          </View>
          <Text style={styles.footId}>{shortId(v.id, 'NSM-CAR').replace(/^NSM-CAR-/, '')}</Text>
        </View>
      </View>
      {reason ? <Text style={[styles.reason, { color: look.fg }]} numberOfLines={2}>{reason}</Text> : null}
    </Pressable>
  );
}

function DriverCard({ x }: { x: FleetDriver }) {
  const navigation = useNavigation();
  const state = driverDocState(x);
  const suspended = x.fleetStatus === 'Suspended';
  const text = state === 'Rejected' ? 'Driver documents rejected'
    : state === 'Waiting for approval' ? 'Waiting for approval'
    : !x.licenseExpiry ? `Licence ${state.toLowerCase()}`
    : `Licence ${state === 'Expired' ? 'expired' : state === 'Expiring soon' ? 'expires' : 'valid until'} ${displayDate(x.licenseExpiry)}`;
  const presence = suspended ? 'Suspended' : x.presenceStatus || 'Active';
  const name = formatName(x.name);
  const car = x.assignedVehicleNumber ? plate(x.assignedVehicleNumber) : 'No vehicle';
  return (
    <DriverShape label={[`Driver ${name}`, presence, text, car].join(', ')} onPress={() => navigation.navigate('Driver', { id: x.id })}
      name={name} lines={[`${formatPhone(x.phone)}${x.rating ? ` · ★ ${x.rating.toFixed(1)}` : ''}`, `DL · ${x.licenseNumber || '—'}`]}
      chip={{ label: presence, tone: suspended ? 'red' : presence === 'On Trip' ? 'blue' : presence === 'Online' || presence === 'Active' ? 'green' : 'neutral' }}
      id={shortId(x.id, 'NSM-DR')} note={{ tone: docTone(state), text }}>
      <View style={styles.footItem}><Ionicons name="car-outline" size={13} color="#6F7785" /><Text style={x.assignedVehicleNumber ? styles.footStrong : styles.footText} numberOfLines={1}>{car}</Text></View>
      <Ionicons name="chevron-forward" size={14} color="#A3A9B4" />
    </DriverShape>
  );
}

/**
 * The one shape of a driver card, joined or still invited: initials and identity with the status chip (and ID) at the right,
 * then one foot with where the documents stand and, after it, whatever the card adds.
 */
function DriverShape({ label, onPress, name, lines, chip, id, note, children }: {
  label: string; onPress?: () => void; name: string; lines: string[]; chip: { label: string; tone: Tone };
  id?: string; note: { tone: Tone; text: string }; children: React.ReactNode;
}) {
  const [soft, strong] = DOC_COLORS[chip.tone];
  const fg = DOC_COLORS[note.tone][1];
  const body = (
    <>
      <View style={styles.cardHead}>
        <Avatar name={name} size={40} />
        <View style={styles.cardInfo}>
          <Text style={styles.driverName} numberOfLines={2}>{name}</Text>
          {lines.map((line) => <Text key={line} style={styles.driverSub} numberOfLines={1}>{line}</Text>)}
        </View>
        <View style={styles.cardSide}>
          <View style={[styles.chip, styles.sideChip, { backgroundColor: soft, borderColor: `${strong}33` }]}>
            <Text style={[styles.chipText, { color: strong }]} numberOfLines={1}>{chip.label}</Text>
          </View>
          {id ? <Text style={styles.footId}>{id}</Text> : null}
        </View>
      </View>
      <View style={{ flex: 1 }} />
      <View style={styles.cardFoot}>
        <View style={[styles.footItem, { flex: 1 }]}>
          <Ionicons name={note.tone === 'green' ? 'shield-checkmark-outline' : note.tone === 'red' ? 'alert-circle-outline' : 'time-outline'} size={13} color={fg} />
          <Text style={[styles.docText, { color: fg }]} numberOfLines={3}>{note.text}</Text>
        </View>
        {children}
      </View>
    </>
  );
  // A joined driver's whole card opens the details. An invitation has no details, only its own button in the foot.
  return onPress
    ? <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>{body}</Pressable>
    : <View style={styles.card}>{body}</View>;
}

/** A driver who has not joined yet, in the same shape as a driver card: identity, where the invitation stands, and a way to take it back. */
function InviteCard({ i, onRemove }: { i: DriverInviteRecord; onRemove: () => void }) {
  const rejected = i.approval === 'Rejected';
  const approved = i.approval === 'Approved';
  const tone: Tone = approved ? 'green' : rejected ? 'red' : 'amber';
  const text = approved ? 'Waiting for driver app sign-in'
    : rejected ? partnerReason(i.rejectionReason) || 'Not approved. Remove and add again with correct details.'
    : 'Waiting for NESAM approval';
  const action = rejected ? 'Remove' : 'Withdraw';
  const name = i.name ? formatName(i.name) : 'New driver';
  return (
    <DriverShape label={name} name={name} lines={[formatPhone(i.phone)]}
      chip={{ label: approved ? 'Approved' : rejected ? 'Rejected' : 'New', tone }} note={{ tone, text }}>
      <Pressable onPress={onRemove} hitSlop={12} accessibilityRole="button" accessibilityLabel={`${action} ${i.name ? name : formatPhone(i.phone)}`}
        style={({ pressed }) => [styles.footItem, pressed && { opacity: 0.7 }]}>
        <Text style={styles.footAction}>{action}</Text>
        <Ionicons name="close" size={13} color={colors.primary} />
      </Pressable>
    </DriverShape>
  );
}

const styles = StyleSheet.create({
  // The card of four buttons. On desktop it stays a compact card in the middle.
  topCard: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 4, marginBottom: 10, borderRadius: 18, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: colors.white },
  topCardWide: { alignSelf: 'center', width: '100%', maxWidth: 560, marginBottom: 16 },
  topTabs: { flex: 2, flexDirection: 'row' },
  topDivider: { width: 1, height: 48, backgroundColor: '#E9ECF1' },
  findRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  // As wide as its text, but a long status never squeezes the search box away.
  findFilter: { flexShrink: 0, maxWidth: '50%' },
  tile: { flex: 1, minWidth: 0, alignItems: 'center', gap: 6 },
  tileBox: { width: 52, height: 52, borderRadius: 17, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.primaryBorder, backgroundColor: colors.white },
  tileFilled: { borderWidth: 2, borderColor: colors.primary },
  tileOpen: { borderWidth: 1.5, borderColor: colors.primary },
  tileIcon: { width: 34, height: 34 },
  tileText: { fontFamily, fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.ink },
  tileBadge: { position: 'absolute', top: -5, right: -6, minWidth: 19, height: 19, borderRadius: 10, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.white },
  tileBadgeAlert: { backgroundColor: colors.primary },
  tileBadgeText: { fontFamily, fontSize: 10.5, lineHeight: 13, fontWeight: '700', color: colors.primary },
  driverName: { fontFamily, fontSize: 13, lineHeight: 17, fontWeight: '700', color: colors.ink },
  driverSub: { fontFamily, fontSize: 10.5, lineHeight: 14, color: colors.muted },
  footAction: { fontFamily, fontSize: 11.5, fontWeight: '700', color: colors.primary },
  card: { flexGrow: 1, minWidth: 0, backgroundColor: colors.white, borderWidth: 1, borderColor: '#E9ECF1', borderRadius: 14, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 11, paddingTop: 9, paddingBottom: 9 },
  cardInfo: { flex: 1, minWidth: 0 },
  // The status chip and the ID stand at the right, level with the name.
  cardSide: { alignSelf: 'stretch', alignItems: 'flex-end', justifyContent: 'space-between', gap: 4 },
  sideChip: { alignSelf: 'flex-end', marginTop: 0 },
  docText: { flex: 1, fontFamily, fontSize: 11, fontWeight: '600', lineHeight: 16 },
  // Vehicle card: the sealed vehicle with its number and status, one box for the dated papers, then the driver.
  vehicleCard: { borderRadius: 16, shadowColor: '#162033', shadowOpacity: 0.07, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  vehicleHead: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 11, paddingTop: 9, paddingBottom: 9 },
  vehicleIcon: { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  vehicleSide: { alignSelf: 'stretch', alignItems: 'flex-end', justifyContent: 'space-between', gap: 4 },
  statusPill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 99 },
  paperBars: { flexDirection: 'row', gap: 5, marginTop: 5 },
  paperBar: { width: 24, height: 5, borderRadius: 3 },
  vehiclePlate: { fontFamily, fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.ink, letterSpacing: 0.4 },
  vehicleSub: { fontFamily, fontSize: 10.5, lineHeight: 15, color: colors.muted },
  chip: { alignSelf: 'flex-start', marginTop: 3, paddingHorizontal: 8, paddingVertical: 1, borderRadius: 7, borderWidth: 1 },
  chipText: { fontFamily, fontSize: 10, lineHeight: 14, fontWeight: '700' },
  reason: { fontFamily, fontSize: 10.5, lineHeight: 14, fontWeight: '600', paddingHorizontal: 11, paddingBottom: 6 },
  vehicleDriver: { fontFamily, fontSize: 11.5, lineHeight: 16, fontWeight: '600', color: colors.ink },
  cardFoot: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36, paddingHorizontal: 11, paddingVertical: 5, borderTopWidth: 1, borderTopColor: '#F1F2F5' },
  footTextAlone: { color: colors.primary, fontWeight: '700' },
  footItem: { flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  footStrong: { fontFamily, fontSize: 11.5, fontWeight: '600', color: colors.ink },
  footText: { fontFamily, fontSize: 11.5, color: '#6F7785', flexShrink: 1 },
  footId: { fontFamily, fontSize: 9.5, fontWeight: '600', letterSpacing: 0.6, color: '#A3A9B4' },
});
