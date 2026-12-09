// Assign driver (reference sAssignment): Driver → Vehicle → Review & confirm; the agreed payout is shown with the duty
// terms on the last step. The server (vendorAssignDriver) re-checks driver approval, vehicle documents and schedule clashes before assigning.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { Page } from '../../components/shell/Page';
import { Avatar, Btn, CarImage, Check, Choice, Empty, Feedback, Notice, SearchBox, Small, Steps } from '../../components/kit/core';
import { PlainSheet } from './PlainSheet';
import { dayTime, plate, rupees } from '../../components/kit/format';
import { flash } from '../../components/kit/flash';
import { fuelRuleBlocks } from '../../utils/fuelRule';
import { defaultVehicleForDriver, dispatchBlocker, dispatchDriver, dispatchNote, isEligibleVehicle, resolveAssignedVehicle, VendorActionError } from '../../services/vendorService';
import { assignDeadline, missedPenaltyOf, noShowOf, opsFor, serviceKindOf } from '../../services/partnerOps';
import { describeDataError } from '../../utils/retry';
import { goBack, goSection } from '../../navigation/navigationRef';
import type { RootStackParamList } from '../../navigation/types';
import { canChange, payoutOf } from './logic';
import { driverMatches, vehicleMatches } from '../fleet/logic';
import { colors, fontFamily } from '../../theme';

