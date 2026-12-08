// Full vehicle form, shown as one page: vehicle details, then photos (uploaded) and documents (scanned with the camera). Used to register a car that is new to NESAM and to resubmit documents;
// a new vehicle goes to NESAM review (docStatus 'Pending' — firestore.rules).
//
// Typing the registration number checks NESAM's records: a car that is already registered shows everything on record, who
// registered it and a Send swap request button instead of the rest of the form. Choosing the make and model fills the category
// and the passenger capacity (config/vehicleCatalog.ts), so neither is typed.
import { isVehicleYear, vehicleYearMessage } from '../../utils/vehicleYear';
import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../kit/Text';
import { useVendorData } from '../../context/VendorData';
import { Button, Notice, Sheet, TextField } from '../ui';
import { Btn, Check, Notice as KitNotice } from '../kit/core';
import { displayDate, todayIso } from '../fields';
import { CalendarField } from '../CalendarField';
import { DocRow, PlateInput, ScanLock, type DocReview } from './FlowKit';
import { FrontBackRow } from './FrontBackRow';
import { ExistingVehiclePanel } from './ExistingVehicle';
import { PickerField } from './PickerField';
import { FuelTypeBoxes } from './FuelTypeBoxes';
import { addVehicle, newVehicleId, updateVehicleDocuments, VendorActionError, type VehicleInput } from '../../services/vendorService';
import { findVehicle, type VehicleLookup } from '../../services/partnerLinks';
import type { FleetVehicle } from '../../types/operations';
import { describeDataError } from '../../utils/retry';
import { isPlate, normalizePlate } from '../../utils/fleet';
import { fixMessage } from '../../utils/validation';
import { FUEL_TYPES } from '../../config/constants';
import { ALL_CATEGORIES, GENERIC_SEATS, MAKES, OTHER_MAKE, OTHER_MODEL, categoryFor, defaultSeats, lockedSeats, seatChoices, matchMake, matchModel, modelsOf, registerMake, registerModel, taxiMake, usualFuel } from '../../config/vehicleCatalog';
import { lookupRc, type RcVehicle } from '../../services/vehicleRc';
import { canReadScans, readScan } from '../../services/docScan';
import type { LocalFile } from '../../services/storageService';
import type { DocumentType, FieldKey } from '../../ocr';
import { useLayout } from '../../theme/responsive';
import { colors, fontFamily } from '../../theme';

type Lookup = { key: string; status: 'new' | 'found' | 'error'; data?: VehicleLookup };

/** Two fields side by side on wide screens (as in the reference), stacked on phones. */
function Pair({ children, wide }: { children: React.ReactNode; wide: boolean }) {
  const items = React.Children.toArray(children);
  return wide
    ? <View style={styles.pair}>{items.map((c, i) => <View key={i} style={{ flex: 1, minWidth: 0 }}>{c}</View>)}</View>
    : <View>{items}</View>;
}

/** One part of the form: a bordered card, with no heading. */
function Section({ list, children }: { /** Its content is a list of rows, which bring their own spacing. */ list?: boolean; children: React.ReactNode }) {
  return (
    <View style={styles.card}>
      <View style={[styles.cardBody, list && styles.cardList]}>{children}</View>
    </View>
  );
}

/** A bike has no diesel version, so the form's starting fuel does not carry over to one. */
const fuelFor = (category: string, fuel: string) => (category === 'Bike' && fuel === 'Diesel' ? 'Petrol' : fuel);

