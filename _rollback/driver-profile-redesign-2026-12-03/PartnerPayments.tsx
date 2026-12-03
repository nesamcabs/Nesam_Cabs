// The driver's own payments to NESAM, on the Wallet page (independent drivers only; a fleet driver settles through the fleet):
//   DuesCard     what is outstanding (cash fares collected, penalties) and "Pay ₹X now"
//   useSecurityRecharge  the refundable security recharge: the office's fixed amount, its card and its payment
// Razorpay Checkout runs in a WebView (phone) or an iframe (web build). Nothing changes until the server verifies the captured
// payment; the cards then show the server's own account of what happened.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { NxBadge, NxButton, NxCardHeading, NxEyebrow, NxFormError, NxInfo, NxRow, NxSheet, NxTextButton } from './primitives';
import { NxDialog } from './Dialog';
import { nx } from '../../theme/nx';
import { formatDateTime, formatINR } from '../../utils/format';
import { useDriverData } from '../../context/DriverData';
import {
  createDepositPayment,
  createDuesPayment,
  duesOutcomeText,
  getDuesSummary,
  parseCheckoutMessage,
  partnerCheckoutHtml,
  partnerPaymentError,
  requestDepositRefund,
  verifyDepositPayment,
  verifyDuesPayment,
  watchDeposit,
  watchDepositPayments,
  watchDepositPolicy,
  type DepositPayment,
  type DepositState,
  type DuesSummary,
  type PartnerOrder,
} from '../../services/partnerPayments';

type Success = { orderId: string; paymentId: string; signature: string };

/** Full-screen Razorpay Checkout for one server order. */
function CheckoutModal({ order, description, onSuccess, onClose }: { order: PartnerOrder | null; description: string; onSuccess: (r: Success) => void; onClose: () => void }) {
  const [warningState, setWarningState] = useState<{ orderId: string; text: string } | null>(null);
  const orderId = order?.orderId ?? '';
  const warning = orderId && warningState?.orderId === orderId ? warningState.text : '';
  const html = useMemo(() => (order ? partnerCheckoutHtml(order, description) : ''), [order, description]);
  const onMessage = useCallback(
    (raw: string) => {
      const m = parseCheckoutMessage(raw);
      if (!m) return;
      if ('ok' in m) return onSuccess(m);
      if ('dismissed' in m) return onClose();
      if (m.fatal) {
        setWarningState(orderId ? { orderId, text: m.reason } : null);
        return undefined;
      }
      // Razorpay keeps its window open after a failed attempt so the driver can retry.
      setWarningState(orderId ? { orderId, text: `${m.reason} You can try again.` } : null);
      return undefined;
    },
    [orderId, onSuccess, onClose],
  );
  return (
    <Modal visible={!!order} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <SafeAreaView style={styles.sheet} edges={['top', 'bottom']}>
        <View style={styles.bar}>
          <Text style={styles.barTitle}>Secure payment</Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close payment" hitSlop={10} style={styles.close}>
            <NxIcon name="close" size={20} color={nx.ink} />
          </Pressable>
        </View>
        {warning ? <NxInfo tone="amber" style={{ marginHorizontal: 16, marginBottom: 8 }}>{warning}</NxInfo> : null}
        {order ? Platform.OS === 'web' ? <CheckoutFrame html={html} onMessage={onMessage} /> : (
          <WebView originWhitelist={['*']} source={{ html, baseUrl: 'https://checkout.razorpay.com' }} onMessage={(e) => onMessage(e.nativeEvent.data)} javaScriptEnabled domStorageEnabled setSupportMultipleWindows={false} style={{ flex: 1 }} />
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}

/** react-native-webview has no browser build: the same page runs in an iframe, and a shim forwards its messages. */
function CheckoutFrame({ html, onMessage }: { html: string; onMessage: (raw: string) => void }) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const shimmed = useMemo(() => html.replace('<head>', '<head><script>window.ReactNativeWebView={postMessage:function(m){parent.postMessage(m,"*")}}</script>'), [html]);
  useEffect(() => {
    const h = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && typeof e.data === 'string') onMessage(e.data);
    };
    window.addEventListener('message', h);
    return () => window.removeEventListener('message', h);
  }, [onMessage]);
  return React.createElement('iframe', { ref: frame, srcDoc: shimmed, title: 'Secure payment', allow: 'payment', style: { border: 0, width: '100%', height: '100%' } });
}

