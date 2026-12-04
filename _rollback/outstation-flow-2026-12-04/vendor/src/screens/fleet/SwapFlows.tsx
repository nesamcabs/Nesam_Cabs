// The two ways to bring something that is already on NESAM into this fleet:
//   • Swap vehicle: type the registration number. One short answer comes back: not on NESAM (add it), already in this fleet,
//     or held elsewhere, where the last driver's code moves it.
//   • Swap driver: type the driver's mobile number, NESAM shows the driver, and a code goes to that driver.
// Entering the correct code moves the vehicle / driver to this vendor.
import React, { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { NesamStrip } from '../../components/kit/NesamStrip';
import { colors, fontFamily } from '../../theme';
import { useNavigation } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { FlowCard, PhoneInput, PlateInput, PlateTag } from '../../components/fleet/FlowKit';
import { Avatar, Btn, Feedback, Notice, Small } from '../../components/kit/core';
import { plate as spaced } from '../../components/kit/format';
import { SUPPORT_PHONE, SUPPORT_PHONE_DISPLAY } from '../../config/constants';
import { findDriver, findVehicle, requestDriverLink, requestVehicleLink, type DriverLookup, type LinkRequestResult, type VehicleLookup } from '../../services/partnerLinks';
import { ActionError } from '../../services/callables';
import { isPlate, normalizePlate } from '../../utils/fleet';
import { describeDataError } from '../../utils/retry';
import { CodePanel } from './sheets';

export function SwapVehicle({ onSent, onClose }: { onSent: (linkId: string) => void; onClose?: () => void }) {
  const navigation = useNavigation();
  const [reg, setReg] = useState('');
  const [found, setFound] = useState<(VehicleLookup & { key: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const find = async () => {
    if (!isPlate(reg)) { setError('Enter a valid registration number (e.g. TN 01 AB 1234).'); return; }
    setBusy(true); setError(''); setFound(null);
    try { setFound({ ...(await findVehicle(reg)), key: normalizePlate(reg) }); }
    catch (e) { setError(e instanceof ActionError ? e.message : describeDataError(e)); } finally { setBusy(false); }
  };
  const f = found && found.key === normalizePlate(reg) ? found : null;

  return (
    <View style={{ gap: 12 }}>
      <FlowCard icon="swap-horizontal" title="Swap vehicle" onClose={onClose}>
        <PlateInput boxed centeredLabel label="Vehicle registration number" value={reg} editable={!busy}
          onChangeText={(t) => { setReg(t); setError(''); }} onSubmitEditing={() => void find()} />
        {!f ? <Feedback tone="error" message={error} /> : null}
        <Btn title="Find vehicle" icon="search" busy={busy} full onPress={() => void find()} />
      </FlowCard>

      {/* One short answer for the number: not on NESAM, already ours, or swap it with the last driver's code. */}
      {f && !f.found ? (
        <SwapAnswer plateText={reg} icon="add" title="Not on NESAM" note="Add it as a new vehicle.">
          <Btn title="Add vehicle" icon="add" full onPress={() => navigation.navigate('FleetAdd', { kind: 'vehicle', plate: f.key })} />
        </SwapAnswer>
      ) : null}
      {f?.found && f.mine ? (
        <SwapAnswer plateText={f.plate ?? reg} car={carOf(f)} icon="checkmark" title="Already in your fleet" tone="green">
          {f.vehicleId ? <Btn kind="secondary" title="Open vehicle" icon="car-outline" full onPress={() => navigation.navigate('Vehicle', { id: f.vehicleId! })} /> : null}
        </SwapAnswer>
      ) : null}
      {/* Keyed by the number, so a code sent for one vehicle never shows under another. */}
      {f?.found && !f.mine ? <SwapByCode key={f.key} found={f} reg={reg} onSent={onSent} /> : null}
    </View>
  );
}

const carOf = (f: VehicleLookup) => [[f.make, f.modelName].filter(Boolean).join(' ') || f.model || '', f.category].filter(Boolean).join(' · ');

type AnswerTone = 'green' | 'red';
const ANSWER: Record<AnswerTone, { fg: string; soft: string; line: string }> = {
  green: { fg: colors.success, soft: colors.successSoft, line: colors.successBorder },
  red: { fg: colors.primary, soft: colors.primarySoft, line: colors.primaryBorder },
};

/**
 * What NESAM says about the number, drawn as a ticket with everything down the middle: a round mark on a tinted head, the
 * answer, the plate and the car, then a torn line and the one thing to do next.
 */
function SwapAnswer({ plateText, car, title, note, icon, tone = 'red', children }: { plateText: string; car?: string; title: string; note?: string; icon: React.ComponentProps<typeof Ionicons>['name']; tone?: AnswerTone; children?: React.ReactNode }) {
  const t = ANSWER[tone];
  return (
    <View style={styles.ticket} accessibilityLiveRegion="polite">
      <NesamStrip />
      <View style={[styles.head, { backgroundColor: t.soft }]}>
        <View style={[styles.ring, { borderColor: t.line }]}>
          <View style={[styles.mark, { backgroundColor: t.fg }]}><Ionicons name={icon} size={20} color={colors.white} /></View>
        </View>
        <Text style={[styles.title, { color: t.fg }]} accessibilityRole="header">{title}</Text>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
      <View style={styles.car}>
        {/* A row, so the plate (which keeps to the left on its own) sits in the middle. */}
        <View style={styles.plateRow}><PlateTag large value={spaced(plateText)} /></View>
        {car ? <Text style={styles.carName}>{car}</Text> : null}
      </View>
      {children ? (
        <>
          <View style={styles.tear} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={[styles.notch, styles.notchLeft]} />
            <View style={styles.dashes}>{Array.from({ length: 22 }, (_, i) => <View key={i} style={styles.dash} />)}</View>
            <View style={[styles.notch, styles.notchRight]} />
          </View>
          <View style={styles.action}>{children}</View>
        </>
      ) : null}
    </View>
  );
}

/** "An owner-driver" and "Not attached" read as part of a sentence, not as a business name. */
const holderTitle = (f: VehicleLookup) => {
  const holder = f.owner || f.registeredBy || '';
  if (/^not attached$/i.test(holder)) return 'Not in any fleet';
  return `With ${holder ? holder.replace(/^An /, 'an ') : 'another owner'}`;
};

/** A vehicle held elsewhere: its last driver gets a code, and entering it moves the vehicle here. */
function SwapByCode({ found: f, reg, onSent }: { found: VehicleLookup; reg: string; onSent: (linkId: string) => void }) {
  const { links } = useVendorData();
  const [result, setResult] = useState<LinkRequestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const link = result ? links.find((l) => l.id === result.linkId) : undefined;
  const last = f.otpReceiver;
  const duties = f.openDuties ?? 0;
  const send = async () => {
    setBusy(true); setError('');
    try { const r = await requestVehicleLink(reg, false); setResult(r); onSent(r.linkId); }
    catch (e) { setError(e instanceof Error ? e.message : 'The request could not be sent.'); } finally { setBusy(false); }
  };
  const callOffice = () => void Linking.openURL(`tel:${SUPPORT_PHONE}`);

  return (
    <SwapAnswer plateText={f.plate ?? reg} car={carOf(f)} icon="swap-horizontal" title={holderTitle(f)}>
      {f.pendingLinkId && !result ? <Notice tone="amber" title="Request already open" text="Finish it under Open requests below." />
        : result ? (link ? <CodePanel link={link} testCode={result.testCode} /> : <Notice tone="blue" title="Request sent" text="Loading its status…" />)
        : (
          <View style={{ gap: 8 }}>
            {duties > 0 ? <Notice tone="amber" title="Duties to resolve" text={`It has ${duties} booked ${duties === 1 ? 'duty' : 'duties'} that must be reassigned before it can move.`} /> : null}
            <Feedback tone="error" message={error} />
            {last && !f.onHold ? (
              <>
                <View style={styles.driver}>
                  <Text style={styles.driverLabel}>LAST DRIVER</Text>
                  <Text style={styles.driverName}>{last.name}</Text>
                  <Text style={styles.driverPhone}>{last.phoneMask}</Text>
                </View>
                <Btn title="Send OTP to last driver" icon="paper-plane-outline" busy={busy} full onPress={() => void send()} />
                <Btn kind="text" title={`Driver not reachable? Call NESAM`} onPress={callOffice} style={{ alignSelf: 'center' }} />
              </>
            ) : (
              <>
                <Small style={{ textAlign: 'center' }}>{f.onHold ? 'This vehicle is on hold. Only the NESAM office can move it.' : 'No last driver to send a code to. The NESAM office will swap it.'}</Small>
                <Btn title={`Call NESAM ${SUPPORT_PHONE_DISPLAY}`} icon="call-outline" full onPress={callOffice} />
              </>
            )}
          </View>
        )}
    </SwapAnswer>
  );
}

export function SwapDriver({ onSent, onClose }: { onSent: (linkId: string) => void; onClose?: () => void }) {
  const navigation = useNavigation();
  const { links } = useVendorData();
  const [mobile, setMobile] = useState('');
  const [found, setFound] = useState<DriverLookup | null>(null);
  const [result, setResult] = useState<LinkRequestResult | null>(null);
  const [busy, setBusy] = useState<'' | 'find' | 'send'>('');
  const [error, setError] = useState('');
  const link = result ? links.find((l) => l.id === result.linkId) : undefined;

  const find = async () => {
    if (!/^[6-9]\d{9}$/.test(mobile)) { setError('Enter the driver’s 10-digit mobile number.'); return; }
    setBusy('find'); setError(''); setFound(null); setResult(null);
    try { setFound(await findDriver(mobile)); }
    catch (e) { setError(e instanceof ActionError ? e.message : describeDataError(e)); } finally { setBusy(''); }
  };
  const send = async () => {
    setBusy('send'); setError('');
    try { const r = await requestDriverLink(mobile, false); setResult(r); onSent(r.linkId); }
    catch (e) { setError(e instanceof Error ? e.message : 'The request could not be sent.'); } finally { setBusy(''); }
  };
  const d = found;
  const blocked = !!d?.found && (d.mine || !d.approved || !!d.pendingLinkId);

  return (
    <View style={{ gap: 12 }}>
      <FlowCard icon="swap-horizontal" title="Swap driver" onClose={onClose}>
        <PhoneInput boxed centeredLabel label="Driver’s mobile number" value={mobile} editable={!busy} meter={false}
          onChangeText={(t) => { setMobile(t); setError(''); setFound(null); setResult(null); }}
          onSubmitEditing={() => void find()} />
        {!d ? <Feedback tone="error" message={error} /> : null}
        <Btn title="Find driver" icon="search" busy={busy === 'find'} full onPress={() => void find()} />
      </FlowCard>

      {d && !d.found ? (
        <Notice tone="blue" icon="person-add-outline" title="No NESAM driver uses this number" text="Nothing to swap. Invite the driver to join your fleet instead."
          action={<Btn kind="secondary" small icon="person-add-outline" title="Invite driver" onPress={() => navigation.navigate('FleetAdd', { kind: 'driver' })} />} />
      ) : null}

      {d?.found ? (
        // One quiet card: who the driver is, one line for the move, then the one thing to do.
        <View style={styles.found}>
          <View style={styles.foundWho}>
            <Avatar name={d.name ?? 'Driver'} size={44} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={styles.foundNameRow}>
                <Text style={styles.foundName} numberOfLines={1}>{d.name}</Text>
                {d.approved ? <Ionicons name="checkmark-circle" size={16} color={colors.success} accessibilityLabel="Verified" /> : null}
              </View>
              {d.phoneMask ? <Text style={styles.foundPhone}>{d.phoneMask}</Text> : null}
            </View>
          </View>
          {d.mine ? null : (
            <View style={styles.move} accessible accessibilityLabel={`Moves from ${d.fleet || (d.kind === 'vendor_driver' ? 'Fleet driver' : 'Owner-driver')} to your fleet`}>
              <Text style={styles.moveFrom} numberOfLines={1}>{d.fleet || (d.kind === 'vendor_driver' ? 'Fleet driver' : 'Owner-driver')}</Text>
              <Ionicons name="arrow-forward" size={14} color={colors.muted} />
              <Text style={styles.moveTo} numberOfLines={1}>Your fleet</Text>
            </View>
          )}
          {d.mine ? <Notice tone="green" title="Already in your fleet" text="This driver already works for your business." style={{ marginTop: 12 }} /> : null}
          {d.pendingLinkId && !d.mine ? <Notice tone="amber" title="Request already open" text="You already have an open request for this driver. It is listed below." style={{ marginTop: 12 }} /> : null}
          {!d.approved && !d.mine ? <Notice tone="amber" title="Driver not approved yet" text="NESAM has not approved this driver, so they cannot be moved yet." style={{ marginTop: 12 }} /> : null}
          {d.onHold && !d.mine ? <Notice tone="amber" title="Driver on hold" text="Only the NESAM office can move this driver." style={{ marginTop: 12 }} /> : null}
          {(d.openDuties ?? 0) > 0 && !d.mine ? <Notice tone="amber" title="Duties to resolve" text={`This driver has ${d.openDuties} booked ${d.openDuties === 1 ? 'duty' : 'duties'} that must be reassigned before they can move.`} style={{ marginTop: 12 }} /> : null}

          {!blocked && !result ? (
            <View style={{ marginTop: 12, gap: 8 }}>
              <Feedback tone="error" message={error} />
              <Btn title={`Send code to ${d.name}`} icon="shield-checkmark" busy={busy === 'send'} full onPress={() => void send()} />
              <Text style={styles.foundHint}>{d.name} gets the code by SMS</Text>
            </View>
          ) : null}
          {result ? <View style={{ marginTop: 14 }}>{link ? <CodePanel link={link} testCode={result.testCode} /> : <Notice tone="blue" title="Request sent" text="Loading its status…" />}</View> : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ticket: { backgroundColor: colors.white, borderRadius: 18, borderWidth: 1, borderColor: colors.border, overflow: 'hidden', shadowColor: '#162033', shadowOpacity: 0.06, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } },
  head: { alignItems: 'center', paddingTop: 14, paddingBottom: 12, paddingHorizontal: 16 },
  ring: { width: 52, height: 52, borderRadius: 26, borderWidth: 1.5, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily, fontSize: 15, lineHeight: 21, fontWeight: '700', textAlign: 'center', marginTop: 8 },
  note: { fontFamily, fontSize: 11.5, lineHeight: 17, color: colors.muted, textAlign: 'center', marginTop: 2 },
  car: { alignItems: 'center', paddingTop: 14, paddingBottom: 12, paddingHorizontal: 14 },
  plateRow: { flexDirection: 'row', justifyContent: 'center', alignSelf: 'stretch' },
  carName: { fontFamily, fontSize: 12, lineHeight: 17, fontWeight: '600', color: colors.text, textAlign: 'center', textTransform: 'capitalize', marginTop: 7 },
  // The torn line: two half circles bitten out of the sides, dashes between them.
  tear: { flexDirection: 'row', alignItems: 'center', height: 18 },
  notch: { width: 18, height: 18, borderRadius: 9, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border },
  notchLeft: { marginLeft: -10 },
  notchRight: { marginRight: -10 },
  dashes: { flex: 1, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 6, overflow: 'hidden' },
  dash: { width: 6, height: 1.5, borderRadius: 1, backgroundColor: '#D5DAE1' },
  action: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 14 },
  // The driver found by Swap driver.
  found: { backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 14 },
  foundWho: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  foundNameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  foundName: { flexShrink: 1, fontFamily, fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.ink },
  foundPhone: { fontFamily, fontSize: 11.5, lineHeight: 17, color: colors.muted, letterSpacing: 0.6 },
  move: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 12, paddingTop: 11, borderTopWidth: 1, borderTopColor: colors.divider },
  moveFrom: { flexShrink: 1, fontFamily, fontSize: 12, lineHeight: 17, color: colors.muted },
  moveTo: { flexShrink: 1, fontFamily, fontSize: 12, lineHeight: 17, fontWeight: '700', color: colors.primary },
  foundHint: { fontFamily, fontSize: 11, lineHeight: 16, color: colors.muted, textAlign: 'center' },
  driver: { alignItems: 'center', paddingBottom: 4 },
  driverLabel: { fontFamily, fontSize: 10, fontWeight: '700', letterSpacing: 1.2, color: colors.faint },
  driverName: { fontFamily, fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.ink, textAlign: 'center', marginTop: 2 },
  driverPhone: { fontFamily, fontSize: 11.5, lineHeight: 16, color: colors.muted, letterSpacing: 0.6 },
});
