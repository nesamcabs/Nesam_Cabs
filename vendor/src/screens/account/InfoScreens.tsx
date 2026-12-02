// Business & contact (approved vendors may update contact details only — firestore.rules) and Agreements accepted.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import { useVendorData } from '../../context/VendorData';
import { Page } from '../../components/shell/Page';
import { Sheet, TextField } from '../../components/ui';
import { SelectField } from '../../components/SelectField';
import { Badge, Between, Btn, Empty, Feedback, Grid, H2, Notice, Panel, Small } from '../../components/kit/core';
import { dayTime, initials } from '../../components/kit/format';
import { flash } from '../../components/kit/flash';
import { updateApprovedContactInfo, updateVendorProfilePhoto } from '../../services/onboardingService';
import { PickerError, pickUploadFile, uploadVendorProfilePhoto, type UploadSource } from '../../services/storageService';
import { currentTextOf, subscribeToMyAcceptances, type Acceptance } from '../../services/agreements';
import { INDIAN_STATES } from '../../config/onboarding';
import { digitsOnly, hasErrors, normalizeSpaces, validateAltPhone, validateEmail, validatePincode, validateRequired } from '../../utils/validation';
import { formatPhone } from '../../utils/format';
import { describeDataError } from '../../utils/retry';
import { colors, fontFamily } from '../../theme';

