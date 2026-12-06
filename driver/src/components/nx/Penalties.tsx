// Penalties issued to the driver by NESAM (admin) or their fleet operator. A new one is first shown in PenaltyAckModal;
// this panel keeps the full history, and lets the driver dispute one they have acknowledged (the server allows a dispute
// from Pending or Acknowledged; Paid / Deducted / Waived are final).
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxDialog } from './Dialog';
import { NxBadge, NxButton, NxCardHeading, NxField, NxFormError, NxInfo, NxRow, NxSheet, type NxTone } from './primitives';
import { useShell } from './Shell';
import { disputePenalty } from '../../services/tripService';
import { ActionError } from '../../services/callables';
import { formatINR } from '../../utils/format';
import { formatDateTime12 } from '../../utils/time';
import type { DriverPenalty, PenaltyStatus } from '../../types/driver';
import { nx } from '../../theme/nx';

const STATE: Record<PenaltyStatus, { label: string; tone: NxTone }> = {
  Pending: { label: 'Awaiting acknowledgement', tone: 'red' },
  Acknowledged: { label: 'Acknowledged', tone: 'amber' },
  Disputed: { label: 'Disputed · under review', tone: 'amber' },
  Paid: { label: 'Paid', tone: 'neutral' },
  Deducted: { label: 'Deducted', tone: 'neutral' },
  Waived: { label: 'Waived', tone: 'green' },
};

const canDispute = (p: DriverPenalty) => !p.fleetCharge && (p.status === 'Pending' || p.status === 'Acknowledged');

/** An automatic penalty's reason repeats its category and description ("… — automatic, from the terms …"). */
const isAuto = (p: DriverPenalty) => p.reason.includes(' — automatic, from ');

/** The lines under a penalty, without saying the same thing twice. */
const details = (p: DriverPenalty) => Array.from(new Set([isAuto(p) ? '' : p.reason, p.description].filter(Boolean)));

export function PenaltiesPanel({ penalties }: { penalties: DriverPenalty[] }) {
  const [open, setOpen] = useState<DriverPenalty | null>(null);
  const outstanding = penalties.filter((p) => !p.fleetCharge && (p.status === 'Pending' || p.status === 'Acknowledged' || p.status === 'Disputed'));
  const due = outstanding.reduce((s, p) => s + p.amount, 0);

  return (
    <NxSheet>
      <NxCardHeading
        title={penalties.length ? `${penalties.length} ${penalties.length === 1 ? 'penalty' : 'penalties'}` : 'No penalties'}
        caption={penalties.length ? 'From NESAM or your fleet operator' : 'You have no penalties on record'}
        right={outstanding.length ? <NxBadge label={`${formatINR(due)} open`} tone="red" /> : <NxBadge label="Nothing to pay" tone="green" icon="check" />}
      />
      {penalties.map((p) => {
        const s = STATE[p.status];
        return (
          <View key={p.id} style={styles.row}>
            <View style={styles.line}>
              <Text style={styles.title} numberOfLines={2}>{p.category}</Text>
              <Text style={[styles.amount, p.status === 'Waived' && styles.amountWaived]}>{formatINR(p.amount)}</Text>
            </View>
            <View style={styles.line}>
              <Text style={styles.meta}>
                {[p.bookingCode, p.issuedAt ? formatDateTime12(p.issuedAt) : ''].filter(Boolean).join(' · ')}
              </Text>
              <NxBadge label={s.label} tone={s.tone} style={styles.state} />
            </View>
            {details(p).map((text) => <Text key={text} style={styles.desc}>{text}</Text>)}
            {p.fleetCharge ? <Text style={styles.by}>Charged to your fleet operator for this duty. You have nothing to pay.</Text> : null}
            {isAuto(p) || p.issuedByName ? <Text style={styles.by}>{isAuto(p) ? 'Applied automatically' : `Issued by ${p.issuedByName}`}</Text> : null}
            {p.disputeNote ? <Text style={styles.desc}>Your dispute: {p.disputeNote}</Text> : null}
            {canDispute(p) ? <NxButton title="Dispute" variant="secondary" compact onPress={() => setOpen(p)} style={styles.dispute} /> : null}
          </View>
        );
      })}
      {penalties.some(canDispute) ? <NxInfo>A penalty you think is wrong can be disputed until it is paid or deducted. NESAM reviews every dispute.</NxInfo> : null}
      {open ? <DisputeDialog penalty={open} onClose={() => setOpen(null)} /> : null}
    </NxSheet>
  );
}

function DisputeDialog({ penalty, onClose }: { penalty: DriverPenalty; onClose: () => void }) {
  const { notify } = useShell();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    const text = note.trim();
    if (text.length < 10) return setError('Explain why you dispute this penalty (at least 10 characters).');
    setBusy(true);
    setError('');
    try {
      await disputePenalty(penalty.id, text);
      notify('ok', 'Dispute sent. NESAM will review it.');
      onClose();
    } catch (err) {
      setError(err instanceof ActionError ? err.message : 'That did not go through. Please try again.');
      setBusy(false);
    }
  };

  return (
    <NxDialog
      visible
      locked={busy}
      onClose={onClose}
      eyebrow="Penalty"
      title="Dispute this penalty"
      footer={
        <>
          <NxButton title="Cancel" variant="secondary" onPress={onClose} disabled={busy} />
          <NxButton title="Send dispute" onPress={() => void submit()} loading={busy} />
        </>
      }
    >
      <NxRow label="Amount" value={formatINR(penalty.amount)} strong />
      <NxRow label="Reason" value={`${penalty.category}${penalty.reason ? ` — ${penalty.reason}` : ''}`} />
      {penalty.bookingCode ? <NxRow label="Trip / booking" value={penalty.bookingCode} last /> : null}
      <NxField label="Why do you dispute it?" value={note} onChangeText={setNote} multiline maxLength={500} placeholder="What happened, and anything NESAM should check" editable={!busy} />
      <NxFormError message={error} />
    </NxDialog>
  );
}

const styles = StyleSheet.create({
  // One list in one sheet, a hairline between penalties: what and how much, then which duty and where it stands.
  row: { marginTop: 10, paddingTop: 11, borderTopWidth: 1, borderTopColor: '#EEF0F4' },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  title: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 19, fontWeight: '700', color: nx.ink },
  amount: { fontSize: 14.5, lineHeight: 19, fontWeight: '700', color: nx.redDark },
  amountWaived: { color: nx.muted, textDecorationLine: 'line-through' },
  meta: { flex: 1, minWidth: 0, fontSize: 10.5, lineHeight: 15, color: nx.muted },
  state: { alignSelf: 'center', paddingVertical: 2 },
  desc: { fontSize: 11.5, color: nx.text, marginTop: 5, lineHeight: 17 },
  by: { fontSize: 10.5, lineHeight: 15, color: nx.muted, marginTop: 3 },
  dispute: { alignSelf: 'flex-end', marginTop: 8 },
});
