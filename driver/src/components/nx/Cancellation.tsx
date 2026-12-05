// Help & cancellation sheets for the Driver app — the reference's openTripHelp / openCancellationRequest /
// cancellationPolicy / cancellationStatus, wired to requestDutyCancellation (functions/src/partnerOps.ts).
// The duty is cancelled only after the NESAM office approves the request.
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxDialog } from './Dialog';
import { NxIcon } from './Icon';
import { NxBadge, NxButton, NxCardHeading, NxField, NxFormError, NxRow, NxSheet, nxText, placeName } from './primitives';
import { nx, nxRadius } from '../../theme/nx';
import { EMERGENCY_NUMBER, SUPPORT_PHONE, SUPPORT_PHONE_DISPLAY } from '../../config/constants';
import type { TripDetails } from '../../types/driver';
import { DEFAULT_CANCEL_REASONS, quote, requestDutyCancellation,type CancellationPolicy, type DriverCancellation } from '../../services/partnerRequests';
import { useDriverData } from '../../context/DriverData';
import { DEFAULT_REPORTING_MINUTES, reportingMs, serviceKind } from '../../utils/reporting';

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

const when = (d: Date | null) =>
  d ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d) : '—';
const call = (n: string) => void Linking.openURL(`tel:${n}`);

/** Owner-drivers request cancellation in the app; a vendor's driver goes through their vendor / the office. */
export const canRequestCancellation = (t: TripDetails, request: DriverCancellation | null) =>
  !t.fleetTrip && t.subStatus === 'Not Started' && !request && ['Approved', 'Confirmed', 'Assigned'].includes(t.status);

function PolicyRow({ label, sub, amount }: { label: string; sub?: string; amount: number }) {
  return (
    <View style={styles.policyRow}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.policyLabel}>{label}</Text>
        {sub ? <Text style={styles.policySub}>{sub}</Text> : null}
      </View>
      <Text style={[styles.policyAmount, { color: amount ? nx.redDark : nx.green }]}>{inr(amount)}</Text>
    </View>
  );
}

/** The three charges, grouped by how far away the pickup is. */
export function PolicyTable({ policy: p }: { policy: CancellationPolicy }) {
  return (
    <View style={styles.policy}>
      <Text style={styles.policyGroup}>Pickup in {p.lastMinuteHours} hours or less</Text>
      <PolicyRow label="Any time you cancel" sub="Even if you have just accepted" amount={p.lastMinuteCharge} />
      <Text style={[styles.policyGroup, styles.policyGroupNext]}>Pickup more than {p.lastMinuteHours} hours away</Text>
      <PolicyRow label={`Within ${p.graceHours} hours of accepting`} amount={0} />
      <View style={styles.policyLine} />
      <PolicyRow label={`After ${p.graceHours} hours of accepting`} amount={p.afterGraceCharge} />
    </View>
  );
}

export function PolicyDialog({ visible, onClose, policy }: { visible: boolean; onClose: () => void; policy: CancellationPolicy }) {
  return (
    <NxDialog visible={visible} onClose={onClose} compact title="Cancellation & waiver" footer={<NxButton title="Understood" compact onPress={onClose} />}>
      <PolicyTable policy={policy} />
      <View style={styles.note}><NxIcon name="shield" size={14} color={nx.muted} /><Text style={styles.noteText}>NESAM admin may waive the charge for a valid reason.</Text></View>
      <View style={styles.note}><NxIcon name="clock" size={14} color={nx.muted} /><Text style={styles.noteText}>The charge is set by the time you send the request, not by when admin reviews it.</Text></View>
    </NxDialog>
  );
}

/** One row of the help list; the same look as the Help & support popup (Shell.tsx). */
function Choice({ icon, title, sub, onPress, label, last }: { icon: 'document' | 'shield' | 'alert'; title: string; sub: string; onPress: () => void; label?: string; last?: boolean }) {
  const danger = icon === 'alert';
  return (
    <Pressable style={(s) => [styles.choice, last && { borderBottomWidth: 0 }, s.pressed && { backgroundColor: nx.page }]} onPress={onPress} accessibilityRole="button" accessibilityLabel={label ?? title}>
      <View style={[styles.choiceIcon, danger && { backgroundColor: nx.redSoft }]}>
        <NxIcon name={icon} size={15} color={danger ? nx.red : nx.muted} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.choiceTitle}>{title}</Text>
        <Text style={styles.choiceSub}>{sub}</Text>
      </View>
      <NxIcon name="chevron" size={14} color={nx.muted} />
    </Pressable>
  );
}

