// Driver sign-up. A new owner-driver says what they drive (bike, auto or cab), then fills the same forms the vendor app
// uses to add a driver and a vehicle: Driver → Vehicle → Agreement → the office's approval. A fleet's driver normally never
// sees this (the fleet's papers let them straight in, App.tsx); if their invitation is incomplete they get Driver →
// Agreement, with no vehicle. Modes: 'signup', 'resubmit' (after rejection), 'update' (approved driver refreshing
// documents); the last two end on a review instead of the agreement. The signup draft survives an app restart.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/nx/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Application from 'expo-application';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { SUPPORT } from '../config/constants';
import { KeyboardAvoid } from '../components/KeyboardAvoid';
import { Checkbox } from '../components/Checkbox';
import { NxLogo } from '../components/nx/Brand';
import { Button, Notice, Row } from '../components/ui';
import { displayDate } from '../components/forms';
import { BoxDate, BoxInput, DocRow, FrontBackRow, InlineDate, ScanLock, Section } from '../components/signup/kit';
import { PickerField } from '../components/signup/PickerField';
import { FuelTypeBoxes } from '../components/signup/FuelTypeBoxes';
import { KindIcon } from '../components/signup/KindIcon';
import { ScanResult, type ScanLine } from '../components/signup/ScanResult';
import { AgreementBox } from '../components/signup/AgreementBox';
import { colors } from '../components/signup/look';
import {
  ALL_CATEGORIES, GENERIC_SEATS, MAKES, OTHER_MAKE, OTHER_MODEL, categoryFor, defaultSeats, lockedSeats, matchMake, matchModel, modelsOf,
  registerMake, registerModel, seatChoices, taxiMake, usualFuel, type CatalogModel,
} from '../config/vehicleCatalog';
import type { ApprovalStatus, RegistrationData, VehicleCategory, VehicleDetails } from '../types/driver';
import { registerDriver, resubmitDriverDocuments } from '../services/driverService';
import { manualSnapshot } from '../services/vehicleLookup';
import { canReadScans, readIdScan, readScan, type LocalFile } from '../services/docScan';
import { namesOf, readAadhaarDetails, type AadhaarDetails } from '../services/aadhaarScan';
import { callFunction } from '../services/callables';
import type { DocumentType, FieldKey } from '../ocr';
import { isPlate, localDateISO, maskAadhaar, normalizePlate, validateStep, type Errors } from '../validation/kyc';
import { describeError } from '../utils/retry';
import { isVehicleYear } from '../utils/vehicleYear';
import { useTakenNumbers } from '../services/identityNumbers';

export type RegistrationMode = 'signup' | 'resubmit' | 'update';
export type VehicleKind = 'bike' | 'auto' | 'cab';
type StepKey = 'driver' | 'vehicle' | 'agreement' | 'review';

const STEP_NAMES: Record<StepKey, string> = { driver: 'Driver', vehicle: 'Vehicle', agreement: 'Agreement', review: 'Review' };
const TITLES: Record<StepKey, string> = { driver: 'Add driver', vehicle: 'Register new vehicle', agreement: 'Driver agreement', review: 'Review & resubmit' };
const KINDS: { key: VehicleKind; title: string; sub: string }[] = [
  { key: 'bike', title: 'Bike', sub: 'Local and Rental' },
  { key: 'auto', title: 'Auto', sub: 'Local and Rental' },
  { key: 'cab', title: 'Cab', sub: 'All trip types' },
];
const FUELS = ['Diesel', 'Petrol', 'CNG', 'Electric'];
const DECLARATION = 'I have read and accept the agreement. The details and documents given are genuine, and I authorise Nesam Tours & Travels to verify them.';

const draftKey = (uid: string) => `nesam-driver-signup-draft-${uid}`;
const kindOf = (category: string): VehicleKind => (category === 'Bike' ? 'bike' : category === 'Auto' ? 'auto' : 'cab');
const fits = (kind: VehicleKind) => (m: CatalogModel) => (kind === 'bike' ? m.category === 'Bike' : kind === 'auto' ? m.category === 'Auto' : m.category !== 'Bike' && m.category !== 'Auto');

/** The vehicle boxes emptied for what the driver says they drive. */
function vehicleOf(kind: VehicleKind, v: VehicleDetails): VehicleDetails {
  return {
    ...v,
    vehicleType: kind === 'bike' ? 'Bike' : kind === 'auto' ? 'Auto' : 'Sedan',
    make: '', model: '', capacity: kind === 'bike' ? 1 : kind === 'auto' ? 3 : 0,
    fuelType: kind === 'bike' ? 'Petrol' : 'Diesel',
    // A bike or an auto is its own category; a cab's is settled by the model.
    vahan: kind === 'cab' ? undefined : manualSnapshot(normalizePlate(v.vehicleNumber)),
    ...(kind === 'bike' ? { fitnessDocUrl: '', fitnessExpiry: '', statePermitDocUrl: '', permitExpiry: '' } : {}),
  };
}

interface RequiredDoc { key: string; title: string; version: number; checkboxText: string }
type Terms = { state: 'loading' | 'ready' | 'failed'; docs: RequiredDoc[]; bodies: Record<string, string> };

interface Props {
  uid: string;
  mode: RegistrationMode;
  initial: RegistrationData;
  currentStatus?: ApprovalStatus;
  rejectionReason?: string;
  vendorName?: string;
  /** A vendor's employee: no vehicle step, the vendor assigns the vehicle. */
  fleetDriver?: boolean;
  onDone?: () => void;
  onCancel?: () => void;
  onSignOut?: () => void;
}

