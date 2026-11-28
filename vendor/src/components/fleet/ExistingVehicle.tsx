// A registration number that is already on NESAM. A car keeps one permanent Car ID, so instead of registering it again the
// partner sees everything on record (the car, who registered it, its documents) and swaps it into their fleet (VehicleSwap):
// either an OTP to the driver who ran it most recently, or a call to the NESAM office.
// Used inline in the Add vehicle form as soon as the number is typed, and on the Add vehicle page when a save finds it taken.
import React from 'react';
import { View } from 'react-native';
import { Badge, Btn, CarImage, Notice, Small } from '../kit/core';
import { plate as spaced } from '../kit/format';
import type { VehicleLookup } from '../../services/partnerLinks';
import { FactGrid, PlateTag, RecordCard, TransferLane } from './FlowKit';
import { VehicleSwap } from './VehicleSwap';

const dateText = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};

/**
 * The facts on record about a vehicle that is already on NESAM (no driver details: the partner has to know the driver).
 * The car's name and category are in the card's heading; the third value marks a fact that takes the whole row.
 */
export function vehicleFacts(f: VehicleLookup): [string, string, boolean?][] {
  const contact = [f.registeredByContact, f.registeredByPhoneMask].filter(Boolean).join(' · ');
  return [
    f.year ? ['Year', f.year] : null,
    f.fuelType ? ['Fuel', f.fuelType] : null,
    f.color ? ['Colour', f.color] : null,
    f.seats ? ['Seats (without driver)', String(f.seats)] : null,
    ['Registered by', f.mine ? 'Your fleet' : f.registeredBy || f.owner || 'Another owner', true],
    contact ? ['Contact', contact, true] : null,
    f.registeredOn ? ['Registered on NESAM', dateText(f.registeredOn)] : null,
    f.insuranceExpiry ? ['Insurance valid till', dateText(f.insuranceExpiry)] : null,
    f.permitExpiry ? ['Permit valid till', dateText(f.permitExpiry)] : null,
    f.fitnessExpiry ? ['Fitness valid till', dateText(f.fitnessExpiry)] : null,
  ].filter(Boolean) as [string, string, boolean?][];
}

export function ExistingVehiclePanel({
  found: f,
  reg,
  onOpenMine,
  onDifferent,
  onSent,
}: {
  found: VehicleLookup;
  reg: string;
  /** Open the vehicle when it is already in this partner's own fleet. */
  onOpenMine?: () => void;
  /** Start over with another registration number. */
  onDifferent?: () => void;
  /** A code was sent (the request id), so the caller can avoid listing it twice. */
  onSent?: (linkId: string) => void;
}) {
  const car = [f.make, f.modelName].filter(Boolean).join(' ') || f.model || '';
  const holder = f.owner || f.registeredBy || 'Another owner';
  // The lane already names who holds the car, so "Registered by" is listed only when it says something else.
  const facts = vehicleFacts(f).filter(([label, value]) => f.mine || label !== 'Registered by' || value !== holder);
  return (
    <RecordCard eyebrow="ALREADY ON NESAM" badge={<Badge label={f.verified ? 'Verified' : 'Not verified'} tone={f.verified ? 'green' : 'amber'} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
          <PlateTag large value={spaced(f.plate ?? reg)} />
          <Small>{[car, f.category].filter(Boolean).join(' · ') || 'Registered with NESAM'}</Small>
        </View>
        <CarImage category={f.category ?? ''} model={car} width={96} height={60} />
      </View>

      {f.mine ? null : <TransferLane from={holder} to="Your fleet" />}
      <FactGrid facts={facts} />

      {f.mine ? (
        <Notice tone="green" title="Already in your fleet" text="This vehicle is registered under your business." style={{ marginTop: 12 }}
          action={onOpenMine ? <Btn kind="secondary" small title="Open vehicle" onPress={onOpenMine} /> : undefined} />
      ) : (
        <Small style={{ marginTop: 10 }}>One car, one Car ID: it cannot be registered twice. Its documents and trip history stay valid after the swap.</Small>
      )}
      {f.pendingLinkId && !f.mine ? <Notice tone="amber" title="Request already open" text="You already have an open request for this vehicle. Follow it under Fleet › Swap." style={{ marginTop: 12 }} /> : null}

      {!f.mine && !f.pendingLinkId ? <View style={{ marginTop: 14 }}><VehicleSwap found={f} reg={reg} onSent={onSent} /></View> : null}
      {onDifferent ? <Btn kind="text" icon="refresh" title="Use a different registration number" onPress={onDifferent} style={{ alignSelf: 'center', marginTop: 8 }} /> : null}
    </RecordCard>
  );
}
