// Fleet dialogs: document renewal, pairing a driver with a vehicle, and the linking-code panel.
import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import { useVendorData } from '../../context/VendorData';
import { Sheet } from '../../components/ui';
import { SingleDocField, displayDate } from '../../components/fields';
import { CalendarField } from '../../components/CalendarField';
import { Btn, Feedback, Notice, Small } from '../../components/kit/core';
import { CodeBoxes } from '../../components/fleet/FlowKit';
import { plate } from '../../components/kit/format';
import { flash } from '../../components/kit/flash';
import { submitVehicleRenewal } from '../../services/partnerOps';
import { assignVehicle, VendorActionError } from '../../services/vendorService';
import { CODE_TTL_MS, RESEND_COOLDOWN_S, askOfficeForHelp, cancelLink, resendLinkCode, verifyLinkCode, type LinkStatus, type PartnerLink } from '../../services/partnerLinks';
import type { FleetDriver, FleetVehicle } from '../../types/operations';
import { describeDataError } from '../../utils/retry';
import { colors, fontFamily } from '../../theme';

const RENEWABLE: { key: 'rc' | 'insurance' | 'fitness' | 'permit' | 'puc'; label: string }[] = [
  { key: 'insurance', label: 'Insurance' }, { key: 'permit', label: 'Permit' }, { key: 'fitness', label: 'Fitness (FC)' }, { key: 'rc', label: 'RC' }, { key: 'puc', label: 'PUC' },
];

/** A renewed document for office approval; the vehicle stays in service on its current documents until approved. */
export function RenewSheet({ vehicle, docKey, onClose }: { vehicle: FleetVehicle; /** The document whose Upload was tapped; the sheet is for that one only. */ docKey: (typeof RENEWABLE)[number]['key']; onClose: () => void }) {
  const { requests } = useVendorData();
  const docLabel = RENEWABLE.find((d) => d.key === docKey)?.label ?? 'Document';
  const [fileUrl, setFileUrl] = useState('');
  const [expiry, setExpiry] = useState('');
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tomorrow] = useState(() => new Date(Date.now() + 86400000));
  const pending = requests.filter((r) => r.type === 'document_renewal' && r.status === 'Pending' && r.entityName === vehicle.vehicleNumber);
  const save = async () => {
    if (!fileUrl) { setError('Upload the renewed document first.'); return; }
    if (!expiry) { setError('Choose the new expiry date.'); return; }
    setBusy(true); setError('');
    try {
      await submitVehicleRenewal(vehicle.id, docKey, expiry, fileUrl);
      flash(`${docLabel} renewal sent for ${plate(vehicle.vehicleNumber)}. The office reviews it.`);
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : 'The renewal was not sent.'); } finally { setBusy(false); }
  };
  return (
    <Sheet visible centeredTitle onClose={onClose} title={`Renew ${docLabel}`} dismissible={!busy && !uploading}>
      {pending.map((r) => <Notice key={r.id} tone="blue" title={`${r.documentLabel} renewal under review`} text={`New expiry ${displayDate(r.expiry)}`} style={{ marginBottom: 10 }} />)}
      <SingleDocField centered label="Renewed document" vehicleId={vehicle.id} kind={`renewal-${docKey}`} value={fileUrl} onChange={setFileUrl} required onBusyChange={setUploading} />
      <CalendarField centeredLabel label="New expiry date"value={expiry} onChange={setExpiry} minimumDate={tomorrow} required />
      <Feedback tone="error" message={error} />
      <Btn title={uploading ? 'Uploading…' : 'Send for approval'} icon="send-outline" busy={busy} disabled={uploading} full onPress={() => void save()} />
    </Sheet>
  );
}

/** One pairing choice: every row is the same height, with the name, a short note under it and the radio at the right. */
function PairOption({ title, sub, selected, onPress }: { title: string; sub?: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected }} style={({ pressed }) => [styles.option, selected && styles.optionOn, pressed && { opacity: 0.85 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.optionTitle} numberOfLines={1}>{title}</Text>
        {sub ? <Text style={styles.optionSub} numberOfLines={1}>{sub}</Text> : null}
      </View>
      <View style={[styles.radio, selected && styles.radioOn]}>{selected ? <View style={styles.radioDot} /> : null}</View>
    </Pressable>
  );
}

