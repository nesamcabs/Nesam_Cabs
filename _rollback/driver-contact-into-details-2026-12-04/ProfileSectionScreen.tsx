// One page of the driver's profile, opened from the My Profile menu: personal & vehicle details, contact & payout account,
// document verification, licence & ID, penalties or the NESAM Score (opened from the identity card).
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../components/nx/Text';
import { useDriverData } from '../context/DriverData';
import type { ProfileSection, RootStackParamList } from '../navigation/types';
import { NxScreen } from '../components/nx/Shell';
import { NxDialog } from '../components/nx/Dialog';
import { PenaltiesPanel } from '../components/nx/Penalties';
import { NesamScorePage } from '../components/nx/NesamScore';
import { NxIcon } from '../components/nx/Icon';
import { NxBadge, NxButton, NxCardHeading, NxField, NxFormError, NxIconTile, NxInfo, NxRow, NxSheet, NxTextButton, isHovered, type NxTone } from '../components/nx/primitives';
import { updateDriverContactDetails, type ContactFields } from '../services/driverService';
import { DateField, displayDate } from '../components/forms';
import { IFSC_RE, MOBILE_RE, UPI_RE, localDateISO } from '../validation/kyc';
import { describeError } from '../utils/retry';
import { partnerRules } from '../utils/partnerRules';
import type { DocumentStatus } from '../types/driver';
import { nx } from '../theme/nx';

export const PROFILE_SECTION_TITLES: Record<ProfileSection, string> = {
  details: 'Personal & vehicle',
  contact: 'Contact & payout account',
  documents: 'Document verification',
  licence: 'Licence & ID',
  penalties: 'Penalties',
  score: 'NESAM Score',
};

function expiryBadge(date: string): React.ReactNode {
  if (!date) return null;
  const days = Math.floor((new Date(`${date}T23:59:59`).getTime() - Date.now()) / 86400000);
  if (Number.isNaN(days)) return null;
  if (days < 0) return <NxBadge label="Expired" tone="red" />;
  if (days <= partnerRules().expiryWarningDays) return <NxBadge label={`${days}d left`} tone="amber" />;
  return null;
}

const DOC_STATE: Record<DocumentStatus, { label: string; tone: NxTone }> = {
  Approved: { label: 'Verified', tone: 'green' },
  Pending: { label: 'Under review', tone: 'amber' },
  Rejected: { label: 'Re-upload', tone: 'red' },
};

function DocRow({ label, url, expiry, status, last }: { label: string; url: string; expiry?: string; status: DocumentStatus; last?: boolean }) {
  const state = url ? DOC_STATE[status] : { label: 'Not uploaded', tone: 'neutral' as NxTone };
  return (
    <Pressable
      style={(s) => [styles.doc, last && { borderBottomWidth: 0 }, url && isHovered(s) && { backgroundColor: '#FAFBFC' }]}
      disabled={!url}
      onPress={() => void Linking.openURL(url)}
      accessibilityRole={url ? 'button' : undefined}
      accessibilityLabel={`${label}: ${state.label}${url ? '. Open document' : ''}`}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={styles.docLine}>
          <Text style={styles.docLabel} numberOfLines={2}>
            {label}
          </Text>
          <NxBadge label={state.label} tone={state.tone} icon={url && status === 'Approved' ? 'check' : undefined} />
        </View>
        <View style={styles.docLine}>
          <Text style={styles.docSub} numberOfLines={1}>{url ? 'Tap to open' : 'No file yet'}</Text>
          {expiry ? expiryBadge(expiry) : null}
        </View>
      </View>
      {url ? <NxIcon name="chevron" size={13} color="#A9AEB8" /> : <View style={{ width: 13 }} />}
    </Pressable>
  );
}

/** "TN19BA4793" reads as "TN 19 BA 4793"; any other shape is shown as stored. */
function plateText(number: string): string {
  const m = /^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{4})$/.exec(number.replace(/[\s-]/g, '').toUpperCase());
  return m ? m.slice(1).filter(Boolean).join(' ') : number;
}