export function HelpCancellationDialog({ visible, onClose, trip, request, policy, onDone }: {
  visible: boolean; onClose: () => void; trip: TripDetails | null; request: DriverCancellation | null; policy: CancellationPolicy; onDone: (message: string) => void;
}) {
  const [mode, setMode] = useState<'help' | 'request' | 'policy'>('help');
  const close = () => { setMode('help'); onClose(); };
  if (!trip) return null;
  if (mode === 'policy') return <PolicyDialog visible={visible} onClose={() => setMode('help')} policy={policy} />;
  if (mode === 'request') return <RequestDialog visible={visible} onClose={close} trip={trip} policy={policy} onDone={(m) => { close(); onDone(m); }} />;

  const started = trip.subStatus !== 'Not Started';
  const canRequest = canRequestCancellation(trip, request);
  const intro = started
    ? 'For changes after starting your duty, call NESAM office. Our team will handle the next steps.'
    : request?.status === 'Pending' ? 'Your request is with NESAM office. The duty remains assigned until admin approves the cancellation.'
      : request?.status === 'Declined' ? 'Your cancellation request was declined. The duty remains assigned. Call NESAM office to discuss the next steps.'
        : trip.fleetTrip ? 'Your vendor manages changes to this duty. Call your vendor or the NESAM office.'
          : 'Before trip start, you can send a cancellation request here.';
  return (
    <NxDialog visible={visible} onClose={close} compact eyebrow={trip.bookingId} title={started ? 'Trip started · Office help' : 'Help & Cancellation'}
      footer={<NxButton title="Call NESAM Office" icon="phone" onPress={() => call(SUPPORT_PHONE)} accessibilityLabel={`Call NESAM office on ${SUPPORT_PHONE_DISPLAY}`} />}>
      <View style={styles.office}>
        <Text style={styles.officeCaps}>NESAM OFFICE</Text>
        <Text style={styles.officeNumber} numberOfLines={1} adjustsFontSizeToFit>{SUPPORT_PHONE_DISPLAY}</Text>
        <Text style={styles.intro}>{intro}</Text>
      </View>
      <View style={styles.list}>
        {canRequest ? <Choice icon="document" title="Request cancellation" sub="Needs office approval" onPress={() => setMode('request')} /> : null}
        {!started ? <Choice icon="shield" title="Cancellation policy" sub="Penalty and waiver" onPress={() => setMode('policy')} /> : null}
        <Choice icon="alert" title={`Emergency: police (${EMERGENCY_NUMBER})`} sub={`In danger or an accident, call ${EMERGENCY_NUMBER} first.`} onPress={() => call(EMERGENCY_NUMBER)} label={`Call police emergency number ${EMERGENCY_NUMBER}`} last />
      </View>
    </NxDialog>
  );
}

