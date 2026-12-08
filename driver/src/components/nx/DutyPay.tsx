// "Pay to confirm" a cash duty (functions/src/dutyPayments.ts). A duty taken with a low wallet is not confirmed until the
// missing amount is paid within the time shown; otherwise it goes back to Open Duties. The server decides the amount and
// the time; this only shows them and opens Razorpay. A fleet driver is told that their fleet partner has to pay.
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxInfo } from './primitives';
import { AlertPopup } from './AlertPopup';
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

const waitingPay = (b: TripDetails) => b.payToConfirm?.status === 'pending' && b.status !== 'Cancelled' && b.status !== 'Completed';

/** A cash duty waiting for its payment, as a popup (one at a time). × hides it until the page is opened again. */
export function DutyPayBar() {
  const [closed, setClosed] = useState<string[]>([]);
  const next = useDutyPayWaiting(closed);
  if (!next) return null;
  return <DutyPayCard key={next.id} trip={next} onClose={() => setClosed((ids) => [...ids, next.id])} />;
}

/** The first cash duty waiting for its payment whose popup was not closed. */
export function useDutyPayWaiting(closed: string[]): TripDetails | null {
  const { bookings } = useDriverData();
  return (bookings ?? []).find((b) => waitingPay(b) && !closed.includes(b.id)) ?? null;
}

/** One cash duty's pay popup, for a page that shows its warnings one at a time (AccountAlerts). */
export function DutyPayPopup({ trip, onClose }: { trip: TripDetails; onClose: () => void }) {
  return <DutyPayCard trip={trip} onClose={onClose} />;
}

function DutyPayCard({ trip, onClose }: { trip: TripDetails; onClose: () => void }) {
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

  // A fleet driver's duty is paid for by the fleet partner: the popup only says so.
  if (hold.party === 'vendor') {
    return (
      <AlertPopup
        icon="time-outline"
        title={`${trip.bookingId} waits for payment`}
        amount={formatINR(hold.amount)}
        text="Your fleet partner has to pay this for the cash duty before you can start it."
        button="OK"
        onPress={onClose}
        onClose={onClose}
      />
    );
  }
  return (
    <AlertPopup
      icon="car-outline"
      title={`Pay to keep ${trip.bookingId}`}
      amount={formatINR(hold.amount)}
      text={over ? 'The time is over. The duty is going back.' : `Cash duty: your wallet is short. Not paid in time, the duty goes to others${hold.penalty ? ` and ${formatINR(hold.penalty)} penalty is taken` : ''}.`}
      button={over ? undefined : `Pay ${formatINR(hold.amount)} now`}
      busy={busy}
      onPress={() => void pay()}
      onClose={onClose}
    >
      {over ? null : <Text style={styles.timer}>{`${left(remaining)} left`}</Text>}
      {msg ? <View style={styles.msg}><NxInfo tone={msg.tone} style={{ marginTop: 0 }}>{msg.text}</NxInfo></View> : null}
      <CheckoutModal order={order} description={`Duty ${trip.bookingId}`} onSuccess={(r) => void done(r)} onClose={() => setOrder(null)} />
    </AlertPopup>
  );
}

const styles = StyleSheet.create({
  timer: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: nx.red, fontVariant: ['tabular-nums'], marginTop: 8 },
  msg: { alignSelf: 'stretch', marginTop: 10 },
});