type Msg = { tone: 'green' | 'amber' | 'red' | 'neutral'; text: string } | null;

export function DuesCard() {
  const [summary, setSummary] = useState<DuesSummary | null>(null);
  const [order, setOrder] = useState<PartnerOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const load = useCallback(async () => {
    try {
      setSummary(await getDuesSummary());
    } catch {
      setSummary(null);
    }
  }, []);
  useEffect(() => {
    let active = true;
    getDuesSummary()
      .then((s) => { if (active) setSummary(s); })
      .catch(() => { if (active) setSummary(null); });
    return () => { active = false; };
  }, []);

  const pay = async () => {
    setBusy(true);
    setMsg(null);
    try {
      setOrder(await createDuesPayment());
    } catch (e) {
      setMsg({ tone: 'red', text: partnerPaymentError(e) });
    } finally {
      setBusy(false);
    }
  };
  const done = async (r: Success) => {
    setOrder(null);
    setBusy(true);
    setMsg({ tone: 'neutral', text: 'Confirming your payment…' });
    try {
      const v = await verifyDuesPayment(r.orderId, r.paymentId, r.signature);
      setMsg({ tone: v.status === 'applied' ? 'green' : 'amber', text: duesOutcomeText(v, formatINR) });
      await load();
    } catch (e) {
      setMsg({ tone: 'red', text: partnerPaymentError(e) });
    } finally {
      setBusy(false);
    }
  };

  if (!summary || (summary.payable <= 0 && !msg)) return null;
  return (
    <NxSheet style={styles.dues}>
      <NxCardHeading title="Dues to NESAM" caption="Cash fares you collected and penalties not covered by your earnings" />
      {summary.items.slice(0, 6).map((it, i) => (
        <NxRow key={`${it.label}-${i}`} label={it.label} value={formatINR(it.amount)} />
      ))}
      {summary.payable > 0 ? <NxRow label="Total due" value={formatINR(summary.payable)} strong last /> : null}
      {msg ? <NxInfo tone={msg.tone} style={{ marginTop: 12 }}>{msg.text}</NxInfo> : null}
      {summary.payable > 0 ? (
        <>
          <NxButton title={`Pay ${formatINR(summary.payable)} now`} icon="wallet" loading={busy} onPress={() => void pay()} style={{ marginTop: 14 }} />
          <Text style={styles.fine}>UPI, cards and net banking · Secured by Razorpay</Text>
        </>
      ) : null}
      <CheckoutModal order={order} description="Outstanding dues" onSuccess={(r) => void done(r)} onClose={() => setOrder(null)} />
    </NxSheet>
  );
}

/**
 * The owner driver's security recharge, as in the vendor app: the office fixes the amount and the driver pays what is
 * still due in one payment. `card` shows what is held, `dialogs` must be rendered for `ask` to work.
 */
