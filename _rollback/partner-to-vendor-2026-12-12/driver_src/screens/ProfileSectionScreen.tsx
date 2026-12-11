// One page of the driver's profile, opened from the My Profile menu: personal details (name, contact, licence & ID, own
// documents), vehicle (with its documents), the owner-driver's wallet (with the payout account; a fleet driver has that on
// personal details), penalties or the NESAM Score (opened from the identity card).
import React, { useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Text } from '../components/nx/Text';
import { useDriverData } from '../context/DriverData';
import type { ProfileSection, RootStackParamList } from '../navigation/types';
import { NxScreen } from '../components/nx/Shell';
import { NxDialog } from '../components/nx/Dialog';
import { PenaltiesPanel } from '../components/nx/Penalties';
import { DocumentsPanel } from '../components/nx/Documents';
import { NesamScorePage } from '../components/nx/NesamScore';
import { AgreementsPanel } from '../components/nx/Agreements';
import { WalletSections } from './EarningsScreen';
import { shownDriverId } from '../components/nx/DriverBadge';
import { NxButton, NxField, NxFormError, NxIconTile, NxInfo, NxSheet, NxTextButton } from '../components/nx/primitives';
import { NxIcon } from '../components/nx/Icon';
import { replaceDriverDocument, updateDriverContactDetails, type ContactFields } from '../services/driverService';
import { namesOf, readAadhaarDetails } from '../services/aadhaarScan';
import { canReadScans } from '../services/docScan';
import { describeUploadError, pickImage, uploadDriverImage } from '../services/storageService';
import { DateField, displayDate } from '../components/forms';
import { IFSC_RE, MOBILE_RE, UPI_RE, localDateISO } from '../validation/kyc';
import { describeError } from '../utils/retry';
import { nx } from '../theme/nx';

export const PROFILE_SECTION_TITLES: Record<ProfileSection, string> = {
  details: 'Personal details',
  vehicle: 'Vehicle',
  penalties: 'Penalties',
  score: 'NESAM Score',
  wallet: 'Wallet',
  agreements: 'Agreements',
};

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

