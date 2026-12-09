// Vendor onboarding wizard — 4 steps:
//   0 Business details            (owner name, business name, contact, city, fleet estimate)
//   1 Identity & documents        (Aadhaar and PAN on one page, one is enough; GST/registration/trade licence optional)
//   2 Fleet documentation         (per-vehicle RC, insurance, FC, permit, photo — scanned as in the fleet forms)
//   3 Review & Submit             (the partner agreement; Submit opens once it is read to the end)
// Bank details are not asked here: an approved partner adds them under Profile → Bank details.
//
// Progress is persisted to vendors/{uid} after every step so the application
// can be resumed on any device; admin-flagged sections are highlighted in orange.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../components/kit/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAvoid } from '../../components/KeyboardAvoid';
import { Ionicons } from '@expo/vector-icons';
import type {
  BusinessRegType,
  FleetVehicleDoc,
  IdentityProofType,
  StoredFile,
  VendorDocuments,
  VendorRecord,
} from '../../types/vendor';
import { subscribeToSignupSettings } from '../../services/vendorService';
import { asksVehicleAtSignup } from '../../utils/vendorSignup';
import { ONBOARDING_STEPS, SECTION_LABELS, stepOfSection, BUSINESS_REG_TYPES, INDIAN_STATES } from '../../config/onboarding';
import {
  EDITABLE_STATUSES,
  getVendorKyc,
  missingSections,
  isBikeVehicle,
  vehicleDocsMissing,
  saveBusinessAccountStep,
  registerVendor,
  RoleConflictError,
  saveDocumentsStep,
  saveFleetStep,
  submitForReview,
  type VendorKyc,
} from '../../services/onboardingService';
import {
  digitsOnly,
  fixMessage,
  groupAadhaar,
  hasErrors,
  normalizeSpaces,
  validateAadhaar,
  validateAltPhone,
  validateBusinessName,
  validateEmail,
  validateFleetSize,
  validatePan,
  validatePersonName,
  validateRegistrationNumber,
} from '../../utils/validation';
import { formatName } from '../../utils/names';
import {
  buildFleetDetails,
  displayPlate,
  emptyVehicle,
  isPlate,
  normalizePlate,
  validateVehicle,
  type VehicleErrors,
} from '../../utils/fleet';
import { describeDataError } from '../../utils/retry';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { Badge, Button, FullScreenLoader, Notice, Segmented, TextField } from '../../components/ui';
import { PartnerLockup } from '../../components/shell/PartnerLockup';
import { SUPPORT } from '../../config/constants';
import { FileUploadField } from '../../components/FileUploadField';
import { AgreementBox } from './AgreementBox';
import { VehicleDetails, missingDetail } from './VehicleDetails';
import { callFunction } from '../../services/callables';
import { displayDate, todayIso } from '../../components/fields';
import { CalendarField } from '../../components/CalendarField';
import { DocRow, ScanLock } from '../../components/fleet/FlowKit';
import { FrontBackRow } from '../../components/fleet/FrontBackRow';
import { canReadScans, readIdScan, readScan } from '../../services/docScan';
import { deleteVendorFile, type LocalFile } from '../../services/storageService';
import { keepScan, sidesOf, withSide } from './scanFiles';
import { colors, radius, space, type } from '../../theme';
import { useTakenNumbers } from '../../services/identityNumbers';

/** The scan rows report through `save`, so there is nothing more to do on change. */
const noop = () => undefined;


interface WizardProps {
  record: VendorRecord | null;
  phone: string;
  notice?: string;
  onSignOut: () => void;
}

function initialStep(record: VendorRecord | null): number {
  if (!record) return 0;
  if ((record.status === 'CHANGES_REQUESTED' || record.status === 'REJECTED') && record.review?.flaggedSections.length) {
    return stepOfSection(record.review.flaggedSections[0]!);
  }
  return Math.min(record.onboardingStep, ONBOARDING_STEPS.length - 1);
}

export function OnboardingWizard({ record, phone, notice, onSignOut }: WizardProps) {
  const { online } = useNetworkStatus();
  const [step, setStep] = useState(() => initialStep(record));
  const [kyc, setKyc] = useState<VendorKyc | null>(null);
  const [prefillLoading, setPrefillLoading] = useState(!!record);
  const hasRecord = !!record;
  // The office can switch the vehicle step off: Documents then leads straight to the Agreement.
  const [askVehicle, setAskVehicle] = useState(true);
  useEffect(() => subscribeToSignupSettings((s) => setAskVehicle(asksVehicleAtSignup(s))), []);
  useEffect(() => { if (!askVehicle && step === 2) setStep(3); }, [askVehicle, step]);

  // Load private KYC details for resuming vendors (so bank fields pre-fill).
  useEffect(() => {
    if (!hasRecord) return;
    let alive = true;
    getVendorKyc()
      .catch(() => null)
      .then((k) => {
        if (!alive) return;
        setKyc(k);
        setPrefillLoading(false);
      });
    return () => { alive = false; };
  }, [hasRecord]);

  const next = useCallback(() => setStep((s) => Math.min(s + 1 + (!askVehicle && s === 1 ? 1 : 0), ONBOARDING_STEPS.length - 1)), [askVehicle]);
  const back = useCallback(() => setStep((s) => Math.max(s - 1 - (!askVehicle && s === 3 ? 1 : 0), 0)), [askVehicle]);

  // Android back steps backwards through the wizard.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step > 0) { back(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [step, back]);

  if (hasRecord && prefillLoading) return <FullScreenLoader label="Preparing your application…" />;

  const correction = record && (record.status === 'CHANGES_REQUESTED' || record.status === 'REJECTED') ? record : null;
  const flagged = correction?.review?.flaggedSections ?? [];

  const offline = !online ? <Notice tone="warning" message="You're offline. Uploads and saves will fail until you reconnect." /> : null;
  const asked = correction ? (
    <Notice
      tone="warning"
      message={`${correction.status === 'REJECTED' ? 'Your application was not approved.' : 'The NESAM team requested changes.'}${
        correction.review?.note ? `
${correction.review.note}` : ''
      }${flagged.length ? `
Please update: ${flagged.map((s) => SECTION_LABELS[s]).join(', ')}. Then resubmit from the final step.` : ''}`}
    />
  ) : null;
  const links = (
    <View style={[styles.links, step === 3 && styles.linksFoot]}>
      <Pressable onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} accessibilityRole="button" accessibilityLabel={`Call partner support on ${SUPPORT.display}`} hitSlop={8} style={styles.link}>
        <Ionicons name="call-outline" size={15} color={colors.primary} />
        <Text style={[styles.linkText, { color: colors.primary }]}>{SUPPORT.display}</Text>
      </Pressable>
      <Pressable onPress={onSignOut} accessibilityRole="button" hitSlop={8} style={styles.link}>
        <Ionicons name="log-out-outline" size={15} color={colors.muted} />
        <Text style={[styles.linkText, { color: colors.muted }]}>Log out</Text>
      </Pressable>
    </View>
  );

  // The last step is one open page: the agreement takes the room between the logo and the buttons.
  if (record && step === 3) {
    return (
      <SafeAreaView style={styles.reading} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={styles.readingContent}>
          <View style={styles.readingLogo}><PartnerLockup maxWidth={290} /></View>
          <ReviewStep record={record} onBack={back} intro={asked} />
          {links}
        </ScrollView>
      </SafeAreaView>
    );
  }

  let body: React.ReactNode;
  // No record yet: a new partner. Saving Business details creates it.
  if (!record || step === 0) body = <BusinessAccountStep record={record} phone={phone} onNext={next} />;
  else if (step === 1) body = <DocumentsStep record={record} kyc={kyc} onKycChange={setKyc} onNext={next} onBack={back} skipVehicle={!askVehicle} />;
  else body = <FleetStep record={record} onNext={next} onBack={back} />;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <KeyboardAvoid>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {/* Laid out like "Become a Partner" before it: the logo in the middle on top, support and Sign out below. */}
        {!record || step === 0 ? null : <View style={styles.logo}><PartnerLockup /></View>}
        {offline}
        {notice && step === 0 ? <Notice tone="info" message={notice} /> : null}
        {asked}

        <View style={styles.body}>{body}</View>

        {links}
      </ScrollView>
      </KeyboardAvoid>
    </SafeAreaView>
  );
}

