// Vehicle details and Driver details: identity, document validity, service status, pairing, availability and renewals.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { useRoute, type RouteProp } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { Page } from '../../components/shell/Page';
import { VehicleForm } from '../../components/fleet/VehicleForm';
import { RejectedDocs } from '../../components/fleet/RejectedDocs';
import { displayDate } from '../../components/fields';
import { Btn, Empty, Notice, Small, type Tone } from '../../components/kit/core';
import { firstPart, plate, shortId } from '../../components/kit/format';
import { flash } from '../../components/kit/flash';
import { daysUntil } from '../../utils/wallet';
import { normalizePlate } from '../../utils/fleet';
import { formatPhone } from '../../utils/format';
import { goBack, goSection } from '../../navigation/navigationRef';
import type { RootStackParamList } from '../../navigation/types';
import { partnerRules } from '../../utils/partnerRules';
import { PairSheet, RenewSheet } from './sheets';
import { LoginDevicesSheet } from '../../components/LoginDevicesSheet';
import { docTone, driverDocState, titleCaseName, vehicleDocsFor, vehicleDocState } from './logic';
import { colors, fontFamily } from '../../theme';

/** Text colour of a status line, by tone. */
const TONE_TEXT: Record<Tone, string> = { neutral: '#6F7785', green: '#15803D', amber: '#A15C07', red: '#C81E33', blue: '#2F5BD3' };

/**
 * One document on a single line, in three columns: name, valid-until date and how long it has.
 * With `onUpload`, the row shows an Upload button in place of the status.
 */
