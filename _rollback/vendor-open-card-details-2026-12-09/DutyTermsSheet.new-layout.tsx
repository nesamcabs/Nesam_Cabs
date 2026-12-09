// The terms a vendor accepted a duty on: payout, deadlines and the penalties and cancellation charges.
// Layout: payout + distance on top, the assignment deadline, then each penalty as "what / when" with its amount in its own
// column, then the three cancellation charges as a short list, and the rules as three short lines.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useVendorData } from '../../context/VendorData';
import { Sheet } from '../../components/ui';
import { Text } from '../../components/kit/Text';
import { dayTime, rupees } from '../../components/kit/format';
import { assignDeadline, missedPenaltyOf, noShowOf, opsFor, serviceKindOf } from '../../services/partnerOps';
import type { VendorBooking } from '../../types/operations';
import { payoutOf } from './logic';
import { colors, fontFamily } from '../../theme';

export function DutyTermsSheet({ booking: b, onClose }: { booking: VendorBooking; onClose: () => void }) {
  const d = useVendorData();
  const ops = opsFor(d.ops, serviceKindOf(b.tripType));
  const deadline = assignDeadline(b.acceptedAt, b.pickupAt, ops, b.assignBy);
  const missed = missedPenaltyOf(ops, b.missedPenalty);
  const noShow = noShowOf(ops, b.noShow);
  const c = d.ops.cancellation;
  const noShowOn = noShow.amount > 0 && noShow.waitMinutes > 0;
  return (
    <Sheet visible onClose={onClose} title="Duty terms & penalty details" centeredTitle>
      <View style={styles.hero}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.heroLabel}>Agreed vendor payout</Text>
          <Text style={styles.heroAmount}>{rupees(payoutOf(b))}</Text>
        </View>
        {b.includedKm ? (
          <View style={styles.km}>
            <Text style={styles.heroLabel}>Included</Text>
            <Text style={styles.kmValue}>{b.includedKm} km</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Assign driver by</Text>
          <Text style={styles.rowValue}>{deadline ? dayTime(deadline) : '—'}</Text>
        </View>
      </View>

      <Text style={styles.section}>Penalties</Text>
      <View style={styles.card}>
        <Penalty title="Missed assignment deadline"
          when="Driver and vehicle not assigned in time"
          amount={missed.amount} note={missed.automatic ? 'Applied automatically' : 'After office review'} />
        <Penalty title="Driver no-show"
          when={noShowOn ? `“Reached pickup” not marked ${noShow.waitMinutes} min after pickup` : 'No automatic penalty'}
          amount={noShowOn ? noShow.amount : 0} divider />
      </View>

      <Text style={styles.section}>Cancellation charges</Text>
      <View style={styles.card}>
        <Charge label={`Within ${c.graceHours} h of accepting`} amount={0} />
        <Charge label={`After ${c.graceHours} h of accepting`} amount={c.afterGraceCharge} divider />
        <Charge label={`Within ${c.lastMinuteHours} h of pickup`} amount={c.lastMinuteCharge} divider />
      </View>

      <View style={styles.notes}>
        <Text style={styles.note}>• Office-confirmed penalties are recorded in the working wallet.</Text>
        <Text style={styles.note}>• Only the confirmed driver and vehicle can operate the duty.</Text>
        <Text style={styles.note}>• Valid reasons may be waived by the NESAM office.</Text>
      </View>
    </Sheet>
  );
}

/** One penalty: what it is and when it applies on the left, the amount on the right. */
function Penalty({ title, when, amount, note, divider }: { title: string; when: string; amount: number; note?: string; divider?: boolean }) {
  const charged = amount > 0;
  return (
    <View style={[styles.penalty, divider && styles.divider]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowWhen}>{when}</Text>
      </View>
      <View style={styles.cost}>
        <Text style={charged ? styles.amount : styles.free}>{charged ? rupees(amount) : 'No charge'}</Text>
        {charged && note ? <Text style={styles.costNote}>{note}</Text> : null}
      </View>
    </View>
  );
}

/** One cancellation charge: the time window and the charge, on one line. */
function Charge({ label, amount, divider }: { label: string; amount: number; divider?: boolean }) {
  return (
    <View style={[styles.row, divider && styles.divider]}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={amount > 0 ? styles.amount : styles.free}>{amount > 0 ? rupees(amount) : 'Free'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 14, backgroundColor: '#FDF1F2', borderWidth: 1, borderColor: '#F6D5D8' },
  heroLabel: { fontFamily, fontSize: 11, lineHeight: 16, color: '#6F7785' },
  heroAmount: { fontFamily, marginTop: 1, fontSize: 26, lineHeight: 32, fontWeight: '700', letterSpacing: -0.6, color: '#B4232F' },
  km: { alignItems: 'flex-end', paddingLeft: 14, borderLeftWidth: 1, borderLeftColor: '#F0C9CD' },
  kmValue: { fontFamily, marginTop: 1, fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.ink },
  card: { marginTop: 10, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: 14, backgroundColor: colors.white, paddingHorizontal: 14 },
  section: { fontFamily, marginTop: 16, marginLeft: 2, fontSize: 11, lineHeight: 16, fontWeight: '600', letterSpacing: 0.6, textTransform: 'uppercase', color: '#8B919C' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 12 },
  rowLabel: { fontFamily, flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 18, color: '#4A5260' },
  rowValue: { fontFamily, fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: colors.ink, textAlign: 'right' },
  penalty: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 12 },
  divider: { borderTopWidth: 1, borderTopColor: '#EEF1F5' },
  rowTitle: { fontFamily, fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: colors.ink },
  rowWhen: { fontFamily, marginTop: 1, fontSize: 11, lineHeight: 16, color: '#6F7785' },
  cost: { alignItems: 'flex-end', flexShrink: 0 },
  amount: { fontFamily, fontSize: 13.5, lineHeight: 18, fontWeight: '700', color: '#B4232F' },
  free: { fontFamily, fontSize: 12, lineHeight: 18, color: '#6F7785' },
  costNote: { fontFamily, marginTop: 1, fontSize: 10, color: '#7A8494' },
  notes: { marginTop: 14, gap: 4, paddingHorizontal: 2 },
  note: { fontFamily, fontSize: 11, lineHeight: 16.5, color: '#6F7785' },
});