export function useSecurityRecharge() {
  const { account } = useDriverData();
  const uid = account.driver.id;
  const [deposit, setDeposit] = useState<DepositState | null>(null);
  const [required, setRequired] = useState(0);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const [order, setOrder] = useState<PartnerOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => (uid ? watchDeposit(uid, setDeposit, () => setDeposit(null)) : undefined), [uid]);
  useEffect(() => watchDepositPolicy(setRequired), []);
  // Every recharge payment, listened to only while the history dialog is open.
  const [history, setHistory] = useState(false);
  const [payments, setPayments] = useState<DepositPayment[] | null>(null);
  const [paymentsFailed, setPaymentsFailed] = useState(false);
  useEffect(() => (history && uid ? watchDepositPayments(uid, setPayments, () => setPaymentsFailed(true)) : undefined), [history, uid]);

  // Once a refund is requested or the recharge is settled, only the office changes it.
  const closed = !!deposit && ['Refund requested', 'Refunded', 'Adjusted'].includes(deposit.status);
  const held = deposit && ['Active', 'Refund requested'].includes(deposit.status) ? deposit.amount : 0;
  const remaining = closed ? 0 : Math.max(0, required - held);
  const canRecharge = !!deposit && remaining > 0 && !busy;

  const ask = () => {
    setError('');
    setMsg(null);
    setAsking(true);
  };
  const start = async () => {
    setError('');
    setBusy(true);
    try {
      const next = await createDepositPayment(remaining);
      setAsking(false);
      setOrder(next);
    } catch (e) {
      setError(partnerPaymentError(e));
    } finally {
      setBusy(false);
    }
  };
  const done = async (r: Success) => {
    setOrder(null);
    setBusy(true);
    setMsg({ tone: 'neutral', text: 'Confirming your payment…' });
    try {
      const v = await verifyDepositPayment(r.orderId, r.paymentId, r.signature);
      setMsg(
        v.status === 'credited'
          ? { tone: 'green', text: v.amount ? `${formatINR(v.amount)} added to your security recharge.` : 'Your security recharge is updated.' }
          : v.status === 'held'
            ? { tone: 'amber', text: v.message || 'Your payment was received and is held for NESAM to review.' }
            : { tone: 'neutral', text: v.message || 'Your payment is being confirmed. The recharge updates shortly.' },
      );
    } catch (e) {
      setMsg({ tone: 'red', text: partnerPaymentError(e) });
    } finally {
      setBusy(false);
    }
  };
  const askRefund = () =>
    Alert.alert('Request recharge refund?', 'The recharge is refunded at Full & Final settlement, after account closure, completed duties and clearance of outstanding accounts.', [
      { text: 'Not now', style: 'cancel' },
      {
        text: 'Request refund',
        onPress: () => {
          requestDepositRefund().then(
            () => setMsg({ tone: 'green', text: 'Refund request sent. The office settles it at full & final settlement.' }),
            (e: unknown) => setMsg({ tone: 'red', text: partnerPaymentError(e) }),
          );
        },
      },
    ]);

  const badge = closed
    ? { label: deposit?.status ?? '', tone: 'amber' as const }
    : required
      ? remaining > 0 ? { label: `${formatINR(remaining)} due`, tone: 'red' as const } : { label: 'Paid', tone: 'green' as const }
      : { label: deposit?.status ?? 'Not recorded', tone: deposit?.status === 'Active' ? ('green' as const) : ('neutral' as const) };

  const card = (
    <View style={styles.recharge}>
      <View style={styles.rechargeHead}>
        <NxEyebrow>SECURITY RECHARGE</NxEyebrow>
        <NxBadge label={badge.label} tone={badge.tone} />
      </View>
      <Text style={styles.rechargeValue} numberOfLines={1}>
        {formatINR(held)}
        {required ? <Text style={styles.rechargeOf}> of {formatINR(required)}</Text> : null}
      </Text>
      {!required && !closed && !held ? <Text style={styles.rechargeNote}>NESAM has not set the recharge amount yet.</Text> : null}
      <View style={styles.refund}><NxTextButton title="Recharge history" onPress={() => setHistory(true)} /></View>
      {deposit?.status === 'Active' && deposit.amount > 0 ? <View style={styles.refund}><NxTextButton title="Request recharge refund" onPress={askRefund} /></View> : null}
      {deposit?.status === 'Refund requested' ? <Text style={styles.rechargeNote}>The refund is processed after open duties and outstanding accounts are cleared.</Text> : null}
    </View>
  );

  const dialogs = (
    <>
      {asking ? (
        <NxDialog visible compact onClose={() => setAsking(false)} title="Add to security recharge" locked={busy} footer={<NxButton title="Pay now" accessibilityLabel={`Pay ${formatINR(remaining)}`} loading={busy} disabled={remaining <= 0} onPress={() => void start()} />}>
          <View style={styles.fixed}>
            <View style={styles.fixedTop}>
              <Text style={styles.fixedLabel}>Amount to pay</Text>
              <Text style={styles.fixedValue}>{formatINR(remaining)}</Text>
            </View>
            <Text style={styles.fixedFacts}>Mandatory · Refundable · Separate from wallet</Text>
          </View>
          <NxFormError message={error} />
          <Text style={styles.fine}>Razorpay · UPI, cards and net banking</Text>
        </NxDialog>
      ) : null}
      {history ? (
        <NxDialog visible compact onClose={() => setHistory(false)} title="Recharge history">
          {paymentsFailed ? <NxFormError message="The history could not be loaded. Please try again." /> : null}
          {!paymentsFailed && payments === null ? <Text style={styles.rechargeNote}>Loading…</Text> : null}
          {payments && !payments.length ? <Text style={styles.rechargeNote}>No recharges yet. Your security recharge payments will appear here.</Text> : null}
          {payments?.map((p, i) => (
            <View key={p.id} style={[styles.payRow, i === payments.length - 1 && { borderBottomWidth: 0 }]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.payTitle} numberOfLines={1}>{p.status === 'Added' ? 'Added to your recharge' : 'Held for NESAM review'}</Text>
                <Text style={styles.rechargeNote} numberOfLines={1}>{formatDateTime(p.at)}</Text>
              </View>
              <Text style={[styles.payAmount, p.status === 'Added' && { color: nx.green }]}>{p.status === 'Added' ? '+' : ''}{formatINR(p.amount)}</Text>
            </View>
          ))}
        </NxDialog>
      ) : null}
      <CheckoutModal order={order} description="Security recharge" onSuccess={(r) => void done(r)} onClose={() => setOrder(null)} />
    </>
  );

  return { card, dialogs, ask, canRecharge, message: msg };
}

