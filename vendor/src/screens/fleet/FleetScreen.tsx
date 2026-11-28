// Fleet — "Drivers and vehicles. One permanent ID each." (reference vVehicles): Vehicles / Drivers tabs with counts,
// search + status filter, linking and document shortcuts, and a card per vehicle or driver. Pending invitations show under Drivers.
import React, { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { Page } from '../../components/shell/Page';
import { ActionButton, Avatar, Badge, Between, Btn, CarImage, Dropdown, Empty, Grid, Panel, SearchBox, SectionLine, Small, Tabs, TextLink, Toolbar, type Tone } from '../../components/kit/core';
import { plate, shortId } from '../../components/kit/format';
import { flash } from '../../components/kit/flash';
import { displayDate } from '../../components/fields';
import { revokeInvite } from '../../services/vendorService';
import { formatPhone } from '../../utils/format';
import { describeDataError } from '../../utils/retry';
import type { FleetDriver, FleetVehicle } from '../../types/operations';
import type { FleetTab, RootStackParamList } from '../../navigation/types';
import { docTone, driverDocState, driverMatches, DRIVER_FILTERS, nextExpiry, vehicleDocState, vehicleMatches, VEHICLE_FILTERS, vehicleStatusLabel } from './logic';
import { SwapPanel } from './LinkingAndDocs';
import { LocalDutySheet, LocalDutyTab } from './LocalDuty';
import { colors, fontFamily } from '../../theme';
import { useLayout } from '../../theme/responsive';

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
  if (route.params?.swap !== swapSeen) { setSwapSeen(route.params?.swap); if (route.params?.swap) setSwapOpen(true); }
  const [planning, setPlanning] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const vehicles = tab === 'Vehicles';
  const local = tab === 'Local duty';

  const vList = d.vehicles.filter((v) => vehicleMatches(v, search, filter));
  const dList = d.drivers.filter((x) => driverMatches(x, search, filter));
  const invites = !vehicles && filter === 'All' && !search ? d.invites : [];
  const shown = vehicles ? vList.length : dList.length + invites.length;
  const switchTab = (t: FleetTab) => { setTab(t); setFilter('All'); setSwapOpen(false); };
  const tabItems = [{ id: 'Vehicles' as const, label: 'Vehicles', count: d.vehicles.length }, { id: 'Drivers' as const, label: 'Drivers', count: d.drivers.length + d.invites.length }, { id: 'Local duty' as const, label: 'Local duty' }];
  const noun = vehicles ? 'vehicle' : 'driver';
  // Add and Swap: the same size as the tabs (46 high), side by side; on desktop they sit at the right end of the tab row.
  const actions = local ? (
    <View style={[styles.actionRow, wide && { width: 220, marginBottom: 0 }]}>
      <ActionButton icon="navigate-outline" label="Start local duty" primary onPress={() => setPlanning(true)} />
    </View>
  ) : (
    <View style={[styles.actionRow, wide && { width: 380, marginBottom: 0 }]}>
      <ActionButton icon="add" label={`Add ${noun}`} onPress={() => navigation.navigate('FleetAdd', { kind: vehicles ? 'vehicle' : 'driver' })} />
      <ActionButton icon="swap-horizontal" label={`Swap ${noun}`} count={d.actionLinks.length} active={swapOpen} onPress={() => setSwapOpen((o) => !o)} />
    </View>
  );

  const revoke = (phone: string) => Alert.alert('Withdraw invitation?', `${formatPhone(phone)} will no longer be linked to your fleet when they register.`, [
    { text: 'Keep', style: 'cancel' },
    { text: 'Withdraw', style: 'destructive', onPress: () => { revokeInvite(phone).then(() => flash('Invitation withdrawn.'), (e: unknown) => flash(describeDataError(e), 'error')); } },
  ]);

  return (
    <Page>
      {wide ? (
        <Tabs value={tab} onChange={switchTab} style={{ marginTop: 0, marginBottom: 16 }} items={tabItems} action={actions} />
      ) : (
        <>
          <Tabs value={tab} onChange={switchTab} fill style={{ marginTop: 0, marginBottom: 10 }} items={tabItems} />
          {actions}
        </>
      )}
      {planning ? <LocalDutySheet onClose={() => setPlanning(false)} /> : null}
      {local ? <LocalDutyTab onPlan={() => setPlanning(true)} /> : (<>
      {swapOpen ? <SwapPanel kind={vehicles ? 'vehicle' : 'driver'} onClose={() => setSwapOpen(false)} /> : null}
      <Toolbar>
        <SearchBox value={search} onChange={setSearch} placeholder={vehicles ? 'Registration, Car ID or model' : 'Name, mobile, DL or Driver ID'} />
        <Dropdown label="Fleet status" icon="funnel-outline" value={filter} onChange={setFilter} options={(vehicles ? VEHICLE_FILTERS : DRIVER_FILTERS).map((x) => ({ value: x, label: x === 'All' ? 'All statuses' : x }))} style={{ minWidth: 170 }} />
      </Toolbar>
      <SectionLine meta={`${shown} ${vehicles ? (shown === 1 ? 'vehicle' : 'vehicles') : shown === 1 ? 'driver' : 'drivers'}`} />
      {shown === 0 ? (
        <Empty icon={vehicles ? 'car-sport-outline' : 'people-outline'}
          title={search || filter !== 'All' ? `No matching ${vehicles ? 'vehicles' : 'drivers'}` : vehicles ? 'No vehicles in your fleet yet' : 'No drivers in your fleet yet'}
          text={search || filter !== 'All' ? 'Try another search or status. Add a new ID or link an existing one.' : vehicles ? 'Register your vehicle with its documents, or link one already on NESAM.' : 'Invite a new driver by mobile number, or link a driver already on NESAM.'}
          action={<Btn icon="add" title={vehicles ? 'Add vehicle' : 'Add driver'} onPress={() => navigation.navigate('FleetAdd', { kind: vehicles ? 'vehicle' : 'driver' })} />} />
      ) : (
        <Grid>
          {vehicles
            ? vList.map((v) => <VehicleCard key={v.id} v={v} />)
            : [
                ...dList.map((x) => <DriverCard key={x.id} x={x} />),
                ...invites.map((i) => (
                  <Panel key={i.phone} style={{ flexGrow: 1 }}>
                    <Between>
                      <Text style={styles.eyebrow}>NEW DRIVER</Text>
                      <Badge label={i.approval === 'Approved' ? 'Approved' : i.approval === 'Rejected' ? 'Rejected' : 'Waiting for approval'} tone={i.approval === 'Approved' ? 'green' : i.approval === 'Rejected' ? 'red' : 'amber'} />
                    </Between>
                    <View style={styles.person}>
                      <Avatar name={i.name || i.phone.slice(-4)} size={44} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.name}>{i.name || 'New driver'}</Text>
                        <Small>{formatPhone(i.phone)}</Small>
                      </View>
                    </View>
                    {i.licenseNumber ? <Text style={styles.docDate}>DL · {i.licenseNumber}</Text> : null}
                    <Small style={{ marginTop: 12 }}>
                      {i.approval === 'Approved' ? 'Approved by NESAM. The driver joins your fleet after signing in to the NESAM Driver app with this number.'
                        : i.approval === 'Rejected' ? i.rejectionReason || 'NESAM could not approve this driver. Withdraw and add the driver again with correct details.'
                        : 'NESAM is verifying the licence and selfie. You will see the driver here once approved.'}
                    </Small>
                    <View style={{ flex: 1 }} />
                    <Between style={{ marginTop: 14 }}><Small>{i.approval === 'Approved' ? 'Waiting for sign-in' : i.approval === 'Rejected' ? 'Not approved' : 'Awaiting NESAM approval'}</Small><TextLink title={i.approval === 'Rejected' ? 'Remove' : 'Withdraw'} icon="close" onPress={() => revoke(i.phone)} /></Between>
                  </Panel>
                )),
              ]}
        </Grid>
      )}
      </>)}
    </Page>
  );
}

