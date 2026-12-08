// Vendor onboarding wizard — 4 steps:
//   0 Business details            (owner name, business name, contact, city, fleet estimate)
//   1 Identity & documents        (Aadhaar and PAN on one page, one is enough; GST/registration/trade licence optional)
//   2 Fleet documentation         (per-vehicle RC, insurance, FC, permit, photo — scanned as in the fleet forms)
//   3 Review & Submit             (summary + T&C toggle)
// Bank details are not asked here: an approved partner adds them under Profile → Bank details.
//
// Progress is persisted to vendors/{uid} after every step so the application
// can be resumed on any device; admin-flagged sections are highlighted in orange.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardAvoid } from '../../components/KeyboardAvoid';
import { Ionicons } from '@expo/vector-icons';
import type {
  BusinessRegType,
  FleetVehicleDoc,
  IdentityProofType,
  OnboardingSection,
  StoredFile,
  VendorDocuments,
  VendorRecord,
} from '../../types/vendor';
import { ONBOARDING_STEPS, SECTION_LABELS, stepOfSection, BUSINESS_REG_TYPES, INDIAN_STATES } from '../../config/onboarding';
import {
  EDITABLE_STATUSES,
  getVendorKyc,
  missingSections,
  isBikeVehicle,
  vehicleDocsMissing,
  saveBusinessAccountStep,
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
import { Badge, Button, FullScreenLoader, Notice, Row, Segmented, TextField } from '../../components/ui';
import { PartnerLockup } from '../../components/shell/PartnerLockup';
import { formatPhone } from '../../utils/format';
import { SUPPORT } from '../../config/constants';
import { FileUploadField } from '../../components/FileUploadField';
import { AgreementBox } from './AgreementBox';
import { callFunction } from '../../services/callables';
import { displayDate, todayIso } from '../../components/fields';
import { CalendarField } from '../../components/CalendarField';
import { DocRow, ScanLock } from '../../components/fleet/FlowKit';
import { FrontBackRow } from '../../components/fleet/FrontBackRow';
import { canReadScans, readIdScan, readScan } from '../../services/docScan';
import { deleteVendorFile, type LocalFile } from '../../services/storageService';
import { keepScan, sidesOf, withSide } from './scanFiles';
import { colors, radius, space, type } from '../../theme';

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

  const maxReachable = Math.max(record?.onboardingStep ?? 0, step);
  const next = useCallback(() => setStep((s) => Math.min(s + 1, ONBOARDING_STEPS.length - 1)), []);
  const back = useCallback(() => setStep((s) => Math.max(s - 1, 0)), []);

  // Android back steps backwards through the wizard.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step > 0) { back(); return true; }
      return false;
    });
    return () => sub.remove();
  }, [step, back]);

  if (hasRecord && prefillLoading) return <FullScreenLoader label="Preparing your application…" />;
  // If record is still null (the application was just created), wait.
  if (!record) return <FullScreenLoader label="Setting up your application…" />;

  const correction = record && (record.status === 'CHANGES_REQUESTED' || record.status === 'REJECTED') ? record : null;
  const flagged = correction?.review?.flaggedSections ?? [];

  let body: React.ReactNode;
  if (step === 0) body = <BusinessAccountStep record={record} phone={phone} onNext={next} />;
  else if (step === 1) body = <DocumentsStep record={record} kyc={kyc} onKycChange={setKyc} onNext={next} onBack={back} />;
  else if (step === 2) body = <FleetStep record={record} onNext={next} onBack={back} />;
  else body = <ReviewStep record={record} onEdit={(i) => i <= maxReachable && setStep(i)} onBack={back} />;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <KeyboardAvoid>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {/* Laid out like "Become a Partner" before it: the logo in the middle on top, the number and Sign out below. */}
        <View style={styles.logo}><PartnerLockup /></View>
        {!online ? <Notice tone="warning" message="You're offline. Uploads and saves will fail until you reconnect." /> : null}
        {notice && step === 0 ? <Notice tone="info" message={notice} /> : null}
        {correction ? (
          <Notice
            tone="warning"
            message={`${correction.status === 'REJECTED' ? 'Your application was not approved.' : 'The NESAM team requested changes.'}${
              correction.review?.note ? `\n${correction.review.note}` : ''
            }${flagged.length ? `\nPlease update: ${flagged.map((s) => SECTION_LABELS[s]).join(', ')}. Then resubmit from the final step.` : ''}`}
          />
        ) : null}

        <View style={styles.body}>{body}</View>

        <Text style={styles.who}>Registering as <Text style={styles.whoNumber}>{formatPhone(phone)}</Text></Text>
        <View style={styles.links}>
          <Pressable onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} accessibilityRole="button" accessibilityLabel={`Call partner support on ${SUPPORT.display}`} hitSlop={8} style={styles.link}>
            <Ionicons name="call-outline" size={15} color={colors.primary} />
            <Text style={[styles.linkText, { color: colors.primary }]}>{SUPPORT.display}</Text>
          </Pressable>
          <Pressable onPress={onSignOut} accessibilityRole="button" hitSlop={8} style={styles.link}>
            <Ionicons name="log-out-outline" size={15} color={colors.muted} />
            <Text style={[styles.linkText, { color: colors.muted }]}>Sign out</Text>
          </Pressable>
        </View>
      </ScrollView>
      </KeyboardAvoid>
    </SafeAreaView>
  );
}