export function AssignScreen() {
  const navigation = useNavigation();
  const { params } = useRoute<RouteProp<RootStackParamList, 'Assign'>>();
  const d = useVendorData();
  const b = d.bookings.find((x) => x.id === params.id);
  const [step, setStep] = useState(1);
  const [q, setQ] = useState('');
  const [driverId, setDriverId] = useState(b?.driverId ?? '');
  const [vehicleId, setVehicleId] = useState(() => (b ? resolveAssignedVehicle(b, d.vehicles)?.id ?? '' : ''));
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!b || !canChange(b)) {
    return (
      <Page title="Assign driver">
        <Empty icon="person-add-outline" title="Assignment unavailable" text="Open an accepted or upcoming booking that has not started." action={<Btn kind="secondary" icon="arrow-back" title="My Trips" onPress={() => goSection('Bookings')} />} />
      </Page>
    );
  }

  const driver = d.drivers.find((x) => x.id === driverId) ?? null;
  const usable = d.vehicles.filter(isEligibleVehicle);
  const drivers = d.drivers.filter((x) => driverMatches(x, q, 'All'));
  const vehicles = usable.filter((v) => vehicleMatches(v, q, 'All'));
  // The office's fuel rule: a CNG car cannot be chosen for a Diesel / Petrol duty (the server refuses it too).
  const wrongFuel = (v: (typeof usable)[number]) => fuelRuleBlocks(d.ops.fuelRule, b.fuel, v);
  const vehicle = usable.find((v) => v.id === vehicleId && !wrongFuel(v)) ?? null;
  const fuelPicked = usable.some((v) => v.id === vehicleId && wrongFuel(v));
  const ops = opsFor(d.ops, serviceKindOf(b.tripType));
  const deadline = assignDeadline(b.acceptedAt, b.pickupAt, ops, b.assignBy);
  const replacing = !!b.driverId;
  const matches = (category: string) => !b.vehicleCategory || !category || category.toLowerCase() === b.vehicleCategory.toLowerCase();
  const missed = missedPenaltyOf(ops, b.missedPenalty);
  const noShow = noShowOf(ops, b.noShow);

  const go = (n: number) => { setQ(''); setStep(n); };

  const next = () => {
    setError('');
    if (step === 1) {
      if (!driver) { setError('Choose a driver.'); return; }
      if (!vehicleId) { const v = defaultVehicleForDriver(driver, usable); if (v) setVehicleId(v.id); }
      go(2);
    } else if (step === 2) {
      if (!vehicle) { setError('Choose an active, approved vehicle for this duty.'); return; }
      go(3);
    }
  };

  const confirm = async () => {
    if (!driver || !vehicle) return;
    if (!agree) { setError('Confirm you checked the driver, vehicle, payout and duty terms.'); return; }
    if (driver.id === b.driverId && vehicle.id === b.vehicleId) { setError('That driver and vehicle are already assigned to this duty.'); return; }
    setBusy(true); setError('');
    try {
      await dispatchDriver(b, driver, vehicle, d.bookings);
      flash(`${driver.name} and ${plate(vehicle.vehicleNumber)} confirmed for ${b.bookingId}. The driver has been notified.`);
      navigation.goBack();
    } catch (e) {
      setError(e instanceof VendorActionError ? e.message : describeDataError(e));
    } finally { setBusy(false); }
  };

  const main = (
    <View>
      <Steps steps={['Driver', 'Vehicle', 'Confirm']} current={step} lead={
        <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={({ pressed }) => [styles.backBtn, pressed && { backgroundColor: '#FFF1F3', borderColor: '#FAD0D7' }]}>
          <Ionicons name="arrow-back" size={16} color={colors.primary} />
        </Pressable>
      } />
      {step === 1 ? (
        <>
          {d.drivers.length === 0 ? (
            <Notice tone="blue" title="No drivers in your fleet yet" text="Add or link a driver first." action={<Btn kind="secondary" small icon="person-add-outline" title="Add driver" onPress={() => navigation.navigate('FleetAdd', { kind: 'driver' })} />} />
          ) : <>
            {d.drivers.length > 0 ? <SearchBox value={q} onChange={setQ} placeholder="Search driver by name or mobile" style={{ marginBottom: 10 }} /> : null}
            {drivers.length === 0 ? <Small style={styles.none}>No driver matches “{q.trim()}”.</Small> : null}
          </>}
          {d.drivers.length === 0 ? null : drivers.map((x) => {
            const blocker = dispatchBlocker(x, d.bookings, b.id);
            const about = [x.presenceStatus, x.rating ? `★ ${x.rating.toFixed(1)}` : ''].filter(Boolean).join(' · ');
            const paired = x.assignedVehicleNumber ? `Paired ${plate(x.assignedVehicleNumber)}` : '';
            return (
              <Choice key={x.id} title={x.name} selected={driverId === x.id} disabled={!!blocker} reason={blocker || dispatchNote(x, d.bookings, b.id)}
                sub={blocker ? undefined : [about, paired].filter(Boolean).join('\n')}
                left={<Avatar name={x.name} size={38} />} onPress={() => { setDriverId(x.id); setError(''); }} />
            );
          })}
        </>
      ) : step === 2 ? (
        <>
          <View style={styles.vehHead}>
            <Text style={[styles.title, { flex: 1 }]}>Choose the vehicle</Text>
            <View style={styles.booked} accessibilityLabel={`Booked category ${b.vehicleCategory || 'any'}`}>
              <Ionicons name="car-sport-outline" size={13} color={colors.primary} />
              <Text style={styles.bookedText}>{b.vehicleCategory || 'Any category'}</Text>
            </View>
          </View>
          <Small style={styles.hint}>Only approved, in-service vehicles are listed.</Small>
          {driver ? (
            <View style={styles.chosen}>
              <Avatar name={driver.name} size={28} tone="blue" />
              <Text style={styles.chosenName} numberOfLines={1}>{driver.name}</Text>
              <Btn kind="text" title="Change" onPress={() => go(1)} />
            </View>
          ) : null}
          {usable.length > 0 ? <SearchBox value={q} onChange={setQ} placeholder="Search vehicle by number or model" style={{ marginBottom: 10 }} /> : null}
          {usable.length > 0 && vehicles.length === 0 ? <Small style={styles.none}>No vehicle matches “{q.trim()}”.</Small> : null}
          {usable.length === 0 ? (
            <Notice tone="amber" title="No approved vehicles in service" text="Vehicles become assignable once NESAM approves their documents. If an approved vehicle is missing here, contact NESAM." action={<Btn kind="secondary" small icon="car-outline" title="Open Fleet" onPress={() => goSection('Fleet')} />} />
          ) : vehicles.map((v) => (
            <Choice key={v.id} title={plate(v.vehicleNumber)} selected={vehicleId === v.id && !wrongFuel(v)} disabled={wrongFuel(v)} onPress={() => { setVehicleId(v.id); setError(''); }}
              sub={[[[v.make, v.model].filter(Boolean).join(' '), v.category].filter(Boolean).join(' · '), v.assignedDriverName ? `Paired with ${v.assignedDriverName}` : ''].filter(Boolean).join('\n')}
              reason={wrongFuel(v) ? 'CNG car: not for a Diesel / Petrol duty' : matches(v.category) ? undefined : `Booked category is ${b.vehicleCategory}`}
              left={<CarImage category={v.category} model={v.model} width={58} height={36} />} />
          ))}
          {vehicleId && !vehicle && !fuelPicked ? <Notice tone="amber" title="The previously selected vehicle is no longer active or approved" text="Select another vehicle." /> : null}
        </>
      ) : (
        <>
          <Text style={[styles.title, { marginBottom: 10 }]}>Review & confirm</Text>
          <View style={[styles.sheet, styles.pair]}>
            <PairRow icon={<Avatar name={driver?.name ?? '?'} size={34} tone="blue" />} label="Driver" title={driver?.name ?? 'Not selected'} sub={driver ? driver.phone : ''} />
            <View style={styles.line} />
            <PairRow icon={<CarImage category={vehicle?.category ?? ''} model={vehicle?.model} width={44} height={30} />} label="Vehicle" title={vehicle ? plate(vehicle.vehicleNumber) : 'Not selected'} sub={vehicle ? [vehicle.model, vehicle.category].filter(Boolean).join(' · ') : ''} />
          </View>
          <PlainSheet title="Duty terms & penalty details" style={styles.terms}>
            <View style={styles.payout}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.payoutLabel}>Agreed vendor payout</Text>
                <Text style={styles.payoutAmount}>{rupees(payoutOf(b))}</Text>
              </View>
              {b.includedKm ? (
                <View style={styles.km}>
                  <Text style={styles.payoutLabel}>Included</Text>
                  <Text style={styles.kmValue}>{b.includedKm} km</Text>
                </View>
              ) : null}
            </View>
            <Term title="Assignment deadline missed" when={deadline ? `Not assigned by ${dayTime(deadline)}` : 'Driver and vehicle not assigned in time'}
              amount={missed.amount} note={missed.automatic ? 'Automatic' : 'After office review'} />
            <Term title="Driver no-show" when={noShow.amount > 0 && noShow.waitMinutes > 0 ? `“Reached pickup” not marked ${noShow.waitMinutes} min after pickup` : 'No automatic penalty'}
              amount={noShow.waitMinutes > 0 ? noShow.amount : 0} />
            <Term title="Cancellation" when={`Within ${d.ops.cancellation.lastMinuteHours} h of pickup`} amount={d.ops.cancellation.lastMinuteCharge} />
            <View style={styles.foot}>
              <Note icon="receipt-outline" text="The driver collects toll, parking, state tax and hill charges from the customer and gives a receipt for each." />
              <Note icon="shield-checkmark-outline" text="Only the confirmed driver and vehicle can operate this duty." />
            </View>
          </PlainSheet>
          {replacing ? <Notice tone="amber" title="Replacing the current assignment" text={`${b.driverName || 'The current driver'} stays assigned until you confirm. The new driver is notified on confirmation.`} style={{ marginTop: 14 }} /> : null}
          <View style={styles.confirmCard}>
            <Check checked={agree} onChange={setAgree} label="I have checked the driver, vehicle, payout and duty terms, and accept this assignment." />
            {replacing ? null : <View style={styles.shareRow}><Ionicons name="information-circle-outline" size={15} color={colors.muted} /><Text style={styles.shareText}>Driver and vehicle details are shared with the customer after final confirmation.</Text></View>}
          </View>
        </>
      )}
      <Feedback tone="error" message={error} />
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 7 }}>
        {step > 1 ? <Btn kind="secondary" icon="arrow-back" title="Back" onPress={() => { setError(''); go(step - 1); }} /> : null}
        {step < 3
          ? <Btn title={step === 1 ? 'Continue to vehicle' : 'Review assignment'} iconRight="arrow-forward" onPress={next} style={{ flex: 1 }} />
          : <Btn title="Confirm assignment" icon="shield-checkmark" busy={busy} onPress={() => void confirm()} style={{ flex: 1 }} />}
      </View>
    </View>
  );

  return (
    <Page controls={false} title={replacing ? 'Change driver or vehicle' : 'Assign driver'} subtitle={b.bookingId}>
      {main}
    </Page>
  );
}