function Stat({ value, label, first }: { value: string; label: string; first?: boolean }) {
  return (
    <View style={[styles.stat, !first && styles.statDivider]}>
      <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={styles.statLabel} numberOfLines={2}>{label}</Text>
    </View>
  );
}

function ContactLine({ icon, label, value, last }: { icon: 'phone' | 'pin'; label: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.line, last && { borderBottomWidth: 0 }]}>
      <NxIconTile icon={icon} tone="red" size={32} />
      <Text style={styles.lineLabel}>{label}</Text>
      <Text style={styles.lineValue} numberOfLines={2}>{value}</Text>
    </View>
  );
}

type Props = NativeStackScreenProps<RootStackParamList, 'ProfileSection'>;

export function ProfileSectionScreen({ route }: Props) {
  const navigation = useNavigation();
  const { account, completedTrips, penalties, pairedCar } = useDriverData();
  const { driver, identity, license, vehicle, bank } = account;
  const fleet = !!driver.vendorId;
  // A vendor driver sees the car their vendor paired; an owner driver the one on their own profile.
  const car = fleet
    ? pairedCar ?? { number: '', category: '', model: '', seats: 0, fuel: '' }
    : { number: vehicle.vehicleNumber, category: vehicle.vehicleType, model: [vehicle.make, vehicle.model].filter(Boolean).join(' '), seats: vehicle.capacity, fuel: vehicle.fuelType ?? '' };
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const section = route.params.section;

  const docTone: NxTone = driver.docStatus === 'Approved' ? 'green' : driver.docStatus === 'Rejected' ? 'red' : 'amber';
  const docs: { label: string; url: string; expiry?: string }[] = [
    { label: 'Driving licence (front)', url: license.frontPhotoUrl, expiry: license.expiryDate },
    { label: 'Driving licence (back)', url: license.backPhotoUrl },
    { label: 'Aadhaar (front)', url: identity.aadhaarFrontUrl },
    { label: 'Aadhaar (back)', url: identity.aadhaarBackUrl },
    { label: 'PAN card', url: identity.panPhotoUrl },
    ...(fleet
      ? []
      : [
          { label: 'Registration certificate (RC)', url: vehicle.rcDocUrl },
          { label: 'Vehicle insurance', url: vehicle.insuranceDocUrl, expiry: vehicle.insuranceExpiry },
          { label: 'Vehicle permit', url: vehicle.statePermitDocUrl, expiry: vehicle.permitExpiry },
          { label: 'Fitness certificate (FC)', url: vehicle.fitnessDocUrl, expiry: vehicle.fitnessExpiry },
          { label: 'Vehicle photo · front', url: vehicle.frontPhotoUrl },
          { label: 'Vehicle photo · rear', url: vehicle.rearPhotoUrl },
          { label: 'Vehicle photo · side', url: vehicle.sidePhotoUrl },
          { label: 'Vehicle photo · interior', url: vehicle.interiorPhotoUrl },
        ]),
  ];

  let body: React.ReactNode = null;
  if (section === 'details') {
    const carName = car.model.replace(/\b[a-z]/g, (c) => c.toUpperCase()) || (fleet ? 'Assigned by fleet' : '—');
    const carSpecs = [
      { label: 'Category', value: car.category || '—' },
      { label: 'Seats', value: car.seats ? String(car.seats) : '—' },
      { label: 'Fuel', value: car.fuel || '—' },
    ];
    body = (
      <>
        <NxSheet>
          <View style={styles.carHead}>
            <NxIconTile icon="car" tone="red" size={44} />
            <Text style={styles.carName} numberOfLines={2}>{carName}</Text>
          </View>
          <View style={styles.plateRow}>
            <Text style={styles.lineLabel}>Registration</Text>
            <View style={styles.plate}>
              <Text style={styles.plateNumber}>{car.number ? plateText(car.number) : '—'}</Text>
            </View>
          </View>
          {carSpecs.map((s) => (
            <View key={s.label} style={styles.specRow}>
              <Text style={styles.lineLabel}>{s.label}</Text>
              <Text style={styles.lineValue}>{s.value}</Text>
            </View>
          ))}
        </NxSheet>
        <NxSheet style={styles.stats}>
          <Stat
            first
            value={driver.rating != null ? `★ ${driver.rating.toFixed(1)}` : '—'}
            label={driver.rating == null ? 'No ratings yet' : driver.ratingCount ? `${driver.ratingCount} rating${driver.ratingCount === 1 ? '' : 's'}` : 'Rating'}
          />
          <Stat value={String(completedTrips.length)} label="Completed trips" />
          {driver.joiningDate ? <Stat value={driver.joiningDate} label="Partner since" /> : null}
        </NxSheet>
        <NxSheet style={styles.lines}>
          <ContactLine icon="phone" label="Mobile" value={driver.phone || '—'} />
          <ContactLine icon="pin" label="Pickup zone" value={driver.city || '—'} last />
        </NxSheet>
      </>
    );
  } else if (section === 'contact') {
    body = (
      <NxSheet>
        <NxCardHeading title="Contact & payout account" caption="Used for settlements and emergencies" right={<NxTextButton title="Edit" icon="edit" onPress={() => setEditing(true)} />} />
        <NxRow label="Email" value={driver.email || '—'} />
        <NxRow label="Date of birth" value={displayDate(driver.dob) || '—'} />
        <NxRow label="Address" value={[driver.address, driver.city, driver.pincode].filter(Boolean).join(', ') || '—'} />
        <NxRow label="Emergency contact" value={driver.emergencyContact ? `${driver.emergencyContactName} (${driver.emergencyContact})` : '—'} />
        <NxRow label="Account holder" value={bank.accountHolder || '—'} />
        <NxRow label="Account no." value={bank.accountNumber ? `••••${bank.accountNumber.slice(-4)}` : '—'} />
        <NxRow label="IFSC" value={bank.ifsc || '—'} />
        <NxRow label="UPI" value={bank.upiId || '—'} last />
      </NxSheet>
    );
  } else if (section === 'documents') {
    body = (
      <NxSheet>
        <NxCardHeading
          title="Document verification"
          caption={driver.docStatus === 'Approved' ? 'All documents approved by NESAM' : driver.docStatus === 'Rejected' ? 'Some documents need to be uploaded again' : 'NESAM is reviewing your documents'}
          right={<NxBadge label={driver.docStatus === 'Approved' ? 'All approved' : driver.docStatus === 'Rejected' ? 'Action needed' : 'Under review'} tone={docTone} />}
        />
        {driver.docStatus === 'Rejected' && driver.rejectionReason ? <NxInfo tone="red" style={{ marginTop: 0, marginBottom: 8 }}>Note from NESAM: {driver.rejectionReason}</NxInfo> : null}
        {docs.map((d, i) => (
          <DocRow key={d.label} label={d.label} url={d.url} expiry={d.expiry} status={driver.docStatus} last={i === docs.length - 1} />
        ))}
        <NxButton title="Update documents" trailingIcon="arrow" variant={driver.docStatus === 'Rejected' ? 'primary' : 'secondary'} onPress={() => navigation.navigate('UpdateDocuments')} style={{ marginTop: 16 }} />
        <NxInfo>Updated documents are re-verified by NESAM. You can keep taking trips meanwhile.</NxInfo>
      </NxSheet>
    );
  } else if (section === 'licence') {
    body = (
      <NxSheet>
        <NxCardHeading title="Licence & ID" caption="Kept private between you and NESAM" right={<NxIcon name="shield" size={17} color={nx.red} />} />
        <NxRow label="Licence no." value={license.number || '—'} />
        <NxRow label="Licence valid till" value={displayDate(license.expiryDate) || '—'} />
        <NxRow label="Aadhaar" value={identity.aadhaarNumber ? `XXXX XXXX ${identity.aadhaarNumber.slice(-4)}` : '—'} />
        <NxRow label="PAN" value={identity.panNumber || '—'} last />
      </NxSheet>
    );
  } else if (section === 'penalties') {
    body = <PenaltiesPanel penalties={penalties} />;
  } else if (section === 'score') {
    body = <NesamScorePage />;
  }

  return (
    <NxScreen title={PROFILE_SECTION_TITLES[section]} maxWidth={760}>
      {saved ? (
        <NxInfo tone="green" icon="check" style={{ marginTop: 0, marginBottom: 16 }}>
          Profile updated.
        </NxInfo>
      ) : null}
      {body}
      {editing ? (
        <ContactDialog
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setSaved(true);
          }}
        />
      ) : null}
    </NxScreen>
  );
}

