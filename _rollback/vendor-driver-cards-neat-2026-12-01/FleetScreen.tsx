// Fleet — "Drivers and vehicles. One permanent ID each." (reference vVehicles): Vehicles / Drivers tabs with counts,
// search + status filter, linking and document shortcuts, and a card per vehicle or driver. Pending invitations show under Drivers.
import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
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
import { NesamStrip } from '../../components/kit/NesamStrip';

/** Background and text colour of a card's document line, by tone. */
const DOC_COLORS: Record<Tone, [string, string]> = {
  neutral: ['#F6F7F9', '#6F7785'],
  green: ['#E9F7EF', '#167A50'],
  amber: ['#FFF5DE', '#946000'],
  red: ['#FFF0F2', '#B81C2A'],
  blue: ['#EEF3FF', '#2F5BD3'],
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
  const tabItems = [{ id: 'Vehicles' as const, label: 'Vehicles', count: d.vehicles.length }, { id: 'Drivers' as const, label: 'Drivers', count: d.drivers.length + pending.length }];
  const noun = vehicles ? 'vehicle' : 'driver';
  // Add and Swap: two small pills side by side; on desktop they sit at the right end of the tab row.
  const actions = (
    <View style={[styles.actionRow, wide && { flex: 1, marginTop: 0, marginBottom: 0 }]}>
      <FleetAction icon="add" label={`Add ${noun}`} onPress={() => navigation.navigate('FleetAdd', { kind: vehicles ? 'vehicle' : 'driver' })} />
      <FleetAction icon="swap-horizontal" label={`Swap ${noun}`} count={d.actionLinks.filter((l) => l.kind === noun).length} open={swapOpen} onPress={() => setSwapOpen((o) => !o)} />
    </View>
  );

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
      <View style={wide ? styles.topWide : undefined}>
        <FleetSwitch value={tab} onChange={switchTab} items={tabItems} style={wide ? { flex: 1 } : undefined} />
        {actions}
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

/**
 * The one shape all four top buttons share, so they line up exactly: a round slot at the left, the name in the true middle,
 * and an equal slot at the right (empty unless there is something waiting). `filled` is the open tab; `open` marks Swap
 * while its panel shows.
 */
function FleetPill({ label, lead, tail, filled, open, onPress, role, a11y }: {
  label: string; lead: React.ReactNode; tail?: React.ReactNode; filled?: boolean; open?: boolean; onPress: () => void; role: 'tab' | 'button'; a11y: string;
}) {
  return (
    <Pressable onPress={onPress} hitSlop={{ top: 4, bottom: 4 }} accessibilityRole={role} accessibilityState={role === 'tab' ? { selected: filled } : { expanded: open }} accessibilityLabel={a11y}
      style={({ pressed }) => [styles.pill, open && styles.pillOpen, filled && styles.pillFilled, pressed && { opacity: 0.8 }]}>
      <View style={[styles.pillLead, filled && { backgroundColor: colors.white }]}>{lead}</View>
      <Text style={[styles.pillText, filled && { color: colors.white }]} numberOfLines={1}>{label}</Text>
      <View style={styles.pillTail}>{tail}</View>
    </Pressable>
  );
}

/** The Vehicles / Drivers tabs: each count sits in the round slot. */
function FleetSwitch({ items, value, onChange, style }: { items: { id: FleetTab; label: string; count: number }[]; value: FleetTab; onChange: (t: FleetTab) => void; style?: object }) {
  return (
    <View style={[styles.pillRow, style]} accessibilityRole="tablist">
      {items.map((t) => (
        <FleetPill key={t.id} role="tab" label={t.label} a11y={`${t.label}, ${t.count}`} filled={t.id === value} onPress={() => onChange(t.id)}
          lead={<Text style={styles.pillLeadText}>{t.count}</Text>} />
      ))}
    </View>
  );
}

/** Add and Swap: the icon sits in the round slot, a waiting count in the right one. */
function FleetAction({ icon, label, onPress, count, open }: { icon: 'add' | 'swap-horizontal'; label: string; onPress: () => void; count?: number; open?: boolean }) {
  return (
    <FleetPill role="button" label={label} a11y={count ? `${label}, ${count} awaiting action` : label} open={open} onPress={onPress}
      lead={<Ionicons name={icon} size={14} color={colors.primary} />}
      tail={count ? <View style={styles.pillCount}><Text style={styles.pillCountText}>{count > 9 ? '9+' : count}</Text></View> : null} />
  );
}

/** The compact driver card, kept plain: initials and identity, the document line as coloured text, then presence, pairing and ID. */
function FleetCard({ label, onPress, lead, children, doc, status, pairIcon, pair, id }: {
  label: string; onPress: () => void; lead?: React.ReactNode; children: React.ReactNode;
  doc: { tone: Tone; text: string; right?: string };
  status?: { label: string; color: string }; pairIcon: 'person-outline' | 'car-outline'; pair: string; id: string;
}) {
  const fg = DOC_COLORS[doc.tone][1];
  return (
    // The whole card opens the details: a button inside it would be a <button> in a <button> on the web.
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>
      <View style={styles.cardHead}>
        {lead}
        <View style={styles.cardInfo}>{children}</View>
        <Ionicons name="chevron-forward" size={16} color="#A3A9B4" />
      </View>
      <View style={styles.docLine}>
        <Ionicons name={doc.tone === 'green' ? 'shield-checkmark-outline' : doc.tone === 'red' ? 'alert-circle-outline' : 'time-outline'} size={12} color={fg} />
        <Text style={[styles.docText, { color: fg }]} numberOfLines={2}>{doc.text}</Text>
        {doc.right ? <Text style={[styles.docRight, { color: fg }]}>{doc.right}</Text> : null}
      </View>
      <View style={{ flex: 1 }} />
      <View style={styles.cardFoot}>
        {status ? (
          <>
            <View style={styles.footItem}><View style={[styles.dot, { backgroundColor: status.color }]} /><Text style={styles.footStrong}>{status.label}</Text></View>
            <View style={styles.footDivider} />
          </>
        ) : null}
        <View style={[styles.footItem, { flex: 1 }]}><Ionicons name={pairIcon} size={13} color="#6F7785" /><Text style={styles.footText} numberOfLines={1}>{pair}</Text></View>
        <Text style={styles.footId}>{id}</Text>
      </View>
    </Pressable>
  );
}

/** Each vehicle status has one colour (text, soft background) and one icon, used by its seal mark, status chip and reason line. */
const VEHICLE_LOOK: Record<VehicleState, { fg: string; soft: string; icon: React.ComponentProps<typeof Ionicons>['name'] }> = {
  Active: { fg: '#167A50', soft: '#E9F7EF', icon: 'shield-checkmark-outline' },
  Suspended: { fg: '#B4460E', soft: '#FFF0E6', icon: 'ban-outline' },
  Inactive: { fg: '#5F6775', soft: '#F1F2F5', icon: 'pause-circle-outline' },
  Dispute: { fg: '#6D3FC4', soft: '#F3EEFC', icon: 'warning-outline' },
  Rejected: { fg: '#B81C2A', soft: '#FFF0F2', icon: 'close-circle-outline' },
  Waiting: { fg: '#2F5BD3', soft: '#EEF3FF', icon: 'hourglass-outline' },
  Expired: { fg: '#B81C2A', soft: '#FFF0F2', icon: 'alert-circle-outline' },
  'Expiry soon': { fg: '#946000', soft: '#FFF5DE', icon: 'time-outline' },
};

type MeterTone = 'green' | 'amber' | 'red' | 'blue' | 'grey';
/** The value colour of one paper on the meter. */
const METER_COLORS: Record<MeterTone, string> = { green: '#167A50', amber: '#946000', red: '#B81C2A', blue: '#2F5BD3', grey: '#6F7785' };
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
  const sealIcon = approved ? 'checkmark-circle' : state === 'Waiting' ? 'time' : look.icon;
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
      style={({ pressed }) => [styles.card, styles.vehicleCard, pressed && { opacity: 0.85 }]}>
      <NesamStrip />
      {/* The vehicle in a dashed seal, as on the profile; the small mark on it and the chip say where the vehicle stands. */}
      <View style={styles.vehicleHead}>
        <View style={styles.seal}>
          <View style={styles.sealDisc}><Ionicons name={v.category === 'Bike' ? 'bicycle' : 'car-sport'} size={19} color={colors.white} /></View>
          <View style={styles.sealMark}><Ionicons name={sealIcon} size={approved ? 19 : 16} color={tone.fg} /></View>
        </View>
        <View style={styles.cardInfo}>
          <Text style={styles.vehiclePlate} numberOfLines={1}>{plate(v.vehicleNumber)}</Text>
          <Text style={styles.vehicleSub} numberOfLines={1}>{[[v.make, v.model].filter(Boolean).join(' ') || 'Model not recorded', v.category, v.seatingCapacity ? `${v.seatingCapacity} ${v.seatingCapacity === 1 ? 'seat' : 'seats'}` : ''].filter(Boolean).join(' · ')}</Text>
          <View style={[styles.chip, { backgroundColor: tone.soft, borderColor: `${tone.fg}40` }]}>
            <Text style={[styles.chipText, { color: tone.fg }]} numberOfLines={1}>{mark}</Text>
          </View>
        </View>
      </View>
      {reason ? <Text style={[styles.reason, { color: look.fg }]} numberOfLines={2}>{reason}</Text> : null}
      {/* One soft box for the dated papers, parted by dashed lines. */}
      <View style={styles.meter}>
        {papers.map((p, i) => (
          <React.Fragment key={p.label}>
            {i ? <View style={styles.cut}>{Array.from({ length: 5 }, (_, n) => <View key={n} style={styles.cutDash} />)}</View> : null}
            <View style={styles.cell}>
              <Text style={styles.cellLabel} numberOfLines={1}>{p.label}</Text>
              <Text style={[styles.cellValue, { color: METER_COLORS[p.tone] }]} numberOfLines={1}>{p.value}</Text>
            </View>
          </React.Fragment>
        ))}
      </View>
      <View style={{ flex: 1 }} />
      {/* With no driver the foot turns soft red and asks for one, so a car that still needs a driver stands out. */}
      <View style={[styles.vehicleFoot, !v.assignedDriverName && styles.vehicleFootAlone]}>
        {v.assignedDriverName
          ? <Ionicons name="person-circle" size={22} color="#6F7785" />
          : <View style={styles.addDriver}><Ionicons name="person-add" size={12} color={colors.white} /></View>}
        <Text style={[styles.vehicleDriver, !v.assignedDriverName && styles.footTextAlone]} numberOfLines={1}>{v.assignedDriverName ? titleCaseName(v.assignedDriverName) : 'Pair a driver'}</Text>
        <Text style={styles.footId}>{shortId(v.id, 'NSM-CAR')}</Text>
        <Ionicons name="chevron-forward" size={14} color={v.assignedDriverName ? '#A3A9B4' : colors.primary} />
      </View>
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
  return (
    <FleetCard label={`Driver ${x.name}`} onPress={() => navigation.navigate('Driver', { id: x.id })}
      lead={<Avatar name={x.name} size={36} />}
      doc={{ tone: docTone(state), text }}
      status={{ label: presence, color: suspended ? colors.danger : presence === 'On Trip' ? '#2F5BD3' : presence === 'Online' || presence === 'Active' ? colors.success : '#A3A9B4' }}
      pairIcon="car-outline" pair={x.assignedVehicleNumber ? plate(x.assignedVehicleNumber) : 'No paired vehicle'} id={shortId(x.id, 'NSM-DR')}>
      <Text style={styles.driverName} numberOfLines={1}>{x.name}</Text>
      <Text style={styles.driverSub} numberOfLines={1}>{formatPhone(x.phone)}{x.rating ? ` · ★ ${x.rating.toFixed(1)}` : ''}</Text>
      <Text style={styles.driverSub} numberOfLines={1}>DL · {x.licenseNumber || '—'}</Text>
    </FleetCard>
  );
}