/** Pair a driver with a vehicle (their default car for dispatch). Choosing a car paired with someone else moves it. */
export function PairSheet({ driver, vehicle, onClose }: { driver?: FleetDriver; vehicle?: FleetVehicle; onClose: () => void }) {
  const { drivers, vehicles } = useVendorData();
  const [driverId, setDriverId] = useState(driver?.id ?? vehicle?.assignedDriverId ?? '');
  const [vehicleId, setVehicleId] = useState(vehicle?.id ?? driver?.assignedVehicleId ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const forDriver = !!driver;
  const usableDrivers = drivers.filter((x) => x.approvalStatus === 'Approved' && x.fleetStatus !== 'Suspended');
  const usableVehicles = vehicles.filter((v) => v.docStatus === 'Approved' && v.status !== 'Inactive');
  const unchanged = forDriver ? vehicleId === driver!.assignedVehicleId : driverId === vehicle!.assignedDriverId;
  const chosen = forDriver ? vehicleId : driverId;
  const paired = !!(forDriver ? driver!.assignedVehicleId : vehicle!.assignedDriverId);

  /** Saves the chosen pairing; with `remove`, takes the existing one away instead. */
  const save = async (remove = false) => {
    setBusy(true); setError('');
    try {
      if (forDriver) {
        const v = vehicles.find((x) => x.id === (remove ? '' : vehicleId)) ?? null;
        await assignVehicle(driver!, v, vehicles);
        flash(v ? `${plate(v.vehicleNumber)} paired with ${driver!.name}.` : `Vehicle unpaired from ${driver!.name}.`);
      } else {
        const target = drivers.find((x) => x.id === (remove ? '' : driverId));
        if (target) await assignVehicle(target, vehicle!, vehicles);
        else { const current = drivers.find((x) => x.id === vehicle!.assignedDriverId); if (current) await assignVehicle(current, null, vehicles); }
        flash(target ? `${target.name} paired with ${plate(vehicle!.vehicleNumber)}.` : `${plate(vehicle!.vehicleNumber)} unpaired.`);
      }
      onClose();
    } catch (e) { setError(e instanceof VendorActionError ? e.message : describeDataError(e)); } finally { setBusy(false); }
  };
  // One tap saves straight away, so it asks first.
  const removePairing = () => Alert.alert('Remove pairing?', forDriver ? `${driver!.name} will have no paired vehicle.` : `${plate(vehicle!.vehicleNumber)} will have no paired driver.`, [
    { text: 'Keep', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => void save(true) },
  ]);

  return (
    <Sheet visible centeredTitle onClose={onClose} title={forDriver ? `Pair vehicle · ${driver!.name}` : `Pair driver · ${plate(vehicle!.vehicleNumber)}`} dismissible={!busy}>
      {forDriver ? (
        <>
          {usableVehicles.length === 0 ? <Notice tone="blue" title="No approved vehicles yet" text="Vehicles become pairable once NESAM approves their documents." /> : null}
          {usableVehicles.map((v) => (
            <PairOption key={v.id} title={plate(v.vehicleNumber)} selected={vehicleId === v.id} onPress={() => setVehicleId(v.id)}
              sub={[v.model, v.category, v.assignedDriverId && v.assignedDriverId !== driver!.id ? `Now with ${v.assignedDriverName}` : ''].filter(Boolean).join(' · ')} />
          ))}
        </>
      ) : (
        <>
          {usableDrivers.length === 0 ? <Notice tone="blue" title="No approved drivers yet" text="Add a driver from Fleet → Drivers." /> : null}
          {usableDrivers.map((x) => (
            <PairOption key={x.id} title={x.name} selected={driverId === x.id} onPress={() => setDriverId(x.id)} sub={x.assignedVehicleNumber ? `Now paired with ${plate(x.assignedVehicleNumber)}` : x.phone} />
          ))}
        </>
      )}
      <Feedback tone="error" message={error} />
      <Btn title="Save pairing" busy={busy} disabled={unchanged || !chosen} full onPress={() => void save()} style={{ marginTop: 6 }} />
      {paired ? <Btn kind="text" title="Remove pairing" disabled={busy} onPress={removePairing} style={{ alignSelf: 'center', marginTop: 8 }} /> : null}
    </Sheet>
  );
}

// ── Linking requests ───────────────────────────────────────────────────────

export const linkTone: Record<LinkStatus, 'blue' | 'amber' | 'green' | 'red' | 'neutral'> = {
  'Awaiting OTP': 'blue', 'Office review': 'amber', Completed: 'green', Rejected: 'red', Cancelled: 'neutral',
};
export const linkText: Record<LinkStatus, string> = {
  'Awaiting OTP': 'Waiting for the code', 'Office review': 'With the NESAM office', Completed: 'Linked', Rejected: 'Declined', Cancelled: 'Cancelled',
};
export const fromLabel = (l: PartnerLink): string => l.fromVendorName || (l.fromType === 'owner_driver' ? 'Owner-driver' : l.fromType === 'unattached' ? 'Not attached' : '—');
const errMsg = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);