/** A real calendar date in YYYY-MM-DD form (rejects 2001-02-30). */
function isRealDate(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

function ContactDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { account } = useDriverData();
  const { driver, bank } = account;
  const [form, setForm] = useState<ContactFields>({
    email: driver.email,
    dob: driver.dob,
    address: driver.address,
    city: driver.city,
    pincode: driver.pincode,
    emergencyContactName: driver.emergencyContactName,
    emergencyContact: driver.emergencyContact,
    bank: { ...bank },
  });
  const [confirm, setConfirm] = useState(bank.accountNumber);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<ContactFields>) => setForm((f) => ({ ...f, ...patch }));
  const setBank = (patch: Partial<ContactFields['bank']>) => setForm((f) => ({ ...f, bank: { ...f.bank, ...patch } }));

  const save = async () => {
    if (form.email && !/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(form.email.trim())) return setError('Invalid email.');
    // A previously saved value is kept as it is; a newly picked date must be a real, non-future date.
    if (form.dob && form.dob !== driver.dob && (!isRealDate(form.dob) || form.dob > localDateISO())) return setError('Enter a valid date of birth (not in the future).');
    if (!form.address.trim() || !form.city.trim()) return setError('Enter your address and city.');
    if (!/^[1-9]\d{5}$/.test(form.pincode)) return setError('Enter a 6-digit pincode.');
    if (!form.emergencyContactName.trim()) return setError('Enter the emergency contact name.');
    if (!MOBILE_RE.test(form.emergencyContact)) return setError('Enter a valid emergency contact number.');
    if (!form.bank.accountHolder.trim()) return setError('Enter the account holder name.');
    if (!/^\d{9,18}$/.test(form.bank.accountNumber)) return setError('Enter a valid bank account number.');
    if (confirm !== form.bank.accountNumber) return setError('Account numbers do not match.');
    if (!IFSC_RE.test(form.bank.ifsc.toUpperCase())) return setError('Invalid IFSC code.');
    if (form.bank.upiId && !UPI_RE.test(form.bank.upiId)) return setError('Invalid UPI ID.');
    setSaving(true);
    setError('');
    try {
      await updateDriverContactDetails(driver.id, {
        ...form,
        email: form.email.trim(),
        address: form.address.trim(),
        city: form.city.trim(),
        emergencyContactName: form.emergencyContactName.trim(),
        bank: { ...form.bank, ifsc: form.bank.ifsc.toUpperCase(), accountHolder: form.bank.accountHolder.trim() },
      });
      onSaved();
    } catch (e) {
      setError(describeError(e, 'Could not save your changes.'));
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  return (
    <NxDialog
      visible
      onClose={onClose}
      eyebrow="My profile"
      title="Edit contact & payout account"
      locked={saving}
      footer={<NxButton title={saving ? 'Saving…' : 'Save changes'} trailingIcon="check" loading={saving} onPress={() => void save()} />}
    >
      <NxField label="Email" value={form.email} onChangeText={(t) => set({ email: t })} keyboardType="email-address" autoCapitalize="none" style={{ marginTop: 0 }} />
      <View style={{ marginTop: 16 }}>
        <DateField label="Date of birth" value={form.dob} onChange={(d) => set({ dob: d })} maximumDate={new Date()} />
      </View>
      <NxField label="Address" value={form.address} onChangeText={(t) => set({ address: t })} multiline />
      <NxField label="City" value={form.city} onChangeText={(t) => set({ city: t })} />
      <NxField label="Pincode" value={form.pincode} onChangeText={(t) => set({ pincode: t.replace(/\D/g, '').slice(0, 6) })} keyboardType="number-pad" />
      <NxField label="Emergency contact name" value={form.emergencyContactName} onChangeText={(t) => set({ emergencyContactName: t })} />
      <NxField label="Emergency mobile" value={form.emergencyContact} onChangeText={(t) => set({ emergencyContact: t.replace(/\D/g, '').slice(0, 10) })} keyboardType="phone-pad" />
      <Text style={styles.dialogSection}>Bank account</Text>
      <NxField label="Account holder" value={form.bank.accountHolder} onChangeText={(t) => setBank({ accountHolder: t })} />
      <NxField label="Account number" value={form.bank.accountNumber} onChangeText={(t) => setBank({ accountNumber: t.replace(/\D/g, '').slice(0, 18) })} keyboardType="number-pad" secureTextEntry />
      <NxField label="Confirm account number" value={confirm} onChangeText={(t) => setConfirm(t.replace(/\D/g, '').slice(0, 18))} keyboardType="number-pad" contextMenuHidden />
      <NxField label="IFSC" value={form.bank.ifsc} onChangeText={(t) => setBank({ ifsc: t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11) })} autoCapitalize="characters" />
      <NxField label="Bank name" value={form.bank.bankName} onChangeText={(t) => setBank({ bankName: t })} />
      <NxField label="UPI ID" value={form.bank.upiId} onChangeText={(t) => setBank({ upiId: t.trim() })} autoCapitalize="none" />
      <NxFormError message={error} />
    </NxDialog>
  );
}

