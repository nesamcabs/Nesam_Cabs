// "Pay to confirm" a cash duty (functions/src/dutyPayments.ts). A duty taken with a low wallet, by the partner or one of
// its drivers, is not confirmed until the missing amount is paid within the time shown; otherwise it goes back to Open
// Duties. The server decides the amount and the time; this only shows them and opens Razorpay.
import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { Text } from './kit/Text';
import { Sheet } from './ui';
import { Btn, Feedback } from './kit/core';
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

export function DutyPayBar() {
  const { bookings } = useVendorData();
  const waiting = (bookings ?? []).filter((b) => b.payToConfirm?.status === 'pending' && b.status !== 'Cancelled' && b.status !== 'Completed');
  if (!waiting.length) return null;
  return (
    <View>
      {waiting.map((b) => <DutyPayCard key={b.id} booking={b} />)}
    </View>
  );
}

function DutyPayCard({ booking }: { booking: VendorBooking }) {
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
    <View style={styles.card} accessibilityRole="alert">
      <View style={styles.head}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.title} numberOfLines={2}>Pay {rupees(hold.amount)} to keep {booking.bookingId}</Text>
          <Text style={styles.note}>
            {over ? 'The time is over. The duty is going back.' : `Not paid in time: the duty goes to others${hold.penalty ? ` and ${rupees(hold.penalty)} penalty is taken` : ''}.`}
          </Text>
        </View>
        {over ? null : <Text style={styles.timer} accessibilityLabel={`${left(remaining)} left`}>{left(remaining)}</Text>}
      </View>
      <Feedback tone={msg.ok ? 'ok' : 'error'} message={msg.text} />
      {over ? null : <Btn title={`Pay ${rupees(hold.amount)} now`} icon="card-outline" busy={busy} full onPress={() => void pay()} />}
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
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderWidth: 1.5, borderColor: '#F3C4CD', borderRadius: 16, padding: 12, marginBottom: 12, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 14, lineHeight: 19, fontWeight: '700', color: colors.ink },
  note: { fontSize: 11.5, lineHeight: 16, color: colors.muted, marginTop: 2 },
  timer: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: colors.primary, fontVariant: ['tabular-nums'] },
  web: { height: 520, borderRadius: 12, overflow: 'hidden' },
});