function RequestDialog({ visible, onClose, trip, policy, onDone }: { visible: boolean; onClose: () => void; trip: TripDetails; policy: CancellationPolicy; onDone: (m: string) => void }) {
  const [q] = useState(() => quote(trip.pickupAt, trip.acceptedAt ?? null, policy));
  // The server's answer when it differs from what was shown; it holds for the reason it was asked about.
  const [served, setServed] = useState<{ reason: string; amount: number; rule: string } | null>(null);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showPolicy, setShowPolicy] = useState(false);
  const reasons = policy.reasons ?? DEFAULT_CANCEL_REASONS;
  // A reason the office does not charge shows no penalty, and one with its own amount shows that, whatever the time window says.
  const picked = reasons.find((r) => r.id === reason);
  // The office can also switch the penalty off for a whole service.
  const serviceOff = !!policy.penaltyOff?.includes(serviceKind([trip.tripType, trip.serviceType]));
  const free = serviceOff || picked?.penalty === false;
  const shown = served?.reason === reason && reason ? served
    : free && q ? { amount: 0, rule: serviceOff ? 'No charge for this service' : 'No charge for this reason' }
      : picked?.amount && q ? { amount: picked.amount, rule: 'Set for this reason' } : q;
  const submit = async () => {
    setError('');
    if (!reason || details.trim().length < 10) { setError('Select a reason and describe the issue in at least 10 characters.'); return; }
    if (!shown) { setError('Unable to quote this request. Contact NESAM support.'); return; }
    setBusy(true);
    try {
      await requestDutyCancellation(trip.id, reason, details, shown.amount);
      onDone('Request sent. Await office review; the duty remains assigned.');
    } catch (err) {
      const d = (err as { details?: { code?: string; amount?: number; ruleLabel?: string } }).details;
      if (d?.code === 'quote-changed' && typeof d.amount === 'number') setServed({ reason, amount: d.amount, rule: d.ruleLabel ?? '' });
      setError((err as Error).message || 'The request was not sent. Please retry.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <NxDialog visible={visible} onClose={onClose} locked={busy} eyebrow={trip.bookingId} title="Request cancellation"
      footer={
        <>
          <NxButton title="Send Request" trailingIcon="arrow" loading={busy} onPress={() => void submit()} />
          <NxButton title="Call NESAM Office" icon="phone" variant="secondary" onPress={() => call(SUPPORT_PHONE)} style={{ marginTop: 10 }} />
          <Text style={styles.officeNote}>Immediate or urgent issue? Call {SUPPORT_PHONE_DISPLAY}.</Text>
        </>
      }>
      <View style={styles.card}>
        <View style={styles.cardTrip}>
          <Text style={styles.cardRoute} numberOfLines={2}>{placeName(trip.pickup.address)} → {placeName(trip.drop.address)}</Text>
          <Text style={styles.cardSub}>{trip.bookingId}</Text>
        </View>
        <View style={styles.charge}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.chargeLabel}>Potential penalty</Text>
            {shown?.rule ? <Text style={styles.cardSub}>{shown.rule}</Text> : null}
            <Text style={styles.cardSub}>{shown?.amount ? 'Valid reasons can be waived after admin review.' : `${free ? 'No penalty.' : 'No penalty in this window.'} Admin approval is still required.`}</Text>
          </View>
          <Text style={styles.chargeAmount} maxFontSizeMultiplier={1.2}>{inr(shown?.amount ?? 0)}</Text>
        </View>
        <View style={styles.approval}>
          <NxIcon name="clock" size={14} color={nx.amber} />
          <Text style={styles.approvalText}>Needs office approval. The duty stays assigned until then.</Text>
        </View>
      </View>
      <Text style={styles.fieldLabel}>Reason</Text>
      <View style={styles.reasons} accessibilityRole="radiogroup">
        {reasons.map(({ id: k, label: v }) => (
          <Pressable key={k} onPress={() => setReason(k)} style={[styles.reason, reason === k && styles.reasonOn]} accessibilityRole="radio" accessibilityState={{ checked: reason === k }}>
            <Text style={[styles.reasonText, reason === k && { color: nx.tripRed }]}>{v}</Text>
          </Pressable>
        ))}
      </View>
      <NxField label="What happened?" value={details} onChangeText={setDetails} multiline maxLength={500} placeholder="Explain the issue so NESAM can review your request." />
      <Text style={[nxText.small, { marginTop: 12 }]}><Text style={{ fontWeight: '700', color: nx.ink }}>Admin approval is required to cancel this duty. </Text>Your duty stays assigned until approval. The penalty shown above is for the reason you select; admin may waive it after review.</Text>
      <NxFormError message={error} />
      <Pressable onPress={() => setShowPolicy((v) => !v)} accessibilityRole="button" style={{ marginTop: 12 }}><Text style={styles.link}>{showPolicy ? 'Hide' : 'View'} cancellation policy</Text></Pressable>
      {showPolicy ? <PolicyTable policy={policy} /> : null}
    </NxDialog>
  );
}

/** Shown on the trip page while a request is under review, or after it was declined. */
export function CancellationStatus({ request: c }: { request: DriverCancellation }) {
  const declined = c.status === 'Declined';
  return (
    <NxSheet style={{ marginTop: 14 }}>
      <NxBadge label={declined ? 'Cancellation request declined' : 'Cancellation under review'} tone="amber" icon="clock" style={{ marginBottom: 8 }} />
      <NxCardHeading title={declined ? 'Contact NESAM for help' : 'Office review pending'} caption={declined ? 'This duty remains assigned. No cancellation penalty has been deducted.' : 'The duty remains assigned. Call NESAM if the pickup is approaching.'} />
      <NxRow label="Reason" value={c.reasonLabel} />
      <NxRow label="Requested" value={`${when(c.requestedAt)} IST`} />
      <NxRow label={declined ? 'Cancellation charge' : 'Potential penalty'} value={inr(declined ? 0 : c.quotedPenalty)} />
      <Text style={[nxText.small, { marginTop: 8 }]}>{declined ? c.adminReason : 'No wallet deduction during review. Valid reasons may be waived.'}</Text>
      <NxButton title="Call NESAM support" icon="phone" variant="secondary" compact onPress={() => call(SUPPORT_PHONE)} style={{ marginTop: 12 }} />
    </NxSheet>
  );
}