// ── Step 0: business details ────────────────────────────────────────────────

function BusinessAccountStep({
  record, phone, onNext,
}: {
  record: VendorRecord | null;
  phone: string;
  onNext: () => void;
}) {
  const b = record?.business as (VendorRecord['business'] & { operatingCity?: string; estimatedFleetSize?: number }) | null | undefined;
  const [form, setForm] = useState({
    vendorName: b?.vendorName ?? '',
    businessName: b?.businessName ?? '',
    email: b?.email ?? '',
    altPhone: b?.altPhone ?? '',
    operatingCity: b?.operatingCity ?? '',
    estimatedFleetSize: b?.estimatedFleetSize ? String(b.estimatedFleetSize) : '',
  });
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const errors = useMemo(() => ({
    vendorName: validatePersonName(form.vendorName, 'Name'),
    businessName: validateBusinessName(form.businessName),
    email: validateEmail(form.email),
    altPhone: validateAltPhone(form.altPhone, phone),
    operatingCity: form.operatingCity.trim().length < 2 ? 'Operating city is required.' : '',
    estimatedFleetSize: validateFleetSize(form.estimatedFleetSize),
  }), [form, phone]);
  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  const err = (key: keyof typeof errors) => (submitted ? errors[key] : '');

  const submit = async () => {
    setSubmitted(true);
    if (hasErrors(errors) || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      const values = {
        vendorName: formatName(form.vendorName),
        businessName: formatName(form.businessName),
        email: form.email.trim().toLowerCase(),
        altPhone: digitsOnly(form.altPhone),
        operatingCity: normalizeSpaces(form.operatingCity),
        estimatedFleetSize: Number(form.estimatedFleetSize),
      };
      if (record) {
        await saveBusinessAccountStep(record, values);
        onNext();
      } else {
        // The new record brings up the wizard at the next step by itself.
        await registerVendor(phone, values);
      }
    } catch (e) {
      const own = e instanceof RoleConflictError || (e as { code?: string }).code === 'failed-precondition';
      setSaveError(own ? (e as Error).message : describeDataError(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View>
      <View style={styles.crown}>
        <View style={styles.crownLogo}><PartnerLockup maxWidth={240} /></View>
        <Text style={styles.crownTitle} accessibilityRole="header">Business details</Text>
      </View>
      <View style={styles.sheet}>
        <SheetField label="Name" value={form.vendorName} onChangeText={set('vendorName')} onLeave={() => setForm((f) => ({ ...f, vendorName: formatName(f.vendorName) }))} error={err('vendorName')} placeholder="Your full name" autoComplete="name" autoCapitalize="words" />
        <SheetField label="Business name" value={form.businessName} onChangeText={set('businessName')} onLeave={() => setForm((f) => ({ ...f, businessName: formatName(f.businessName) }))} error={err('businessName')} placeholder="Nesam Cabs" autoCapitalize="words" />
        <SheetField label="Business email" value={form.email} onChangeText={set('email')} error={err('email')} placeholder="info@nesamcabs.com" keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
        <SheetField label="Alternate mobile (optional)" value={form.altPhone} onChangeText={(v) => set('altPhone')(digitsOnly(v).slice(0, 10))} error={err('altPhone')} keyboardType="number-pad" placeholder="10-digit mobile" />
        <View style={styles.beside}>
          <SheetField half label="Operating city" value={form.operatingCity} onChangeText={set('operatingCity')} error={err('operatingCity')} placeholder="Chennai" />
          <SheetField half label="Fleet size" value={form.estimatedFleetSize} onChangeText={(v) => set('estimatedFleetSize')(digitsOnly(v).slice(0, 4))} error={err('estimatedFleetSize')} keyboardType="number-pad" placeholder="e.g. 5" />
        </View>
      </View>
      {submitted && hasErrors(errors) ? <Notice message={fixMessage(errors)} /> : null}
      <Notice message={saveError} onRetry={saveError ? () => void submit() : undefined} />
      <Button title={saving ? 'Saving…' : 'Save & continue'} loading={saving} onPress={() => void submit()} />
    </View>
  );
}

/** One line of the white sheet: the name over what is typed, both in the middle. */
function SheetField({ label, error, half, onLeave, ...input }: React.ComponentProps<typeof TextInput> & {
  label: string;
  error?: string;
  /** Shares the last row, which has no line under it. */
  half?: boolean;
  onLeave?: () => void;
}) {
  const box = useRef<React.ComponentRef<typeof TextInput>>(null);
  const [on, setOn] = useState(false);
  return (
    <Pressable accessible={false} onPress={() => box.current?.focus()} style={[styles.entry, half && styles.entryHalf, on && styles.entryOn, !!error && styles.entryBad]}>
      <Text style={[styles.entryName, on && { color: colors.primary }]} numberOfLines={1}>{label}</Text>
      <TextInput ref={box} {...input} accessibilityLabel={label} placeholderTextColor={colors.faint} style={styles.entryInput}
        onFocus={() => setOn(true)} onBlur={() => { setOn(false); onLeave?.(); }} />
      {error ? <Text style={styles.entryError}>{error}</Text> : null}
    </Pressable>
  );
}

// ── Step 1: identity & business documents ────────────────────────────────────

function DocumentsStep({
  record, kyc, onKycChange, onNext, onBack, skipVehicle,
}: {
  record: VendorRecord;
  kyc: VendorKyc | null;
  onKycChange: (k: VendorKyc) => void;
  onNext: () => void;
  onBack: () => void;
  /** The office does not ask for a vehicle at sign-up: saving here also marks the application so, and the Agreement is next. */
  skipVehicle: boolean;
}) {
  const saved = record.documents;
  const [bizType, setBizType] = useState<BusinessRegType>(saved?.businessRegistration.type ?? 'GST');
  const [bizNumber, setBizNumber] = useState(saved?.businessRegistration.number ?? '');
  const [bizFiles, setBizFiles] = useState<StoredFile[]>(saved?.businessRegistration.files ?? []);
  // Aadhaar and PAN are on one page; one of them is enough. Both are kept in the identity files, the PAN scan named "pan".
  // A passport is no longer taken: such an application scans an Aadhaar or PAN instead.
  const savedType = saved?.identityProof.type;
  const savedFiles = savedType === 'PASSPORT' ? [] : saved?.identityProof.files ?? [];
  const isPanScan = (f: StoredFile) => savedType === 'PAN' || /^pan\./.test(f.name);
  const [aadhaarNumber, setAadhaarNumber] = useState(savedType === 'AADHAAR' ? kyc?.identityNumber ?? '' : '');
  const [aadhaarFiles, setAadhaarFiles] = useState<StoredFile[]>(() => savedFiles.filter((f) => !isPanScan(f)));
  const [panNumber, setPanNumber] = useState((savedType === 'PAN' ? kyc?.identityNumber : kyc?.panNumber) ?? '');
  const [panFiles, setPanFiles] = useState<StoredFile[]>(() => savedFiles.filter(isPanScan));
  const [bizOpen, setBizOpen] = useState(() => !!(saved?.businessRegistration.number || saved?.businessRegistration.files.length));
  const [bizBusy, setBizBusy] = useState(false);
  const [uploads, setUploads] = useState(0);
  const [reading, setReading] = useState(0);
  const [scanNotes, setScanNotes] = useState({ aadhaar: '', pan: '' });
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const bizDef = BUSINESS_REG_TYPES.find((x) => x.value === bizType)!;
  const { front, back } = sidesOf(aadhaarFiles);
  const onBusy = useCallback((b: boolean) => setUploads((n) => Math.max(0, n + (b ? 1 : -1))), []);
  // Reading takes some seconds: a number typed meanwhile is not replaced.
  const typed = useRef({ aadhaar: aadhaarNumber, pan: panNumber });
  useEffect(() => { typed.current = { aadhaar: aadhaarNumber, pan: panNumber }; }, [aadhaarNumber, panNumber]);

  /** A new scan in place of the old one; an upload that was never saved is cleared from storage. */
  const replaceScans = (old: StoredFile[], next: StoredFile[], set: (files: StoredFile[]) => void) => {
    const kept = new Set([...next, ...savedFiles].map((f) => f.path));
    old.filter((f) => !kept.has(f.path)).forEach((f) => deleteVendorFile(f.path).catch(noop));
    set(next);
  };

  const readCard = (card: 'aadhaar' | 'pan', file: LocalFile) => {
    const note = (text: string) => setScanNotes((n) => ({ ...n, [card]: text }));
    if (!canReadScans) return note('Photo saved. Type the number below.');
    // A number already there is never replaced, so there is nothing to read (reading is the slow part).
    if (typed.current[card]) return note('Photo saved. Check the number below.');
    note('Reading the scan…');
    setReading((n) => n + 1);
    return void readIdScan(card, file)
      .then(({ number, problem }) => {
        if (number && !typed.current[card]) {
          (card === 'aadhaar' ? setAadhaarNumber : setPanNumber)(number);
          note('Number filled. Please check.');
        } else note(number || typed.current[card] ? 'Photo saved. Check the number below.' : `Photo saved. ${problem}`);
      })
      .catch(() => note('Photo saved. Type the number below.'))
      .finally(() => setReading((n) => n - 1));
  };

  // One card is enough, but a card that is started needs both its scan and its number.
  const aadhaarStarted = !!aadhaarNumber || aadhaarFiles.length > 0;
  const panStarted = !!panNumber || panFiles.length > 0;

  // Business proof is optional, but once started it needs both the number and the document.
  const bizStarted = !!bizNumber.trim() || bizFiles.length > 0;

  const errors = useMemo(() => ({
    bizNumber: bizStarted ? validateRegistrationNumber(bizNumber) : '',
    bizFiles: bizStarted && bizFiles.length === 0 ? 'Upload the document, or clear the number to skip.' : '',
    identity: !aadhaarStarted && !panStarted ? 'Add your Aadhaar or PAN card.' : '',
    aadhaarNumber: aadhaarStarted ? validateAadhaar(aadhaarNumber) : '',
    idFront: aadhaarStarted && !front ? 'Scan the Aadhaar front.' : '',
    idBack: aadhaarStarted && !back ? 'Scan the Aadhaar back.' : '',
    panNumber: panStarted ? validatePan(panNumber) : '',
    panFile: panStarted && panFiles.length === 0 ? 'Scan the PAN card.' : '',
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [bizStarted, bizNumber, bizFiles, aadhaarNumber, aadhaarFiles, panNumber, panFiles]);
  const err = (key: keyof typeof errors) => (submitted ? errors[key] : '');

  const masked = (value: string): string => {
    const v = value.replace(/\s/g, '');
    if (v.length <= 4) return v;
    return '•'.repeat(Math.min(v.length - 4, 8)) + v.slice(-4);
  };

  const taken = useTakenNumbers('vendor', { aadhaar: aadhaarNumber, pan: panNumber });

  const submit = async () => {
    setSubmitted(true);
    if (hasErrors(errors) || saving || uploading || taken.aadhaar || taken.pan) return;
    // Aadhaar is the main identity when it is given; a PAN given with it is kept beside it.
    const type: IdentityProofType = aadhaarStarted ? 'AADHAAR' : 'PAN';
    const number = (aadhaarStarted ? aadhaarNumber : panNumber).trim();
    const alsoPan = aadhaarStarted && panStarted ? panNumber.trim() : '';
    const documents: VendorDocuments = {
      businessRegistration: { type: bizType, number: bizNumber.trim().toUpperCase(), files: bizFiles },
      // Written even when empty: the save merges, and an old PAN must not stay behind.
      identityProof: { type, maskedNumber: masked(number), panMaskedNumber: masked(alsoPan), files: [...aadhaarFiles, ...panFiles] },
    };
    setSaving(true);
    setSaveError('');
    try {
      await saveDocumentsStep(record, documents, number, alsoPan, skipVehicle);
      onKycChange({ identityNumber: number, panNumber: alsoPan, payout: kyc?.payout ?? null });
      onNext();
    } catch (e) {
      setSaveError(describeDataError(e));
    } finally {
      setSaving(false);
    }
  };

  const uploading = bizBusy || uploads > 0 || reading > 0;

  return (
    <ScanLock.Provider value={uploads > 0 || reading > 0}>
    <View>
      <Heading title="Owner identity" />
      <Text style={styles.oneIsEnough}>Aadhaar or PAN — one is enough</Text>
      <Box>
        <FrontBackRow icon="card-outline" title="Aadhaar card" vehicleId="" noView note={scanNotes.aadhaar} onBusyChange={onBusy}
          sides={[
            { label: 'Front', kind: 'aadhaar-front', value: front?.path ?? '', onChange: noop, onFile: (file) => readCard('aadhaar', file), save: keepScan('identity_proof', 'aadhaar-front', (f) => replaceScans(aadhaarFiles, withSide(aadhaarFiles, 'front', f), setAadhaarFiles)), error: err('idFront') },
            { label: 'Back', kind: 'aadhaar-back', value: back?.path ?? '', onChange: noop, onFile: (file) => readCard('aadhaar', file), save: keepScan('identity_proof', 'aadhaar-back', (f) => replaceScans(aadhaarFiles, withSide(aadhaarFiles, 'back', f), setAadhaarFiles)), error: err('idBack') },
          ]} />
        <TextField
          boxed
          centeredLabel
          label="Aadhaar number"
          // Spaces are added only in the browser: rewriting the text while typing makes Android's input jump the cursor.
          value={Platform.OS === 'web' ? groupAadhaar(aadhaarNumber) : aadhaarNumber}
          keyboardType="number-pad"
          onChangeText={(v) => setAadhaarNumber(digitsOnly(v).slice(0, 12))}
          error={err('aadhaarNumber') || taken.aadhaar}
          placeholder="1234 5678 9012"
          autoCorrect={false}
        />
      </Box>
      <Box>
        <View style={{ marginBottom: space.sm }}>
          <DocRow plain pdf capture="scan" noView icon="card-outline" title="PAN card" vehicleId="" kind="pan" value={panFiles[0]?.path ?? ''}
            onChange={noop} onFile={(file) => readCard('pan', file)} note={scanNotes.pan} save={keepScan('identity_proof', 'pan', (f) => replaceScans(panFiles, [f], setPanFiles))} onBusyChange={onBusy} error={err('panFile')} />
        </View>
        <TextField
          boxed
          centeredLabel
          label="PAN number"
          value={panNumber}
          onChangeText={(v) => setPanNumber(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))}
          error={err('panNumber') || taken.pan}
          placeholder="ABCDE1234F"
          autoCapitalize="characters"
          autoCorrect={false}
        />
      </Box>

      {bizOpen ? (
        <Box>
          <SectionHead icon="business-outline" title="Business proof" tag="Optional" />
          <View style={styles.segmentWrap}>
            <Segmented options={BUSINESS_REG_TYPES.map((t) => ({ value: t.value, label: t.short }))} value={bizType} onChange={setBizType} />
          </View>
          <TextField
            label={`${bizDef.label} number`}
            value={bizNumber}
            onChangeText={(v) => setBizNumber(v.toUpperCase().replace(/\s/g, ''))}
            error={err('bizNumber')}
            placeholder={bizDef.placeholder}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          <FileUploadField
            label="Certificate copy"
            category="business_registration"
            files={bizFiles}
            onChange={setBizFiles}
            persistedPaths={new Set(bizFiles.map((f) => f.path))}
            onBusyChange={setBizBusy}
            error={err('bizFiles')}
            max={3}
          />
          {!bizStarted && !bizBusy ? (
            <Text style={styles.skip} onPress={() => setBizOpen(false)} accessibilityRole="button">Skip business proof</Text>
          ) : null}
        </Box>
      ) : (
        <Pressable style={styles.optional} onPress={() => setBizOpen(true)} accessibilityRole="button" accessibilityLabel="Add business proof (optional)">
          <View style={styles.sectionIcon}><Ionicons name="business-outline" size={17} color={colors.primary} /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.sectionTitle}>Business proof</Text>
            <Text style={type.tiny}>Optional · GST, registration or licence</Text>
          </View>
          <Ionicons name="add-circle-outline" size={22} color={colors.primary} />
        </Pressable>
      )}

      {submitted && hasErrors(errors) ? <Notice message={fixMessage(errors)} /> : null}
      {uploading ? <Notice tone="info" message="Upload in progress — please wait before saving." /> : null}
      <Notice message={saveError} onRetry={saveError ? () => void submit() : undefined} />
      <View style={styles.nav}>
        <Button title="Back" variant="secondary" onPress={onBack} disabled={saving} style={{ flex: 1 }} />
        <Button title={saving ? 'Saving…' : 'Save & continue'} loading={saving} disabled={uploading} onPress={() => void submit()} style={{ flex: 2 }} />
      </View>
    </View>
    </ScanLock.Provider>
  );
}

// ── Step 2: fleet ────────────────────────────────────────────────────────────

/** The kind of vehicle decides its documents. A car keeps whatever category it already has (none for a new one). */
const VEHICLE_KINDS: { value: 'Car' | 'Auto' | 'Bike'; label: string }[] = [{ value: 'Car', label: 'Car' }, { value: 'Auto', label: 'Auto' }, { value: 'Bike', label: 'Bike' }];

/** Each vehicle needs its RC, insurance, FC, permit and a front photo (with validity dates); a bike needs only its RC,
 *  insurance and its front and back photos. NESAM verifies them before approval. */
function FleetStep({ record, onNext, onBack }: { record: VendorRecord; onNext: () => void; onBack: () => void }) {
  const saved = useMemo(() => record.fleet?.vehicles ?? [], [record.fleet]);
  // With one vehicle (or none) there is no list page: the form opens straight away, filled with what is
  // already saved, and finishing it goes to the next step. Only an older application with several has the list.
  const [lone] = useState(saved.length <= 1);
  const [vehicles, setVehicles] = useState<FleetVehicleDoc[]>(lone ? [] : saved);
  const [draft, setDraft] = useState<FleetVehicleDoc>(() => ({ ...emptyVehicle(), ...(lone ? saved[0] : null) }));
  const [adding, setAdding] = useState(lone);
  const [editing, setEditing] = useState(''); // plate of a saved vehicle being completed
  const [errors, setErrors] = useState<VehicleErrors>({});
  const [uploads, setUploads] = useState(0);
  const [reading, setReading] = useState(0);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [stepError, setStepError] = useState('');

  const persisted = useMemo(
    () => new Set(saved.flatMap((v) => [...v.rcFiles, ...v.insuranceFiles, ...v.fitnessFiles, ...v.permitFiles, ...v.frontPhotoFiles, ...(v.backPhotoFiles ?? [])].map((f) => f.path))),
    [saved],
  );
  const onBusy = useCallback((b: boolean) => setUploads((n) => Math.max(0, n + (b ? 1 : -1))), []);
  const uploading = uploads > 0 || reading > 0;
  const bike = isBikeVehicle(draft);
  const rc = sidesOf(draft.rcFiles);

  const plate = normalizePlate(draft.registrationNumber);

  /** A new scan in place of the old one; an upload that was never saved is cleared from storage. */
  const setFiles = (key: 'rcFiles' | 'insuranceFiles' | 'fitnessFiles' | 'permitFiles' | 'frontPhotoFiles' | 'backPhotoFiles', files: StoredFile[]) => {
    const still = new Set(files.map((f) => f.path));
    (draft[key] ?? []).filter((f) => !still.has(f.path) && !persisted.has(f.path)).forEach((f) => deleteVendorFile(f.path).catch(noop));
    setDraft((d) => ({ ...d, [key]: files }));
  };

  // ── Reading a scan (web only), as in the fleet's vehicle form: only an empty box is filled ──
  const latest = useRef(draft);
  useEffect(() => { latest.current = draft; }, [draft]);
  const note = (key: string, text: string) => setNotes((n) => ({ ...n, [key]: text }));
  const readRc = (file: LocalFile) => {
    if (!canReadScans || latest.current.registrationNumber.trim()) return;
    setReading((n) => n + 1);
    void readScan('rc', file, { vehicleNumber: '' }, todayIso())
      .then((out) => {
        const number = out.ok ? out.values.vehicleNumber : '';
        if (number && !latest.current.registrationNumber.trim()) setDraft((d) => ({ ...d, registrationNumber: number.toUpperCase() }));
      })
      .catch(noop)
      .finally(() => setReading((n) => n - 1));
  };
  const readDate = (type: 'insurance' | 'permit' | 'fitness', key: 'insuranceUpto' | 'permitUpto' | 'fitnessUpto', file: LocalFile) => {
    if (!canReadScans) return;
    const today = todayIso();
    note(type, 'Reading the details…');
    setReading((n) => n + 1);
    const typedPlate = normalizePlate(latest.current.registrationNumber);
    void readScan(type, file, { expiryDate: latest.current[key] }, today, isPlate(typedPlate) ? typedPlate : undefined)
      .then((out) => {
        if (!out.ok) return note(type, out.message);
        const date = out.values.expiryDate;
        if (date && date > today && !latest.current[key]) {
          setDraft((d) => ({ ...d, [key]: date }));
          return note(type, 'Filled: valid till date. Please check.');
        }
        return note(type, latest.current[key] ? '' : 'Date not filled. Choose it below.');
      })
      .catch(() => note(type, 'Date not filled. Choose it below.'))
      .finally(() => setReading((n) => n - 1));
  };

  const resetEditor = () => {
    setDraft(emptyVehicle());
    setNotes({});
    setErrors({});
    setStepError('');
    setEditing('');
  };

  /** Opens a saved vehicle (e.g. the one from sign-up) to upload its missing documents. */
  const completeVehicle = (v: FleetVehicleDoc) => {
    setVehicles((list) => list.filter((x) => x.registrationNumber !== v.registrationNumber));
    setDraft(v);
    setEditing(v.registrationNumber);
    setErrors({});
    setStepError('');
    setAdding(true);
  };

  /** The vehicle in the form, ready to keep; null (with the reason on screen) while something is missing. */
  const takenPlate = useTakenNumbers('vendor', { plate: draft.registrationNumber }).plate;

  const checkedVehicle = (): FleetVehicleDoc | null => {
    setStepError('');
    const e = validateVehicle(draft, { others: vehicles.map((v) => normalizePlate(v.registrationNumber)) });
    setErrors(e);
    if (Object.keys(e).length) { setStepError(Object.values(e)[0] ?? ''); return null; }
    if (uploading) return null;
    if (takenPlate) { setStepError(takenPlate); return null; }
    const detail = missingDetail(draft);
    if (detail) { setStepError(detail); return null; }
    const missingDocs = vehicleDocsMissing(draft);
    if (missingDocs.length) { setStepError(`Upload the vehicle's ${missingDocs.join(', ')} to continue.`); return null; }
    if (!rc.front || !rc.back) { setStepError('Scan both sides of the RC.'); return null; }
    if (bike && !draft.insuranceUpto) { setStepError('Enter the insurance validity date.'); return null; }
    if (!bike && (!draft.insuranceUpto || !draft.fitnessUpto || !draft.permitUpto)) { setStepError('Enter the insurance, FC and permit validity dates.'); return null; }
    // Only the papers of the chosen kind are kept, in case the kind was changed after uploading.
    const kept = bike ? { ...draft, fitnessFiles: [], permitFiles: [], fitnessUpto: '', permitUpto: '' } : { ...draft, backPhotoFiles: [] };
    return { ...kept, registrationNumber: plate, source: draft.source || 'manual' };
  };

  const addVehicle = () => {
    const vehicle = checkedVehicle();
    if (!vehicle) return;
    setVehicles((list) => [...list, vehicle]);
    resetEditor();
    setAdding(false);
  };

  const store = async (list: FleetVehicleDoc[]) => {
    if (uploading || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await saveFleetStep(record, buildFleetDetails(list));
      onNext();
    } catch (e) {
      setSaveError(describeDataError(e));
    } finally {
      setSaving(false);
    }
  };

  const submit = async () => {
    if (lone) {
      const vehicle = checkedVehicle();
      if (vehicle) await store([vehicle]);
      return;
    }
    setStepError('');
    if (!vehicles.length) { setStepError('Add at least one vehicle.'); return; }
    if (adding && draft.registrationNumber.trim()) { setStepError('Finish adding the vehicle you started, or clear it, before continuing.'); return; }
    const incomplete = vehicles.find((v) => vehicleDocsMissing(v).length);
    if (incomplete) { setStepError(`Upload documents for ${displayPlate(incomplete.registrationNumber)} to continue.`); return; }
    await store(vehicles);
  };

  return (
    <View>
      {vehicles.length && !adding ? <Heading title="Your vehicles" /> : null}
      {vehicles.map((v) => {
        const pending = vehicleDocsMissing(v).length > 0;
        const about = [[v.make, v.model].filter(Boolean).join(' '), v.category === 'Premium SUV' ? 'Innova Crysta' : v.category].filter(Boolean).join(' · ');
        return (
          <View key={v.registrationNumber} style={[styles.vehicle, pending && !!stepError && styles.vehicleDue]}>
            <View style={styles.vehicleTop}>
              <View style={styles.sectionIcon}><Ionicons name={isBikeVehicle(v) ? 'bicycle-outline' : 'car-outline'} size={18} color={colors.primary} /></View>
              <View style={styles.vehicleName}>
                <Text style={type.h3}>{displayPlate(v.registrationNumber)}</Text>
                {about ? <Text style={type.tiny}>{about}</Text> : null}
                <Text style={[styles.vehicleState, !pending && { color: colors.success }]}>{pending ? 'Documents pending' : 'Documents added'}</Text>
              </View>
              <Pressable
                style={styles.vehicleRemove}
                onPress={() => { setStepError(''); setVehicles((list) => list.filter((x) => x.registrationNumber !== v.registrationNumber)); }}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${displayPlate(v.registrationNumber)}`}
                hitSlop={6}
              >
                <Ionicons name="trash-outline" size={18} color={colors.muted} />
              </Pressable>
            </View>
            {pending ? (
              <Pressable style={styles.vehicleUpload} onPress={() => completeVehicle(v)} accessibilityRole="button" accessibilityLabel={`Upload documents for ${displayPlate(v.registrationNumber)}`}>
                <Ionicons name="cloud-upload-outline" size={17} color={colors.primary} />
                <Text style={styles.vehicleUploadText}>Upload documents</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}

      {/* With no vehicle left in the list the form opens by itself: there is no "add" button. */}
      {adding || !vehicles.length ? (
        <ScanLock.Provider value={uploading}>
        <View style={{ marginBottom: space.md }}>
          <Heading title={editing ? `Documents for ${displayPlate(editing)}` : 'Add a vehicle'} />
          <Box>
            <View style={styles.segmentWrap}>
              <Segmented options={VEHICLE_KINDS} value={draft.category === 'Auto' || draft.category === 'Bike' ? draft.category : 'Car'}
                onChange={(kind) => { setStepError(''); setDraft((d) => ((d.category === 'Auto' || d.category === 'Bike' ? d.category : 'Car') === kind ? d : { ...d, category: kind === 'Car' ? '' : kind, make: '', model: '', passengerSeats: kind === 'Bike' ? 1 : 0, fuelType: '' })); }} />
            </View>
            {/* The RC comes first: scanning it fills an empty number. */}
            <FrontBackRow icon="document-text-outline" title="Registration certificate (RC)" vehicleId="" noView onBusyChange={onBusy}
              sides={[
                { label: 'Front', kind: 'rc-front', value: rc.front?.path ?? '', onChange: noop, onFile: readRc, save: keepScan('vehicle_rc', 'rc-front', (f) => setFiles('rcFiles', withSide(draft.rcFiles, 'front', f))) },
                { label: 'Back', kind: 'rc-back', value: rc.back?.path ?? '', onChange: noop, onFile: readRc, save: keepScan('vehicle_rc', 'rc-back', (f) => setFiles('rcFiles', withSide(draft.rcFiles, 'back', f))) },
              ]} />
            <TextField
              boxed
              centeredLabel
              label="Registration number"
              required
              value={draft.registrationNumber}
              onChangeText={(t) => setDraft((d) => ({ ...d, registrationNumber: t.toUpperCase() }))}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="TN 01 AB 1234"
              error={errors.registrationNumber || takenPlate}
            />
          </Box>
          <Box>
            <VehicleDetails
              key={`${editing}-${draft.category === 'Auto' || draft.category === 'Bike' ? draft.category : 'Car'}`}
              draft={draft}
              kind={draft.category === 'Auto' || draft.category === 'Bike' ? draft.category : 'Car'}
              onChange={(patch) => { setStepError(''); setDraft((d) => ({ ...d, ...patch })); }}
            />
          </Box>
          <Box list>
            {bike ? null : (
              <DocRow plain flat noView icon="camera-outline" title="Vehicle photo" vehicleId="" kind="photo" required value={draft.frontPhotoFiles[0]?.path ?? ''}
                onChange={noop} save={keepScan('vehicle_photos', 'front-photo', (f) => setFiles('frontPhotoFiles', [f]))} onBusyChange={onBusy} />
            )}
            <DocRow plain flat pdf noView capture="scan" icon="shield-checkmark-outline" title="Insurance" vehicleId="" kind="insurance" required value={draft.insuranceFiles[0]?.path ?? ''}
              onChange={noop} onFile={(file) => readDate('insurance', 'insuranceUpto', file)} note={notes.insurance} save={keepScan('vehicle_insurance', 'insurance', (f) => setFiles('insuranceFiles', [f]))} onBusyChange={onBusy}>
              <CalendarField inline label="Valid till" value={draft.insuranceUpto} onChange={(d) => setDraft((x) => ({ ...x, insuranceUpto: d }))} minimumDate={new Date()} />
            </DocRow>
            {bike ? (
              <>
                <Text style={styles.photoNote}>Photos: the number plate must be clearly visible.</Text>
                <DocRow plain flat noView icon="camera-outline" title="Front photo" vehicleId="" kind="photo" required value={draft.frontPhotoFiles[0]?.path ?? ''}
                  onChange={noop} save={keepScan('vehicle_photos', 'front-photo', (f) => setFiles('frontPhotoFiles', [f]))} onBusyChange={onBusy} />
                <DocRow plain flat noView icon="camera-outline" title="Back photo" vehicleId="" kind="back-photo" required value={draft.backPhotoFiles?.[0]?.path ?? ''}
                  onChange={noop} save={keepScan('vehicle_photos', 'back-photo', (f) => setFiles('backPhotoFiles', [f]))} onBusyChange={onBusy} />
              </>
            ) : (
              <>
                <DocRow plain flat pdf noView capture="scan" icon="ribbon-outline" title="Permit" vehicleId="" kind="permit" required value={draft.permitFiles[0]?.path ?? ''}
                  onChange={noop} onFile={(file) => readDate('permit', 'permitUpto', file)} note={notes.permit} save={keepScan('vehicle_permit', 'permit', (f) => setFiles('permitFiles', [f]))} onBusyChange={onBusy}>
                  <CalendarField inline label="Valid till" value={draft.permitUpto} onChange={(d) => setDraft((x) => ({ ...x, permitUpto: d }))} minimumDate={new Date()} />
                </DocRow>
                <DocRow plain flat pdf noView capture="scan" icon="construct-outline" title="Fitness certificate (FC)" vehicleId="" kind="fitness" required value={draft.fitnessFiles[0]?.path ?? ''}
                  onChange={noop} onFile={(file) => readDate('fitness', 'fitnessUpto', file)} note={notes.fitness} save={keepScan('vehicle_fc', 'fitness', (f) => setFiles('fitnessFiles', [f]))} onBusyChange={onBusy}>
                  <CalendarField inline label="Valid till" value={draft.fitnessUpto} onChange={(d) => setDraft((x) => ({ ...x, fitnessUpto: d }))} minimumDate={new Date()} />
                </DocRow>
              </>
            )}
          </Box>
          {lone ? null : (
            <View style={styles.nav}>
              {vehicles.length || editing ? (
                <Button title="Cancel" variant="secondary" onPress={() => { if (editing) setVehicles((l) => [...l, draft]); setAdding(false); resetEditor(); }} style={{ flex: 1 }} />
              ) : null}
              <Button title={uploads > 0 ? 'Saving scans…' : reading > 0 ? 'Reading scan…' : editing ? 'Save vehicle' : 'Add vehicle'} disabled={uploading} onPress={addVehicle} style={{ flex: 2 }} />
            </View>
          )}
        </View>
        </ScanLock.Provider>
      ) : null}

      {stepError ? <Notice message={stepError} /> : null}
      <Notice message={saveError} onRetry={saveError ? () => void submit() : undefined} />
      <View style={styles.nav}>
        <Button title="Back" variant="secondary" onPress={onBack} disabled={saving} style={{ flex: 1 }} />
        <Button title={saving ? 'Saving…' : lone && uploads > 0 ? 'Saving scans…' : lone && reading > 0 ? 'Reading scan…' : 'Save & continue'} loading={saving} disabled={uploading} onPress={() => void submit()} style={{ flex: 2 }} />
      </View>
    </View>
  );
}

// ── Step 3: review & submit ──────────────────────────────────────────────────

function ReviewStep({ record, onBack, intro }: { record: VendorRecord; onBack: () => void; intro: React.ReactNode }) {
  const { online } = useNetworkStatus();
  const [read, setRead] = useState(false);
  // Set only when the agreement shown is the published one, so its acceptance can be recorded.
  const [termsVersion, setTermsVersion] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const missing = missingSections(record);

  const submit = async () => {
    if (missing.length || !read || submitting) return;
    if (!EDITABLE_STATUSES.includes(record.status)) {
      setError('This application has already been submitted.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await submitForReview(record);
      // A record of what was agreed to. Should it fail, the app asks again after approval (LegalGate).
      if (termsVersion) {
        callFunction('acceptLegalDocuments', {
          role: 'vendor', confirmed: true, source: 'vendor_signup', device: { platform: Platform.OS },
          accept: [{ key: 'terms_vendor', version: termsVersion }],
          checkboxText: 'Read the Partner Agreement to the end and tapped Accept.',
        }).catch(noop);
      }
      // The vendors/{uid} listener re-routes to AccountStatusScreen (PENDING_APPROVAL).
    } catch (e) {
      setError(describeDataError(e));
      setSubmitting(false);
    }
  };

  return (
    <>
      <AgreementBox
        read={read}
        onRead={() => setRead(true)}
        onVersion={setTermsVersion}
        intro={intro}
        submit={{
          // Accepting the agreement is what sends the application.
          title: submitting ? 'Submitting…' : 'Accept',
          loading: submitting,
          blocked: !!missing.length || !online,
          onPress: () => void submit(),
        }}
      >
        {missing.length ? <Notice message={`Complete: ${[...new Set(missing.map((m) => SECTION_LABELS[m]))].join(', ')}.`} /> : null}
        {!online ? <Notice tone="warning" message="You're offline — reconnect to submit." /> : null}
        <Notice message={error} />
      </AgreementBox>
      <Pressable style={styles.sendBack} onPress={onBack} disabled={submitting} accessibilityRole="button">
        <Ionicons name="arrow-back" size={15} color={colors.muted} />
        <Text style={styles.sendBackText}>Back</Text>
      </Pressable>
    </>
  );
}

/** A heading in the middle over a short red bar, as on the fleet's forms. */
function Heading({ title }: { title: string }) {
  return (
    <View style={styles.heading}>
      <Text style={styles.headingText} accessibilityRole="header">{title}</Text>
      <View style={styles.headingBar} />
    </View>
  );
}

/** One part of a step: a bordered card, as in the fleet's vehicle form. `list`: rows that bring their own spacing. */
function Box({ list, children }: { list?: boolean; children: React.ReactNode }) {
  return (
    <View style={styles.card}>
      <View style={[styles.cardBody, list && styles.cardList]}>{children}</View>
    </View>
  );
}

function SectionHead({ icon, title, tag, required }: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; tag: string; required?: boolean }) {
  return (
    <View style={styles.sectionRow}>
      <View style={styles.sectionIcon}><Ionicons name={icon} size={17} color={colors.primary} /></View>
      <Text style={[styles.sectionTitle, { flex: 1 }]} accessibilityRole="header">{title}</Text>
      <View><Badge label={tag} tone={required ? 'brand' : 'neutral'} /></View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  // Centred on every screen height; a longer step simply scrolls.
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: space.lg, paddingVertical: space.xl, width: '100%', maxWidth: 640, alignSelf: 'center' },
  logo: { alignItems: 'center', marginBottom: 28 },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 28, marginTop: 16, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border },
  link: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 32 },
  linkText: { fontSize: 13, fontWeight: '600' },
  body: { marginBottom: space.md },
  heading: { alignItems: 'center', gap: 4, marginBottom: space.md },
  headingText: { fontSize: 17, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  headingBar: { width: 28, height: 3, borderRadius: 2, backgroundColor: colors.primary },
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: colors.white, marginBottom: 12, overflow: 'hidden' },
  cardBody: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 1 },
  // Pulled up by one point, so the first row's divider does not double the card's top border.
  cardList: { paddingTop: 0, paddingBottom: 0, marginTop: -1 },
  photoNote: { fontSize: 11.5, lineHeight: 17, color: colors.muted, textAlign: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.divider },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: space.md },
  sectionIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  sectionTitle: { fontSize: 14.5, fontWeight: '700', color: colors.ink },
  segmentWrap: { marginBottom: space.md },
  // The red panel, rounded all round, with the white sheet laid over its lower part.
  crown: { backgroundColor: colors.primary, borderRadius: 28, alignItems: 'center', paddingTop: 18, paddingHorizontal: 14, paddingBottom: 54 },
  crownLogo: { alignSelf: 'center', width: '100%', maxWidth: 270, alignItems: 'center', backgroundColor: colors.white, borderRadius: 14, padding: 12 },
  crownTitle: { fontSize: 18, fontWeight: '700', color: colors.white, textAlign: 'center', marginTop: 14 },
  sheet: { marginTop: -40, marginHorizontal: 12, marginBottom: space.lg, paddingHorizontal: 16, paddingVertical: 4, borderRadius: 18, backgroundColor: colors.white, shadowColor: '#162033', shadowOpacity: 0.12, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 4 },
  entry: { alignItems: 'center', paddingTop: 9, paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: colors.border },
  entryHalf: { flex: 1, minWidth: 0, borderBottomWidth: 0 },
  entryOn: { borderBottomColor: colors.primary },
  entryBad: { borderBottomColor: colors.primary, borderBottomWidth: 1 },
  entryName: { fontSize: 11.5, fontWeight: '600', color: colors.muted, textAlign: 'center' },
  entryInput: { alignSelf: 'stretch', textAlign: 'center', fontSize: 15, color: colors.ink, paddingVertical: 5, ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {}) },
  entryError: { fontSize: 11.5, color: colors.primaryDark, textAlign: 'center', paddingBottom: 3 },
  beside: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  oneIsEnough: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: -6, marginBottom: 10 },
  optional: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: '#D8DFE9', borderRadius: radius.md, padding: space.md, marginBottom: space.md },
  skip: { color: colors.muted, fontWeight: '700', fontSize: 12, textAlign: 'center', paddingVertical: 6, marginBottom: space.sm },
  reading: { flex: 1, backgroundColor: colors.white },
  readingContent: { flexGrow: 1, width: '100%', maxWidth: 640, alignSelf: 'center' },
  readingLogo: { alignItems: 'center', paddingHorizontal: space.lg, paddingTop: 22, paddingBottom: 14 },
  linksFoot: { marginTop: 4, paddingBottom: 8 },
  sendBack: { flexDirection: 'row', alignSelf: 'center', alignItems: 'center', gap: 5, paddingHorizontal: 16, minHeight: 40, marginTop: 4 },
  sendBackText: { fontSize: 13.5, fontWeight: '600', color: colors.muted },
  nav: { flexDirection: 'row', gap: space.sm, marginTop: space.sm },
  vehicle: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: space.md, marginBottom: 12, gap: 12, backgroundColor: colors.white },
  vehicleDue: { borderColor: colors.primaryBorder },
  // Centred: icon, number and status one under another; the delete icon sits in the corner, out of the middle.
  vehicleTop: { alignItems: 'center', gap: 6 },
  vehicleName: { alignItems: 'center' },
  vehicleState: { fontSize: 12, fontWeight: '600', color: colors.primary, marginTop: 1 },
  vehicleRemove: { position: 'absolute', top: -4, right: -4, width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  vehicleUpload: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, minHeight: 42, borderRadius: 21, borderWidth: 1.5, borderColor: colors.primary },
  vehicleUploadText: { fontSize: 13.5, fontWeight: '700', color: colors.primary },
});