export function BusinessScreen() {
  const { record, profile } = useVendorData();
  const b = record.business;
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    email: b?.email ?? '', altPhone: b?.altPhone ?? '', line1: b?.address.line1 ?? '', line2: b?.address.line2 ?? '',
    city: b?.address.city ?? '', state: b?.address.state ?? '', pincode: b?.address.pincode ?? '',
  });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const errors = {
    email: validateEmail(form.email), altPhone: validateAltPhone(form.altPhone, record.phone), line1: validateRequired(form.line1, 'Address line 1', 150),
    city: validateRequired(form.city, 'City', 60), state: form.state ? '' : 'Select a state.', pincode: validatePincode(form.pincode),
  };
  const err = (k: keyof typeof errors) => (submitted ? errors[k] : '');
  const save = async () => {
    setSubmitted(true);
    if (!b || hasErrors(errors) || busy) return;
    setBusy(true); setError('');
    try {
      await updateApprovedContactInfo(b, {
        email: form.email.trim().toLowerCase(), altPhone: digitsOnly(form.altPhone),
        address: { line1: normalizeSpaces(form.line1), line2: normalizeSpaces(form.line2), city: normalizeSpaces(form.city), state: form.state, pincode: form.pincode.trim() },
      });
      setEditing(false);
      flash('Contact details updated.');
    } catch (e) { setError(describeDataError(e)); } finally { setBusy(false); }
  };

  // The owner's own photo: taken or picked here, saved on the business record, shown in place of the initials.
  const [newPhoto, setPhotoUrl] = useState('');
  const photoUrl = newPhoto || b?.profilePhotoUrl || '';
  const [photoBusy, setPhotoBusy] = useState(false);
  const chooseSource = () => new Promise<UploadSource | null>((resolve) => {
    Alert.alert('Profile photo', 'Take a new photo or choose one from your gallery.', [
      { text: 'Take photo', onPress: () => resolve('camera') },
      { text: 'Gallery', onPress: () => resolve('library') },
    ], { cancelable: true, onDismiss: () => resolve(null) });
  });
  const changePhoto = async () => {
    if (!b || photoBusy) return;
    try {
      const file = await pickUploadFile(chooseSource);
      if (!file) return;
      setPhotoBusy(true);
      const url = await uploadVendorProfilePhoto(file, () => undefined);
      await updateVendorProfilePhoto(b, url);
      setPhotoUrl(url);
      flash('Profile photo updated.');
    } catch (e) {
      flash(e instanceof PickerError ? e.message : describeDataError(e), 'error');
    } finally { setPhotoBusy(false); }
  };

  const business = profile.companyName || '—';
  const facts = [
    ['GSTIN', profile.gstin || ''],
    ['PAN', profile.panNumber || ''],
    ['Fleet size (declared)', profile.totalFleetSize ? String(profile.totalFleetSize) : ''],
    ...(b?.operatingCity ? [['Operating city', b.operatingCity]] : []),
  ];
  const address = b ? [b.address.line1, b.address.line2, b.address.city, `${b.address.state ?? ''} ${b.address.pincode ?? ''}`.trim()].filter((x) => x && x.trim()).join(', ') : '';
  const contact: [React.ComponentProps<typeof Ionicons>['name'], string, string][] = [
    ['mail-outline', 'Email', b?.email || ''],
    ['call-outline', 'Alternate number', b?.altPhone ? `+91 ${b.altPhone}` : ''],
    ['location-outline', 'Address', address],
  ];

  return (
    <Page title="Business & contact" subtitle="Legal names and bank details are changed only by NESAM support.">
      <Grid>
        <View style={[styles.sheet, { flexGrow: 1 }]}>
          <View style={styles.visit}>
            <View style={styles.ringBig} pointerEvents="none" />
            <View style={styles.ringSmall} pointerEvents="none" />
            <View style={styles.visitTop}>
              <Pressable onPress={() => void changePhoto()} disabled={photoBusy || !b} accessibilityRole="button" accessibilityLabel={photoUrl ? 'Change profile photo' : 'Add profile photo'} style={styles.photoWrap}>
                <View style={styles.monogram}>
                  {photoUrl
                    ? <Image source={{ uri: photoUrl }} style={styles.photo} accessibilityIgnoresInvertColors />
                    : <Text style={styles.monogramText}>{initials(profile.companyName)}</Text>}
                  {photoBusy ? <View style={styles.photoBusy}><ActivityIndicator size="small" color={colors.primary} /></View> : null}
                </View>
                <View style={styles.photoBadge}><Ionicons name="camera" size={11} color={colors.primary} /></View>
              </Pressable>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.visitName} numberOfLines={2} accessibilityRole="header">{business}</Text>
                <Text style={styles.visitOwner} numberOfLines={1}>{profile.contactPerson || b?.vendorName || '—'}</Text>
              </View>
            </View>
            <View style={styles.visitPhone}>
              <Ionicons name="call" size={12} color={colors.white} />
              <Text style={styles.visitPhoneText}>{formatPhone(profile.phone)}</Text>
              <Text style={styles.visitPhoneTag}>Registered mobile</Text>
            </View>
          </View>
          <View style={styles.facts}>
            {facts.map(([k, v], i) => (
              <View key={k} style={[styles.fact, i % 2 === 0 && styles.factLeft, i < 2 && facts.length > 2 && styles.factTop]}>
                <Text style={styles.factKey} numberOfLines={1}>{k}</Text>
                <Text style={[styles.factValue, !v && styles.missing]} numberOfLines={1}>{v || 'Not added'}</Text>
              </View>
            ))}
          </View>
          <View style={styles.lock}>
            <Ionicons name="lock-closed-outline" size={12} color={colors.primary} />
            <Text style={styles.lockText}>To change business details, please contact NESAM support.</Text>
          </View>
        </View>
        <View style={[styles.sheet, { flexGrow: 1 }]}>
          <View style={styles.head}>
            <Text style={styles.headText} accessibilityRole="header">Contact</Text>
            {!editing ? (
              <Pressable onPress={() => setEditing(true)} accessibilityRole="button" accessibilityLabel="Edit contact details" hitSlop={8} style={({ pressed }) => [styles.edit, pressed && { backgroundColor: colors.primarySoft }]}>
                <Ionicons name="create-outline" size={13} color={colors.primary} />
                <Text style={styles.editText}>Edit</Text>
              </Pressable>
            ) : null}
          </View>
          {editing ? (
            <View style={{ padding: 14 }}>
              <TextField label="Email" required value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" error={err('email')} />
              <TextField label="Alternate number" prefix="+91" value={form.altPhone} onChangeText={(v) => set('altPhone')(digitsOnly(v).slice(0, 10))} keyboardType="phone-pad" error={err('altPhone')} />
              <TextField label="Address line 1" required value={form.line1} onChangeText={set('line1')} error={err('line1')} />
              <TextField label="Address line 2" value={form.line2} onChangeText={set('line2')} />
              <TextField label="City" required value={form.city} onChangeText={set('city')} error={err('city')} />
              <SelectField label="State / UT" required value={form.state} onChange={set('state')} options={INDIAN_STATES.map((s) => ({ value: s, label: s }))} error={err('state')} />
              <TextField label="PIN code" required value={form.pincode} onChangeText={(v) => set('pincode')(digitsOnly(v).slice(0, 6))} keyboardType="number-pad" error={err('pincode')} />
              <Feedback tone="error" message={error} />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Btn kind="secondary" title="Cancel" disabled={busy} onPress={() => setEditing(false)} style={{ flex: 1 }} />
                <Btn title="Save" icon="checkmark" busy={busy} onPress={() => void save()} style={{ flex: 1 }} />
              </View>
            </View>
          ) : (
            <View>
              {contact.map(([icon, label, value], i) => (
                <View key={label} style={[styles.contactRow, i === contact.length - 1 && { borderBottomWidth: 0 }]}>
                  <View style={styles.contactIcon}><Ionicons name={icon} size={15} color={colors.primary} /></View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.factKey}>{label}</Text>
                    <Text style={[styles.factValue, !value && styles.missing]} selectable>{value || 'Not added'}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      </Grid>
    </Page>
  );
}

export function AgreementsScreen() {
  const { profile } = useVendorData();
  const [list, setList] = useState<Acceptance[] | null>(null);
  const [view, setView] = useState<{ a: Acceptance; body: string; current: boolean } | null>(null);
  const [loading, setLoading] = useState('');
  useEffect(() => subscribeToMyAcceptances(profile.id, setList, () => setList([])), [profile.id]);
  const open = async (a: Acceptance) => {
    setLoading(a.id);
    try { setView({ a, ...(await currentTextOf(a)) }); } catch { setView({ a, body: '', current: false }); } finally { setLoading(''); }
  };
  return (
    <Page title="Agreement & accepted copy" subtitle="Who accepted which version, and when.">
      {list === null ? <Small>Loading…</Small> : list.length === 0 ? (
        <Empty icon="document-text-outline" title="No agreements recorded yet" text="When NESAM publishes terms for fleet partners, the ones you accept are listed here with the version and time." />
      ) : (
        <Grid>
          {list.map((a) => (
            <Panel key={a.id} style={{ flexGrow: 1 }}>
              <Between><Badge label={`Version ${a.version}`} tone="green" /><Small>{a.source}</Small></Between>
              <H2 style={{ marginTop: 12 }}>{a.title}</H2>
              <Small style={{ marginTop: 4 }}>Accepted {dayTime(a.acceptedAt)}</Small>
              <Btn kind="secondary" small icon="reader-outline" title="Read accepted copy" busy={loading === a.id} onPress={() => void open(a)} style={{ marginTop: 14, alignSelf: 'flex-start' }} />
            </Panel>
          ))}
        </Grid>
      )}
      {view ? (
        <Sheet visible onClose={() => setView(null)} title={view.a.title}>
          <View style={styles.accepted}><Ionicons name="checkmark-circle" size={16} color={colors.success} /><Text style={styles.acceptedText}>Accepted copy · v{view.a.version} · {dayTime(view.a.acceptedAt)}</Text></View>
          {view.current && view.body ? <Text style={styles.body}>{view.body}</Text>
            : <Notice tone="amber" title="A newer version is in force" text="This version's text is not shown here. The NESAM office can send you the exact copy you accepted." />}
        </Sheet>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  sheet: { overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: 14 },
  visit: { overflow: 'hidden', margin: 8, marginBottom: 0, padding: 13, borderRadius: 11, backgroundColor: colors.primary },
  ringBig: { position: 'absolute', top: -58, right: -40, width: 140, height: 140, borderRadius: 70, borderWidth: 18, borderColor: 'rgba(255,255,255,0.10)' },
  ringSmall: { position: 'absolute', top: -22, right: -4, width: 68, height: 68, borderRadius: 34, borderWidth: 8, borderColor: 'rgba(255,255,255,0.10)' },
  visitTop: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  photoWrap: { width: 52, height: 52 },
  monogram: { width: 52, height: 52, borderRadius: 26, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  photo: { width: 52, height: 52 },
  photoBusy: { ...(StyleSheet.absoluteFill as object), alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.7)' },
  photoBadge: { position: 'absolute', right: -3, bottom: -3, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white, borderWidth: 1, borderColor: colors.primaryBorder },
  monogramText: { fontFamily, fontSize: 15, fontWeight: '700', color: colors.primary },
  visitName: { fontFamily, fontSize: 17, fontWeight: '700', color: colors.white, textTransform: 'capitalize', letterSpacing: -0.3 },
  visitOwner: { fontFamily, fontSize: 12, color: '#FFE3E7', textTransform: 'capitalize' },
  visitPhone: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 11, paddingTop: 9, borderTopWidth: 1, borderStyle: 'dashed', borderTopColor: 'rgba(255,255,255,0.4)' },
  visitPhoneText: { fontFamily, fontSize: 13, fontWeight: '700', color: colors.white },
  visitPhoneTag: { flexGrow: 1, textAlign: 'right', fontFamily, fontSize: 9.5, color: '#FFE3E7' },
  facts: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 8 },
  fact: { width: '50%', paddingVertical: 8, paddingHorizontal: 8 },
  factLeft: { borderRightWidth: 1, borderRightColor: '#EEF0F4' },
  factTop: { borderBottomWidth: 1, borderBottomColor: '#EEF0F4' },
  factKey: { fontFamily, fontSize: 10, color: colors.muted },
  factValue: { fontFamily, fontSize: 12.5, fontWeight: '700', color: colors.ink, marginTop: 1 },
  missing: { fontWeight: '400', color: colors.faint },
  lock: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: colors.primarySoft },
  lockText: { flex: 1, fontFamily, fontSize: 10.5, color: colors.text },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 44, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#EEF0F4' },
  headText: { fontFamily, fontSize: 14, fontWeight: '700', color: colors.ink },
  edit: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 30, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, borderColor: colors.primaryBorder },
  editText: { fontFamily, fontSize: 12, fontWeight: '700', color: colors.primary },
  contactRow: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 9, paddingHorizontal: 12, borderBottomWidth: 1, borderStyle: 'dashed', borderBottomColor: '#E1E5EC' },
  contactIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  accepted:{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.successSoft, borderRadius: 9, padding: 11, marginBottom: 14 },
  acceptedText: { fontFamily, fontSize: 12, color: colors.success, fontWeight: '500' },
  body: { fontFamily, fontSize: 13.5, lineHeight: 22, color: colors.text },
});
