// Make → model → category and seats, then year and fuel, for a vehicle on the sign-up: the same boxes, list and rules as
// the driver app's "Register new vehicle" (config/vehicleCatalog.ts fills the category and the seats).
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { TextField } from '../../components/ui';
import { PickerField } from '../../components/fleet/PickerField';
import { FuelTypeBoxes } from '../../components/fleet/FuelTypeBoxes';
import { FUEL_TYPES } from '../../config/constants';
import {
  ALL_CATEGORIES, GENERIC_SEATS, MAKES, OTHER_MAKE, OTHER_MODEL, categoryFor, defaultSeats, lockedSeats, matchMake, matchModel,
  modelsOf, seatChoices, usualFuel, type CatalogModel,
} from '../../config/vehicleCatalog';
import { isVehicleYear, vehicleYearMessage } from '../../utils/vehicleYear';
import type { FleetVehicleDoc } from '../../types/vendor';
import { colors } from '../../theme';

export type VehicleKind = 'Car' | 'Auto' | 'Bike';

const fits = (kind: VehicleKind) => (m: CatalogModel) =>
  (kind === 'Car' ? m.category !== 'Bike' && m.category !== 'Auto' : m.category === kind);

/** What is still missing from the details, in words; '' when they are complete. */
export function missingDetail(v: FleetVehicleDoc): string {
  if (!v.make.trim() || !v.model.trim()) return 'Choose the make and model.';
  if (!v.category) return 'Choose the category.';
  if (!isVehicleYear(v.year)) return vehicleYearMessage();
  if (!v.passengerSeats) return 'Choose the passenger seats.';
  if (!v.fuelType) return 'Choose the fuel type.';
  return '';
}

export function VehicleDetails({ draft, kind, onChange }: { draft: FleetVehicleDoc; kind: VehicleKind; onChange: (patch: Partial<FleetVehicleDoc>) => void }) {
  // What the pickers show: a catalogue entry, or "Other" with the name typed by hand.
  const [makeChoice, setMakeChoice] = useState(() => matchMake(draft.make) || (draft.make ? OTHER_MAKE : ''));
  const [modelChoice, setModelChoice] = useState(() => matchModel(matchMake(draft.make), draft.model)?.name ?? (draft.model ? OTHER_MODEL : ''));
  const catalogMake = makeChoice && makeChoice !== OTHER_MAKE ? makeChoice : '';
  const catalogModel = catalogMake && modelChoice !== OTHER_MODEL ? matchModel(catalogMake, modelChoice) : undefined;
  const typedMake = makeChoice === OTHER_MAKE;
  const typedModel = typedMake || (!!catalogMake && modelChoice === OTHER_MODEL);
  // An auto or a bike is its own category; a car's comes from its model.
  const category = kind === 'Car' ? draft.category : kind;
  const fixedSeats = lockedSeats(category, catalogModel);
  const seats = fixedSeats || draft.passengerSeats;

  const makes = MAKES.filter((mk) => mk === OTHER_MAKE || modelsOf(mk).some(fits(kind)));
  const models = [...modelsOf(catalogMake).filter(fits(kind)).map((x) => x.name), ...(catalogMake ? [OTHER_MODEL] : [])];

  const pickMake = (value: string) => {
    setMakeChoice(value);
    setModelChoice(value === OTHER_MAKE ? OTHER_MODEL : '');
    onChange({ make: value === OTHER_MAKE ? '' : value, model: '', category: kind === 'Car' ? '' : kind, passengerSeats: kind === 'Bike' ? 1 : 0 });
  };
  const pickModel = (value: string) => {
    setModelChoice(value);
    const m = value === OTHER_MODEL ? undefined : matchModel(catalogMake, value);
    if (!m) return onChange({ model: '', category: kind === 'Car' ? '' : kind, passengerSeats: kind === 'Bike' ? 1 : 0 });
    const count = defaultSeats(m);
    const fuel = usualFuel(catalogMake, m.name);
    return onChange({ model: m.name, passengerSeats: count, category: categoryFor(m, count), fuelType: kind === 'Bike' && fuel === 'Diesel' ? 'Petrol' : fuel });
  };
  const pickSeats = (value: string) => {
    const n = Number(value);
    onChange({ passengerSeats: n, ...(catalogModel ? { category: categoryFor(catalogModel, n) } : null) });
  };

  const categories = ALL_CATEGORIES.filter((c) => c !== 'Auto' && c !== 'Bike').map((c) => ({ value: c, label: c }));

  return (
    <View>
      <PickerField boxed label="Make" required value={makeChoice} placeholder="Type or choose make" options={makes.map((mk) => ({ value: mk, label: mk }))} onChange={pickMake} />
      <PickerField boxed label="Model" required value={modelChoice} placeholder="Type or choose model" disabled={!makeChoice} disabledText="Choose make first"
        options={models.map((name) => ({ value: name, label: name }))} onChange={pickModel} />
      {typedMake ? <TextField boxed centeredLabel label="Make name" required value={draft.make} onChangeText={(t) => onChange({ make: t })} autoCapitalize="words" /> : null}
      {typedModel ? <TextField boxed centeredLabel label="Model name" required value={draft.model} onChangeText={(t) => onChange({ model: t })} autoCapitalize="words" /> : null}
      {kind === 'Car' && typedModel ? (
        <PickerField boxed label="Category" required value={draft.category} placeholder="Choose category" searchable={false} options={categories} onChange={(c) => onChange({ category: c })} />
      ) : (
        <PickerField boxed label="Category" locked disabled searchable={false} value={category} placeholder="Set from make & model"
          options={category ? [{ value: category, label: category }] : []} onChange={() => undefined} />
      )}
      <View style={styles.pair}>
        <View style={styles.half}>
          <TextField boxed centeredLabel label="Year" required value={draft.year} onChangeText={(t) => onChange({ year: t.replace(/\D/g, '').slice(0, 4) })} keyboardType="number-pad" placeholder="e.g. 2022" />
        </View>
        <View style={styles.half}>
          <PickerField boxed label="Seats (without driver)" required searchable={false} value={seats ? String(seats) : ''} placeholder="As per RC"
            disabled={!!fixedSeats || (!catalogModel && !typedModel)} locked={!!fixedSeats} disabledText="Pick model"
            options={(fixedSeats ? [fixedSeats] : catalogModel ? seatChoices(catalogModel) : GENERIC_SEATS).map((n) => ({ value: String(n), label: String(n) }))} onChange={pickSeats} />
        </View>
      </View>
      <Text style={styles.fuelLabel}>Fuel type</Text>
      <View style={styles.fuel}>
        <FuelTypeBoxes options={kind === 'Bike' ? FUEL_TYPES.filter((f) => f !== 'Diesel') : FUEL_TYPES} value={draft.fuelType} onChange={(fuelType) => onChange({ fuelType })} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  half: { flex: 1, minWidth: 0 },
  fuelLabel: { fontSize: 12, fontWeight: '600', color: colors.ink, textAlign: 'center', marginBottom: 6 },
  fuel: { marginBottom: 11 },
});