const styles = StyleSheet.create({
  dues: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 11, marginBottom: 10 },
  recharge: { backgroundColor: nx.white, borderWidth: 1, borderColor: '#E7EAF0', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 11, marginBottom: 10 },
  rechargeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  rechargeValue: { fontSize: 17, lineHeight: 23, fontWeight: '700', letterSpacing: -0.4, color: nx.text, marginTop: 5 },
  rechargeOf: { fontSize: 11, fontWeight: '600', color: nx.faint },
  rechargeNote: { fontSize: 10.5, lineHeight: 15, color: nx.muted, marginTop: 3 },
  refund: { alignSelf: 'flex-start', marginTop: 6 },
  payRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#E7EAF0' },
  payTitle: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: nx.ink },
  payAmount: { fontSize: 14, fontWeight: '700', color: nx.text },
  // The pay popup: one card with the amount, then what kind of money it is along its foot.
  fixed: { borderRadius: 12, borderWidth: 1, borderColor: '#F7CDD3', overflow: 'hidden' },
  fixedTop: { alignItems: 'center', paddingVertical: 12, paddingHorizontal: 12 },
  fixedLabel: { fontSize: 11.5, color: nx.muted },
  fixedValue: { fontSize: 28, lineHeight: 36, fontWeight: '700', letterSpacing: -0.6, color: nx.ink },
  fixedFacts: { fontSize: 11.5, fontWeight: '600', color: nx.red, textAlign: 'center', paddingVertical: 8, paddingHorizontal: 10, backgroundColor: nx.redSoft },
  fine: { marginTop: 6, fontSize: 11.5, color: nx.muted, textAlign: 'center' },
  sheet: { flex: 1, backgroundColor: '#fff' },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  barTitle: { fontSize: 16, fontWeight: '700', color: nx.ink },
  close: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.page },
});