/** Cancelled tab card for a duty the office cancelled after a request. */
export function CancelledRequestCard({ request: c }: { request: DriverCancellation }) {
  // The same time the duty showed: its reporting time.
  const minutes = useDriverData().rules?.reportingMinutes ?? DEFAULT_REPORTING_MINUTES;
  const shown = c.pickupAt ? new Date(reportingMs(c.pickupAt.getTime(), minutes)) : null;
  return (
    <View style={styles.released}>
      <Text style={styles.releasedWhen}>{when(shown)}</Text>
      <Text style={styles.releasedRoute} numberOfLines={2}>{c.route}</Text>
      <Text style={styles.releasedLine}>{c.finalPenalty ? 'Admin-approved debit recorded in your wallet' : 'No penalty · approved by NESAM'}{c.adminReason ? ` · ${c.adminReason}` : ''}</Text>
      <View style={styles.releasedFoot}>
        <Text style={styles.releasedStatus}>Cancelled</Text>
        <Text style={styles.releasedCode} numberOfLines={1}>{c.bookingCode}</Text>
      </View>
      <View style={styles.releasedPay}>
        <Text style={styles.releasedLabel}>{c.finalPenalty ? 'Cancellation penalty' : 'No cancellation penalty'}</Text>
        <Text style={styles.releasedAmount}>{inr(c.finalPenalty ?? 0)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  office: { alignItems: 'center', paddingBottom: 12 },
  officeCaps: { fontSize: 10, letterSpacing: 1.35, fontWeight: '700', color: nx.muted },
  officeNumber: { fontSize: 21, lineHeight: 28, fontWeight: '700', color: nx.ink, marginTop: 2 },
  intro: { textAlign: 'center', fontSize: 11.5, lineHeight: 17, color: nx.muted, marginTop: 3 },
  list: { borderWidth: 1, borderColor: nx.line, borderRadius: nxRadius.button, overflow: 'hidden' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingHorizontal: 11, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: nx.line },
  choiceIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: nx.page, alignItems: 'center', justifyContent: 'center' },
  choiceTitle: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: nx.ink },
  choiceSub: { fontSize: 11, lineHeight: 16, color: nx.muted },
  officeNote: { textAlign: 'center', fontSize: 12, color: nx.muted, marginTop: 4 },
  policy: { borderWidth: 1, borderColor: nx.line, borderRadius: nxRadius.button, overflow: 'hidden', marginTop: 6 },
  policyGroup: { fontSize: 11, lineHeight: 16, fontWeight: '700', color: nx.muted, backgroundColor: nx.page, paddingHorizontal: 12, paddingVertical: 6 },
  policyGroupNext: { borderTopWidth: 1, borderTopColor: nx.line },
  policyRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 9 },
  policyLine: { height: 1, marginHorizontal: 12, backgroundColor: nx.lineSoft },
  policyLabel: { fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: nx.ink },
  policySub: { fontSize: 11, lineHeight: 16, color: nx.muted },
  policyAmount: { fontSize: 14.5, lineHeight: 20, fontWeight: '700' },
  note: { flexDirection: 'row', gap: 8, marginTop: 10, alignItems: 'flex-start' },
  noteText: { flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 17, color: nx.muted },
  card: { borderWidth: 1, borderColor: nx.line, borderRadius: 14, overflow: 'hidden', backgroundColor: nx.white },
  cardTrip: { paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: nx.line },
  cardRoute: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: nx.ink },
  cardSub: { fontSize: 11, lineHeight: 16, color: nx.muted },
  charge: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 9 },
  chargeLabel: { fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: nx.ink },
  chargeAmount: { fontSize: 20, lineHeight: 26, fontWeight: '700', letterSpacing: -0.4, color: nx.red },
  approval: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: nx.amberSoft },
  approvalText: { flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 16, fontWeight: '500', color: nx.amber },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: nx.label, marginTop: 16 },
  // Two to a row, so all the reasons show at once.
  reasons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8, marginTop: 7 },
  reason: { width: '48.8%', minHeight: 44, justifyContent: 'center', paddingHorizontal: 9, paddingVertical: 7, borderWidth: 1, borderColor: nx.line, borderRadius: 11, backgroundColor: nx.white },
  reasonOn: { borderColor: nx.tripRed, backgroundColor: nx.redSoft },
  reasonText: { fontSize: 11.5, lineHeight: 15, fontWeight: '600', color: nx.ink, textAlign: 'center' },
  link: { fontSize: 13, fontWeight: '600', color: nx.tripRed },
  released: { flexGrow: 1, paddingVertical: 8, paddingHorizontal: 11, backgroundColor: nx.white, borderRadius: 12, borderWidth: 1, borderLeftWidth: 4, borderColor: '#E4E7EC', borderLeftColor: nx.muted },
  releasedWhen: { fontSize: 11, lineHeight: 17, fontWeight: '500', color: nx.muted },
  releasedRoute: { fontSize: 13.5, lineHeight: 19, fontWeight: '700', color: nx.ink },
  releasedLine: { fontSize: 11, lineHeight: 16, color: nx.muted },
  releasedFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 8, marginTop: 1 },
  releasedStatus: { fontSize: 11, lineHeight: 16, fontWeight: '700', color: nx.muted },
  releasedCode: { fontSize: 10, lineHeight: 16, fontWeight: '600', color: nx.faint },
  releasedPay: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: '#F1F2F5' },
  releasedLabel: { flexShrink: 1, fontSize: 11, color: nx.muted },
  releasedAmount: { fontSize: 15.5, fontWeight: '700', color: nx.redDark },
});