const styles = StyleSheet.create({
  doc: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, paddingVertical: 7,borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: nx.line },
  docLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  docLabel: { flexShrink: 1, fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: nx.ink },
  docSub: { flexShrink: 1, fontSize: 11, lineHeight: 16, color: nx.muted },
  dialogSection: { fontSize: 14, fontWeight: '700', color: nx.ink, marginTop: 24 },
  carHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  carName: { flexShrink: 1, fontSize: 16,lineHeight: 23, fontWeight: '700', color: nx.tripInk },
  specRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: nx.line },
  plateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: nx.line },
  plate: { flexShrink: 1, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 8, borderWidth: 1, borderColor: '#FAD0D7', backgroundColor: nx.redSoft },
  plateNumber: { fontSize: 14, lineHeight: 21, fontWeight: '700', letterSpacing: 1, color: nx.tripInk },
  stats: { flexDirection: 'row', paddingHorizontal: 4 },
  stat: { flex: 1, minWidth: 0, alignItems: 'center', gap: 2, paddingHorizontal: 6 },
  statDivider: { borderLeftWidth: 1, borderLeftColor: '#E7EAF0' },
  statValue: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: nx.tripInk, textAlign: 'center' },
  statLabel: { fontSize: 10.5, lineHeight: 15, color: nx.tripMuted, textAlign: 'center' },
  lines: { paddingVertical: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: nx.line },
  lineLabel: { flex: 1, fontSize: 12, lineHeight: 18, color: nx.tripMuted },
  lineValue: { flexShrink: 1, maxWidth: '60%', fontSize: 13, fontWeight: '600', color: nx.tripInk, textAlign: 'right' },
});