// ── Step 0: business details ────────────────────────────────────────────────

function BusinessAccountStep({
  record, phone, onNext,
}: {
  record: VendorRecord;
  phone: string;
  onNext: () => void;
}) {
  const b = record.business as (typeof record.business & { operatingCity?: string; estimatedFleetSize?: number }) | null;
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
    vendorName: validatePersonName(form.vendorName, 'Owner name'),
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
      await saveBusinessAccountStep(record, {
        vendorName: formatName(form.vendorName),
        businessName: formatName(form.businessName),
        email: form.email.trim().toLowerCase(),
        altPhone: digitsOnly(form.altPhone),
        operatingCity: normalizeSpaces(form.operatingCity),
        estimatedFleetSize: Number(form.estimatedFleetSize),
      });
      onNext();
    } catch (e) {
      setSaveError(describeDataError(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <View>
      <Heading title="Business details" />
      <Box>
        <TextField boxed centeredLabel label="Owner / contact person" required value={form.vendorName} onChangeText={set('vendorName')} onBlur={() => setForm((f) => ({ ...f, vendorName: formatName(f.vendorName) }))} error={err('vendorName')} placeholder="Your full name" autoComplete="name" autoCapitalize="words" />
        <TextField boxed centeredLabel label="Business / agency name" required value={form.businessName} onChangeText={set('businessName')} onBlur={() => setForm((f) => ({ ...f, businessName: formatName(f.businessName) }))} error={err('businessName')} placeholder="Nesam Cabs" autoCapitalize="words" />
        <TextField boxed centeredLabel label="Business email" required value={form.email} onChangeText={set('email')} error={err('email')} placeholder="info@nesamcabs.com" keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
        <TextField boxed centeredLabel label="Alternate mobile (optional)" value={form.altPhone} onChangeText={(v) => set('altPhone')(digitsOnly(v).slice(0, 10))} error={err('altPhone')} keyboardType="number-pad" placeholder="10-digit mobile" />
        <View style={styles.pair}>
          <TextField style={styles.half} boxed centeredLabel label="Operating city" required value={form.operatingCity} onChangeText={set('operatingCity')} error={err('operatingCity')} placeholder="Chennai" />
          <TextField style={styles.half} boxed centeredLabel label="Fleet size" required value={form.estimatedFleetSize} onChangeText={(v) => set('estimatedFleetSize')(digitsOnly(v).slice(0, 4))} error={err('estimatedFleetSize')} keyboardType="number-pad" placeholder="e.g. 5" />
        </View>
      </Box>
      {submitted && hasErrors(errors) ? <Notice message={fixMessage(errors)} /> : null}
      <Notice message={saveError} onRetry={saveError ? () => void submit() : undefined} />
      <Button title={saving ? 'Saving…' : 'Save & continue'} loading={saving} onPress={() => void submit()} />
    </View>
  );
}

// ── Step 1: identity & business documents ────────────────────────────────────

function DocumentsStep({
  record, kyc, onKycChange, onNext, onBack,
}: {
  record: VendorRecord;
  kyc: VendorKyc | null;
  onKycChange: (k: VendorKyc) => void;
  onNext: () => void;
  onBack: () => void;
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

  const submit = async () => {
    setSubmitted(true);
    if (hasErrors(errors) || saving || uploading) return;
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
      await saveDocumentsStep(record, documents, number, alsoPan);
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
          error={err('aadhaarNumber')}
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
          error={err('panNumber')}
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
  const [vehicles, setVehicles] = useState<FleetVehicleDoc[]>(saved);
  const [draft, setDraft] = useState<FleetVehicleDoc>(emptyVehicle());
  const [adding, setAdding] = useState(saved.length === 0);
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

  const addVehicle = () => {
    const e = validateVehicle(draft, { others: vehicles.map((v) => normalizePlate(v.registrationNumber)) });
    setErrors(e);
    if (Object.keys(e).length || uploading) return;
    const missingDocs = vehicleDocsMissing(draft);
    if (missingDocs.length) { setStepError(`Upload the vehicle's ${missingDocs.join(', ')} to continue.`); return; }
    if (!rc.front || !rc.back) { setStepError('Scan both sides of the RC.'); return; }
    if (bike && !draft.insuranceUpto) { setStepError('Enter the insurance validity date.'); return; }
    if (!bike && (!draft.insuranceUpto || !draft.fitnessUpto || !draft.permitUpto)) { setStepError('Enter the insurance, FC and permit validity dates.'); return; }
    // Only the papers of the chosen kind are kept, in case the kind was changed after uploading.
    const kept = bike ? { ...draft, fitnessFiles: [], permitFiles: [], fitnessUpto: '', permitUpto: '' } : { ...draft, backPhotoFiles: [] };
    setVehicles((list) => [...list, { ...kept, registrationNumber: plate, source: draft.source || 'manual' }]);
    resetEditor();
    setAdding(false);
  };

  const submit = async () => {
    setStepError('');
    if (!vehicles.length) { setStepError('Add at least one vehicle.'); return; }
    if (adding && draft.registrationNumber.trim()) { setStepError('Finish adding the vehicle you started, or clear it, before continuing.'); return; }
    const incomplete = vehicles.find((v) => vehicleDocsMissing(v).length);
    if (incomplete) { setStepError(`Upload documents for ${displayPlate(incomplete.registrationNumber)} to continue.`); return; }
    if (uploading || saving) return;
    setSaving(true);
    setSaveError('');
    try {
      await saveFleetStep(record, buildFleetDetails(vehicles));
      onNext();
    } catch (e) {
      setSaveError(describeDataError(e));
    } finally {
      setSaving(false);
    }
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

      {adding ? (
        <ScanLock.Provider value={uploading}>
        <View style={{ marginBottom: space.md }}>
          <Heading title={editing ? `Documents for ${displayPlate(editing)}` : vehicles.length ? 'Add another vehicle' : 'Add a vehicle'} />
          <Box>
            <View style={styles.segmentWrap}>
              <Segmented options={VEHICLE_KINDS} value={draft.category === 'Auto' || draft.category === 'Bike' ? draft.category : 'Car'}
                onChange={(kind) => { setStepError(''); setDraft((d) => ({ ...d, category: kind === 'Car' ? (d.category === 'Auto' || d.category === 'Bike' ? '' : d.category) : kind })); }} />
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
              error={errors.registrationNumber}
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
          <View style={styles.nav}>
            {vehicles.length || editing ? (
              <Button title="Cancel" variant="secondary" onPress={() => { if (editing) setVehicles((l) => [...l, draft]); setAdding(false); resetEditor(); }} style={{ flex: 1 }} />
            ) : null}
            <Button title={uploads > 0 ? 'Saving scans…' : reading > 0 ? 'Reading scan…' : editing ? 'Save vehicle' : 'Add vehicle'} disabled={uploading} onPress={addVehicle} style={{ flex: 2 }} />
          </View>
        </View>
        </ScanLock.Provider>
      ) : (
        <Pressable style={[styles.optional, styles.addMore]} onPress={() => setAdding(true)} accessibilityRole="button">
          <Ionicons name="add-circle-outline" size={20} color={colors.primary} />
          <Text style={styles.sectionTitle}>Add another vehicle</Text>
        </Pressable>
      )}

      {stepError ? <Notice message={stepError} /> : null}
      <Notice message={saveError} onRetry={saveError ? () => void submit() : undefined} />
      <View style={styles.nav}>
        <Button title="Back" variant="secondary" onPress={onBack} disabled={saving} style={{ flex: 1 }} />
        <Button title={saving ? 'Saving…' : 'Save & continue'} loading={saving} disabled={uploading} onPress={() => void submit()} style={{ flex: 2 }} />
      </View>
    </View>
  );
}

// ── Step 3: review & submit ──────────────────────────────────────────────────

function ReviewStep({ record, onEdit, onBack }: { record: VendorRecord; onEdit: (i: number) => void; onBack: () => void }) {
  const { online } = useNetworkStatus();
  const [read, setRead] = useState(false);
  // Set only when the agreement shown is the published one, so its acceptance can be recorded.
  const [termsVersion, setTermsVersion] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const missing = missingSections(record);
  const { business: b, fleet: f, documents: d } = record;
  const isResubmission = record.status !== 'INCOMPLETE';
  const flaggedNow = isResubmission ? (record.review?.flaggedSections ?? []) : [];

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
          checkboxText: 'Read the Partner Agreement to the end and submitted the application.',
        }).catch(noop);
      }
      // The vendors/{uid} listener re-routes to AccountStatusScreen (PENDING_APPROVAL).
    } catch (e) {
      setError(describeDataError(e));
      setSubmitting(false);
    }
  };

  return (
    <View>
      <ReviewSection id="business" missing={missing} flagged={flaggedNow} onEdit={onEdit}>
        <Row label="Owner name" value={b?.vendorName ?? ''} />
        <Row label="Business name" value={b?.businessName ?? ''} />
        <Row label="Email" value={b?.email ?? ''} />
        {(b as any)?.altPhone ? <Row label="Alt phone" value={`+91 ${(b as any).altPhone}`} /> : null}
        {(b as any)?.operatingCity ? <Row label="Operating city" value={(b as any).operatingCity} /> : null}
        {(b as any)?.estimatedFleetSize ? <Row label="Est. fleet size" value={String((b as any).estimatedFleetSize)} /> : null}
      </ReviewSection>
      <ReviewSection id="documents" missing={missing} flagged={flaggedNow} onEdit={onEdit}>
        <Row label="Business proof" value={d?.businessRegistration.files.length ? `${d.businessRegistration.type} — ${d.businessRegistration.number}` : 'Not provided (optional)'} />
        <Row label="Identity proof" value={d ? `${d.identityProof.type} — ${d.identityProof.maskedNumber}` : ''} />
        {d?.identityProof.panMaskedNumber ? <Row label="PAN" value={d.identityProof.panMaskedNumber} /> : null}
        <Row label="Documents uploaded" value={d ? `${d.businessRegistration.files.length + d.identityProof.files.length} file(s)` : ''} />
      </ReviewSection>
      <ReviewSection id="fleet" missing={missing} flagged={flaggedNow} onEdit={onEdit}>
        <Row label="Vehicles" value={f?.vehicles?.length ? `${f.vehicles.length}` : ''} />
        {(f?.vehicles ?? []).map((v) => (
          <Row
            key={v.registrationNumber}
            label={v.registrationNumber}
            value={vehicleDocsMissing(v).length ? `Missing ${vehicleDocsMissing(v).join(', ')}` : isBikeVehicle(v) ? 'RC, insurance, front & back photos added' : 'RC, insurance, FC, permit & photo added'}
          />
        ))}
      </ReviewSection>

      <AgreementBox read={read} onRead={() => setRead(true)} onVersion={setTermsVersion} />
      {missing.length ? <Notice message={`Complete: ${[...new Set(missing.map((m) => SECTION_LABELS[m]))].join(', ')}.`} /> : null}
      {!online ? <Notice tone="warning" message="You're offline — reconnect to submit." /> : null}
      <Notice message={error} />
      <Text style={styles.consent}>By submitting, you confirm your details are correct and accept the agreement.</Text>
      <Button
        title={submitting ? 'Submitting…' : isResubmission ? 'Resubmit for review' : 'Submit for review'}
        loading={submitting}
        disabled={!!missing.length || !read || !online}
        onPress={() => void submit()}
        style={styles.send}
      />
      <Pressable style={styles.sendBack} onPress={onBack} disabled={submitting} accessibilityRole="button">
        <Ionicons name="arrow-back" size={15} color={colors.muted} />
        <Text style={styles.sendBackText}>Back</Text>
      </Pressable>
    </View>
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

function ReviewSection({
  id, missing, flagged, onEdit, children,
}: {
  id: OnboardingSection;
  missing: OnboardingSection[];
  flagged: OnboardingSection[];
  onEdit: (i: number) => void;
  children: React.ReactNode;
}) {
  const isMissing = missing.includes(id);
  const isFlagged = flagged.includes(id);
  return (
    <View style={[styles.section, isMissing && { borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft }, !isMissing && isFlagged && { borderColor: colors.warningBorder }]}>
      <View style={styles.sectionHead}>
        <Text style={type.h3}>{SECTION_LABELS[id]}</Text>
        <Text style={styles.edit} onPress={() => onEdit(stepOfSection(id))} accessibilityRole="button">Edit</Text>
      </View>
      {isMissing ? <Text style={styles.err}>This section is incomplete.</Text> : children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  // Centred on every screen height; a longer step simply scrolls.
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: space.lg, paddingVertical: space.xl, width: '100%', maxWidth: 640, alignSelf: 'center' },
  logo: { alignItems: 'center', marginBottom: 28 },
  who: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: 14 },
  whoNumber: { fontWeight: '700', color: colors.ink },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 28, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border },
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
  pair: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  half: { flex: 1, minWidth: 0 },
  photoNote: { fontSize: 11.5, lineHeight: 17, color: colors.muted, textAlign: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.divider },
  sectionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: space.md },
  sectionIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  sectionTitle: { fontSize: 14.5, fontWeight: '700', color: colors.ink },
  segmentWrap: { marginBottom: space.md },
  oneIsEnough: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: -6, marginBottom: 10 },
  optional: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: '#D8DFE9', borderRadius: radius.md, padding: space.md, marginBottom: space.md },
  skip: { color: colors.muted, fontWeight: '700', fontSize: 12, textAlign: 'center', paddingVertical: 6, marginBottom: space.sm },
  err: { color: colors.primaryDark, fontSize: 12, marginBottom: space.sm },
  section: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: space.md, marginBottom: space.md },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  edit: { color: colors.primary, fontWeight: '800' },
  consent: { fontSize: 11.5, lineHeight: 17, color: colors.muted, textAlign: 'center', marginBottom: 10 },
  send: { borderRadius: 26, minHeight: 52 },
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
  addMore: { justifyContent: 'center', backgroundColor: colors.white },
});
