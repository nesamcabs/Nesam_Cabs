// Duty cancellation request for office approval. The charge shown is the server's quote at the moment of submission;
// the duty and its assignment stay active until the office decides (functions/src/partnerOps.ts requestDutyCancellation).
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useVendorData } from '../../context/VendorData';
import { Sheet, TextField } from '../../components/ui';
import { Text } from '../../components/kit/Text';
import { Btn, Choice, Empty, Feedback, RouteTitle, Small } from '../../components/kit/core';
import { placeTitle, rupees } from '../../components/kit/format';
import { flash } from '../../components/kit/flash';
import { DEFAULT_CANCEL_REASONS, quoteCancellation, requestCancellation, serviceKindOf } from '../../services/partnerOps';
import type { VendorBooking } from '../../types/operations';
import { colors, fontFamily } from '../../theme';
import { canChange } from './logic';

const REASON_ICONS: Record<string, React.ComponentProps<typeof Ionicons>['name']> = {
  vehicle: 'car-outline',
  health: 'medkit-outline',
  emergency: 'warning-outline',
  other: 'ellipsis-horizontal-circle-outline',
};

export function CancellationSheet({ booking, onClose }: { booking: VendorBooking | null; onClose: () => void }) {
  const d = useVendorData();
  const eligible = d.bookings.filter((b) => canChange(b) && !d.requests.some((r) => r.bookingId === b.id && r.type === 'cancellation' && r.status === 'Pending'));
  const [id, setId] = useState(booking?.id ?? '');
  const b = d.bookings.find((x) => x.id === id) ?? null;
  const [quote, setQuote] = useState(() => (b ? quoteCancellation(b.pickupAt, b.acceptedAt, d.ops.cancellation) : null));
  // The server's answer when it differs from what was shown; it holds for the duty and reason it was asked about.
  const [served, setServed] = useState<{ id: string; reason: string; amount: number; rule: string } | null>(null);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reasons = d.ops.cancelReasons ?? DEFAULT_CANCEL_REASONS;
  // A reason the office does not charge shows no charge, and one with its own amount shows that, whatever the time window says.
  const picked = reasons.find((r) => r.id === reason);
  // The office can also switch the charge off for a whole service.
  const serviceOff = !!b && !!d.ops.penaltyOff?.includes(serviceKindOf(b.tripType));
  const free = serviceOff || picked?.penalty === false;
  const shown = served && served.id === id && served.reason === reason ? served
    : free && quote ? { amount: 0, rule: serviceOff ? 'No charge for this service' : 'No charge for this reason' }
      : picked?.amount && quote ? { amount: picked.amount, rule: 'Set for this reason' } : quote;

  const choose = (x: VendorBooking) => { setId(x.id); setQuote(quoteCancellation(x.pickupAt, x.acceptedAt, d.ops.cancellation)); };
  const submit = async () => {
    if (!b) return;
    if (!reason) { setError('Select a reason.'); return; }
    if (details.trim().length < 10) { setError('Describe the issue in at least 10 characters.'); return; }
    if (!shown) { setError('This duty has no pickup time. Call the NESAM office.'); return; }
    setBusy(true); setError('');
    try {
      await requestCancellation(b.id, reason, details, shown.amount);
      flash('Cancellation request sent. The duty remains assigned until the office decides.');
      onClose();
    } catch (e) {
      const x = (e as { details?: { code?: string; amount?: number; ruleLabel?: string } }).details;
      if (x?.code === 'quote-changed' && typeof x.amount === 'number') setServed({ id: b.id, reason, amount: x.amount, rule: x.ruleLabel ?? '' });
      setError((e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <Sheet visible onClose={onClose} title="Request cancellation" dismissible={!busy} centeredTitle>
      {!b ? (
        eligible.length ? (
          <>
            <Small style={{ marginBottom: 12 }}>Select the duty to cancel. Running trips are changed by calling the office.</Small>
            {eligible.map((x) => (
              <Choice key={x.id} title={`${placeTitle(x.pickupAddress)} → ${placeTitle(x.dropAddress)}`} sub={`${x.bookingId} · ${[x.date, x.time].filter(Boolean).join(' · ')}`} selected={false} onPress={() => choose(x)} />
            ))}
          </>
        ) : <Empty icon="close-circle-outline" title="No eligible duties" text="There are no duties that can be cancelled. Running trips are changed by calling the office." />
      ) : (
        <>
          {/* One card: which duty, what it costs, and that the office decides. */}
          <View style={styles.card}>
            <View style={styles.trip}>
              <RouteTitle from={placeTitle(b.pickupAddress)} to={placeTitle(b.dropAddress)} size={15} />
              <Text style={styles.sub}>{b.bookingId}</Text>
            </View>
            <View style={styles.charge}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.chargeLabel}>Cancellation charge</Text>
                {shown?.rule ? <Text style={styles.sub}>{shown.rule}</Text> : null}
              </View>
              <Text style={styles.amount} maxFontSizeMultiplier={1.2}>{rupees(shown?.amount ?? 0)}</Text>
            </View>
            <View style={styles.approval}>
              <Ionicons name="time-outline" size={15} color="#946000" />
              <Text style={styles.approvalText}>Needs office approval. The duty stays assigned until then.</Text>
            </View>
          </View>

          <Text style={styles.heading}>Reason</Text>
          <View style={styles.reasons} accessibilityRole="radiogroup">
            {reasons.map(({ id: k, label: v }) => {
              const on = reason === k;
              return (
                <Pressable key={k} onPress={() => setReason(k)} accessibilityRole="radio" accessibilityState={{ selected: on }}
                  style={({ pressed }) => [styles.reason, on && styles.reasonOn, pressed && { opacity: 0.85 }]}>
                  <Ionicons name={on ? 'checkmark-circle' : REASON_ICONS[k] ?? 'ellipse-outline'} size={17} color={on ? colors.primary : colors.muted} />
                  <Text style={[styles.reasonText, on && { color: colors.primary }]}>{v}</Text>
                </Pressable>
              );
            })}
          </View>

          <TextField label="Details for office review" value={details} onChangeText={setDetails} multiline maxLength={500} placeholder="What happened and when? (at least 10 characters)" />
          <Small style={styles.consent}>By submitting, you confirm you reviewed the charge. The office may waive it for a valid reason.</Small>
          <Feedback tone="error" message={error} />
          <Btn title="Submit request" icon="send-outline" full busy={busy} onPress={() => void submit()} style={{ marginTop: 10 }} />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, overflow: 'hidden', backgroundColor: colors.white },
  trip: { paddingHorizontal: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: colors.border },
  sub: { fontFamily, fontSize: 11, lineHeight: 16, color: colors.muted },
  charge: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 9 },
  chargeLabel: { fontFamily, fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: colors.ink },
  amount: { fontFamily, fontSize: 20, lineHeight: 26, fontWeight: '700', letterSpacing: -0.4, color: colors.primary },
  approval: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: colors.warningSoft },
  approvalText: { flex: 1, minWidth: 0, fontFamily, fontSize: 11.5, lineHeight: 16, fontWeight: '500', color: '#946000' },
  heading: { fontFamily, fontSize: 12, lineHeight: 17, fontWeight: '700', color: colors.ink, marginTop: 14, marginBottom: 7 },
  // Two to a row, so all four reasons show at once.
  reasons: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8, marginBottom: 12 },
  reason: { width: '48.8%', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 9, paddingVertical: 7, borderWidth: 1, borderColor: colors.border, borderRadius: 11, backgroundColor: colors.white },
  reasonOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  reasonText: { flex: 1, minWidth: 0, fontFamily, fontSize: 11.5, lineHeight: 15, fontWeight: '600', color: colors.ink },
  consent: { fontSize: 11, lineHeight: 16, textAlign: 'center' },
});
