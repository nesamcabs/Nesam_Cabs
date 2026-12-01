// Full vehicle form, shown as a sheet in two steps (1 Vehicle details, 2 Photos & documents). Used to register a car that is new to NESAM and to resubmit documents;
// a new vehicle goes to NESAM review (docStatus 'Pending' — firestore.rules).
//
// Typing the registration number checks NESAM's records: a car that is already registered shows everything on record, who
// registered it and a Send swap request button instead of the rest of the form. Choosing the make and model fills the category
// and the passenger capacity (config/vehicleCatalog.ts), so neither is typed.
import { isVehicleYear, vehicleYearMessage } from '../../utils/vehicleYear';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../kit/Text';
import { useVendorData } from '../../context/VendorData';
import { Button, Notice, Sheet, TextField } from '../ui';
import { Btn, Check, Notice as KitNotice } from '../kit/core';
import { todayIso } from '../fields';
import { CalendarField } from '../CalendarField';
import { DocRow, PlateInput, type DocReview } from './FlowKit';
import { ExistingVehiclePanel } from './ExistingVehicle';
import { PickerField } from './PickerField';
import { addVehicle, newVehicleId, updateVehicleDocuments, VendorActionError, type VehicleInput } from '../../services/vendorService';
import { findVehicle, type VehicleLookup } from '../../services/partnerLinks';
import type { FleetVehicle } from '../../types/operations';
import { describeDataError } from '../../utils/retry';
import { isPlate, normalizePlate } from '../../utils/fleet';
import { fixMessage } from '../../utils/validation';
import { FUEL_TYPES } from '../../config/constants';
import { ALL_CATEGORIES, GENERIC_SEATS, MAKES, OTHER_MAKE, OTHER_MODEL, categoryFor, defaultSeats, lockedSeats, seatChoices, matchMake, matchModel, modelsOf, registerMake, registerModel, usualFuel } from '../../config/vehicleCatalog';
import { lookupRc, type RcVehicle } from '../../services/vehicleRc';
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