export function VehicleForm({
  existing,
  initialPlate,
  beforeAdd,
  onClose,
  onSaved,
}: {
  existing: FleetVehicle | null;
  initialPlate?: string;
  /** New vehicles only: runs just before saving. Return false to stop (the caller has taken over, e.g. the plate already has a Car ID). */
  beforeAdd?: (plate: string) => Promise<boolean>;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const navigation = useNavigation();
  const { wide } = useLayout();
  // On a short screen only the gaps close up; every box keeps its full size.
  const gap = useWindowDimensions().height < 860 ? styles.tight : undefined;
  const { identity, vehicles } = useVendorData();
  const [id] = useState(() => existing?.id ?? newVehicleId());
  const [form, setForm] = useState<VehicleInput>({
    vehicleNumber: existing?.vehicleNumber ?? initialPlate ?? '',
    category: existing?.category ?? '',
    make: existing?.make ?? '',
    model: existing?.model ?? '',
    year: existing?.year ?? '',
    color: existing?.color ?? '',
    seatingCapacity: existing?.seatingCapacity ?? 0,
    fuelType: existing?.fuelType ?? 'Diesel',
    status: existing?.status ?? 'Active',
    rcNumber: existing?.rcNumber ?? '',
    rcDocUrl: existing?.rcDocUrl ?? '',
    rcBackDocUrl: existing?.rcBackDocUrl ?? '',
    insuranceExpiry: existing?.insuranceExpiry ?? '',
    insuranceDocUrl: existing?.insuranceDocUrl ?? '',
    fitnessExpiry: existing?.fitnessExpiry ?? '',
    fitnessDocUrl: existing?.fitnessDocUrl ?? '',
    permitExpiry: existing?.permitExpiry ?? '',
    statePermitDocUrl: existing?.statePermitDocUrl ?? '',
    photoUrl: existing?.photoUrl ?? '',
    backPhotoUrl: existing?.backPhotoUrl ?? '',
    roofCarrier: existing?.roofCarrier ?? false,
    roofCarrierPhotoUrl: existing?.roofCarrierPhotoUrl ?? '',
  });
  // What the make / model pickers show: a catalogue entry, or "Other" with the name typed by hand.
  const [makeChoice, setMakeChoice] = useState(() => matchMake(existing?.make ?? '') || (existing?.make ? OTHER_MAKE : ''));
  const [modelChoice, setModelChoice] = useState(() => {
    const mk = matchMake(existing?.make ?? '');
    return matchModel(mk, existing?.model ?? '')?.name ?? (existing?.model ? OTHER_MODEL : '');
  });
  const [uploads, setUploads] = useState(0);
  const [reading, setReading] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // What came of reading each scan, shown under its row.
  const [notes, setNotes] = useState<Partial<Record<DocumentType, string>>>({});
  const set = <K extends keyof VehicleInput>(k: K, v: VehicleInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const onBusy = (b: boolean) => setUploads((n) => Math.max(0, n + (b ? 1 : -1)));
  const today = todayIso();

  // ── The fuel lock ──
  // A saved fuel, or one read from the RC, is not changed by hand: only the NESAM office changes it (firestore.rules hold
  // the saved one). A fuel from the register look-up belongs to that number only.
  const [fuelRead, setFuelRead] = useState<{ fuel: string; plate: string }>({ fuel: '', plate: '' });
  const savedFuel = existing?.fuelType ?? '';
  const lockedFuel = savedFuel || (!fuelRead.plate || fuelRead.plate === normalizePlate(form.vehicleNumber) ? fuelRead.fuel : '');
  // A saved year is not changed by hand either. One the form would refuse stays open, so nobody is stuck.
  const lockedYear = existing?.year && isVehicleYear(existing.year) ? existing.year : '';

  // ── Is this registration already on NESAM? ──
  const plateKey = normalizePlate(form.vehicleNumber);
  const mine = !existing && isPlate(plateKey) ? vehicles.find((v) => normalizePlate(v.vehicleNumber) === plateKey) : undefined;
  const [lookup, setLookup] = useState<Lookup>({ key: '', status: 'new' });
  const checkable = !existing && isPlate(plateKey) && !mine;
  useEffect(() => {
    if (!checkable) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      findVehicle(plateKey)
        .then((d) => alive && setLookup({ key: plateKey, status: d.found ? 'found' : 'new', data: d }))
        // A failed check never blocks registering; saving checks the number again.
        .catch(() => alive && setLookup({ key: plateKey, status: 'error' }));
    }, 600);
    return () => { alive = false; clearTimeout(t); };
  }, [plateKey, checkable]);
  const current = lookup.key === plateKey ? lookup : null;
  const checking = checkable && !current;
  const taken = checkable && current?.status === 'found' ? current.data : undefined;

  // ── Fill the form from the RC ──
  // Only for a number that is new to NESAM and complete (four digits at the end, or a BH number): the look-up can cost money,
  // so a half-typed number is never sent.
  const [rc, setRc] = useState<{ key: string; filled: boolean }>({ key: '', filled: false });
  const wantRc = checkable && current?.status === 'new' && /(\d{4}|BH\d{4}[A-Z]{1,2})$/.test(plateKey);
  const rcLoading = wantRc && rc.key !== plateKey;
  const fillFromRc = (r: RcVehicle) => {
    const mk = registerMake(r.make) || taxiMake(r.model);
    const cm = mk ? registerModel(mk, r.model) : undefined;
    // A make or model that is not in the list goes in as "Other", with the register's own words.
    setMakeChoice(mk || (r.make ? OTHER_MAKE : ''));
    setModelChoice(cm ? cm.name : r.model ? OTHER_MODEL : '');
    const seats = r.passengerSeats || (cm ? defaultSeats(cm) : 0);
    const registered = (FUEL_TYPES as readonly string[]).includes(r.fuelType) ? r.fuelType : '';
    if (registered) setFuelRead({ fuel: registered, plate: plateKey });
    const fuel = registered || latest.current.lockedFuel || (cm ? usualFuel(mk, cm.name) : '');
    // A date already over is left empty, as the form does not accept it.
    const ahead = (d: string) => (d > today ? d : '');
    const category = cm ? categoryFor(cm, seats) : (ALL_CATEGORIES as readonly string[]).includes(r.category) ? r.category : '';
    setForm((f) => ({
      ...f,
      make: mk || r.make,
      model: cm?.name ?? r.model,
      category,
      seatingCapacity: seats,
      fuelType: fuelFor(category, fuel || f.fuelType),
      year: r.manufactureYear || f.year,
      color: r.colour || f.color,
      insuranceExpiry: ahead(r.validity?.insuranceUpto ?? '') || f.insuranceExpiry,
      permitExpiry: ahead(r.validity?.permitUpto ?? '') || f.permitExpiry,
      fitnessExpiry: ahead(r.validity?.fitnessUpto ?? '') || f.fitnessExpiry,
    }));
  };
  useEffect(() => {
    if (!rcLoading) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      lookupRc(plateKey)
        .then((r) => {
          if (!alive) return;
          if (r.status === 'found') fillFromRc(r.vehicle);
          setRc({ key: plateKey, filled: r.status === 'found' });
        })
        // A failed look-up never blocks registering: the details are then chosen by hand.
        .catch(() => alive && setRc({ key: plateKey, filled: false }));
    }, 500);
    return () => { alive = false; clearTimeout(t); };
  }, [plateKey, rcLoading]);
  const rcFilled = wantRc && rc.key === plateKey && rc.filled;

  // ── Make → model → category + capacity ──
  const catalogMake = makeChoice && makeChoice !== OTHER_MAKE ? makeChoice : '';
  const catalogModel = catalogMake && modelChoice !== OTHER_MODEL ? matchModel(catalogMake, modelChoice) : undefined;
  const typedMake = makeChoice === OTHER_MAKE;
  const typedModel = typedMake || (!!catalogMake && modelChoice === OTHER_MODEL);
  const fixedSeats = lockedSeats(form.category, catalogModel);
  const seatOptions = (fixedSeats ? [fixedSeats] : catalogModel ? seatChoices(catalogModel) : GENERIC_SEATS).map((n) => ({ value: String(n), label: String(n) }));
  // Also corrects a saved or register-filled count, e.g. a sedan entered with 5.
  useEffect(() => {
    if (fixedSeats && form.seatingCapacity !== fixedSeats) set('seatingCapacity', fixedSeats);
  }, [fixedSeats, form.seatingCapacity]);
  const categoryOptions = ALL_CATEGORIES.map((c) => ({ value: c, label: c }));

  const pickMake = (v: string) => {
    setMakeChoice(v);
    setModelChoice('');
    setForm((f) => (v === OTHER_MAKE ? { ...f, make: '', model: '' } : { ...f, make: v, model: '', category: '', seatingCapacity: 0 }));
  };
  // A year taken from the registration date gives way to the year of manufacture when the back of the RC is read.
  const rcRegYear = useRef('');
  const pickModel = (v: string) => {
    setModelChoice(v);
    if (v === OTHER_MODEL) { setForm((f) => ({ ...f, model: '', category: '', seatingCapacity: 0 })); return; }
    const cm = matchModel(catalogMake, v);
    if (!cm) return;
    const seats = defaultSeats(cm);
    const fuel = lockedFuel || usualFuel(catalogMake, cm.name);
    setForm((f) => ({ ...f, model: cm.name, seatingCapacity: seats, category: categoryFor(cm, seats), fuelType: fuel }));
  };
  const pickCategory = (c: string) => setForm((f) => ({ ...f, category: c, fuelType: savedFuel || fuelFor(c, f.fuelType) }));
  const pickSeats = (v: string) => {
    const n = Number(v);
    setForm((f) => ({ ...f, seatingCapacity: n, category: catalogModel ? categoryFor(catalogModel, n) : f.category }));
  };

  // ── Fill the form from a scanned paper ──
  // Reading takes some seconds, so the form is looked at again when the answer comes: nothing typed meanwhile is replaced.
  const latest = useRef({ form, makeChoice, lockedFuel });
  latest.current = { form, makeChoice, lockedFuel };
  const note = (type: DocumentType, text: string) => setNotes((n) => ({ ...n, [type]: text }));
  const readInto = (type: DocumentType, rcBack = false) => (file: LocalFile) => {
    if (!canReadScans) return;
    note(type, 'Reading the details…');
    setReading((n) => n + 1);
    const had = latest.current.form;
    const asked: Partial<Record<FieldKey, string>> = type === 'rc'
      // The fuel is always asked for: the box starts with a default, and the RC is what says which it is.
      ? { vehicleNumber: had.vehicleNumber, make: had.make, model: had.model, year: had.year === rcRegYear.current ? '' : had.year, regYear: had.year, colour: had.color, fuelType: '' }
      : { expiryDate: type === 'insurance' ? had.insuranceExpiry : type === 'permit' ? had.permitExpiry : had.fitnessExpiry };
    void readScan(type, file, asked, today, isPlate(had.vehicleNumber) ? normalizePlate(had.vehicleNumber) : undefined).then((out) => {
      if (!out.ok) return note(type, out.message);
      const v = out.values;
      const now = latest.current.form;
      const filled: string[] = [];
      const patch: Partial<VehicleInput> = {};
      // Said when the RC reads another fuel than the saved one.
      let fuelKept = '';
      if (type === 'rc') {
        if (v.vehicleNumber && !now.vehicleNumber && !existing && !initialPlate) {
          patch.vehicleNumber = v.vehicleNumber.toUpperCase();
          filled.push('number');
        }
        // A commercial model name ("TOUR S") says the make even when the maker was not read.
        const mk = registerMake(v.make ?? '') || taxiMake(v.model ?? '');
        if ((mk || v.make) && !now.make && !latest.current.makeChoice) {
          const cm = mk && v.model ? registerModel(mk, v.model) : undefined;
          setMakeChoice(mk || OTHER_MAKE);
          setModelChoice(cm ? cm.name : v.model ? OTHER_MODEL : '');
          patch.make = mk || v.make;
          patch.model = cm?.name ?? v.model ?? '';
          filled.push('make');
          if (patch.model) filled.push('model');
          if (mk && cm) {
            patch.seatingCapacity = defaultSeats(cm);
            patch.category = categoryFor(cm, patch.seatingCapacity);
            patch.fuelType = latest.current.lockedFuel || usualFuel(mk, cm.name);
          }
        }
        const fuel = FUEL_TYPES.find((x) => x.toLowerCase() === (v.fuelType ?? '').toLowerCase());
        if (fuel && !savedFuel) { setFuelRead({ fuel, plate: '' }); patch.fuelType = fuel; filled.push('fuel'); }
        else if (fuel && fuel !== savedFuel) fuelKept = ` The RC reads ${fuel}; only the NESAM office can change the saved fuel.`;
        if (v.year && (!now.year || now.year === rcRegYear.current)) {
          rcRegYear.current = '';
          patch.year = v.year;
          filled.push('year');
        } else if (v.regYear && !now.year) {
          rcRegYear.current = v.regYear;
          patch.year = v.regYear;
          filled.push('year (from the registration date)');
        }
        if (v.colour && !now.color) patch.color = v.colour;
      } else if (v.expiryDate && v.expiryDate > today) {
        const key = type === 'insurance' ? 'insuranceExpiry' : type === 'permit' ? 'permitExpiry' : 'fitnessExpiry';
        if (!now[key]) { patch[key] = v.expiryDate; filled.push('valid till date'); }
      }
      setForm((f) => {
        const next = { ...f, ...patch };
        return { ...next, fuelType: fuelFor(next.category, next.fuelType) };
      });
      const done = filled.length ? `Filled: ${filled.join(', ')}. Please check.`
        : out.unread ? 'Could not read this photo. Take it again with the paper flat, in good light, filling the picture, or type the details.'
        : out.dates.length ? `Found these dates: ${out.dates.map(displayDate).join(', ')}. Choose the right one below.`
        : type === 'rc' ? 'Nothing new was filled. Check the details below.' : 'Date not filled. Choose or check it below.';
      // The maker and model of a smart card RC are printed on its back.
      if (type === 'rc' && !now.make && !patch.make && !out.unread) {
        const next = rcBack || now.rcBackDocUrl ? 'Choose them below.' : 'They are on the back of the RC: scan Back, or choose them below.';
        return note(type, `${filled.length ? `Filled: ${filled.join(', ')}. ` : ''}Make and model were not found. ${next}${fuelKept}`);
      }
      return note(type, `${out.otherVehicle ? 'This paper shows a different vehicle number. ' : ''}${done}${fuelKept}`);
    }).finally(() => setReading((n) => n - 1));
  };

  // A bike has no diesel version.
  const isBike = form.category === 'Bike';
  const fuelTypes = isBike ? FUEL_TYPES.filter((f) => f !== 'Diesel') : FUEL_TYPES;

  // A roof carrier is asked about for 6-passenger vehicles (6 + driver) and always for CNG vehicles. An auto or bike has none.
  // On a CNG vehicle it is mandatory: the box is ticked for them and its photo is required.
  const noCarrier = isBike || form.category === 'Auto';
  const roofRequired = !noCarrier && form.fuelType === 'CNG';
  const roofOffered = !noCarrier && (form.seatingCapacity === 6 || roofRequired);
  const roofOn = roofRequired || !!form.roofCarrier;

  const errors = {
    vehicleNumber: isPlate(form.vehicleNumber) ? '' : 'Enter a valid registration number (e.g. TN 01 AB 1234).',
    make: form.make.trim() ? '' : 'Choose the make',
    model: form.model.trim() ? '' : 'Choose the model',
    category: form.category && (ALL_CATEGORIES as readonly string[]).includes(form.category) ? '' : 'Choose the category',
    year: isVehicleYear(form.year) ? '' : vehicleYearMessage(),
    seatingCapacity: form.seatingCapacity >= (isBike ? 1 : 2) && form.seatingCapacity <= 60 ? '' : 'Choose the passenger capacity',
    // A bike needs its front and back photos, RC and insurance only: no permit or FC.
    photoUrl: form.photoUrl ? '' : isBike ? 'Upload the front photo' : 'Upload a photo of the vehicle',
    backPhotoUrl: isBike && !form.backPhotoUrl ? 'Upload the back photo' : '',
    roofCarrierPhotoUrl: roofRequired && !form.roofCarrierPhotoUrl ? 'Upload a photo of the roof carrier' : '',
    rcDocUrl: form.rcDocUrl ? '' : 'Scan the RC front',
    rcBackDocUrl: form.rcBackDocUrl ? '' : 'Scan the RC back',
    insuranceExpiry: !form.insuranceExpiry ? 'Required' : form.insuranceExpiry <= today ? 'Insurance has expired' : '',
    insuranceDocUrl: form.insuranceDocUrl ? '' : 'Scan the insurance policy',
    permitExpiry: isBike ? '' : !form.permitExpiry ? 'Required' : form.permitExpiry <= today ? 'Permit has expired' : '',
    statePermitDocUrl: isBike || form.statePermitDocUrl ? '' : 'Scan the permit',
    fitnessExpiry: isBike ? '' : !form.fitnessExpiry ? 'Required' : form.fitnessExpiry <= today ? 'Fitness certificate has expired' : '',
    fitnessDocUrl: isBike || form.fitnessDocUrl ? '' : 'Scan the fitness certificate',
  };
  const err = (k: keyof typeof errors) => (submitted ? errors[k] : '');

  // ── What the office decided on each file ──
  const reviewOf = (url: string | undefined, savedUrl: string | undefined, expiry = '', savedExpiry = ''): DocReview | undefined => {
    if (!existing || !url) return undefined;
    // An expired paper has to be replaced, whatever was decided about it before.
    if (expiry && expiry <= today) return undefined;
    const saved = url === savedUrl && expiry === savedExpiry;
    if (saved && existing.docStatus === 'Approved') return { state: 'approved' };
    const verdict = existing.docVerdicts?.[url];
    if (verdict && verdict.expiry === expiry) return verdict.ok ? { state: 'approved' } : { state: 'rejected', why: verdict.why };
    if (!saved) return { state: 'changed' };
    return existing.docStatus === 'Pending' ? { state: 'waiting' } : undefined;
  };
  const reviews = {
    photo: reviewOf(form.photoUrl, existing?.photoUrl),
    back: reviewOf(form.backPhotoUrl, existing?.backPhotoUrl),
    rc: reviewOf(form.rcDocUrl, existing?.rcDocUrl),
    rcBack: reviewOf(form.rcBackDocUrl, existing?.rcBackDocUrl),
    insurance: reviewOf(form.insuranceDocUrl, existing?.insuranceDocUrl, form.insuranceExpiry, existing?.insuranceExpiry),
    permit: reviewOf(form.statePermitDocUrl, existing?.statePermitDocUrl, form.permitExpiry, existing?.permitExpiry),
    fitness: reviewOf(form.fitnessDocUrl, existing?.fitnessDocUrl, form.fitnessExpiry, existing?.fitnessExpiry),
    roof: reviewOf(form.roofCarrierPhotoUrl, existing?.roofCarrierPhotoUrl),
  };

  // The RC number is the registration number printed on the RC, so it is not asked for again; a vehicle that already has one keeps it.
  const rcNumberFor = () => (existing?.rcNumber || normalizePlate(form.vehicleNumber)).trim().toUpperCase();

  const detailErr = (k: 'vehicleNumber' | 'make' | 'model' | 'category' | 'year' | 'seatingCapacity') => (submitted ? errors[k] : '');

  const save = async () => {
    setSubmitted(true);
    if (Object.values(errors).some(Boolean)) return setError(fixMessage(errors as Record<string, string>));
    if (uploads > 0) return setError('Please wait until the scans are saved.');
    const names = { photo: isBike ? 'Front photo' : 'Vehicle photo', back: 'Back photo', rc: 'RC front', rcBack: 'RC back', insurance: 'Insurance', permit: 'Permit', fitness: 'Fitness (FC)', roof: 'Roof carrier photo' };
    // Only the rows this vehicle shows can hold it back.
    const shown = (k: keyof typeof names) => (k === 'roof' ? roofOffered && roofOn : k === 'back' ? isBike : k === 'permit' || k === 'fitness' ? !isBike : true);
    const still = (Object.keys(names) as (keyof typeof names)[]).filter((k) => reviews[k]?.state === 'rejected' && shown(k));
    if (still.length) return setError(`Scan the rejected documents again: ${still.map((k) => names[k]).join(', ')}.`);
    setBusy(true);
    setError('');
    try {
      const clean = {
        ...form, make: form.make.trim(), model: form.model.trim(), rcNumber: rcNumberFor(),
        roofCarrier: roofOffered && roofOn,
        roofCarrierPhotoUrl: roofOffered && roofOn ? form.roofCarrierPhotoUrl ?? '' : '',
        backPhotoUrl: isBike ? form.backPhotoUrl ?? '' : '',
        // The RC look-up can fill these dates, and a date left on a bike would block its duties once past.
        ...(isBike ? { permitExpiry: '', statePermitDocUrl: '', fitnessExpiry: '', fitnessDocUrl: '' } : {}),
      };
      if (existing) {
        const { status: _status, ...docs } = clean;
        await updateVehicleDocuments(existing.id, {
          ...docs,
          vehicleNumber: form.vehicleNumber.trim().toUpperCase(),
          rcNumber: rcNumberFor(),
        });
        onSaved(`${form.vehicleNumber.toUpperCase()} sent to NESAM for re-verification.`);
      } else {
        if (beforeAdd && !(await beforeAdd(form.vehicleNumber))) return;
        await addVehicle(identity, id, clean, vehicles);
        onSaved(`${form.vehicleNumber.toUpperCase()} added. NESAM will verify its documents.`);
      }
    } catch (e) {
      setError(e instanceof VendorActionError ? e.message : describeDataError(e));
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  const other = typedMake || typedModel;
  const blocked = !!mine || !!taken; // this registration already exists: only the notice is shown

  return (
    <ScanLock.Provider value={uploads > 0 || reading > 0}>
    <Sheet fullScreen centeredTitle visible onClose={() => !busy && onClose()} dismissible={!busy} title={existing ? `Update ${existing.vehicleNumber}` : 'Register new vehicle'}>
      <View>
        <Section>
        {/* The RC comes first: scanning it fills the number and the details under it. */}
        {blocked ? null : (
          <FrontBackRow icon="document-text-outline" title="Registration certificate (RC)" note={notes.rc} vehicleId={id} onBusyChange={onBusy}
            sides={[
              { label: 'Front', kind: 'rc', value: form.rcDocUrl, onChange: (u) => set('rcDocUrl', u), onFile: readInto('rc'), review: reviews.rc, error: err('rcDocUrl') },
              { label: 'Back', kind: 'rc-back', value: form.rcBackDocUrl ?? '', onChange: (u) => set('rcBackDocUrl', u), onFile: readInto('rc', true), review: reviews.rcBack, error: err('rcBackDocUrl') },
            ]} />
        )}
        <PlateInput
          boxed
          label="Registration number"
          required
          value={form.vehicleNumber}
          onChangeText={(t) => set('vehicleNumber', t)}
          editable={!existing && !initialPlate}
          error={detailErr('vehicleNumber')}
          status={checking ? 'Checking NESAM records…'
            : mine ? 'Already in your fleet.'
            : taken ? 'This vehicle is already on NESAM.'
            : rcLoading ? 'Getting RC details…'
            : rcFilled ? 'Filled from the RC. Please check the details.'
            : checkable && current?.status === 'new' ? 'New to NESAM. You can register it.'
            : 'Type it as on the RC.'}
          statusTone={checking || rcLoading ? 'busy' : mine || taken ? 'info' : checkable && current?.status === 'new' ? 'ok' : 'idle'}
        />
        </Section>

        {mine ? (
          <KitNotice tone="green" title="Already in your fleet" text="This registration is already one of your vehicles."
            action={<Btn kind="secondary" small title="Open vehicle" onPress={() => { onClose(); navigation.navigate('Vehicle', { id: mine.id }); }} />} />
        ) : null}

        {taken ? (
          <ExistingVehiclePanel found={taken} reg={form.vehicleNumber}
            onOpenMine={taken.mine && taken.vehicleId ? () => { onClose(); navigation.navigate('Vehicle', { id: taken.vehicleId! }); } : undefined}
            onDifferent={() => set('vehicleNumber', '')} />
        ) : null}

        {blocked ? null : (
          <>
            <Section>
            <Pair wide={wide}>
              <PickerField style={gap} boxed label="Make" required value={makeChoice} placeholder="Type or choose make" error={detailErr('make') && !typedMake ? detailErr('make') : ''}
                options={MAKES.map((mk) => ({ value: mk, label: mk }))} onChange={pickMake} />
              <PickerField style={gap} boxed label="Model" required value={modelChoice} placeholder="Type or choose model" disabled={!makeChoice} disabledText="Choose make first"
                error={detailErr('model') && !typedModel ? detailErr('model') : ''}
                options={[...modelsOf(catalogMake).map((x) => ({ value: x.name, label: x.name })), ...(catalogMake ? [{ value: OTHER_MODEL, label: OTHER_MODEL }] : [])]} onChange={pickModel} />
            </Pair>
            {other ? (
              <Pair wide={wide}>
                {typedMake ? <TextField boxed centeredLabel label="Make name" required value={form.make} onChangeText={(t) => set('make', t)} error={detailErr('make')} placeholder="e.g. Force" autoCapitalize="words" /> : <View />}
                <TextField boxed centeredLabel label="Model name" required value={form.model} onChangeText={(t) => set('model', t)} error={detailErr('model')} placeholder="e.g. Traveller" autoCapitalize="words" />
              </Pair>
            ) : null}
            {other ? (
              <PickerField style={gap} boxed label="Category" required value={form.category} placeholder="Choose category" searchable={false} options={categoryOptions}
                onChange={pickCategory} error={detailErr('category')} />
            ) : (
              // Filled from the make and model: the same box as the others, locked.
              <PickerField style={gap} boxed label="Category" locked disabled searchable={false} value={form.category} placeholder="Set from make & model"
                options={form.category ? [{ value: form.category, label: form.category }] : []} onChange={pickCategory} />
            )}
            {/* Year and capacity are short: side by side on every screen. */}
            <Pair wide>
              <TextField
                style={gap}
                boxed
                centeredLabel
                label="Year"
                required
                value={form.year}
                onChangeText={(t) => set('year', t.replace(/\D/g, '').slice(0, 4))}
                keyboardType="number-pad"
                error={detailErr('year')}
                placeholder="e.g. 2022"
                editable={!lockedYear}
                hint={lockedYear ? 'Locked' : undefined}
              />
              {/* "without driver" is in the label, so both boxes of this row end at the same height. */}
              <PickerField style={gap} boxed label="Seats (without driver)" required value={form.seatingCapacity ? String(form.seatingCapacity) : ''}
                placeholder="As per RC" disabled={!!fixedSeats || (!catalogModel && !typedModel)} locked={!!fixedSeats} disabledText="Pick model" suffix={form.seatingCapacity === 1 ? ' seat' : ' seats'} searchable={false}
                options={seatOptions} onChange={pickSeats} error={detailErr('seatingCapacity')} />
            </Pair>
            <View style={{ marginBottom: 11 }}>
              <Text style={styles.fieldLabel}>Fuel type</Text>
              <FuelTypeBoxes options={fuelTypes} value={form.fuelType} locked={!!lockedFuel} onChange={(f) => set('fuelType', f as VehicleInput['fuelType'])} />
              {lockedFuel ? <Text style={styles.fuelLock}>Locked. Only the NESAM office can change the fuel.</Text> : null}
            </View>
            </Section>
            <Section list>
            {isBike ? null : (
              <DocRow plain flat review={reviews.photo} icon="camera-outline" title="Vehicle photo" vehicleId={id} kind="photo" required value={form.photoUrl ?? ''}
                onChange={(u) => set('photoUrl', u)} onBusyChange={onBusy} error={err('photoUrl')} />
            )}
            <DocRow plain flat pdf capture="scan" onFile={readInto('insurance')} note={notes.insurance} review={reviews.insurance} icon="shield-checkmark-outline" title="Insurance" vehicleId={id} kind="insurance" required value={form.insuranceDocUrl}
              onChange={(u) => set('insuranceDocUrl', u)} onBusyChange={onBusy} error={err('insuranceDocUrl')}>
              <CalendarField inline label="Valid till" value={form.insuranceExpiry} onChange={(d) => set('insuranceExpiry', d)} minimumDate={new Date()} error={err('insuranceExpiry')} />
            </DocRow>
            {isBike ? (
              <>
                <Text style={styles.photoNote}>Photos: the number plate must be clearly visible.</Text>
                <DocRow plain flat review={reviews.photo} icon="camera-outline" title="Front photo" vehicleId={id} kind="photo" required value={form.photoUrl ?? ''}
                  onChange={(u) => set('photoUrl', u)} onBusyChange={onBusy} error={err('photoUrl')} />
                <DocRow plain flat review={reviews.back} icon="camera-outline" title="Back photo" vehicleId={id} kind="back-photo" required value={form.backPhotoUrl ?? ''}
                  onChange={(u) => set('backPhotoUrl', u)} onBusyChange={onBusy} error={err('backPhotoUrl')} />
              </>
            ) : (
              <>
                <DocRow plain flat pdf capture="scan" onFile={readInto('permit')} note={notes.permit} review={reviews.permit} icon="ribbon-outline" title="Permit" vehicleId={id} kind="permit" required value={form.statePermitDocUrl}
                  onChange={(u) => set('statePermitDocUrl', u)} onBusyChange={onBusy} error={err('statePermitDocUrl')}>
                  <CalendarField inline label="Valid till" value={form.permitExpiry} onChange={(d) => set('permitExpiry', d)} minimumDate={new Date()} error={err('permitExpiry')} />
                </DocRow>
                <DocRow plain flat pdf capture="scan" onFile={readInto('fitness')} note={notes.fitness} review={reviews.fitness} icon="construct-outline" title="Fitness certificate (FC)" vehicleId={id} kind="fitness" required value={form.fitnessDocUrl}
                  onChange={(u) => set('fitnessDocUrl', u)} onBusyChange={onBusy} error={err('fitnessDocUrl')}>
                  <CalendarField inline label="Valid till" value={form.fitnessExpiry} onChange={(d) => set('fitnessExpiry', d)} minimumDate={new Date()} error={err('fitnessExpiry')} />
                </DocRow>
              </>
            )}
            {roofOffered ? (
              <View style={styles.roof}>
                <Check checked={roofOn} disabled={roofRequired} onChange={(v) => set('roofCarrier', v)} label={roofRequired ? 'Roof carrier (mandatory for CNG)' : 'Roof carrier available'} />
                {roofOn ? (
                  <DocRow plain flat review={reviews.roof} icon="cube-outline" title="Roof carrier photo" vehicleId={id} kind="roof-carrier" required={roofRequired} value={form.roofCarrierPhotoUrl ?? ''}
                    onChange={(u) => set('roofCarrierPhotoUrl', u)} onBusyChange={onBusy} error={err('roofCarrierPhotoUrl')} />
                ) : null}
              </View>
            ) : null}
            </Section>
            <Notice message={error} />
            <Button title={busy ? 'Saving…' : uploads > 0 ? 'Saving scans…' : reading > 0 ? 'Reading scan…' : existing ? 'Save & resubmit' : 'Add vehicle'} loading={busy} disabled={uploads > 0 || reading > 0} onPress={() => void save()} />
          </>
        )}
      </View>
    </Sheet>
    </ScanLock.Provider>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  fieldLabel: { fontFamily, fontSize: 12, fontWeight: '600', color: colors.ink, marginBottom: 7, textAlign: 'center' },
  fuelLock: { fontFamily, fontSize: 11, lineHeight: 16, color: colors.muted, textAlign: 'center', marginTop: 6 },
  roof: { marginBottom: 6, gap: 8 },
  // The three parts of the form.
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: colors.white, marginBottom: 12, overflow: 'hidden' },
  cardBody: { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 1 },
  // Pulled up by one point, so the first row's divider does not double the card's top border.
  cardList: { paddingTop: 0, paddingBottom: 0, marginTop: -1 },
  photoNote: { fontFamily, fontSize: 11.5, lineHeight: 17, color: colors.muted, textAlign: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.divider },
  tight: { marginBottom: 7 },
});