/** One compact card for both tabs: picture and identity, the document line in its tone colour, then status, pairing and ID. */
function FleetCard({ label, onPress, lead, children, doc, status, pairIcon, pair, id }: {
  label: string; onPress: () => void; lead: React.ReactNode; children: React.ReactNode;
  doc: { tone: Tone; text: string; right?: string };
  status: { label: string; color: string }; pairIcon: 'person-outline' | 'car-outline'; pair: string; id: string;
}) {
  const [bg, fg] = DOC_COLORS[doc.tone];
  return (
    // The whole card opens the details: a button inside it would be a <button> in a <button> on the web.
    <Panel onPress={onPress} label={label} style={styles.card}>
      <View style={styles.cardHead}>
        {lead}
        <View style={styles.cardInfo}>{children}</View>
        <Ionicons name="chevron-forward" size={18} color="#A3A9B4" />
      </View>
      <View style={[styles.docStrip, { backgroundColor: bg }]}>
        <Ionicons name={doc.tone === 'green' ? 'shield-checkmark-outline' : doc.tone === 'red' ? 'alert-circle-outline' : 'time-outline'} size={14} color={fg} />
        <Text style={[styles.docText, { color: fg }]} numberOfLines={2}>{doc.text}</Text>
        {doc.right ? <Text style={[styles.docRight, { color: fg }]}>{doc.right}</Text> : null}
      </View>
      <View style={{ flex: 1 }} />
      <View style={styles.cardFoot}>
        <View style={styles.footItem}><View style={[styles.dot, { backgroundColor: status.color }]} /><Text style={styles.footStrong}>{status.label}</Text></View>
        <View style={styles.footDivider} />
        <View style={[styles.footItem, { flex: 1 }]}><Ionicons name={pairIcon} size={13} color="#6F7785" /><Text style={styles.footText} numberOfLines={1}>{pair}</Text></View>
        <Text style={styles.footId}>{id}</Text>
      </View>
    </Panel>
  );
}

