// "Pay to confirm" a cash duty (functions/src/dutyPayments.ts). A duty taken with a low wallet is not confirmed until the
// missing amount is paid within the time shown; otherwise it goes back to Open Duties. The server decides the amount and
// the time; this only shows them and opens Razorpay. A fleet driver is told that their fleet partner has to pay.
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxButton, NxInfo } from './primitives';
import { CheckoutModal } from './PartnerPayments';
import { useDriverData } from '../../context/DriverData';
import { createDutyPayment, partnerPaymentError, verifyWalletRecharge, type PartnerOrder } from '../../services/partnerPayments';
import { formatINR } from '../../utils/format';
import { nx } from '../../theme/nx';
import type { TripDetails } from '../../types/driver';

const left = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  return `${h ? `${h}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`;
};

export function DutyPayBar() {
  const { bookings } = useDriverData();
  const waiting = (bookings ?? []).filter((b) => b.payToConfirm?.status === 'pending' && b.status !== 'Cancelled' && b.status !== 'Completed');
  if (!waiting.length) return null;
  return (
    <View>
      {waiting.map((b) => <DutyPayCard key={b.id} trip={b} />)}
    </View>
  );
}

function DutyPayCard({ trip }: { trip: TripDetails }) {
  const hold = trip.payToConfirm!;
  const [now, setNow] = useState(() => Date.now());
  const [order, setOrder] = useState<PartnerOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'amber' | 'red' | 'neutral'; text: string } | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const remaining = hold.payByMs - now;
  const over = remaining <= 0;

  const pay = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const next = await createDutyPayment(trip.id);
      if ('covered' in next && next.covered) setMsg({ tone: 'green', text: 'Your wallet already covers it. The duty is confirmed.' });
      else setOrder(next as PartnerOrder);
    } catch (e) {
      setMsg({ tone: 'red', text: partnerPaymentError(e) });
    } finally {
      setBusy(false);
    }
  };
  const done = async (r: { orderId: string; paymentId: string; signature: string }) => {
    setOrder(null);
    setBusy(true);
    setMsg({ tone: 'neutral', text: 'Confirming your payment…' });
    try {
      const v = await verifyWalletRecharge(r.orderId, r.paymentId, r.signature);
      setMsg(v.status === 'credited' ? { tone: 'green', text: 'Payment received.' } : { tone: 'amber', text: v.message || 'Your payment is being confirmed.' });
    } catch (e) {
      setMsg({ tone: 'red', text: partnerPaymentError(e) });
    } finally {
      setBusy(false);
    }
  };

  if (hold.party === 'vendor') {
    return (
      <NxInfo tone="amber" icon="clock" style={styles.fleet}>
        {trip.bookingId}: your fleet partner has to pay {formatINR(hold.amount)} for this duty before you can start it.
      </NxInfo>
    );
  }
  return (
    <View style={styles.card} accessibilityRole="alert">
      <View style={styles.head}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.title} numberOfLines={2}>Pay {formatINR(hold.amount)} to keep {trip.bookingId}</Text>
          <Text style={styles.note}>
            {over ? 'The time is over. The duty is going back.' : `Not paid in time: the duty goes to others${hold.penalty ? ` and ${formatINR(hold.penalty)} penalty is taken` : ''}.`}
          </Text>
        </View>
        {over ? null : <Text style={styles.timer} accessibilityLabel={`${left(remaining)} left`}>{left(remaining)}</Text>}
      </View>
      {msg ? <NxInfo tone={msg.tone} style={{ marginTop: 10 }}>{msg.text}</NxInfo> : null}
      {over ? null : <NxButton title={`Pay ${formatINR(hold.amount)} now`} icon="wallet" loading={busy} onPress={() => void pay()} style={{ marginTop: 10 }} />}
      <CheckoutModal order={order} description={`Duty ${trip.bookingId}`} onSuccess={(r) => void done(r)} onClose={() => setOrder(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: nx.white, borderWidth: 1.5, borderColor: '#F3C4CD', borderRadius: 16, padding: 12, marginBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 13.5, lineHeight: 19, fontWeight: '700', color: nx.ink },
  note: { fontSize: 11, lineHeight: 16, color: nx.muted, marginTop: 2 },
  timer: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: nx.red, fontVariant: ['tabular-nums'] },
  fleet: { marginTop: 0, marginBottom: 12 },
});
