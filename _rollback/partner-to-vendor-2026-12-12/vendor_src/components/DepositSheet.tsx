// "Pay security deposit". The partner picks a whole-rupee amount and pays through Razorpay Checkout (a WebView on phones,
// an iframe on the web — the same checkout as the dues payment). The deposit changes only after the server verifies the captured
// payment (functions/src/partnerOps.ts: createDepositPayment / verifyDepositPayment); the app never edits the deposit itself.
import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './kit/Text';
import { WebView } from 'react-native-webview';
import { Sheet, TextField } from './ui';
import { Btn, Feedback } from './kit/core';
import { CheckoutFrame, checkoutHtml } from './DuesPaymentSheet';
import { createDepositPayment, verifyDepositPayment, type RechargeOrder } from '../services/partnerOps';
import { partnerRules } from '../utils/partnerRules';
import { formatINR } from '../utils/format';
import { colors, fontFamily } from '../theme';

const QUICK = [1000, 5000, 10000, 25000];

const friendly = (m: string) =>
  /PAYMENT_NOT_CONFIGURED/.test(m) ? 'Online payment is not switched on yet. Contact the NESAM office to recharge.' : m;

export function DepositSheet({ current, required = 0, onClose, onDone }: { current: number; /** The mandatory deposit the office requires (0 = none set). */ required?: number; onClose: () => void; onDone: (message: string) => void }) {
  // The smallest and largest single payment are the office's settings.
  const { topupMin, topupMax } = partnerRules();
  const remaining = Math.max(0, required - current);
  const [amount, setAmount] = useState(remaining >= topupMin ? String(Math.min(remaining, topupMax)) : remaining > 0 ? String(topupMin) : '');
  const [order, setOrder] = useState<RechargeOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // With a mandatory deposit the amount is the one still needed: nothing else can be chosen. (A part above the per-payment limit is paid in rounds.)
  const fixed = required > 0;
  const value = fixed ? (remaining > 0 ? Math.max(topupMin, Math.min(remaining, topupMax)) : 0) : Number(amount) || 0;

  const pay = async () => {
    if (value < topupMin || value > topupMax) { setError(`Enter an amount from ${formatINR(topupMin)} to ${formatINR(topupMax)}.`); return; }
    setBusy(true); setError('');
    try { setOrder(await createDepositPayment(value)); }
    catch (e) { setError(friendly((e as Error).message)); }
    finally { setBusy(false); }
  };

  const onMessage = async (raw: string) => {
    let m: { ok: boolean; reason?: string; orderId?: string; paymentId?: string; signature?: string };
    try { m = JSON.parse(raw); } catch { return; }
    setOrder(null);
    if (!m.ok || !m.orderId || !m.paymentId || !m.signature) { setError(m.reason || 'Payment was not completed.'); return; }
    setBusy(true);
    try {
      const v = await verifyDepositPayment(m.orderId, m.paymentId, m.signature);
      if (v.status === 'credited') onDone(`${formatINR(v.amount ?? value)} added to your security deposit.`);
      else if (v.status === 'held') onDone(`Your payment of ${formatINR(v.amount ?? value)} was received, but your deposit is being refunded or settled, so NESAM is holding it for review.`);
      else onDone(v.message || 'Your payment is being confirmed. The deposit updates shortly.');
    } catch (e) { setError(friendly((e as Error).message)); } finally { setBusy(false); }
  };

  return (
    <Sheet visible centeredTitle onClose={onClose} title="Pay security deposit" dismissible={!busy && !order}>
      {order ? (
        <View style={styles.web}>
          {Platform.OS === 'web' ? (
            <CheckoutFrame order={order} description="Security deposit" onMessage={(raw) => void onMessage(raw)} />
          ) : (
            <WebView originWhitelist={['*']} source={{ html: checkoutHtml(order, 'Security deposit') }} onMessage={(e) => void onMessage(e.nativeEvent.data)} javaScriptEnabled />
          )}
        </View>
      ) : (
        <>
          {fixed ? (
            <View style={styles.fixed}>
              {remaining > 0 ? (
                <View style={styles.fixedTop}>
                  <Text style={styles.fixedLabel}>Amount to pay</Text>
                  <Text style={styles.fixedValue}>{formatINR(value)}</Text>
                  {value < remaining ? <Text style={styles.fixedNote}>{formatINR(remaining - value)} more will remain after this payment.</Text> : null}
                </View>
              ) : (
                <Text style={styles.done}>Your security deposit is complete. Nothing more to pay.</Text>
              )}
              <Text style={styles.facts}>Mandatory · Refundable · Separate from wallet</Text>
            </View>
          ) : (
            <>
            <TextField label="Amount (₹)" prefix="₹" value={amount} onChangeText={(t) => { setAmount(t.replace(/\D/g, '').slice(0, 6)); setError(''); }} keyboardType="number-pad" placeholder="e.g. 5000" hint={`${formatINR(topupMin)} to ${formatINR(topupMax)} per payment`} editable={!busy} />
            <View style={styles.chips}>
              {[...(remaining >= topupMin && remaining <= topupMax && !QUICK.includes(remaining) ? [remaining] : []), ...QUICK].map((q) => {
                const on = value === q;
                return (
                  <Pressable key={q} onPress={() => { setAmount(String(q)); setError(''); }} accessibilityRole="button" accessibilityState={{ selected: on }} style={[styles.chip, on && styles.chipOn]}>
                    <Text style={[styles.chipText, on && { color: colors.primary }]}>{formatINR(q)}</Text>
                  </Pressable>
                );
              })}
            </View>
            </>
          )}
          <Feedback tone="error" message={error} />
          {fixed && remaining <= 0 ? (
            <Btn title="Close" kind="secondary" full onPress={onClose} />
          ) : (
            <>
              <Btn title={fixed ? 'Pay now' : value >= topupMin ? `Pay ${formatINR(value)}` : 'Continue to payment'} label={value >= topupMin ? `Pay ${formatINR(value)}` : undefined} icon="lock-closed" busy={busy} disabled={value < topupMin} full onPress={() => void pay()} />
              <Text style={styles.secure}>Razorpay · UPI, cards and net banking</Text>
            </>
          )}
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  web: { height: 520, borderRadius: 12, overflow: 'hidden' },
  // One card: the amount, then what kind of money it is along its foot.
  fixed: { marginBottom: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.primaryBorder, overflow: 'hidden' },
  fixedTop: { alignItems: 'center', paddingVertical: 12, paddingHorizontal: 12 },
  fixedLabel: { fontFamily, fontSize: 11.5, color: colors.muted },
  fixedValue: { fontFamily, fontSize: 28, lineHeight: 36, fontWeight: '800', color: colors.ink, letterSpacing: -0.6 },
  fixedNote: { fontFamily, fontSize: 11.5, color: colors.muted, textAlign: 'center' },
  done: { fontFamily, fontSize: 13, color: colors.success, textAlign: 'center', padding: 14 },
  facts: { fontFamily, fontSize: 11.5, fontWeight: '600', color: colors.primary, textAlign: 'center', paddingVertical: 8, paddingHorizontal: 10, backgroundColor: colors.primarySoft },
  secure: { fontFamily, fontSize: 11, color: colors.muted, textAlign: 'center', marginTop: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: { minHeight: 38, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  chipOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  chipText: { fontFamily, fontSize: 13, fontWeight: '600', color: colors.ink },
});