/** One detail of a two-across grid; `wide` takes the whole line. A missing value reads "Not added". */
function Cell({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <View style={[styles.cell, wide && styles.cellWide]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={[styles.rowValue, !value && styles.rowMissing]}>{value || 'Not added'}</Text>
    </View>
  );
}

/**
 * The driver's photo with its camera button. The photo is the filed selfie, so a new one is taken with the camera and
 * goes to NESAM for review, the same way as any other replaced document.
 */
function ProfilePhoto({ driverId, url }: { driverId: string; url: string }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const take = async () => {
    setAsking(false);
    setError('');
    try {
      const asset = await pickImage('camera');
      if (!asset) return;
      setBusy(true);
      const next = await uploadDriverImage(asset, 'kyc', 'selfie');
      await replaceDriverDocument(driverId, { field: 'photoUrl' }, next);
    } catch (e) {
      setError(describeError(e, describeUploadError(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.photoColumn}>
      <Pressable onPress={() => setAsking(true)} disabled={busy} accessibilityRole="button" accessibilityLabel={url ? 'Change profile photo' : 'Add profile photo'}>
        {url ? <Image source={{ uri: url }} style={styles.photo} /> : <NxIconTile icon="user" tone="red" size={64} />}
        {busy ? <View style={styles.photoBusy}><ActivityIndicator size="small" color={nx.red} /></View> : null}
        <View style={styles.photoBadge}><NxIcon name="camera" size={12} color={nx.red} /></View>
      </Pressable>
      {error ? <Text style={styles.photoError} accessibilityLiveRegion="polite">{error}</Text> : null}
      {asking ? (
        <NxDialog visible compact onClose={() => setAsking(false)} title="Profile photo" footer={<NxButton title="Take new photo" icon="camera" onPress={() => void take()} />}>
          <Text style={styles.rowLabel}>The new photo goes to NESAM for review.</Text>
        </NxDialog>
      ) : null}
    </View>
  );
}

type Props = NativeStackScreenProps<RootStackParamList, 'ProfileSection'>;

export function ProfileSectionScreen({ route }: Props) {
  const { account, completedTrips, penalties, pairedCar } = useDriverData();
  const { driver, identity, license, vehicle, bank } = account;
  const fleet = !!driver.vendorId;
  // A vendor driver sees the car their vendor paired; an owner driver the one on their own profile.
  const car = fleet
    ? pairedCar ?? { number: '', category: '', model: '', seats: 0, fuel: '' }
    : { number: vehicle.vehicleNumber, category: vehicle.vehicleType, model: [vehicle.make, vehicle.model].filter(Boolean).join(' '), seats: vehicle.capacity, fuel: vehicle.fuelType ?? '' };
  const [editing, setEditing] = useState<EditPart | null>(null);
  const [saved, setSaved] = useState(false);
  const section = route.params.section;
  // On the Wallet page for an owner driver.
  const payoutAccount = (
    <NxSheet>
      <View style={styles.centerHead}>
        <Text style={styles.headTitle} accessibilityRole="header">Payout account</Text>
        <View style={styles.headEdit}>
          <NxTextButton title="Edit" icon="edit" onPress={() => setEditing('payout')} />
        </View>
      </View>
      <View style={styles.grid}>
        <Cell label="Account holder" value={bank.accountHolder} />
        <Cell label="Account no." value={bank.accountNumber ? `••••${bank.accountNumber.slice(-4)}` : ''} />
        <Cell label="IFSC" value={bank.ifsc} />
        <Cell label="UPI" value={bank.upiId} />
      </View>
    </NxSheet>
  );

  let body: React.ReactNode = null;
  if (section === 'vehicle') {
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
          <View style={styles.plateBlock}>
            <Text style={styles.rowLabel}>Registration</Text>
            <View style={styles.plate}>
              <Text style={styles.plateNumber}>{car.number ? plateText(car.number) : '—'}</Text>
            </View>
          </View>
          <View style={[styles.stats, styles.identityStats]}>
            {carSpecs.map((s, i) => (
              <Stat key={s.label} first={i === 0} value={s.value} label={s.label} />
            ))}
          </View>
        </NxSheet>
        <DocumentsPanel account={account} group="vehicle" />
      </>
    );
  } else if (section === 'details') {
    body = (
      <>
        <NxSheet>
          <View style={styles.identity}>
            <ProfilePhoto driverId={driver.id} url={driver.photoUrl} />
            <View style={styles.identityText}>
              <Text style={[styles.carName, styles.driverName]} numberOfLines={2}>{driver.name || '—'}</Text>
              <View style={styles.idPill}>
                <Text style={styles.idText}>{shownDriverId(driver.id)}</Text>
              </View>
            </View>
          </View>
          <View style={[styles.stats, styles.identityStats]}>
            <Stat
              first
              value={driver.rating != null ? `★ ${driver.rating.toFixed(1)}` : '—'}
              label={driver.rating == null ? 'No ratings yet' : driver.ratingCount ? `${driver.ratingCount} rating${driver.ratingCount === 1 ? '' : 's'}` : 'Rating'}
            />
            <Stat value={String(completedTrips.length)} label="Completed trips" />
            {driver.joiningDate ? <Stat value={driver.joiningDate} label="Partner since" /> : null}
          </View>
        </NxSheet>
        <NxSheet>
          <View style={styles.centerHead}>
            <Text style={styles.headTitle} accessibilityRole="header">Contact details</Text>
            <View style={styles.headEdit}>
              <NxTextButton title="Edit" icon="edit" onPress={() => setEditing('contact')} />
            </View>
          </View>
          <View style={styles.grid}>
            <Cell label="Mobile" value={driver.phone} />
            <Cell label="Date of birth" value={displayDate(driver.dob)} />
            {/* A long value takes the whole line; an empty one shares it, so a new profile stays short. */}
            <Cell label="Email" value={driver.email} wide={!!driver.email} />
            <Cell label="Emergency contact" value={driver.emergencyContact ? `${driver.emergencyContactName} (${driver.emergencyContact})` : ''} wide={!!driver.emergencyContact} />
            <Cell label="Pickup zone" value={driver.city} />
            {driver.gender ? <Cell label="Gender" value={driver.gender} /> : null}
            <Cell label="Address" value={[driver.address, driver.city, driver.pincode].filter(Boolean).join(', ')} wide={!!(driver.address || driver.city || driver.pincode)} />
          </View>
        </NxSheet>
        {/* A fleet driver has no payout account: the fleet partner is paid, not the driver. */}
        <NxSheet>
          <View style={styles.centerHead}>
            <Text style={styles.headTitle} accessibilityRole="header">Licence & ID</Text>
          </View>
          <View style={styles.grid}>
            <Cell label="Licence no." value={license.number} />
            <Cell label="Licence valid till" value={displayDate(license.expiryDate)} />
            <Cell label="Aadhaar" value={identity.aadhaarNumber ? `XXXX XXXX ${identity.aadhaarNumber.slice(-4)}` : ''} />
            <Cell label="PAN" value={identity.panNumber} />
          </View>
        </NxSheet>
        <DocumentsPanel account={account} group="profile" />
      </>
    );
  } else if (section === 'penalties') {
    body = <PenaltiesPanel penalties={penalties} />;
  } else if (section === 'agreements') {
    body = <AgreementsPanel driverId={driver.id} />;
  } else if (section === 'score') {
    body = <NesamScorePage />;
  } else if (section === 'wallet') {
    body = (
      <>
        <WalletSections />
        {payoutAccount}
      </>
    );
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
          part={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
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

type EditPart = 'contact' | 'payout';

/** Edits the contact details or the payout account; only that part is checked and saved. */
function ContactDialog({ part, onClose, onSaved }: { part: EditPart; onClose: () => void; onSaved: () => void }) {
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
  const [reading, setReading] = useState<'' | 'front' | 'back'>('');
  const [readNote, setReadNote] = useState('');

  // The driver asked for the card's own details, so what is read replaces the box; nothing is saved until they save.
  // The photo is only read here: it is not uploaded, and the filed Aadhaar stays as it is.
  const scanAadhaar = async (side: 'front' | 'back') => {
    setError('');
    try {
      const asset = await pickImage('camera');
      if (!asset) return;
      setReading(side);
      setReadNote('Reading the card…');
      const { found, problem } = await readAadhaarDetails(
        { uri: asset.uri, name: asset.fileName ?? 'aadhaar', mimeType: asset.mimeType ?? 'image/jpeg', size: asset.fileSize ?? 0 },
        localDateISO(),
      );
      set(found);
      setReadNote(problem || `Filled: ${namesOf(found)}. Please check, then save.`);
    } catch (e) {
      setReadNote(describeError(e, 'Could not open the camera.'));
    } finally {
      setReading('');
    }
  };

  const check = (): string => {
    if (part === 'contact') {
      if (form.email && !/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(form.email.trim())) return 'Invalid email.';
      // A previously saved value is kept as it is; a newly picked date must be a real, non-future date.
      if (form.dob && form.dob !== driver.dob && (!isRealDate(form.dob) || form.dob > localDateISO())) return 'Enter a valid date of birth (not in the future).';
      if (!form.address.trim() || !form.city.trim()) return 'Enter your address and city.';
      if (!/^[1-9]\d{5}$/.test(form.pincode)) return 'Enter a 6-digit pincode.';
      if (!form.emergencyContactName.trim()) return 'Enter the emergency contact name.';
      if (!MOBILE_RE.test(form.emergencyContact)) return 'Enter a valid emergency contact number.';
      return '';
    }
    if (!form.bank.accountHolder.trim()) return 'Enter the account holder name.';
    if (!/^\d{9,18}$/.test(form.bank.accountNumber)) return 'Enter a valid bank account number.';
    if (confirm !== form.bank.accountNumber) return 'Account numbers do not match.';
    if (!IFSC_RE.test(form.bank.ifsc.toUpperCase())) return 'Invalid IFSC code.';
    if (form.bank.upiId && !UPI_RE.test(form.bank.upiId)) return 'Invalid UPI ID.';
    return '';
  };

  const save = async () => {
    const problem = check();
    if (problem) return setError(problem);
    setSaving(true);
    setError('');
    try {
      const { bank: account, ...contact } = form;
      await updateDriverContactDetails(
        driver.id,
        part === 'contact'
          ? {
              ...contact,
              email: contact.email.trim(),
              address: contact.address.trim(),
              city: contact.city.trim(),
              emergencyContactName: contact.emergencyContactName.trim(),
            }
          : { bank: { ...account, ifsc: account.ifsc.toUpperCase(), accountHolder: account.accountHolder.trim() } },
      );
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
      title={part === 'contact' ? 'Edit contact details' : 'Edit payout account'}
      locked={saving}
      footer={<NxButton title={saving ? 'Saving…' : 'Save changes'} trailingIcon="check" loading={saving} onPress={() => void save()} />}
    >
      {part === 'contact' ? (
        <>
          {canReadScans ? (
            <View style={styles.scanBox}>
              <Text style={styles.rowLabel}>Fill from Aadhaar: front for date of birth, back for address</Text>
              <View style={styles.scanRow}>
                <NxButton title="Scan front" variant="secondary" icon="camera" compact style={styles.scanButton} loading={reading === 'front'} disabled={!!reading || saving} onPress={() => void scanAadhaar('front')} />
                <NxButton title="Scan back" variant="secondary" icon="camera" compact style={styles.scanButton} loading={reading === 'back'} disabled={!!reading || saving} onPress={() => void scanAadhaar('back')} />
              </View>
              {readNote ? <Text style={styles.rowLabel} accessibilityLiveRegion="polite">{readNote}</Text> : null}
            </View>
          ) : null}
          <NxField label="Email" value={form.email} onChangeText={(t) => set({ email: t })} keyboardType="email-address" autoCapitalize="none" style={{ marginTop: 0 }} />
          <View style={{ marginTop: 16 }}>
            <DateField label="Date of birth" value={form.dob} onChange={(d) => set({ dob: d })} maximumDate={new Date()} />
          </View>
          <NxField label="Address" value={form.address} onChangeText={(t) => set({ address: t })} multiline />
          <NxField label="City" value={form.city} onChangeText={(t) => set({ city: t })} />
          <NxField label="Pincode" value={form.pincode} onChangeText={(t) => set({ pincode: t.replace(/\D/g, '').slice(0, 6) })} keyboardType="number-pad" />
          <NxField label="Emergency contact name" value={form.emergencyContactName} onChangeText={(t) => set({ emergencyContactName: t })} />
          <NxField label="Emergency mobile" value={form.emergencyContact} onChangeText={(t) => set({ emergencyContact: t.replace(/\D/g, '').slice(0, 10) })} keyboardType="phone-pad" />
        </>
      ) : (
        <>
          <NxField label="Account holder" value={form.bank.accountHolder} onChangeText={(t) => setBank({ accountHolder: t })} style={{ marginTop: 0 }} />
          <NxField label="Account number" value={form.bank.accountNumber} onChangeText={(t) => setBank({ accountNumber: t.replace(/\D/g, '').slice(0, 18) })} keyboardType="number-pad" secureTextEntry />
          <NxField label="Confirm account number" value={confirm} onChangeText={(t) => setConfirm(t.replace(/\D/g, '').slice(0, 18))} keyboardType="number-pad" contextMenuHidden />
          <NxField label="IFSC" value={form.bank.ifsc} onChangeText={(t) => setBank({ ifsc: t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11) })} autoCapitalize="characters" />
          <NxField label="Bank name" value={form.bank.bankName} onChangeText={(t) => setBank({ bankName: t })} />
          <NxField label="UPI ID" value={form.bank.upiId} onChangeText={(t) => setBank({ upiId: t.trim() })} autoCapitalize="none" />
        </>
      )}
      <NxFormError message={error} />
    </NxDialog>
  );
}

const styles = StyleSheet.create({
  scanBox: { gap: 8, marginBottom: 14 },
  scanRow: { flexDirection: 'row', gap: 10 },
  scanButton: { flex: 1 },
  carHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  carName: { flexShrink: 1, fontSize: 16,lineHeight: 23, fontWeight: '700', color: nx.tripInk },
  plateBlock: { alignItems: 'center', gap: 4, marginTop: 12 },
  rowLabel: { fontSize: 11.5, lineHeight: 16, color: nx.tripMuted, textAlign: 'center' },
  rowValue: { fontSize: 13, lineHeight: 19, fontWeight: '600', color: nx.tripInk, textAlign: 'center' },
  centerHead: { alignItems: 'center', justifyContent: 'center', minHeight: 32, marginBottom: 4 },
  headEdit: { position: 'absolute', right: 0, top: 0 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingTop: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: nx.line },
  cell: { flexGrow: 1, flexBasis: '45%', minWidth: 0, alignItems: 'center', gap: 1, paddingVertical: 7, paddingHorizontal: 4 },
  cellWide: { flexBasis: '100%' },
  rowMissing: { fontWeight: '400', color: nx.muted },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  identityText: { flex: 1, minWidth: 0, alignItems: 'center', gap: 6 },
  idPill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 8, borderWidth: 1, borderColor: '#FAD0D7', backgroundColor: nx.redSoft },
  idText: { fontSize: 11, lineHeight: 15, fontWeight: '700', letterSpacing: 0.6, color: nx.tripInk },
  identityStats: { marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: nx.line },
  headTitle: { fontSize: 13.5, lineHeight: 20, fontWeight: '700', color: nx.red, textAlign: 'center' },
  photo: { width: 64, height: 64, borderRadius: 32, backgroundColor: nx.redSoft },
  photoColumn: { alignItems: 'center', gap: 4, maxWidth: 110 },
  photoBusy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.7)' },
  photoBadge: { position: 'absolute', right: -2, bottom: -2, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.white, borderWidth: 1, borderColor: '#FAD0D7' },
  photoError: { fontSize: 10.5, lineHeight: 15, color: nx.red, textAlign: 'center' },
  driverName: { textTransform: 'capitalize' },
  plate: { flexShrink: 1, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 8, borderWidth: 1, borderColor: '#FAD0D7', backgroundColor: nx.redSoft },
  plateNumber: { fontSize: 14, lineHeight: 21, fontWeight: '700', letterSpacing: 1, color: nx.tripInk },
  stats: { flexDirection: 'row' },
  stat: { flex: 1, minWidth: 0, alignItems: 'center', gap: 2, paddingHorizontal: 6 },
  statDivider: { borderLeftWidth: 1, borderLeftColor: '#E7EAF0' },
  statValue: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: nx.tripInk, textAlign: 'center' },
  statLabel: { fontSize: 10.5, lineHeight: 15, color: nx.tripMuted, textAlign: 'center' },
});