/** A driver who has not joined yet, in the same small shape as a driver card: identity, where the invitation stands, and a way to take it back. */
function InviteCard({ i, onRemove }: { i: DriverInviteRecord; onRemove: () => void }) {
  const rejected = i.approval === 'Rejected';
  const approved = i.approval === 'Approved';
  const tone: Tone = approved ? 'green' : rejected ? 'red' : 'amber';
  const fg = DOC_COLORS[tone][1];
  const text = approved ? 'Approved · waiting for driver app sign-in'
    : rejected ? partnerReason(i.rejectionReason) || 'Not approved. Remove and add again with correct details.'
    : 'Waiting for NESAM approval';
  const action = rejected ? 'Remove' : 'Withdraw';
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Avatar name={i.name || i.phone.slice(-4)} size={36} />
        <View style={styles.cardInfo}>
          <Text style={styles.driverName} numberOfLines={1}>{i.name || 'New driver'}</Text>
          <Text style={styles.driverSub} numberOfLines={1}>{formatPhone(i.phone)}</Text>
          {i.licenseNumber ? <Text style={styles.driverSub} numberOfLines={1}>DL · {i.licenseNumber}</Text> : null}
        </View>
      </View>
      <View style={styles.docLine}>
        <Ionicons name={approved ? 'shield-checkmark-outline' : rejected ? 'alert-circle-outline' : 'time-outline'} size={12} color={fg} />
        <Text style={[styles.docText, { color: fg }]} numberOfLines={3}>{text}</Text>
      </View>
      <View style={{ flex: 1 }} />
      <View style={styles.cardFoot}>
        <View style={[styles.footItem, { flex: 1 }]}><Ionicons name="person-add-outline" size={13} color="#6F7785" /><Text style={styles.footText} numberOfLines={1}>New driver</Text></View>
        <Pressable onPress={onRemove} hitSlop={12} accessibilityRole="button" accessibilityLabel={`${action} ${i.name || formatPhone(i.phone)}`}
          style={({ pressed }) => [styles.footItem, pressed && { opacity: 0.7 }]}>
          <Text style={styles.footAction}>{action}</Text>
          <Ionicons name="close" size={13} color={colors.primary} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The same 8 px gap across and down; on desktop the two pairs share one row, so all four stay equal.
  topWide: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 },
  pillRow: { flexDirection: 'row', gap: 8 },
  findRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  // As wide as its text, but a long status never squeezes the search box away.
  findFilter: { flexShrink: 0, maxWidth: '50%' },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 8, marginBottom: 10 },
  pill: { flex: 1, minWidth: 0, height: 36, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 4, borderRadius: 999, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.white },
  pillOpen: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  pillFilled: { backgroundColor: colors.primary, borderColor: colors.primary },
  pillLead: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  pillLeadText: { fontFamily, fontSize: 11.5, lineHeight: 15, fontWeight: '700', color: colors.primary },
  pillText: { flex: 1, minWidth: 0, fontFamily, fontSize: 12, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  pillTail: { width: 26, alignItems: 'center', justifyContent: 'center' },
  pillCount: { minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  pillCountText: { fontFamily, fontSize: 9.5, lineHeight: 12, fontWeight: '700', color: colors.white },
  driverName: { fontFamily, fontSize: 13, lineHeight: 17, fontWeight: '700', color: colors.ink },
  driverSub: { fontFamily, fontSize: 10.5, lineHeight: 14, color: colors.muted },
  footAction: { fontFamily, fontSize: 11.5, fontWeight: '700', color: colors.primary },
  card: { flexGrow: 1, minWidth: 0, backgroundColor: colors.white, borderWidth: 1, borderColor: '#E9ECF1', borderRadius: 14, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 10, paddingTop: 7, paddingBottom: 4 },
  cardInfo: { flex: 1, minWidth: 0 },
  plate: { fontFamily, fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.ink, letterSpacing: 0.2 },
  sub: { fontFamily, fontSize: 11, lineHeight: 16, color: colors.muted },
  docLine: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingBottom: 5 },
  docText: { flex: 1, fontFamily, fontSize: 11, fontWeight: '600', lineHeight: 16 },
  docRight: { fontFamily, fontSize: 11, fontWeight: '700' },
  // Vehicle card: the sealed vehicle with its number and status, one box for the dated papers, then the driver.
  vehicleCard: { borderRadius: 16, shadowColor: '#162033', shadowOpacity: 0.07, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  vehicleHead: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 11, paddingTop: 9, paddingBottom: 9 },
  seal: { width: 48, height: 48, borderRadius: 24, borderWidth: 2, borderStyle: 'dashed', borderColor: '#E58B97', alignItems: 'center', justifyContent: 'center' },
  sealDisc: { width: 37, height: 37, borderRadius: 19, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  sealMark: { position: 'absolute', right: -4, bottom: -3, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  vehiclePlate: { fontFamily, fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.ink, letterSpacing: 0.4 },
  vehicleSub: { fontFamily, fontSize: 10.5, lineHeight: 15, color: colors.muted },
  chip: { alignSelf: 'flex-start', marginTop: 3, paddingHorizontal: 8, paddingVertical: 1, borderRadius: 7, borderWidth: 1 },
  chipText: { fontFamily, fontSize: 10, lineHeight: 14, fontWeight: '700' },
  reason: { fontFamily, fontSize: 10.5, lineHeight: 14, fontWeight: '600', paddingHorizontal: 11, paddingBottom: 6 },
  meter: { flexDirection: 'row', marginHorizontal: 10, marginBottom: 9, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: '#FFF8F9' },
  cell: { flex: 1, minWidth: 0, alignItems: 'center', paddingHorizontal: 3 },
  // The dashed line between two papers, drawn as dashes so it looks the same on Android and the web.
  cut: { width: 1.5, justifyContent: 'space-between', paddingVertical: 1 },
  cutDash: { width: 1.5, height: 4, borderRadius: 1, backgroundColor: '#F2B8C1' },
  cellLabel: { fontFamily, fontSize: 10, lineHeight: 14, color: colors.muted },
  cellValue: { fontFamily, fontSize: 12, lineHeight: 17, fontWeight: '700' },
  vehicleFoot: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 38, paddingLeft: 11, paddingRight: 9, borderTopWidth: 1, borderTopColor: '#F1F2F5' },
  vehicleFootAlone: { backgroundColor: colors.primarySoft, borderTopColor: colors.primaryBorder },
  addDriver: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  vehicleDriver: { flex: 1, minWidth: 0, fontFamily, fontSize: 11.5, fontWeight: '600', color: colors.ink },
  cardFoot: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 5, borderTopWidth: 1, borderTopColor: '#F1F2F5' },
  footTextAlone: { color: colors.primary, fontWeight: '700' },
  footItem: { flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  footStrong: { fontFamily, fontSize: 11.5, fontWeight: '600', color: colors.ink },
  footDivider: { width: 1, height: 12, backgroundColor: '#E3E5EA' },
  footText: { fontFamily, fontSize: 11.5, color: '#6F7785', flexShrink: 1 },
  footId: { fontFamily, fontSize: 9.5, fontWeight: '600', letterSpacing: 0.6, color: '#A3A9B4' },
});
