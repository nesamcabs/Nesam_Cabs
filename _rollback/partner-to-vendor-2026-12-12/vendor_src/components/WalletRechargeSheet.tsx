// "Recharge" on the Wallet: the partner's own amount, added to the working wallet (not the security deposit), as in the
// NESAM Driver app. The wallet changes only after the server verifies the captured payment
// (functions/src/partnerOps.ts: createWalletRecharge / verifyWalletRecharge).
import React, { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { Text, TextInput } from './kit/Text';
import { Sheet } from './ui';
import { Btn, Feedback } from './kit/core';
import { CheckoutFrame, checkoutHtml } from './DuesPaymentSheet';
import { createWalletRecharge, verifyWalletRecharge, type RechargeOrder } from '../services/partnerOps';
import { partnerRules } from '../utils/partnerRules';
import { formatINR } from '../utils/format';
import { colors, fontFamily } from '../theme';

const QUICK = [200, 500, 1000, 2000];

const friendly = (m: string) =>
  /PAYMENT_NOT_CONFIGURED/.test(m) ? 'Online payment is not switched on yet. Contact the NESAM office to recharge.' : m;

export function WalletRechargeSheet({ onClose, onDone }: { onClose: () => void; onDone: (message: string) => void }) {
  // The smallest and largest single payment are the office's settings.
  const { topupMin, topupMax } = partnerRules();
  const [amount, setAmount] = useState('');
  const [order, setOrder] = useState<RechargeOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const pay = async () => {
    const value = Number(amount);
    if (!Number.isSafeInteger(value) || value < topupMin || value > topupMax) { setError(`Enter an amount from ${formatINR(topupMin)} to ${formatINR(topupMax)}.`); return; }
    setBusy(true); setError('');
    try { setOrder(await createWalletRecharge(value)); }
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
      const v = await verifyWalletRecharge(m.orderId, m.paymentId, m.signature);
      onDone(v.status === 'credited' ? 'Money added to your wallet.' : v.message || 'Your payment is being confirmed. The wallet updates shortly.');
    } catch (e) { setError(friendly((e as Error).message)); } finally { setBusy(false); }
  };

  return (
    <Sheet visible centeredTitle onClose={onClose} title="Recharge wallet" dismissible={!busy && !order}>
      {order ? (
        <View style={styles.web}>
          {Platform.OS === 'web' ? (
            <CheckoutFrame order={order} description="Wallet recharge" onMessage={(raw) => void onMessage(raw)} />
          ) : (
            <WebView originWhitelist={['*']} source={{ html: checkoutHtml(order, 'Wallet recharge') }} onMessage={(e) => void onMessage(e.nativeEvent.data)} javaScriptEnabled />
          )}
        </View>
      ) : (
        <>
          <View style={styles.amountBox}>
            <Text style={[styles.sign, !amount && styles.empty]}>₹</Text>
            <TextInput
              accessibilityLabel="Amount in rupees"
              value={amount}
              onChangeText={(t) => { setAmount(t.replace(/\D/g, '').slice(0, 6)); setError(''); }}
              keyboardType="number-pad"
              placeholder="0"
              placeholderTextColor="#C3C7CF"
              editable={!busy}
              style={[styles.input, { width: Math.max(1, amount.length) * 22 + 6 }]}
            />
          </View>
          <View style={styles.picks}>
            {QUICK.filter((v) => v >= topupMin && v <= topupMax).map((v) => {
              const on = amount === String(v);
              return (
                <Pressable key={v} onPress={() => { setAmount(String(v)); setError(''); }} accessibilityRole="button" accessibilityState={{ selected: on }} style={[styles.pick, on && styles.pickOn]}>
                  <Text style={[styles.pickText, on && { color: colors.primary }]}>{formatINR(v)}</Text>
                </Pressable>
              );
            })}
          </View>
          <Feedback tone="error" message={error} />
          <Btn title={amount ? `Pay ${formatINR(Number(amount))}` : 'Pay'} icon="lock-closed" busy={busy} disabled={!amount} full onPress={() => void pay()} />
          <Text style={styles.secure}>UPI, cards and net banking · Razorpay</Text>
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  web: { height: 520, borderRadius: 12, overflow: 'hidden' },
  // The amount large in the middle, ready amounts under it.
  amountBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2, height: 62, borderRadius: 14, backgroundColor: colors.bg },
  sign: { fontFamily, fontSize: 24, fontWeight: '700', color: colors.ink },
  empty: { color: '#C3C7CF' },
  input: { fontFamily, padding: 0, fontSize: 34, fontWeight: '700', color: colors.ink, textAlign: 'center', ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {}) },
  picks: { flexDirection: 'row', gap: 7, marginTop: 10, marginBottom: 12 },
  pick: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.white },
  pickOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  pickText: { fontFamily, fontSize: 12.5, fontWeight: '700', color: colors.ink },
  secure: { fontFamily, fontSize: 11, color: colors.muted, textAlign: 'center', marginTop: 8 },
});