const daysLeft = (days: number) => (days === 0 ? 'Today' : days === 1 ? '1 day left' : `${days} days left`);

function VehicleCard({ v }: { v: FleetVehicle }) {
  const navigation = useNavigation();
  const state = vehicleDocState(v);
  const n = nextExpiry(v);
  const text = state === 'Rejected' ? v.rejectionReason || 'Upload a new document for review.'
    : state === 'Waiting for approval' ? 'Document verification pending'
    : !n ? `Documents ${state.toLowerCase()}`
    : `${n.label} ${state === 'Expired' ? 'expired' : state === 'Expiring soon' ? 'expires' : 'valid until'} ${displayDate(n.date)}`;
  return (
    <FleetCard label={`Vehicle ${v.vehicleNumber}`} onPress={() => navigation.navigate('Vehicle', { id: v.id })}
      lead={<View style={styles.carThumb}><CarImage category={v.category} model={v.model} width={82} height={52} /></View>}
      doc={{ tone: docTone(state), text, right: state === 'Expiring soon' && n ? daysLeft(n.days) : undefined }}
      status={{ label: vehicleStatusLabel(v), color: v.status === 'Active' ? colors.success : '#C98A00' }}
      pairIcon="person-outline" pair={v.assignedDriverName || 'No paired driver'} id={shortId(v.id, 'NSM-CAR')}>
      {/* Yellow, like the plate on a commercial vehicle. */}
      <View style={styles.numberPlate}><Text style={styles.plate} numberOfLines={1}>{plate(v.vehicleNumber)}</Text></View>
      <Small lines={1}>{[[v.make, v.model].filter(Boolean).join(' ') || 'Model not recorded', v.color].filter(Boolean).join(' · ')}</Small>
      <Text style={styles.kind} numberOfLines={1}>{[v.category, v.seatingCapacity ? `${v.seatingCapacity} seats` : ''].filter(Boolean).join(' · ')}</Text>
    </FleetCard>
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
      lead={<Avatar name={x.name} size={52} />}
      doc={{ tone: docTone(state), text }}
      status={{ label: presence, color: suspended ? colors.danger : presence === 'On Trip' ? '#2F5BD3' : presence === 'Online' || presence === 'Active' ? colors.success : '#A3A9B4' }}
      pairIcon="car-outline" pair={x.assignedVehicleNumber ? plate(x.assignedVehicleNumber) : 'No paired vehicle'} id={shortId(x.id, 'NSM-DR')}>
      <Text style={styles.name} numberOfLines={1}>{x.name}</Text>
      <Small lines={1}>{formatPhone(x.phone)}{x.rating ? ` · ★ ${x.rating.toFixed(1)}` : ''}</Small>
      <Text style={styles.kind} numberOfLines={1}>DL · {x.licenseNumber || '—'}</Text>
    </FleetCard>
  );
}

const styles = StyleSheet.create({
  actionRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
  eyebrow: { fontFamily, fontSize: 10, fontWeight: '600', letterSpacing: 1, color: '#8B919C' },
  card: { flexGrow: 1, padding: 0, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
  cardInfo: { flex: 1, minWidth: 0 },
  carThumb: { width: 92, height: 68, borderRadius: 12, backgroundColor: '#F6F7F9', alignItems: 'center', justifyContent: 'center' },
  numberPlate: { alignSelf: 'flex-start', maxWidth: '100%', backgroundColor: '#FFD43B', borderWidth: 1.5, borderColor: '#1D2430', borderRadius: 5, paddingHorizontal: 7, paddingVertical: 2, marginBottom: 4 },
  plate: { fontFamily, fontSize: 14, fontWeight: '700', color: '#111827', letterSpacing: 0.6 },
  kind: { fontFamily, fontSize: 10.5, color: '#8B919C', lineHeight: 16 },
  docStrip: { flexDirection: 'row', alignItems: 'center', gap: 7, marginHorizontal: 12, marginBottom: 10, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 9 },
  docText: { flex: 1, fontFamily, fontSize: 11, fontWeight: '600', lineHeight: 16 },
  docRight: { fontFamily, fontSize: 11, fontWeight: '700' },
  cardFoot: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: 1, borderTopColor: '#F1F2F5' },
  footItem: { flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  footStrong: { fontFamily, fontSize: 11.5, fontWeight: '600', color: colors.ink },
  footDivider: { width: 1, height: 12, backgroundColor: '#E3E5EA' },
  footText: { fontFamily, fontSize: 11.5, color: '#6F7785', flexShrink: 1 },
  footId: { fontFamily, fontSize: 9.5, fontWeight: '600', letterSpacing: 0.6, color: '#A3A9B4' },
  docDate: { fontFamily, fontSize: 11, color: '#8B919C', marginTop: 10, lineHeight: 18 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 13, marginTop: 18 },
  name: { fontFamily, fontSize: 16, fontWeight: '600', color: colors.ink, marginBottom: 3 },
});