/** Enter the code the driver reads out, ask for a new one, or hand the request to the office. */
export function CodePanel({ link, testCode }: { link: PartnerLink; testCode?: string }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'' | 'verify' | 'resend' | 'help' | 'cancel'>('');
  const [error, setError] = useState('');
  const [shownCode, setShownCode] = useState(testCode);
  // A new code can be asked for 60 s after the last one went out (the server enforces it); start from when it was sent.
  const [cool, setCool] = useState(() => (link.codeSentAt ? Math.max(0, RESEND_COOLDOWN_S - Math.floor((Date.now() - link.codeSentAt.getTime()) / 1000)) : 0));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);
  const expired = link.status === 'Awaiting OTP' && !!link.codeSentAt && now - link.codeSentAt.getTime() > CODE_TTL_MS;
  useEffect(() => {
    if (cool <= 0) return undefined;
    const t = setTimeout(() => setCool((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cool]);

  const driverKind = link.kind === 'driver';
  const who = driverKind ? link.subjectLabel.split(' ')[0] || 'the driver' : link.receiverName || 'the last-trip driver';
  const run = async (kind: 'verify' | 'resend' | 'help' | 'cancel', fn: () => Promise<void>) => {
    setBusy(kind); setError('');
    try { await fn(); } catch (e) { setError(errMsg(e, 'That did not go through. Please try again.')); } finally { setBusy(''); }
  };
  const verify = () => run('verify', async () => { const r = await verifyLinkCode(link.id, code); flash(r.message || 'Verified.'); setCode(''); });
  const resend = () => run('resend', async () => {
    const r = await resendLinkCode(link.id);
    setShownCode(r.testCode); setCool(60);
    setNow(Date.now());
    flash(r.delivered ? `A new code was sent.${typeof r.sendsLeft === 'number' && r.sendsLeft >= 0 ? ` ${r.sendsLeft} more can be sent this hour.` : ''}` : 'The code could not be delivered. Ask the office to help.', r.delivered ? 'ok' : 'error');
  });
  const help = () => run('help', async () => { await askOfficeForHelp(link.id, 'Could not get the code'); flash('The NESAM office will help you finish this.'); });
  const cancel = () => Alert.alert('Cancel this request?', 'Any code already sent stops working.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Yes, cancel', style: 'destructive', onPress: () => void run('cancel', async () => { await cancelLink(link.id); flash('Request cancelled.'); }) },
  ]);

  if (link.status === 'Completed') return <Notice tone="green" title="Linked successfully" text={`${link.subjectLabel} is now part of your fleet. The permanent ID and previous records are unchanged.`} />;
  if (link.status === 'Rejected') return <Notice tone="red" title="Request declined" text={link.rejectedReason || 'Contact the office for the next step.'} />;
  if (link.status === 'Cancelled') return <Notice tone="neutral" title="This request was cancelled" />;

  const entry = (
    <View style={{ marginTop: 12 }}>
      <CodeBoxes value={code} onChange={setCode} />
      {shownCode ? <Small style={{ marginTop: -6, marginBottom: 8 }}>Local test only — code {shownCode}</Small> : null}
      <Btn title="Verify & link" icon="shield-checkmark" busy={busy === 'verify'} disabled={code.length !== 6 || expired} full onPress={() => void verify()} />
    </View>
  );

  return (
    <View>
      {link.status === 'Office review' ? (
        <Notice tone="amber" title="Office verification pending" text={`${link.blockedReason || 'The NESAM office is checking this request.'} You will get a notification when it is decided.`} />
      ) : (
        expired ? (
          <Notice tone="amber" icon="time-outline" title="This code has expired" text="A code works for 5 minutes. Send a new code to continue." />
        ) : (
        // Only a code that went out is announced; Resend code and Office assistance sit below either way.
        link.codeDelivered ? <Notice tone="blue" icon="chatbubble-ellipses-outline" title={`Code sent to ${who}${link.receiverPhoneMask ? ` (${link.receiverPhoneMask})` : ''}`}
          text={`Ask ${driverKind ? 'them' : 'the driver'} to read the 6-digit code to you and enter it below. It works for 5 minutes.`} /> : null
        )
      )}
      {link.status === 'Awaiting OTP' || (!link.consent && !link.otpVerified && link.hasReceiver) ? entry : null}
      {/* Resend and help share one line in equal halves; cancelling sits by itself under them, in the middle. */}
      <View style={styles.linkActions}>
        {link.status === 'Awaiting OTP' ? <View style={styles.linkAction}><Btn kind="secondary" small full icon="refresh" title={cool > 0 ? `Send again in ${cool}s` : 'Resend code'} busy={busy === 'resend'} disabled={cool > 0 || !!busy} onPress={() => void resend()} /></View> : null}
        {!link.officeHelp ? <View style={styles.linkAction}><Btn kind="secondary" small full icon="headset-outline" title="Office assistance" busy={busy === 'help'} disabled={!!busy} onPress={() => void help()} /></View> : null}
      </View>
      <View style={styles.linkCancel}><Btn kind="text" title="Cancel request" disabled={!!busy} onPress={cancel} /></View>
      <Feedback tone="error" message={error} />
    </View>
  );
}

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 50, paddingHorizontal: 12, borderRadius: 11, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: colors.white, marginBottom: 8 },
  optionOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  optionTitle: { fontFamily, fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.ink },
  optionSub: { fontFamily, fontSize: 11, lineHeight: 15, color: colors.muted },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: '#C3C8D0', alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: colors.primary },
  radioDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.primary },
  linkActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 8, marginTop: 10 },
  linkAction: { flexGrow: 1, flexBasis: '46%', minWidth: 0 },
  linkCancel: { alignItems: 'center', marginTop: 4 },
});