function ExpiryRow({ label, date, last = true, onUpload }: { label: string; date: string; last?: boolean; onUpload?: () => void }) {
  const days = daysUntil(date);
  const tone: Tone = days === null ? 'neutral' : days < 0 ? 'red' : days <= partnerRules().expiryWarningDays ? 'amber' : 'green';
  const left = days === null ? 'Not recorded' : days < 0 ? 'Expired' : days === 0 ? 'Today' : days <= partnerRules().expiryWarningDays ? `${days} ${days === 1 ? 'day' : 'days'} left` : 'Valid';
  return (
    // A row holding a button is not grouped into one spoken item, so the button can still be reached on its own.
    <View style={[styles.docOne, !last && styles.line]} accessible={!onUpload} accessibilityLabel={onUpload ? undefined : `${label}, ${date ? `valid until ${displayDate(date)}` : 'awaiting verification'}, ${left}`}>
      <Text style={[styles.docLabel, styles.docName]} numberOfLines={1}>{label}</Text>
      <Text style={[styles.docDate, tone === 'red' && { color: TONE_TEXT.red }]} numberOfLines={1}>{date ? displayDate(date) : '—'}</Text>
      {onUpload ? (
        <View style={styles.uploadSlot}>
          <Pressable onPress={onUpload} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Upload ${label}, ${left}`} style={({ pressed }) => [styles.upload, pressed && { opacity: 0.8 }]}>
            <Ionicons name="cloud-upload-outline" size={13} color={colors.white} />
            <Text style={styles.uploadText}>Upload</Text>
          </Pressable>
        </View>
      ) : (
        <Text style={[styles.docLeft, styles.docState, { color: TONE_TEXT[tone] }]} numberOfLines={1}>{left}</Text>
      )}
    </View>
  );
}

export function VehicleScreen() {
  const { params } = useRoute<RouteProp<RootStackParamList, 'Vehicle'>>();
  const d = useVendorData();
  const [sheet, setSheet] = useState<'' | 'docs' | 'renew' | 'pair'>('');
  const [renewing, setRenewing] = useState<'insurance' | 'permit' | 'fitness'>('insurance');
  const v = d.vehicles.find((x) => x.id === params.id);
  if (!v) {
    return <Page title="Vehicle details"><Empty icon="car-sport-outline" title="Vehicle not found" text="It may have been removed from your fleet or moved to another partner." action={<Btn kind="secondary" icon="arrow-back" title="Fleet" onPress={() => goSection('Fleet')} />} /></Page>;
  }
  const doc = vehicleDocState(v);
  const upcoming = d.bookings.find((b) => b.vehicleId === v.id && ['Assigned', 'Ongoing'].includes(b.status));

  const paired = v.assignedDriverName ? titleCaseName(v.assignedDriverName) : '';

  // Kept deliberately plain: one white sheet, text and thin lines. No car picture, ticket strip, pills or boxed rows.
  // The RC number is normally the registration number already shown at the top, so it gets a line only when it differs.
  const facts: [string, string][] = [
    ['Category', [v.category, v.seatingCapacity ? `${v.seatingCapacity} ${v.seatingCapacity === 1 ? 'seat' : 'seats'}` : '', v.fuelType].filter(Boolean).join(' · ') || '—'],
    ...(v.rcNumber && normalizePlate(v.rcNumber) !== normalizePlate(v.vehicleNumber) ? [['RC number', v.rcNumber] as [string, string]] : []),
    ...(upcoming ? [['Next duty', `${upcoming.bookingId} · ${firstPart(upcoming.pickupAddress)}`] as [string, string]] : []),
    ['Car ID', shortId(v.id, 'NSM-CAR')],
  ];

  const main = (
    <View style={[styles.sheet, { paddingTop: 12 }]}>
      {/* The back arrow sits inside the header, so it takes no line of its own above the card. */}
      <View style={styles.header}>
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={({ pressed }) => [styles.back, pressed && { opacity: 0.7 }]}>
          <Ionicons name="arrow-back" size={16} color={colors.primary} />
        </Pressable>
        {/* Only the approval wait is named here: the dates, Upload buttons and the rejection box below show the rest. */}
        {doc === 'Waiting for approval' ? <Text style={[styles.state, { color: TONE_TEXT[docTone(doc)] }]}>{doc}</Text> : null}
        <Text style={styles.number} numberOfLines={1} adjustsFontSizeToFit>{plate(v.vehicleNumber)}</Text>
        <Small style={styles.model} lines={1}>{[[v.make, v.model].filter(Boolean).join(' '), v.year, v.color].filter(Boolean).join(' · ') || 'Model not recorded'}</Small>
      </View>
      {v.docStatus === 'Rejected' ? <RejectedDocs reason={v.rejectionReason} onUpdate={() => setSheet('docs')} style={{ marginTop: 14 }} /> : null}
      <View style={styles.facts}>
        {facts.map(([k, value]) => (
          <View key={k} style={[styles.fact, styles.line]}>
            <Text style={styles.factKey}>{k}</Text>
            <Text style={styles.factValue} numberOfLines={1}>{value}</Text>
          </View>
        ))}
      </View>
      {/* The column names sit over their columns, so each document needs only one line. */}
      <View style={styles.docHead}>
        <Text style={[styles.heading, styles.docName]} accessibilityRole="header">Documents</Text>
        <Text style={[styles.columnName, styles.docDateColumn]}>Valid until</Text>
        <Text style={[styles.columnName, styles.docState]}>Status</Text>
      </View>
      {vehicleDocsFor(v).map((x, i, all) => {
        // Upload appears only once a document's date is over (or an approved vehicle has no date for it). An approved
        // vehicle renews that one document; otherwise the full document form opens, as renewal needs approval first.
        const days = daysUntil(v[x.key]);
        const due = days === null ? v.docStatus === 'Approved' : days < 0;
        const upload = () => {
          if (v.docStatus !== 'Approved') { setSheet('docs'); return; }
          setRenewing(x.key === 'insuranceExpiry' ? 'insurance' : x.key === 'permitExpiry' ? 'permit' : 'fitness');
          setSheet('renew');
        };
        return <ExpiryRow key={x.key} label={x.label} date={v[x.key]} last={i === all.length - 1} onUpload={due ? upload : undefined} />;
      })}
      {/* The driver is named and changed in this one line, at the foot of the sheet. */}
      <Pressable onPress={() => setSheet('pair')} accessibilityRole="button" accessibilityLabel={paired ? `Paired driver ${paired}, change` : 'No paired driver, pair a driver'} style={({ pressed }) => [styles.pairRow, pressed && { opacity: 0.6 }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.factKey}>Paired driver</Text>
          <Text style={styles.pairName} numberOfLines={1}>{paired || 'None'}</Text>
        </View>
        <Text style={styles.pairAction}>{paired ? 'Change' : 'Pair driver'}</Text>
        <Ionicons name="chevron-forward" size={15} color={colors.primary} />
      </Pressable>
    </View>
  );

  return (
    <Page title="Vehicle details" subtitle={plate(v.vehicleNumber)} controls={false} maxWidth={700}>
      {main}
      {sheet === 'docs' ? <VehicleForm existing={v} onClose={() => setSheet('')} onSaved={(m) => { setSheet(''); flash(m); }} /> : null}
      {sheet === 'renew' ? <RenewSheet vehicle={v} docKey={renewing} onClose={() => setSheet('')} /> : null}
      {sheet === 'pair' ? <PairSheet vehicle={v} onClose={() => setSheet('')} /> : null}
    </Page>
  );
}

export function DriverScreen() {
  const { params } = useRoute<RouteProp<RootStackParamList, 'Driver'>>();
  const d = useVendorData();
  const [pair, setPair] = useState(false);
  const [phones, setPhones] = useState(false);
  const x = d.drivers.find((y) => y.id === params.id);
  if (!x) {
    return <Page title="Driver details"><Empty icon="person-outline" title="Driver not found" text="The driver may have moved to another partner." action={<Btn kind="secondary" icon="arrow-back" title="Fleet" onPress={() => goSection('Fleet', { tab: 'Drivers' })} />} /></Page>;
  }
  const doc = driverDocState(x);
  const suspended = x.fleetStatus === 'Suspended';
  const duties = d.bookings.filter((b) => b.driverId === x.id && ['Assigned', 'Ongoing'].includes(b.status));
  const completed = d.bookings.filter((b) => b.driverId === x.id && b.status === 'Completed').length;
  const name = titleCaseName(x.name);
  const paired = x.assignedVehicleNumber ? plate(x.assignedVehicleNumber) : '';
  const waiting = doc === 'Waiting for approval' ? doc : x.docStatus === 'Pending' && doc !== 'Rejected' ? 'Documents waiting for approval' : '';

  // The same plain sheet as the vehicle page.
  const facts: [string, string][] = [
    ['Status', suspended ? 'Suspended' : [...new Set(['Active', x.presenceStatus].filter(Boolean))].join(' · ')],
    ...duties.map((b): [string, string] => ['Current duty', `${b.bookingId} · ${firstPart(b.pickupAddress)}`]),
    ['Licence number', x.licenseNumber || '—'],
    ['Completed duties', String(completed)],
    ['Driver ID', shortId(x.id, 'NSM-DR')],
  ];

  const main = (
    <View style={[styles.sheet, { paddingTop: 12 }]}>
      <View style={styles.header}>
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={({ pressed }) => [styles.back, pressed && { opacity: 0.7 }]}>
          <Ionicons name="arrow-back" size={16} color={colors.primary} />
        </Pressable>
        {/* Only the approval wait is named here: the licence line and the hold notice below show the rest. */}
        {waiting ? <Text style={[styles.state, { color: TONE_TEXT.amber }]}>{waiting}</Text> : null}
        <Text style={styles.number} numberOfLines={1} adjustsFontSizeToFit>{name}</Text>
        <Small style={styles.model} lines={1}>{formatPhone(x.phone)}{x.rating ? ` · ★ ${x.rating.toFixed(1)}` : ''}</Small>
      </View>
      {doc === 'Expired' || doc === 'Rejected' ? <Notice tone="amber" title={doc === 'Rejected' ? 'Rejected: assignment on hold' : 'Assignment on hold for this driver'} text="The driver renews documents from the NESAM Driver app; the office approves them before duties can be assigned." style={{ marginTop: 14 }} /> : null}
      <View style={styles.facts}>
        {facts.map(([k, value], i) => (
          <View key={`${k}-${i}`} style={[styles.fact, styles.line]}>
            <Text style={styles.factKey}>{k}</Text>
            <Text style={[styles.factValue, k === 'Status' && suspended && { color: TONE_TEXT.red }]} numberOfLines={1}>{value}</Text>
          </View>
        ))}
      </View>
      <View style={styles.docHead}>
        <Text style={[styles.heading, styles.docName]} accessibilityRole="header">Documents</Text>
        <Text style={[styles.columnName, styles.docDateColumn]}>Valid until</Text>
        <Text style={[styles.columnName, styles.docState]}>Status</Text>
      </View>
      <ExpiryRow label="Driving licence" date={x.licenseExpiry} />
      {/* The vehicle is named and changed in this one line, at the foot of the sheet. */}
      <Pressable onPress={() => setPair(true)} accessibilityRole="button" accessibilityLabel={paired ? `Paired vehicle ${paired}, change` : 'No paired vehicle, pair a vehicle'} style={({ pressed }) => [styles.pairRow, pressed && { opacity: 0.6 }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.factKey}>Paired vehicle</Text>
          <Text style={styles.pairName} numberOfLines={1}>{paired || 'None'}</Text>
        </View>
        <Text style={styles.pairAction}>{paired ? 'Change' : 'Pair vehicle'}</Text>
        <Ionicons name="chevron-forward" size={15} color={colors.primary} />
      </Pressable>
      <Pressable onPress={() => setPhones(true)} accessibilityRole="button" accessibilityLabel="Login devices of this driver" style={({ pressed }) => [styles.pairRow, { marginTop: 12 }, pressed && { opacity: 0.6 }]}>
        <Text style={[styles.pairName, { flex: 1 }]}>Login devices</Text>
        <Text style={styles.pairAction}>View</Text>
        <Ionicons name="chevron-forward" size={15} color={colors.primary} />
      </Pressable>
    </View>
  );

  return (
    <Page title="Driver details" subtitle={name} controls={false} maxWidth={700}>
      {main}
      {pair ? <PairSheet driver={x} onClose={() => setPair(false)} /> : null}
      {phones ? <LoginDevicesSheet role="driver" accountId={x.id} name={name} onClose={() => setPhones(false)} /> : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  sheet: { backgroundColor: colors.white, borderRadius: 16, padding: 20 },
  // The header: short centred lines, kept clear of the back arrow at the left (the same room is left on the right).
  header: { paddingHorizontal: 38 },
  // Half way down the three lines: from the middle, up by half its own height.
  back: { position: 'absolute', left: 0, top: '50%', marginTop: -15, width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft, zIndex: 1 },
  state: { fontFamily, fontSize: 11, lineHeight: 16, fontWeight: '600', textAlign: 'center' },
  number: { fontFamily, fontSize: 21, lineHeight: 28, fontWeight: '700', letterSpacing: 0.2, color: colors.ink, textAlign: 'center' },
  model: { fontSize: 11.5, lineHeight: 17, textAlign: 'center' },
  facts: { marginTop: 12, borderTopWidth: 1, borderTopColor: '#EEF0F3' },
  // The same height and thin line as a document row, so the sheet reads in one rhythm.
  fact: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 14, minHeight: 42, paddingVertical: 8 },
  factKey: { fontFamily, fontSize: 12.5, lineHeight: 19, color: colors.muted },
  factValue: { flexShrink: 1, fontFamily, fontSize: 13, lineHeight: 19, fontWeight: '600', color: colors.ink, textAlign: 'right' },
  heading: { fontFamily, fontSize: 12.5, fontWeight: '700', color: colors.primary },
  docHead: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: 18, marginBottom: 2 },
  // The same font, size and colour as "Documents", so the three headings read as one line.
  columnName: { fontFamily, fontSize: 12.5, fontWeight: '700', color: colors.primary },
  // The same three widths in the headings and in every row, so the columns line up.
  docOne: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 42 },
  docName: { flex: 1, minWidth: 0, marginBottom: 0 },
  docDateColumn: { width: 86 },
  docDate: { width: 86, fontFamily, fontSize: 12, color: colors.muted },
  docState: { width: 82, textAlign: 'right' },
  line: { borderBottomWidth: 1, borderBottomColor: '#EEF0F3' },
  // The button sits in the status column, so the other two columns stay where they are.
  uploadSlot: { width: 82, alignItems: 'flex-end' },
  upload: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 28, paddingHorizontal: 10, borderRadius: 999, backgroundColor: colors.primary },
  uploadText: { fontFamily, fontSize: 11.5, lineHeight: 15, fontWeight: '700', color: colors.white },
  // A darker line sets the driver apart from the documents above it.
  pairRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#DDE1E7' },
  pairName: { fontFamily, fontSize: 13.5, lineHeight: 20, fontWeight: '600', color: colors.ink },
  pairAction: { fontFamily, fontSize: 12.5, fontWeight: '700', color: colors.primary },
  docLabel: { fontFamily, fontSize: 13, fontWeight: '600', color: colors.ink, marginBottom: 1 },
  docLeft: { fontFamily, fontSize: 12.5, fontWeight: '600' },
});