function PairRow({ icon, label, title, sub }: { icon: React.ReactNode; label: string; title: string; sub: string }) {
  return (
    <View style={styles.pairRow}>
      <View style={styles.pairIcon}>{icon}</View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.pairTitle} numberOfLines={1}>{title}</Text>
        {sub ? <Text style={styles.termWhen} numberOfLines={1}>{sub}</Text> : null}
      </View>
      <Text style={styles.pairLabel}>{label}</Text>
    </View>
  );
}

/** A small icon line of fine print. */
function Note({ icon, text }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }) {
  return (
    <View style={styles.noteRow}>
      <Ionicons name={icon} size={14} color={colors.muted} style={{ marginTop: 1 }} />
      <Text style={styles.noteText}>{text}</Text>
    </View>
  );
}

/** One charge: what it is for and when it applies, with the amount in its own column. */
function Term({ title, when, amount, note }: { title: string; when: string; amount: number; note?: string }) {
  const charged = amount > 0;
  return (
    <View style={styles.term}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.termTitle}>{title}</Text>
        <Text style={styles.termWhen}>{when}</Text>
      </View>
      <View style={styles.cost}>
        <Text style={charged ? styles.amount : styles.free}>{charged ? rupees(amount) : 'No charge'}</Text>
        {charged && note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backBtn: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.white },
  sheet: { backgroundColor: colors.white, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: 14, padding: 14 },
  title: { fontFamily, fontSize: 17, fontWeight: '700', letterSpacing: -0.4, color: colors.ink },
  vehHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  booked: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: '#FDF1F2', borderWidth: 1, borderColor: '#F6D5D8' },
  bookedText: { fontFamily, fontSize: 11.5, lineHeight: 16, fontWeight: '700', color: colors.primary },
  hint: { marginTop: 3, marginBottom: 12 },
  none: { textAlign: 'center', paddingVertical: 14 },
  chosen: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.white, marginBottom: 9 },
  chosenName: { fontFamily, fontSize: 12.5, fontWeight: '600', color: colors.ink, flex: 1 },
  pair: { paddingVertical: 4 },
  pairRow: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 9 },
  pairIcon: { width: 44, alignItems: 'center' },
  pairTitle: { fontFamily, fontSize: 13.5, lineHeight: 19, fontWeight: '600', color: colors.ink },
  pairLabel: { fontFamily, fontSize: 11, color: '#6F7785' },
  line: { height: 1, backgroundColor: '#EEF1F5' },
  terms: { marginTop: 10, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: 14, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12 },
  payout: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10, marginBottom: 4, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12, backgroundColor: '#FDF1F2', borderWidth: 1, borderColor: '#F6D5D8' },
  payoutLabel: { fontFamily, fontSize: 11, lineHeight: 16, color: '#6F7785' },
  payoutAmount: { fontFamily, marginTop: 1, fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.5, color: '#B4232F' },
  km: { alignItems: 'flex-end', paddingLeft: 14, borderLeftWidth: 1, borderLeftColor: '#F0C9CD' },
  kmValue: { fontFamily, marginTop: 1, fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.ink },
  term: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#EEF1F5' },
  termTitle: { fontFamily, fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: colors.ink },
  termWhen: { fontFamily, marginTop: 1, fontSize: 11, lineHeight: 16, color: '#6F7785' },
  cost: { alignItems: 'flex-end', flexShrink: 0 },
  amount: { fontFamily, fontSize: 13.5, lineHeight: 18, fontWeight: '700', color: '#B4232F' },
  free: { fontFamily, fontSize: 11.5, lineHeight: 18, color: '#6F7785' },
  note: { fontFamily, marginTop: 1, fontSize: 10, color: '#7A8494' },
  foot: { gap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EEF1F5' },
  noteRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 7 },
  noteText: { fontFamily, flex: 1, minWidth: 0, fontSize: 11, lineHeight: 16.5, color: '#6F7785' },
  confirmCard: { marginTop: 12, marginBottom: 6, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.white, gap: 10 },
  shareRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EEF1F5' },
  shareText: { fontFamily, flex: 1, minWidth: 0, fontSize: 11, lineHeight: 16.5, color: '#6F7785' },
});
