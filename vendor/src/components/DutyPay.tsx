// "Pay to confirm" a cash duty (functions/src/dutyPayments.ts). A duty taken with a low wallet, by the partner or one of
// its drivers, is not confirmed until the missing amount is paid within the time shown; otherwise it goes back to Open
// Duties. The server decides the amount and the time; this only shows them, as a popup, and opens Razorpay.
import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { Text } from './kit/Text';
import { Sheet } from './ui';
import { Feedback } from './kit/core';
import { AlertPopup } from './AlertPopup';
import { rupees } from './kit/format';
import { CheckoutFrame, checkoutHtml } from './DuesPaymentSheet';
import { useVendorData } from '../context/VendorData';
import { createDutyPayment, verifyWalletRecharge, type RechargeOrder } from '../services/partnerOps';
import { colors } from '../theme';
import type { VendorBooking } from '../types/operations';

const left = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  return `${h ? `${h}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`;
};

const waitingPay = (b: VendorBooking) => b.payToConfirm?.status === 'pending' && b.status !== 'Cancelled' && b.status !== 'Completed';

/** A cash duty waiting for its payment, as a popup (one at a time). × hides it until the page is opened again. */
export function DutyPayBar() {
  const [closed, setClosed] = useState<string[]>([]);
  const next = useDutyPayWaiting(closed);
  if (!next) return null;
  return <DutyPayCard key={next.id} booking={next} onClose={() => setClosed((ids) => [...ids, next.id])} />;
}

/** The first cash duty waiting for its payment whose popup was not closed. */
export function useDutyPayWaiting(closed: string[]): VendorBooking | null {
  const { bookings } = useVendorData();
  return (bookings ?? []).find((b) => waitingPay(b) && !closed.includes(b.id)) ?? null;
}

/** One cash duty's pay popup, for a page that shows its warnings one at a time (AccountAlerts). */
export function DutyPayPopup({ booking, onClose }: { booking: VendorBooking; onClose: () => void }) {
  return <DutyPayCard booking={booking} onClose={onClose} />;
}

function DutyPayCard({ booking, onClose }: { booking: VendorBooking; onClose: () => void }) {
  const hold = booking.payToConfirm!;
  const [now, setNow] = useState(() => Date.now());
  const [order, setOrder] = useState<RechargeOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>({ ok: true, text: '' });
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const remaining = hold.payByMs - now;
  const over = remaining <= 0;
  const failed = (e: unknown) => setMsg({ ok: false, text: /PAYMENT_NOT_CONFIGURED/.test((e as Error).message) ? 'Online payment is not switched on yet. Contact the NESAM office.' : (e as Error).message });

  const pay = async () => {
    setBusy(true);
    setMsg({ ok: true, text: '' });
    try {
      const next = await createDutyPayment(booking.id);
      if ('covered' in next && next.covered) setMsg({ ok: true, text: 'Your wallet already covers it. The duty is confirmed.' });
      else setOrder(next as RechargeOrder);
    } catch (e) { failed(e); } finally { setBusy(false); }
  };
  const onMessage = async (raw: string) => {
    let m: { ok: boolean; reason?: string; orderId?: string; paymentId?: string; signature?: string };
    try { m = JSON.parse(raw); } catch { return; }
    setOrder(null);
    if (!m.ok || !m.orderId || !m.paymentId || !m.signature) { setMsg({ ok: false, text: m.reason || 'Payment was not completed.' }); return; }
    setBusy(true);
    try {
      const v = await verifyWalletRecharge(m.orderId, m.paymentId, m.signature);
      setMsg({ ok: true, text: v.status === 'credited' ? 'Payment received.' : v.message || 'Your payment is being confirmed.' });
    } catch (e) { failed(e); } finally { setBusy(false); }
  };

  return (
    <AlertPopup
      icon="car-outline"
      title={`Pay to keep ${booking.bookingId}`}
      amount={rupees(hold.amount)}
      text={over ? 'The time is over. The duty is going back.' : `Cash duty: your wallet is short. Not paid in time, the duty goes to others${hold.penalty ? ` and ${rupees(hold.penalty)} penalty is taken` : ''}.`}
      button={over ? undefined : `Pay ${rupees(hold.amount)} now`}
      busy={busy}
      onPress={() => void pay()}
      onClose={onClose}
    >
      {over ? null : <Text style={styles.timer}>{`${left(remaining)} left`}</Text>}
      {msg.text ? <View style={styles.msg}><Feedback tone={msg.ok ? 'ok' : 'error'} message={msg.text} /></View> : null}
      {order ? (
        <Sheet visible onClose={() => setOrder(null)} title={`Duty ${booking.bookingId}`}>
          <View style={styles.web}>
            {Platform.OS === 'web' ? (
              <CheckoutFrame order={order} onMessage={(raw) => void onMessage(raw)} />
            ) : (
              <WebView originWhitelist={['*']} source={{ html: checkoutHtml(order, 'Duty payment') }} onMessage={(e) => void onMessage(e.nativeEvent.data)} javaScriptEnabled />
            )}
          </View>
        </Sheet>
      ) : null}
    </AlertPopup>
  );
}

const styles = StyleSheet.create({
  timer: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: colors.primary, fontVariant: ['tabular-nums'], marginTop: 8 },
  msg: { alignSelf: 'stretch', marginTop: 10 },
  web: { height: 520, borderRadius: 12, overflow: 'hidden' },
});