const STEPS = ['Vehicle', 'Documents'] as const;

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
  // On a short screen only the gaps close up, so the first step fits; every box keeps its full size.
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
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // After a rejection the form opens on the documents, where the work is.
  const [step, setStep] = useState(existing?.docStatus === 'Rejected' ? 1 : 0);
  const [checked, setChecked] = useState(false); // "Continue" was pressed on step 1
  const set = <K extends keyof VehicleInput>(k: K, v: VehicleInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const onBusy = (b: boolean) => setUploads((n) => Math.max(0, n + (b ? 1 : -1)));
  const today = todayIso();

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
    const mk = registerMake(r.make);
    const cm = mk ? registerModel(mk, r.model) : undefined;
    // A make or model that is not in the list goes in as "Other", with the register's own words.
    setMakeChoice(mk || (r.make ? OTHER_MAKE : ''));
    setModelChoice(cm ? cm.name : r.model ? OTHER_MODEL : '');
    const seats = r.passengerSeats || (cm ? defaultSeats(cm) : 0);
    const fuel = (FUEL_TYPES as readonly string[]).includes(r.fuelType) ? r.fuelType : cm ? usualFuel(mk, cm.name) : '';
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
  const pickModel = (v: string) => {
    setModelChoice(v);
    if (v === OTHER_MODEL) { setForm((f) => ({ ...f, model: '', category: '', seatingCapacity: 0 })); return; }
    const cm = matchModel(catalogMake, v);
    if (!cm) return;
    const seats = defaultSeats(cm);
    const fuel = usualFuel(catalogMake, cm.name);
    setForm((f) => ({ ...f, model: cm.name, seatingCapacity: seats, category: categoryFor(cm, seats), fuelType: fuel }));
  };
  const pickCategory = (c: string) => setForm((f) => ({ ...f, category: c, fuelType: fuelFor(c, f.fuelType) }));
  const pickSeats = (v: string) => {
    const n = Number(v);
    setForm((f) => ({ ...f, seatingCapacity: n, category: catalogModel ? categoryFor(catalogModel, n) : f.category }));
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
    rcDocUrl: form.rcDocUrl ? '' : 'Upload the RC',
    insuranceExpiry: !form.insuranceExpiry ? 'Required' : form.insuranceExpiry <= today ? 'Insurance has expired' : '',
    insuranceDocUrl: form.insuranceDocUrl ? '' : 'Upload the insurance policy',
    permitExpiry: isBike ? '' : !form.permitExpiry ? 'Required' : form.permitExpiry <= today ? 'Permit has expired' : '',
    statePermitDocUrl: isBike || form.statePermitDocUrl ? '' : 'Upload the permit',
    fitnessExpiry: !isBike && form.fitnessExpiry && form.fitnessExpiry <= today ? 'Fitness certificate has expired' : '',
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
    insurance: reviewOf(form.insuranceDocUrl, existing?.insuranceDocUrl, form.insuranceExpiry, existing?.insuranceExpiry),
    permit: reviewOf(form.statePermitDocUrl, existing?.statePermitDocUrl, form.permitExpiry, existing?.permitExpiry),
    fitness: reviewOf(form.fitnessDocUrl, existing?.fitnessDocUrl, form.fitnessExpiry, existing?.fitnessExpiry),
    roof: reviewOf(form.roofCarrierPhotoUrl, existing?.roofCarrierPhotoUrl),
  };

  // The RC number is the registration number printed on the RC, so it is not asked for again; a vehicle that already has one keeps it.
  const rcNumberFor = () => (existing?.rcNumber || normalizePlate(form.vehicleNumber)).trim().toUpperCase();

  // Step 1 holds these; everything else is on step 2.
  const detailKeys = ['vehicleNumber', 'make', 'model', 'category', 'year', 'seatingCapacity'] as const;
  const detailErrors = Object.fromEntries(detailKeys.map((k) => [k, errors[k]]));
  const detailErr = (k: (typeof detailKeys)[number]) => (checked || submitted ? errors[k] : '');
  const toDocuments = () => {
    setChecked(true);
    setError('');
    // Each wrong detail says so under its own field.
    if (Object.values(detailErrors).some(Boolean)) return undefined;
    setStep(1);
    return undefined;
  };

  const save = async () => {
    setSubmitted(true);
    if (Object.values(detailErrors).some(Boolean)) {
      setStep(0);
      setError('');
      return undefined;
    }
    if (Object.values(errors).some(Boolean)) return setError(fixMessage(errors as Record<string, string>));
    if (uploads > 0) return setError('Please wait for uploads to finish.');
    const names = { photo: isBike ? 'Front photo' : 'Vehicle photo', back: 'Back photo', rc: 'RC', insurance: 'Insurance', permit: 'Permit', fitness: 'Fitness (FC)', roof: 'Roof carrier photo' };
    // Only the rows this vehicle shows can hold it back.
    const shown = (k: keyof typeof names) => (k === 'roof' ? roofOffered && roofOn : k === 'back' ? isBike : k === 'permit' || k === 'fitness' ? !isBike : true);
    const still = (Object.keys(names) as (keyof typeof names)[]).filter((k) => reviews[k]?.state === 'rejected' && shown(k));
    if (still.length) return setError(`Re-upload the rejected documents: ${still.map((k) => names[k]).join(', ')}.`);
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
    <Sheet fullScreen centeredTitle visible onClose={() => !busy && onClose()} dismissible={!busy} title={existing ? `Update ${existing.vehicleNumber}` : 'Register new vehicle'}>
      <View>
        {/* The two steps as two equal pills; the open one is red. */}
        {blocked ? null : (
          <View style={[styles.pills, gap]}>
            {STEPS.map((name, i) => (
              <Pressable key={name} style={[styles.pill, step === i && styles.pillOn]} onPress={() => (i === 0 ? setStep(0) : toDocuments())} accessibilityRole="button"
                accessibilityLabel={`Step ${i + 1}: ${name}`} accessibilityState={{ selected: step === i }}>
                <Text style={[styles.pillText, step === i && styles.pillTextOn]}>{step > i ? '✓' : i + 1}  {name}</Text>
              </Pressable>
            ))}
          </View>
        )}

        {step === 0 || blocked ? (
          <PlateInput
            centeredLabel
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
        ) : null}

        {mine ? (
          <KitNotice tone="green" title="Already in your fleet" text="This registration is already one of your vehicles."
            action={<Btn kind="secondary" small title="Open vehicle" onPress={() => { onClose(); navigation.navigate('Vehicle', { id: mine.id }); }} />} />
        ) : null}

        {taken ? (
          <ExistingVehiclePanel found={taken} reg={form.vehicleNumber}
            onOpenMine={taken.mine && taken.vehicleId ? () => { onClose(); navigation.navigate('Vehicle', { id: taken.vehicleId! }); } : undefined}
            onDifferent={() => set('vehicleNumber', '')} />
        ) : null}

        {blocked ? null : step === 0 ? (
          <>
            <Pair wide={wide}>
              <PickerField style={gap} centeredLabel label="Make" required value={makeChoice} placeholder="Type or choose make" error={detailErr('make') && !typedMake ? detailErr('make') : ''}
                options={MAKES.map((mk) => ({ value: mk, label: mk }))} onChange={pickMake} />
              <PickerField style={gap} centeredLabel label="Model" required value={modelChoice} placeholder="Type or choose model" disabled={!makeChoice} disabledText="Choose make first"
                error={detailErr('model') && !typedModel ? detailErr('model') : ''}
                options={[...modelsOf(catalogMake).map((x) => ({ value: x.name, label: x.name })), ...(catalogMake ? [{ value: OTHER_MODEL, label: OTHER_MODEL }] : [])]} onChange={pickModel} />
            </Pair>
            {other ? (
              <Pair wide={wide}>
                {typedMake ? <TextField centeredLabel label="Make name" required value={form.make} onChangeText={(t) => set('make', t)} error={detailErr('make')} placeholder="e.g. Force" autoCapitalize="words" /> : <View />}
                <TextField centeredLabel label="Model name" required value={form.model} onChangeText={(t) => set('model', t)} error={detailErr('model')} placeholder="e.g. Traveller" autoCapitalize="words" />
              </Pair>
            ) : null}
            {other ? (
              <PickerField style={gap} centeredLabel label="Category" required value={form.category} placeholder="Choose category" searchable={false} options={categoryOptions}
                onChange={pickCategory} error={detailErr('category')} />
            ) : (
              // Filled from the make and model, so it is shown as a line rather than as a box to fill.
              <View style={[styles.auto, gap]} accessibilityLabel={`Category: ${form.category || 'set automatically'}`}>
                <Ionicons name="lock-closed-outline" size={14} color={colors.muted} />
                <Text style={styles.autoLabel}>Category</Text>
                <Text style={[styles.autoValue, !form.category && { color: colors.muted, fontWeight: '500' }]} numberOfLines={1}>{form.category || 'Set from make & model'}</Text>
              </View>
            )}
            {/* Year and capacity are short: side by side on every screen. */}
            <Pair wide>
              <TextField
                style={gap}
                centeredLabel
                label="Year"
                required
                value={form.year}
                onChangeText={(t) => set('year', t.replace(/\D/g, '').slice(0, 4))}
                keyboardType="number-pad"
                error={detailErr('year')}
                placeholder="e.g. 2022"
              />
              {/* "without driver" is in the label, so both boxes of this row end at the same height. */}
              <PickerField style={gap} centeredLabel label="Seats (without driver)" required value={form.seatingCapacity ? String(form.seatingCapacity) : ''}
                placeholder="As per RC" disabled={!!fixedSeats || (!catalogModel && !typedModel)} locked={!!fixedSeats} disabledText="Pick model" suffix={form.seatingCapacity === 1 ? ' seat' : ' seats'} searchable={false}
                options={seatOptions} onChange={pickSeats} error={detailErr('seatingCapacity')} />
            </Pair>
            <View style={[{ marginBottom: 16 }, gap]}>
              <Text style={styles.fieldLabel}>Fuel type</Text>
              <View style={styles.pills2} accessibilityRole="radiogroup">
                {fuelTypes.map((f) => {
                  const on = form.fuelType === f;
                  return (
                    <Pressable key={f} onPress={() => set('fuelType', f)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={[styles.pill, on && styles.pillOn]}>
                      <Text style={[styles.pillText, on && styles.pillTextOn]} numberOfLines={1}>{f}</Text>
                    </Pressable>
                  );
                })}
              </View>            </View>
            <Button title="Continue to documents" onPress={() => void toDocuments()} />
          </>
        ) : (
          <>
            {isBike ? null : (
              <DocRow plain review={reviews.photo} icon="camera-outline" title="Vehicle photo" vehicleId={id} kind="photo" required value={form.photoUrl ?? ''}
                onChange={(u) => set('photoUrl', u)} onBusyChange={onBusy} error={err('photoUrl')} />
            )}
            <DocRow plain review={reviews.rc} icon="document-text-outline" title="Registration certificate (RC)" vehicleId={id} kind="rc" required value={form.rcDocUrl}
              onChange={(u) => set('rcDocUrl', u)} onBusyChange={onBusy} error={err('rcDocUrl')} />
            <DocRow plain review={reviews.insurance} icon="shield-checkmark-outline" title="Insurance" vehicleId={id} kind="insurance" required value={form.insuranceDocUrl}
              onChange={(u) => set('insuranceDocUrl', u)} onBusyChange={onBusy} error={err('insuranceDocUrl')}>
              <CalendarField label="Valid till" value={form.insuranceExpiry} onChange={(d) => set('insuranceExpiry', d)} minimumDate={new Date()} error={err('insuranceExpiry')} />
            </DocRow>
            {isBike ? (
              <>
                <Text style={styles.photoNote}>Photos: the number plate must be clearly visible.</Text>
                <DocRow plain review={reviews.photo} icon="camera-outline" title="Front photo" vehicleId={id} kind="photo" required value={form.photoUrl ?? ''}
                  onChange={(u) => set('photoUrl', u)} onBusyChange={onBusy} error={err('photoUrl')} />
                <DocRow plain review={reviews.back} icon="camera-outline" title="Back photo" vehicleId={id} kind="back-photo" required value={form.backPhotoUrl ?? ''}
                  onChange={(u) => set('backPhotoUrl', u)} onBusyChange={onBusy} error={err('backPhotoUrl')} />
              </>
            ) : (
              <>
                <DocRow plain review={reviews.permit} icon="ribbon-outline" title="Permit" vehicleId={id} kind="permit" required value={form.statePermitDocUrl}
                  onChange={(u) => set('statePermitDocUrl', u)} onBusyChange={onBusy} error={err('statePermitDocUrl')}>
                  <CalendarField label="Valid till" value={form.permitExpiry} onChange={(d) => set('permitExpiry', d)} minimumDate={new Date()} error={err('permitExpiry')} />
                </DocRow>
                <DocRow plain review={reviews.fitness} icon="construct-outline" title="Fitness certificate (FC)" vehicleId={id} kind="fitness" value={form.fitnessDocUrl}
                  onChange={(u) => set('fitnessDocUrl', u)} onBusyChange={onBusy}>
                  <CalendarField label="Valid till" value={form.fitnessExpiry} onChange={(d) => set('fitnessExpiry', d)} minimumDate={new Date()} error={err('fitnessExpiry')} />
                </DocRow>
              </>
            )}
            {roofOffered ? (
              <View style={styles.roof}>
                <Check checked={roofOn} disabled={roofRequired} onChange={(v) => set('roofCarrier', v)} label={roofRequired ? 'Roof carrier (mandatory for CNG)' : 'Roof carrier available'} />
                {roofOn ? (
                  <DocRow plain review={reviews.roof} icon="cube-outline" title="Roof carrier photo" vehicleId={id} kind="roof-carrier" required={roofRequired} value={form.roofCarrierPhotoUrl ?? ''}
                    onChange={(u) => set('roofCarrierPhotoUrl', u)} onBusyChange={onBusy} error={err('roofCarrierPhotoUrl')} />
                ) : null}
              </View>
            ) : null}
            <Notice message={error} />
            <FinishBar
              title={busy ? 'Saving…' : uploads > 0 ? 'Uploading…' : existing ? 'Save & resubmit' : 'Add vehicle'}
              busy={busy}
              waiting={uploads > 0}
              onBack={() => { setError(''); setStep(0); }}
              onSave={() => void save()}
            />
          </>
        )}
      </View>
    </Sheet>
  );
}

/**
 * The last step's two actions in one rounded track: a round Back on the left, and the save pill filling the rest, with its
 * tick in a white circle at the end.
 */
function FinishBar({ title, busy, waiting, onBack, onSave }: { title: string; busy: boolean; waiting: boolean; onBack: () => void; onSave: () => void }) {
  const locked = busy || waiting;
  return (
    <View style={styles.finish}>
      <Pressable onPress={onBack} disabled={busy} accessibilityRole="button" accessibilityLabel="Back" accessibilityState={{ disabled: busy }}
        style={({ pressed }) => [styles.finishBack, pressed && { backgroundColor: colors.primarySoft }, busy && { opacity: 0.5 }]}>
        <Ionicons name="arrow-back" size={19} color={colors.primary} />
      </Pressable>
      <Pressable onPress={onSave} disabled={locked} accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: locked, busy }}
        style={({ pressed }) => [styles.finishSave, pressed && { backgroundColor: colors.primaryDark }, waiting && !busy && { opacity: 0.6 }]}>
        {/* An empty slot as wide as the circle, so the words sit in the true middle. */}
        <View style={styles.finishSlot} />
        <Text style={styles.finishText} numberOfLines={1}>{title}</Text>
        <View style={[styles.finishSlot, styles.finishTick]}>
          {locked ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="checkmark" size={19} color={colors.primary} />}
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  finish: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, padding: 5, borderRadius: 999, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft },
  finishBack: { width: 44, height: 44, borderRadius: 22, borderWidth: 1.5, borderColor: colors.primaryBorder, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  finishSave: { flex: 1, minWidth: 0, height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 5, borderRadius: 999, backgroundColor: colors.primary },
  finishSlot: { width: 34, height: 34 },
  finishTick: { borderRadius: 17, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  finishText: { flexShrink: 1, fontFamily, fontSize: 14, fontWeight: '700', color: colors.white, textAlign: 'center' },
  pair: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  fieldLabel: { fontFamily, fontSize: 12, fontWeight: '600', color: colors.ink, marginBottom: 7, textAlign: 'center' },
  // One pill shape for the steps and the fuel types.
  pills: { flexDirection: 'row', gap: 8, marginBottom: 16 },
  pills2: { flexDirection: 'row', gap: 6 },
  pill: { flex: 1, minWidth: 0, height: 36, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4, borderRadius: 999, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.white },
  pillOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  pillText: { fontFamily, fontSize: 12, fontWeight: '700', color: colors.ink },
  pillTextOn: { color: colors.white },
  auto: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40, paddingHorizontal: 12, borderRadius: 10, backgroundColor: '#F6F7F9', marginBottom: 12 },
  autoLabel: { fontFamily, fontSize: 12, fontWeight: '600', color: colors.muted },
  autoValue: { flex: 1, textAlign: 'right', fontFamily, fontSize: 13, fontWeight: '700', color: colors.ink },
  roof: { marginBottom: 6, gap: 8 },
  photoNote: { fontFamily, fontSize: 11.5, lineHeight: 17, color: colors.muted, textAlign: 'center', marginTop: 2, marginBottom: 8 },
  tight: { marginBottom: 7 },
});