export function RegistrationScreen({ uid, mode, initial, currentStatus, rejectionReason, vendorName, fleetDriver = false, onDone, onCancel, onSignOut }: Props) {
  const signup = mode === 'signup';
  const steps: StepKey[] = [...(fleetDriver ? ['driver' as const] : ['driver' as const, 'vehicle' as const]), signup ? 'agreement' : 'review'];
  const lastStep = steps.length;
  const [data, setData] = useState<RegistrationData>(() => (!signup && initial.vehicle.vehicleNumber && !initial.vehicle.vahan
    ? { ...initial, vehicle: { ...initial.vehicle, vahan: manualSnapshot(normalizePlate(initial.vehicle.vehicleNumber)) } }
    : initial));
  const [kind, setKind] = useState<VehicleKind | null>(() => (signup ? null : kindOf(initial.vehicle.vehicleType)));
  const [step, setStep] = useState(1);
  const [draftLoaded, setDraftLoaded] = useState(!signup);
  const [errors, setErrors] = useState<Errors>({});
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [uploads, setUploads] = useState(0);
  const [reading, setReading] = useState(0);
  const [terms, setTerms] = useState<Terms>({ state: 'loading', docs: [], bodies: {} });
  const [termsTry, setTermsTry] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  const submittingRef = useRef(false);
  const choosing = signup && !fleetDriver && !kind;
  const current = steps[step - 1]!;

  // Restore a signup draft (the verified phone always comes from auth).
  useEffect(() => {
    if (!signup) return undefined;
    let alive = true;
    AsyncStorage.getItem(draftKey(uid))
      .then((raw) => {
        if (!alive || !raw) return;
        const draft = JSON.parse(raw) as { data: RegistrationData; step: number; kind?: VehicleKind };
        if (draft?.data?.profile) {
          setData({ ...initial, ...draft.data, profile: { ...initial.profile, ...draft.data.profile, phone: initial.profile.phone }, vehicle: { ...initial.vehicle, ...draft.data.vehicle } });
          // A draft saved before the bike / auto / cab question has no answer to it: it is asked first.
          setKind(draft.kind ?? null);
          setStep(draft.kind || fleetDriver ? Math.min(Math.max(1, draft.step || 1), lastStep) : 1);
        }
      })
      .catch(() => undefined)
      .finally(() => alive && setDraftLoaded(true));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signup, uid]);

  useEffect(() => {
    if (!signup || !draftLoaded) return;
    AsyncStorage.setItem(draftKey(uid), JSON.stringify({ data, step, kind })).catch(() => undefined);
  }, [signup, draftLoaded, uid, data, step, kind]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [step, choosing]);

  // The published agreement, read when its step is reached.
  useEffect(() => {
    if (current !== 'agreement') return undefined;
    let alive = true;
    (async () => {
      try {
        const s = await callFunction<unknown, { missing: RequiredDoc[] }>('getLegalStatus', { role: 'driver' });
        const bodies = await Promise.all(s.missing.map(async (m) => [m.key, String((await getDoc(doc(db, 'legal_documents', m.key))).data()?.body ?? '')] as const));
        if (!alive) return;
        setTerms({ state: 'ready', docs: s.missing, bodies: Object.fromEntries(bodies) });
      } catch {
        if (alive) setTerms({ state: 'failed', docs: [], bodies: {} });
      }
    })();
    return () => {
      alive = false;
    };
  }, [current, termsTry]);

  const back = useCallback((): boolean => {
    setErrors({});
    setSubmitError('');
    if (step > 1) {
      setStep((s) => s - 1);
      return true;
    }
    if (signup && !fleetDriver && kind) {
      setKind(null);
      return true;
    }
    return false;
  }, [step, signup, fleetDriver, kind]);

  // Android back walks back through the steps instead of leaving the form.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (submitting) return true;
      if (back()) return true;
      if (onCancel) {
        onCancel();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [back, submitting, onCancel]);

  const setProfile = (patch: Partial<RegistrationData['profile']>) => setData((d) => ({ ...d, profile: { ...d.profile, ...patch } }));
  const setLicense = (patch: Partial<RegistrationData['license']>) => setData((d) => ({ ...d, license: { ...d.license, ...patch } }));
  const setVehicle = (patch: Partial<VehicleDetails>) => setData((d) => ({ ...d, vehicle: { ...d.vehicle, ...patch } }));
  const setIdentity = (patch: Partial<RegistrationData['identity']>) => setData((d) => ({ ...d, identity: { ...d.identity, ...patch } }));
  const onBusy = (busy: boolean) => setUploads((n) => Math.max(0, n + (busy ? 1 : -1)));

  const v = data.vehicle;
  const l = data.license;
  const today = localDateISO();
  const latest = useRef(data);
  useLayoutEffect(() => {
    latest.current = data;
  }, [data]);

  const choose = (k: VehicleKind) => {
    if (kindOf(v.vehicleType) !== k || (!v.make && !v.vahan)) setData((d) => ({ ...d, vehicle: vehicleOf(k, d.vehicle) }));
    setKind(k);
    setStep(1);
    setErrors({});
  };

  // ── Reading a scan (web only; the phone app saves the picture and the driver types) ──
  const [notes, setNotes] = useState<Record<string, string>>({});
  const note = (key: string, text: string) => setNotes((n) => ({ ...n, [key]: text }));
  const [licenceRead, setLicenceRead] = useState<ScanLine[] | null>(null);
  const counted = async (job: Promise<unknown>) => {
    setReading((n) => n + 1);
    try { await job; } finally { setReading((n) => n - 1); }
  };

  const readLicence = async (file: LocalFile) => {
    if (!canReadScans) return note('licence', 'Photo saved. Type the details below.');
    note('licence', 'Reading the scan…');
    const had = latest.current;
    const out = await readScan('licence', file, { name: had.profile.name, licenceNumber: had.license.number, expiryDate: had.license.expiryDate }, today);
    if (!out.ok) return note('licence', out.message);
    if (out.unread) return note('licence', 'Not read. Take the photo again or type below.');
    const now = latest.current;
    const { name, licenceNumber, expiryDate } = out.values;
    if (signup && name && !now.profile.name.trim()) setProfile({ name });
    if (licenceNumber && !now.license.number.trim()) setLicense({ number: licenceNumber.toUpperCase() });
    if (expiryDate && expiryDate > today && !now.license.expiryDate) setLicense({ expiryDate });
    const line = (label: string, value: string): ScanLine => (value ? { label, state: 'done', text: value, help: 'Check with card' } : { label, state: 'todo', text: 'Not read', help: 'Type below' });
    const till = now.license.expiryDate || (expiryDate && expiryDate > today ? expiryDate : '');
    setLicenceRead([line('Licence number', now.license.number || (licenceNumber ?? '').toUpperCase()), line('Valid till', till ? displayDate(till) : '')]);
    return note('licence', '');
  };

  const readId = async (field: 'aadhaar' | 'pan', file: LocalFile) => {
    if (file.mimeType === 'application/pdf') return;
    if (!canReadScans) return note(field, 'Photo saved. Type the number below.');
    note(field, 'Reading the scan…');
    const key = field === 'aadhaar' ? 'aadhaarNumber' : 'panNumber';
    const { number, problem } = await readIdScan(field, file);
    if (number && !latest.current.identity[key]) {
      setIdentity({ [key]: number });
      return note(field, 'Number filled. Please check.');
    }
    return note(field, number || latest.current.identity[key] ? 'Photo saved. Check the number below.' : `Photo saved. ${problem}`);
  };

  // At sign-up the card also gives the profile its date of birth (front) and address (back). Only empty ones are
  // filled; the driver sees and edits them on their profile.
  const readAadhaarProfile = async (file: LocalFile) => {
    if (!signup || !canReadScans) return;
    const { found } = await readAadhaarDetails(file, today);
    const now = latest.current.profile;
    const patch: AadhaarDetails = {
      ...(found.dob && !now.dob ? { dob: found.dob } : {}),
      // The address, town and pincode go together, never mixed with another address.
      ...(found.address && !now.address ? { address: found.address, city: found.city ?? '', pincode: found.pincode ?? '' } : {}),
    };
    const filled = namesOf(patch);
    if (!filled) return;
    setProfile(patch);
    setNotes((n) => ({ ...n, aadhaar: `${n.aadhaar ?? ''} Also filled on your profile: ${filled}.`.trim() }));
  };

  // ── Make → model → category + seats, as in the vendor form ──
  const makeChoiceOf = (d: VehicleDetails) => matchMake(d.make) || (d.make ? OTHER_MAKE : '');
  const [makeChoice, setMakeChoice] = useState('');
  const [modelChoice, setModelChoice] = useState('');
  // The pickers follow a restored draft or a saved record.
  useEffect(() => {
    if (!draftLoaded) return;
    const now = latest.current.vehicle;
    const mk = matchMake(now.make);
    setMakeChoice(makeChoiceOf(now));
    setModelChoice(matchModel(mk, now.model)?.name ?? (now.model ? OTHER_MODEL : ''));
  }, [draftLoaded, kind]);

  const shownKind: VehicleKind = kind ?? 'cab';
  const bike = shownKind === 'bike';
  const makes = MAKES.filter((mk) => mk === OTHER_MAKE || modelsOf(mk).some(fits(shownKind)));
  const catalogMake = makeChoice && makeChoice !== OTHER_MAKE ? makeChoice : '';
  const catalogModel = catalogMake && modelChoice !== OTHER_MODEL ? matchModel(catalogMake, modelChoice) : undefined;
  const typedMake = makeChoice === OTHER_MAKE;
  const typedModel = typedMake || (!!catalogMake && modelChoice === OTHER_MODEL);
  const categoryChosen = !!v.vahan?.manualType;
  const picked = (category: VehicleCategory) => ({ vehicleType: category, vahan: manualSnapshot(normalizePlate(latest.current.vehicle.vehicleNumber)) });
  const fixedSeats = categoryChosen ? lockedSeats(v.vehicleType, catalogModel) : 0;
  const seatOptions = (fixedSeats ? [fixedSeats] : catalogModel ? seatChoices(catalogModel) : GENERIC_SEATS).map((n) => ({ value: String(n), label: String(n) }));
  useEffect(() => {
    if (fixedSeats && latest.current.vehicle.capacity !== fixedSeats) setVehicle({ capacity: fixedSeats });
  }, [fixedSeats, v.capacity]);

  const pickMake = (value: string) => {
    setMakeChoice(value);
    setModelChoice('');
    setVehicle({ make: value === OTHER_MAKE ? '' : value, model: '', ...(shownKind === 'cab' ? { vahan: undefined, capacity: 0 } : {}) });
  };
  const pickModel = (value: string) => {
    setModelChoice(value);
    if (value === OTHER_MODEL) return setVehicle({ model: '', ...(shownKind === 'cab' ? { vahan: undefined, capacity: 0 } : {}) });
    const m = matchModel(catalogMake, value);
    if (!m) return undefined;
    const seats = defaultSeats(m);
    return setVehicle({ model: m.name, capacity: seats, ...picked(categoryFor(m, seats)), fuelType: lockedFuel || usualFuel(catalogMake, m.name) });
  };
  const pickSeats = (value: string) => {
    const n = Number(value);
    setVehicle({ capacity: n, ...(catalogModel ? { vehicleType: categoryFor(catalogModel, n) } : {}) });
  };

  // ── The fuel lock: a saved fuel, or one read from the RC, is changed only by the NESAM office ──
  const [rcFuel, setRcFuel] = useState('');
  const savedFuel = !signup && initial.vehicle.vehicleNumber ? initial.vehicle.fuelType : '';
  const lockedFuel = savedFuel || rcFuel;
  // The year too, once the application has been submitted. One the form would refuse stays open, so nobody is stuck.
  const lockedYear = !signup && initial.vehicle.vehicleNumber && isVehicleYear(initial.vehicle.year) ? initial.vehicle.year : '';

  const readPaper = async (type: Exclude<DocumentType, 'licence'>, file: LocalFile) => {
    if (!canReadScans) return;
    note(type, 'Reading the details…');
    const had = latest.current.vehicle;
    const asked: Partial<Record<FieldKey, string>> = type === 'rc'
      ? { vehicleNumber: had.vehicleNumber, make: had.make, model: had.model, year: had.year, fuelType: '' }
      : { expiryDate: type === 'insurance' ? had.insuranceExpiry : type === 'permit' ? had.permitExpiry : had.fitnessExpiry };
    const out = await readScan(type, file, asked, today, isPlate(had.vehicleNumber) ? normalizePlate(had.vehicleNumber) : undefined);
    if (!out.ok) return note(type, out.message);
    const r = out.values;
    const now = latest.current.vehicle;
    const filled: string[] = [];
    const patch: Partial<VehicleDetails> = {};
    if (type === 'rc') {
      if (r.vehicleNumber && !now.vehicleNumber) { patch.vehicleNumber = r.vehicleNumber.toUpperCase(); filled.push('number'); }
      const mk = registerMake(r.make ?? '') || taxiMake(r.model ?? '');
      const m = mk && r.model ? registerModel(mk, r.model) : undefined;
      // Only a model of what the driver said they drive is taken.
      if (m && !now.make && fits(shownKind)(m)) {
        setMakeChoice(mk);
        setModelChoice(m.name);
        const seats = defaultSeats(m);
        Object.assign(patch, { make: mk, model: m.name, capacity: seats, ...picked(categoryFor(m, seats)), fuelType: lockedFuel || usualFuel(mk, m.name) });
        filled.push('make', 'model');
      }
      const fuel = FUELS.find((x) => x.toLowerCase() === (r.fuelType ?? '').toLowerCase());
      if (fuel && !savedFuel && !(bike && fuel === 'Diesel')) { setRcFuel(fuel); patch.fuelType = fuel; filled.push('fuel'); }
      if ((r.year || r.regYear) && !now.year) { patch.year = r.year || r.regYear; filled.push('year'); }
      if (r.colour && !now.color) patch.color = r.colour;
    } else if (r.expiryDate && r.expiryDate > today) {
      const key = type === 'insurance' ? 'insuranceExpiry' : type === 'permit' ? 'permitExpiry' : 'fitnessExpiry';
      if (!now[key]) { patch[key] = r.expiryDate; filled.push('valid till date'); }
    }
    setVehicle(patch);
    return note(type, filled.length ? `Filled: ${filled.join(', ')}. Please check.`
      : out.unread ? 'Could not read this photo. Take it again, flat and in good light, or type the details.'
      : type === 'rc' ? 'Nothing new was filled. Check the details below.' : 'Date not filled. Choose it below.');
  };

  const noCarrier = bike || shownKind === 'auto';
  const roofRequired = !noCarrier && v.fuelType === 'CNG';
  const roofOffered = !noCarrier && (v.capacity === 6 || roofRequired);
  const roofOn = roofRequired || !!v.roofCarrier;

  // The identity saved before this session: unchanged legacy numbers are not re-validated, changed or new ones are.
  const savedIdentity = signup ? undefined : initial.identity;
  const validate = (s: number): Errors => {
    const key = steps[s - 1];
    if (key !== 'driver' && key !== 'vehicle') return {};
    return validateStep(key === 'driver' ? 1 : 2, data, { fleetDriver, originalIdentity: savedIdentity, signup, update: mode === 'update' });
  };

  useEffect(() => {
    setErrors((shown) => {
      const keys = Object.keys(shown);
      if (!keys.length) return shown;
      const still = validate(step);
      const left = keys.filter((k) => still[k]);
      return left.length === keys.length ? shown : Object.fromEntries(left.map((k) => [k, still[k]!]));
    });
    // Only what the driver has filled in changes the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // Numbers someone else already holds are told as soon as they are in, and stop the step.
  const taken = useTakenNumbers('driver', {
    licence: data.license.number,
    aadhaar: data.identity.aadhaarNumber,
    pan: data.identity.panNumber,
    plate: fleetDriver ? '' : data.vehicle.vehicleNumber,
  });

  const goNext = () => {
    if (uploads > 0) return setSubmitError('Please wait for uploads to finish.');
    const held = steps[step - 1] === 'driver' ? taken.licence || taken.aadhaar || taken.pan : steps[step - 1] === 'vehicle' ? taken.plate : '';
    if (held) return setSubmitError(held);
    const errs = validate(step);
    setErrors(errs);
    setSubmitError('');
    if (Object.keys(errs).length > 0) return undefined;
    setStep((s) => Math.min(s + 1, lastStep));
    return undefined;
  };

  /** What is sent: the plate as the server compares it, and nothing a bike or this vehicle does not carry. */
  const cleaned = (): RegistrationData => {
    if (fleetDriver) return data;
    const plate = normalizePlate(v.vehicleNumber);
    return {
      ...data,
      vehicle: {
        ...v,
        rcNumber: plate,
        make: v.make.trim(),
        model: v.model.trim(),
        vahan: manualSnapshot(plate),
        roofCarrier: roofOffered && roofOn,
        roofCarrierPhotoUrl: roofOffered && roofOn ? v.roofCarrierPhotoUrl : '',
        ...(bike ? { permitExpiry: '', statePermitDocUrl: '', fitnessExpiry: '', fitnessDocUrl: '' } : {}),
      },
    };
  };

  const submit = async () => {
    if (submittingRef.current) return;
    for (let s = 1; s < lastStep; s++) {
      const errs = validate(s);
      if (Object.keys(errs).length) {
        setStep(s);
        setErrors(errs);
        return;
      }
    }
    if (!consent) {
      setSubmitError(signup ? 'Please tick the box to accept the agreement.' : 'Please confirm the declaration to continue.');
      return;
    }
    submittingRef.current = true;
    setSubmitError('');
    setSubmitting(true);
    try {
      if (signup) {
        // The acceptance goes first: the screen changes as soon as the account is made.
        if (terms.docs.length) {
          await callFunction('acceptLegalDocuments', {
            role: 'driver',
            confirmed: true,
            accept: terms.docs.map((d) => ({ key: d.key, version: d.version })),
            checkboxText: DECLARATION,
            source: 'driver_signup',
            device: { platform: Platform.OS, appVersion: Application.nativeApplicationVersion ?? '' },
          });
        }
        await registerDriver(cleaned());
        await AsyncStorage.removeItem(draftKey(uid)).catch(() => undefined);
      } else {
        await resubmitDriverDocuments(uid, cleaned(), currentStatus ?? 'Pending', { fleetDriver, originalIdentity: savedIdentity });
      }
      onDone?.();
    } catch (err) {
      setSubmitError(describeError(err, 'We could not save your application. Please log out, sign in again and retry.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const confirmLeave = () => {
    if (!onCancel) return;
    Alert.alert('Leave without saving?', 'Changes on this form will be lost.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: onCancel },
    ]);
  };

  if (!draftLoaded) return null;

  const busy = uploads > 0 || reading > 0;
  const nextName = steps[step] ? STEP_NAMES[steps[step]!] : '';

  const links = (
    <View style={styles.links}>
      <Pressable onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} accessibilityRole="button" accessibilityLabel={`Call driver support on ${SUPPORT.display}`} hitSlop={8} style={styles.link}>
        <Ionicons name="call-outline" size={15} color={colors.primary} />
        <Text style={[styles.linkText, { color: colors.primary }]}>{SUPPORT.display}</Text>
      </Pressable>
      {onSignOut ? (
        <Pressable onPress={onSignOut} accessibilityRole="button" hitSlop={8} style={styles.link}>
          <Ionicons name="log-out-outline" size={15} color={colors.muted} />
          <Text style={[styles.linkText, { color: colors.muted }]}>Log out</Text>
        </Pressable>
      ) : null}
    </View>
  );

  // The agreement is one open page, as NESAM Partner's: the text takes the room between the logo and the buttons, and
  // accepting it sends the application.
  if (!choosing && current === 'agreement') {
    const others = terms.docs.filter((d) => d.key !== 'terms_driver');
    return (
      <SafeAreaView style={styles.reading} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={styles.readingContent}>
          <View style={styles.readingLogo}><NxLogo maxWidth={290} /></View>
          <AgreementBox
            read={consent}
            onRead={() => setConsent(true)}
            intro={(
              <>
                {vendorName ? <Notice tone="info" message={`You were invited by ${vendorName}. Your account will be linked to this fleet and your vehicle will be assigned by them.`} /> : null}
                {others.map((d) => (
                  <View key={d.key}>
                    <Text style={styles.docTitle}>{d.title}</Text>
                    <Text style={styles.docBody}>{terms.bodies[d.key]}</Text>
                  </View>
                ))}
              </>
            )}
            submit={{ title: submitting ? 'Submitting…' : 'Accept', loading: submitting, blocked: busy || terms.state !== 'ready', onPress: () => void submit() }}
          >
            {terms.state === 'failed' ? (
              <>
                <Notice tone="warning" message="The agreement could not be loaded. Check your internet and try again." />
                <Button small variant="secondary" title="Try again" onPress={() => { setTerms({ state: 'loading', docs: [], bodies: {} }); setTermsTry((n) => n + 1); }} />
              </>
            ) : null}
            <Notice message={submitError} />
          </AgreementBox>
          <Pressable style={styles.readingBack} onPress={() => void back()} disabled={submitting} accessibilityRole="button">
            <Ionicons name="arrow-back" size={15} color={colors.muted} />
            <Text style={[styles.linkText, { color: colors.muted }]}>Back</Text>
          </Pressable>
          {links}
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <ScanLock.Provider value={busy}>
    <SafeAreaView style={styles.root} edges={mode === 'update' ? [] : choosing ? ['top', 'bottom'] : ['top']}>
      <KeyboardAvoid>
      <ScrollView ref={scrollRef} contentContainerStyle={[styles.content, choosing && styles.centred]} keyboardShouldPersistTaps="handled">
        {mode !== 'update' && !choosing ? (
          <View style={styles.headerTop}>
            <NxLogo maxWidth={230} />
            {onCancel ? <Button small variant="secondary" title="Back" onPress={confirmLeave} style={styles.headerBack} /> : null}
          </View>
        ) : null}

        {choosing ? null : (
          <>
            <Text style={styles.title} accessibilityRole="header">{TITLES[current]}</Text>
            <View style={styles.titleBar} />
            <Text style={styles.phone}>Verified mobile {data.profile.phone}</Text>
          </>
        )}

        {vendorName && signup ? <Notice tone="info" message={`You were invited by ${vendorName}. Your account will be linked to this fleet and your vehicle will be assigned by them.`} /> : null}
        {mode === 'resubmit' && rejectionReason ? <Notice message={`Reason for rejection: ${rejectionReason}`} /> : null}
        {mode === 'update' ? <Notice tone="warning" message="Updated documents are re-verified by the NESAM team. You can keep taking trips meanwhile." /> : null}

        {choosing ? (
          // The first question is laid out like NESAM Partner's "Business details": a red panel with the logo, the three
          // choices on a white sheet over it, then support and Log out.
          <View>
            <View style={styles.crown}>
              <View style={styles.crownLogo}><NxLogo maxWidth={240} /></View>
              <Text style={styles.crownTitle} accessibilityRole="header">What do you drive?</Text>
              <Text style={styles.crownPhone}>Verified mobile {data.profile.phone}</Text>
            </View>
            <View style={styles.sheet}>
              {KINDS.map((k, i) => (
                <Pressable key={k.key} onPress={() => choose(k.key)} accessibilityRole="button" accessibilityLabel={k.title} style={({ pressed }) => [styles.choice, i === KINDS.length - 1 && styles.choiceLast, pressed && { opacity: 0.7 }]}>
                  <View style={styles.choiceIcon}><KindIcon kind={k.key} color={colors.primary} /></View>
                  <View style={styles.choiceText}>
                    <Text style={styles.choiceTitle}>{k.title}</Text>
                    <Text style={styles.choiceSub}>{k.sub}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color={colors.faint} />
                </Pressable>
              ))}
            </View>
            <View style={styles.links}>
              <Pressable onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} accessibilityRole="button" accessibilityLabel={`Call driver support on ${SUPPORT.display}`} hitSlop={8} style={styles.link}>
                <Ionicons name="call-outline" size={15} color={colors.primary} />
                <Text style={[styles.linkText, { color: colors.primary }]}>{SUPPORT.display}</Text>
              </Pressable>
              {onSignOut ? (
                <Pressable onPress={onSignOut} accessibilityRole="button" hitSlop={8} style={styles.link}>
                  <Ionicons name="log-out-outline" size={15} color={colors.muted} />
                  <Text style={[styles.linkText, { color: colors.muted }]}>Log out</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        {!choosing && current === 'driver' ? (
          <>
            <Section>
              <DocRow icon="person-circle-outline" title="Driver selfie" folder="kyc" name="selfie" capture="camera" value={data.profile.photoUrl}
                onChange={(url) => setProfile({ photoUrl: url })} onBusyChange={onBusy} error={errors.photoUrl} />
              <FrontBackRow icon="card-outline" title="Driving licence" folder="kyc" note={notes.licence} onBusyChange={onBusy}
                sides={[
                  { label: 'Front', name: 'dl-front', value: l.frontPhotoUrl, onChange: (url) => setLicense({ frontPhotoUrl: url }), onFile: (f) => void counted(readLicence(f)), error: errors.dlFront },
                  // The back is read only while the number or the date is still missing.
                  { label: 'Back', name: 'dl-back', value: l.backPhotoUrl, onChange: (url) => setLicense({ backPhotoUrl: url }), onFile: (f) => { if (!latest.current.license.number || !latest.current.license.expiryDate) void counted(readLicence(f)); }, error: errors.dlBack },
                ]} />
              {licenceRead ? <ScanResult lines={licenceRead} /> : null}
            </Section>

            <Section>
              {signup ? <BoxInput label="Name" required value={data.profile.name} onChangeText={(t) => setProfile({ name: t })} placeholder="As on the driving licence" autoCapitalize="words" error={errors.name} /> : null}
              <BoxInput label="Driving licence number" required value={l.number} onChangeText={(t) => setLicense({ number: t.toUpperCase() })} autoCapitalize="characters" autoCorrect={false} placeholder="TN01 20110012345" error={errors.licenseNumber || taken.licence} />
              <BoxDate label="Licence valid till" required value={l.expiryDate} onChange={(d) => setLicense({ expiryDate: d })} error={errors.licenseExpiry} />
            </Section>

            <Section>
              {signup ? null : <Text style={styles.hint}>A blank field keeps what is already saved.</Text>}
              <FrontBackRow icon="finger-print-outline" title="Aadhaar card" folder="kyc" note={notes.aadhaar} onBusyChange={onBusy}
                sides={[
                  { label: 'Front', name: 'aadhaar-front', value: data.identity.aadhaarFrontUrl, onChange: (url) => setIdentity({ aadhaarFrontUrl: url }), onFile: (f) => void counted(readId('aadhaar', f).then(() => readAadhaarProfile(f))), error: errors.aadhaarFront },
                  // The back is read for the number only while it is still missing, and for the address.
                  { label: 'Back', name: 'aadhaar-back', value: data.identity.aadhaarBackUrl, onChange: (url) => setIdentity({ aadhaarBackUrl: url }), onFile: (f) => void counted((latest.current.identity.aadhaarNumber ? Promise.resolve() : readId('aadhaar', f)).then(() => readAadhaarProfile(f))), error: errors.aadhaarBack },
                ]} />
              <BoxInput label="Aadhaar number" required={mode !== 'update'} value={data.identity.aadhaarNumber} onChangeText={(t) => setIdentity({ aadhaarNumber: t.replace(/\D/g, '').slice(0, 12) })} keyboardType="number-pad" placeholder="1234 5678 9012" error={errors.aadhaarNumber || taken.aadhaar} />
              <DocRow icon="document-text-outline" title="PAN card" folder="kyc" name="pan" capture="camera" scan pdf optional value={data.identity.panPhotoUrl}
                onChange={(url) => setIdentity({ panPhotoUrl: url })} onFile={(f) => void counted(readId('pan', f))} note={notes.pan} onBusyChange={onBusy} />
              <BoxInput label="PAN number" value={data.identity.panNumber} onChangeText={(t) => setIdentity({ panNumber: t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) })} autoCapitalize="characters" autoCorrect={false} placeholder="ABCDE1234F" error={errors.panNumber || taken.pan} />
            </Section>
          </>
        ) : null}

        {!choosing && current === 'vehicle' ? (
          <>
            <Section>
              <FrontBackRow icon="document-text-outline" title="Registration certificate (RC)" folder="vehicle" note={notes.rc} onBusyChange={onBusy}
                sides={[
                  { label: 'Front', name: 'rc', value: v.rcDocUrl, onChange: (url) => setVehicle({ rcDocUrl: url }), onFile: (f) => void counted(readPaper('rc', f)), error: errors.rcDocUrl },
                  { label: 'Back', name: 'rc-back', value: v.rcBackDocUrl, onChange: (url) => setVehicle({ rcBackDocUrl: url }), onFile: (f) => void counted(readPaper('rc', f)), error: errors.rcBackDocUrl },
                ]} />
              <BoxInput label="Registration number" required value={v.vehicleNumber} onChangeText={(t) => setVehicle({ vehicleNumber: t.toUpperCase() })} autoCapitalize="characters" autoCorrect={false} placeholder="TN 01 AB 1234" error={errors.vehicleNumber || taken.plate} />
            </Section>

            <Section>
              <PickerField boxed label="Make" required value={makeChoice} placeholder="Type or choose make" error={typedMake ? '' : errors.make}
                options={makes.map((mk) => ({ value: mk, label: mk }))} onChange={pickMake} />
              <PickerField boxed label="Model" required value={modelChoice} placeholder="Type or choose model" disabled={!makeChoice} disabledText="Choose make first" error={typedModel ? '' : errors.model}
                options={[...modelsOf(catalogMake).filter(fits(shownKind)).map((x) => ({ value: x.name, label: x.name })), ...(catalogMake ? [{ value: OTHER_MODEL, label: OTHER_MODEL }] : [])]} onChange={pickModel} />
              {typedMake ? <BoxInput label="Make name" required value={v.make} onChangeText={(t) => setVehicle({ make: t })} autoCapitalize="words" error={errors.make} /> : null}
              {typedModel ? <BoxInput label="Model name" required value={v.model} onChangeText={(t) => setVehicle({ model: t })} autoCapitalize="words" error={errors.model} /> : null}
              {shownKind === 'cab' && typedModel ? (
                <PickerField boxed label="Category" required value={categoryChosen ? v.vehicleType : ''} placeholder="Choose category" searchable={false} error={errors.vehicleType}
                  options={ALL_CATEGORIES.filter((c) => c !== 'Auto' && c !== 'Bike').map((c) => ({ value: c, label: c }))} onChange={(c) => setVehicle(picked(c as VehicleCategory))} />
              ) : (
                <PickerField boxed label="Category" locked disabled searchable={false} value={categoryChosen ? v.vehicleType : ''} placeholder="Set from make & model" error={errors.vehicleType}
                  options={categoryChosen ? [{ value: v.vehicleType, label: v.vehicleType }] : []} onChange={() => undefined} />
              )}
              <View style={styles.pair}>
                <View style={styles.half}>
                  <BoxInput label="Year" required value={v.year} onChangeText={(t) => setVehicle({ year: t.replace(/\D/g, '').slice(0, 4) })} keyboardType="number-pad" placeholder="e.g. 2022" error={errors.year}
                    editable={!lockedYear} hint={lockedYear ? 'Locked' : undefined} />
                </View>
                <View style={styles.half}>
                  <PickerField boxed label="Seats (without driver)" required searchable={false} value={v.capacity ? String(v.capacity) : ''} placeholder="As per RC"
                    disabled={!!fixedSeats || (!catalogModel && !typedModel)} locked={!!fixedSeats} disabledText="Pick model" error={errors.capacity} options={seatOptions} onChange={pickSeats} />
                </View>
              </View>
              <Text style={styles.fieldLabel}>Fuel type</Text>
              <View style={{ marginBottom: 11 }}>
                <FuelTypeBoxes options={bike ? FUELS.filter((f) => f !== 'Diesel') : FUELS} value={v.fuelType} locked={!!lockedFuel} onChange={(f) => setVehicle({ fuelType: f })} />
                {lockedFuel ? <Text style={styles.hint}>Locked. Only the NESAM office can change the fuel.</Text> : null}
              </View>
            </Section>

            <Section list>
              {bike ? <Text style={styles.photoNote}>Photos: the number plate must be clearly visible.</Text> : null}
              <DocRow flat icon="camera-outline" title={bike ? 'Front photo' : 'Vehicle photo'} folder="vehicle" name="front" capture="choose" value={v.frontPhotoUrl}
                onChange={(url) => setVehicle({ frontPhotoUrl: url })} onBusyChange={onBusy} error={errors.frontPhotoUrl} />
              {bike ? (
                <DocRow flat icon="camera-outline" title="Back photo" folder="vehicle" name="rear" capture="choose" value={v.rearPhotoUrl}
                  onChange={(url) => setVehicle({ rearPhotoUrl: url })} onBusyChange={onBusy} error={errors.rearPhotoUrl} />
              ) : null}
              <DocRow flat icon="shield-checkmark-outline" title="Insurance" folder="vehicle" name="insurance" capture="camera" scan pdf value={v.insuranceDocUrl} note={notes.insurance}
                onChange={(url) => setVehicle({ insuranceDocUrl: url })} onFile={(f) => void counted(readPaper('insurance', f))} onBusyChange={onBusy} error={errors.insuranceDocUrl}>
                <InlineDate label="Insurance valid till" value={v.insuranceExpiry} onChange={(d) => setVehicle({ insuranceExpiry: d })} error={errors.insuranceExpiry} />
              </DocRow>
              {bike ? null : (
                <>
                  <DocRow flat icon="ribbon-outline" title="Permit" folder="vehicle" name="permit" capture="camera" scan pdf value={v.statePermitDocUrl} note={notes.permit}
                    onChange={(url) => setVehicle({ statePermitDocUrl: url })} onFile={(f) => void counted(readPaper('permit', f))} onBusyChange={onBusy} error={errors.statePermitDocUrl}>
                    <InlineDate label="Permit valid till" value={v.permitExpiry} onChange={(d) => setVehicle({ permitExpiry: d })} error={errors.permitExpiry} />
                  </DocRow>
                  <DocRow flat icon="construct-outline" title="Fitness certificate (FC)" folder="vehicle" name="fitness" capture="camera" scan pdf value={v.fitnessDocUrl} note={notes.fitness}
                    onChange={(url) => setVehicle({ fitnessDocUrl: url })} onFile={(f) => void counted(readPaper('fitness', f))} onBusyChange={onBusy} error={errors.fitnessDocUrl}>
                    <InlineDate label="FC valid till" value={v.fitnessExpiry} onChange={(d) => setVehicle({ fitnessExpiry: d })} error={errors.fitnessExpiry} />
                  </DocRow>
                </>
              )}
              {roofOffered ? (
                <View style={styles.roof}>
                  <Checkbox checked={roofOn} onChange={(on) => !roofRequired && setVehicle({ roofCarrier: on })} label={roofRequired ? 'Roof carrier (mandatory for CNG)' : 'Roof carrier available'} />
                  {roofOn ? (
                    <DocRow flat icon="cube-outline" title="Roof carrier photo" folder="vehicle" name="roof-carrier" capture="choose" optional={!roofRequired} value={v.roofCarrierPhotoUrl}
                      onChange={(url) => setVehicle({ roofCarrierPhotoUrl: url })} onBusyChange={onBusy} error={errors.roofCarrierPhotoUrl} />
                  ) : null}
                </View>
              ) : null}
            </Section>
          </>
        ) : null}

        {!choosing && current === 'review' ? (
          <>
            <Section>
              <ReviewHead title="Driver" onEdit={() => setStep(1)} />
              <Row label="Licence no." value={l.number} />
              <Row label="Valid till" value={displayDate(l.expiryDate)} />
              {data.identity.aadhaarNumber ? <Row label="Aadhaar" value={maskAadhaar(data.identity.aadhaarNumber)} /> : null}
              {data.identity.panNumber ? <Row label="PAN" value={data.identity.panNumber} /> : null}
            </Section>
            {fleetDriver ? null : (
              <Section>
                <ReviewHead title="Vehicle" onEdit={() => setStep(2)} />
                <Row label="Registration" value={v.vehicleNumber} />
                <Row label="Vehicle" value={[v.make, v.model].filter(Boolean).join(' ') || v.vehicleType} />
                <Row label="Category" value={`${v.vehicleType}${v.capacity ? ` • ${v.capacity}+1 seats` : ''}${v.fuelType ? ` • ${v.fuelType}` : ''}`} />
                <Row label="Insurance till" value={displayDate(v.insuranceExpiry)} />
                {bike ? null : <Row label="Permit till" value={displayDate(v.permitExpiry)} />}
                {bike ? null : <Row label="FC till" value={displayDate(v.fitnessExpiry)} />}
              </Section>
            )}
            <View style={styles.consent}>
              <Checkbox checked={consent} onChange={setConsent} label="I declare that the information and documents provided are genuine and belong to me / my vehicle, and I authorise Nesam Tours & Travels to verify them." />
            </View>
          </>
        ) : null}

        <Notice message={submitError} />
        {mode !== 'update' && !choosing ? links : null}
      </ScrollView>
      {choosing ? null : (
        <View style={styles.bar}>
          {Object.keys(errors).length > 0 ? <Text style={styles.fixHint}>Please fix the fields marked in red.</Text> : null}
          <View style={styles.nav}>
            <Button title="Back" variant="secondary" disabled={submitting || (step === 1 && (!signup || fleetDriver))} onPress={() => void back()} style={{ flex: 1 }} />
            {step < lastStep ? (
              <Button title={uploads > 0 ? 'Uploading…' : reading > 0 ? 'Reading scan…' : `Next: ${nextName}`} disabled={busy} onPress={goNext} style={{ flex: 2 }} />
            ) : (
              <Button
                title={submitting ? 'Submitting…' : signup ? 'Submit for approval' : 'Resubmit for verification'}
                loading={submitting}
                disabled={!consent || (signup && terms.state !== 'ready')}
                onPress={() => void submit()}
                style={{ flex: 2 }}
              />
            )}
          </View>
        </View>
      )}
      </KeyboardAvoid>
    </SafeAreaView>
    </ScanLock.Provider>
  );
}

function ReviewHead({ title, onEdit }: { title: string; onEdit: () => void }) {
  return (
    <View style={styles.reviewTitleRow}>
      <Text style={styles.docTitle}>{title}</Text>
      <Text style={styles.edit} onPress={onEdit} accessibilityRole="button">Edit</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { width: '100%', maxWidth: 700, alignSelf: 'center', padding: 14 },
  headerTop: { alignItems: 'center', justifyContent: 'center', minHeight: 34, marginTop: 4, marginBottom: 16 },
  headerBack: { position: 'absolute', left: 0 },
  reading: { flex: 1, backgroundColor: colors.white },
  readingContent: { flexGrow: 1, width: '100%', maxWidth: 640, alignSelf: 'center', paddingTop: 16, paddingBottom: 12 },
  readingLogo: { alignItems: 'center', paddingHorizontal: 16, marginBottom: 14 },
  readingBack: { flexDirection: 'row', alignSelf: 'center', alignItems: 'center', gap: 5, minHeight: 36, paddingHorizontal: 16, marginTop: 4 },
  title: { fontSize: 14, lineHeight: 19, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  titleBar: { alignSelf: 'center', width: 20, height: 2, borderRadius: 1, backgroundColor: colors.primary, marginTop: 2 },
  phone: { fontSize: 10, lineHeight: 14, color: colors.muted, textAlign: 'center', marginTop: 3, marginBottom: 8 },
  // The first question sits in the middle of the page.
  centred: { flexGrow: 1, justifyContent: 'center', paddingVertical: 24 },
  crown: { backgroundColor: colors.primary, borderRadius: 28, alignItems: 'center', paddingTop: 18, paddingHorizontal: 14, paddingBottom: 56 },
  crownLogo: { alignSelf: 'center', width: '100%', maxWidth: 270, alignItems: 'center', backgroundColor: colors.white, borderRadius: 14, padding: 12 },
  crownTitle: { fontSize: 18, fontWeight: '700', color: colors.white, textAlign: 'center', marginTop: 14 },
  crownPhone: { fontSize: 11.5, color: colors.white, opacity: 0.85, textAlign: 'center', marginTop: 3 },
  sheet: { marginTop: -40, marginHorizontal: 12, paddingHorizontal: 16, paddingVertical: 4, borderRadius: 18, backgroundColor: colors.white, shadowColor: '#162033', shadowOpacity: 0.12, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 4 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 76, borderBottomWidth: 1, borderBottomColor: colors.border },
  choiceLast: { borderBottomWidth: 0 },
  choiceIcon: { width: 52, alignItems: 'center' },
  choiceText: { flex: 1 },
  choiceTitle: { fontSize: 17, fontWeight: '700', color: colors.ink },
  choiceSub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 28, marginTop: 24, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border },
  link: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 32 },
  linkText: { fontSize: 13, fontWeight: '600' },
  photoNote: { fontSize: 11, lineHeight: 16, color: colors.muted, textAlign: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border },
  roof: { paddingTop: 8, paddingHorizontal: 10, paddingBottom: 4, borderTopWidth: 1, borderTopColor: colors.border },
  pair: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  half: { flex: 1, minWidth: 0 },
  fieldLabel: { fontSize: 12, fontWeight: '600', color: colors.ink, textAlign: 'center', marginBottom: 6 },
  hint: { fontSize: 11, lineHeight: 16, color: colors.muted, textAlign: 'center', marginTop: 5, marginBottom: 6 },
  docHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 10 },
  docTitle: { fontSize: 13, fontWeight: '700', color: colors.ink },
  docSub: { fontSize: 11, color: colors.muted, marginTop: 1 },
  docBody: { fontSize: 12.5, lineHeight: 19, color: colors.text, paddingBottom: 12 },
  consent: { marginTop: 14, marginBottom: 6 },
  reviewTitleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  edit: { color: colors.primary, fontWeight: '700' },
  bar: { backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: colors.border, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 12 },
  fixHint: { color: colors.primaryDark, fontSize: 12, fontWeight: '700', textAlign: 'center', marginBottom: 8 },
  nav: { flexDirection: 'row', gap: 8, width: '100%', maxWidth: 672, alignSelf: 'center' },
});
