// The driver's own payments to NESAM, on the Wallet page (independent drivers only; a fleet driver settles through the fleet):
//   DuesCard     what is outstanding (cash fares collected, penalties) and "Pay ₹X now"
//   useSecurityRecharge  the refundable security recharge: the office's fixed amount, its card and its payment
// Razorpay Checkout runs in a WebView (phone) or an iframe (web build). Nothing changes until the server verifies the captured
// payment; the cards then show the server's own account of what happened.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { NxButton, NxCardHeading, NxFormError, NxInfo, NxRow, NxSheet } from './primitives';
import { NxDialog } from './Dialog';
import { DepositRing } from './DepositRing';
import { NxStrip } from './NxStrip';
import { nx } from '../../theme/nx';
import { formatDateTime, formatINR } from '../../utils/format';
import { useDriverData } from '../../context/DriverData';
import {
  createDepositPayment,
  createDuesPayment,
  createWalletRecharge,
  duesOutcomeText,
  getDuesSummary,
  parseCheckoutMessage,
  partnerCheckoutHtml,
  partnerPaymentError,
  verifyDepositPayment,
  verifyDuesPayment,
  verifyWalletRecharge,
  watchDeposit,
  watchDepositPayments,
  watchDepositPolicy,
  type DepositPayment,
  type DepositState,
  type DuesSummary,
  type PartnerOrder,
} from '../../services/partnerPayments';
import { NO_DEPOSIT_POLICY, requiredDeposit } from '../../utils/depositPriority';
import { partnerRules } from '../../utils/partnerRules';

type Success = { orderId: string; paymentId: string; signature: string };

/** Full-screen Razorpay Checkout for one server order. */
export function CheckoutModal({ order, description, onSuccess, onClose }: { order: PartnerOrder | null; description: string; onSuccess: (r: Success) => void; onClose: () => void }) {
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
    <Modal supportedOrientations={['portrait', 'landscape']} visible={!!order} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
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

/** One of the two equal cards on top of the Wallet page: a heading, a ring, the amount and one line under it. */
export function WalletHalf({ title, ring, value, valueColor, state, stateColor, children }: {
  title: string;
  ring: React.ComponentProps<typeof DepositRing>;
  value: string;
  valueColor?: string;
  state: string;
  stateColor: string;
  children?: React.ReactNode;
}) {
  return (
    <View style={styles.half}>
      <View style={styles.halfStrip} pointerEvents="none"><NxStrip height={3} /></View>
      <Text style={styles.halfTitle} numberOfLines={1}>{title}</Text>
      <DepositRing {...ring} />
      <Text style={[styles.halfValue, valueColor ? { color: valueColor } : null]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={[styles.halfState, { color: stateColor }]} numberOfLines={1} adjustsFontSizeToFit>{state}</Text>
      {children}
    </View>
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
  const [policy, setPolicy] = useState(NO_DEPOSIT_POLICY);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  const [order, setOrder] = useState<PartnerOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => (uid ? watchDeposit(uid, setDeposit, () => setDeposit(null)) : undefined), [uid]);
  useEffect(() => watchDepositPolicy(setPolicy), []);
  const required = requiredDeposit(policy, deposit);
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
          ? { tone: 'green', text: v.amount ? `${formatINR(v.amount)} added to your security deposit.` : 'Your security deposit is updated.' }
          : v.status === 'held'
            ? { tone: 'amber', text: v.message || 'Your payment was received and is held for NESAM to review.' }
            : { tone: 'neutral', text: v.message || 'Your payment is being confirmed. The deposit updates shortly.' },
      );
    } catch (e) {
      setMsg({ tone: 'red', text: partnerPaymentError(e) });
    } finally {
      setBusy(false);
    }
  };

  const badge = closed
    ? { label: deposit?.status ?? '', tone: 'amber' as const }
    : required
      ? remaining > 0 ? { label: `${formatINR(remaining)} due`, tone: 'red' as const } : { label: 'Paid', tone: 'green' as const }
      : { label: deposit?.status ?? 'Not recorded', tone: deposit?.status === 'Active' ? ('green' as const) : ('neutral' as const) };

  const pct = required > 0 ? Math.min(100, Math.max(0, Math.round((held / required) * 100))) : 0;
  const toneColor = { green: nx.green, red: nx.red, amber: nx.amber, neutral: nx.muted }[badge.tone];

  const card = (
    <WalletHalf
      title="SECURITY DEPOSIT"
      ring={{
        share: required ? pct / 100 : held > 0 ? 1 : 0,
        color: toneColor,
        celebrate: !!deposit && !closed && required > 0 && remaining === 0,
        label: required ? `Security deposit ${pct}% funded` : 'Security deposit',
      }}
      value={formatINR(held)}
      state={badge.label}
      stateColor={toneColor}
    />
  );

  // Under the two cards, so both stay the same: the pay button (gone once paid in full) and any note about the deposit.
  const below = (
    <>
      {canRecharge ? <NxButton title={`Pay security deposit ${formatINR(remaining)}`} accessibilityLabel={`Pay deposit ${formatINR(remaining)}`} onPress={ask} style={styles.rechargePay} /> : null}
      {!required && !closed && !held ? <Text style={styles.rechargeHint}>NESAM has not set the deposit amount yet.</Text> : null}
      {deposit?.status === 'Refund requested' ? <Text style={styles.rechargeHint}>The refund is processed after open duties and outstanding accounts are cleared.</Text> : null}
    </>
  );

  // Its own line under the two cards, cut like a ticket: a stub, a row of perforations, then the words.
  const historyRow = (
    <Pressable accessibilityRole="button" accessibilityLabel="Deposit history" onPress={() => setHistory(true)} style={({ pressed }) => [styles.ticket, pressed && { opacity: 0.8 }]}>
      <View style={styles.ticketStub}>
        <NxIcon name="clock" size={17} color={nx.red} />
      </View>
      <View style={styles.ticketTear} pointerEvents="none">
        <View style={[styles.ticketNotch, styles.ticketNotchTop]} />
        {[0, 1, 2, 3, 4].map((k) => <View key={k} style={styles.ticketDash} />)}
        <View style={[styles.ticketNotch, styles.ticketNotchBottom]} />
      </View>
      <Text style={styles.ticketText} numberOfLines={1}>Deposit history</Text>
      <View style={styles.ticketGo}>
        <NxIcon name="chevron" size={13} color={nx.white} strokeWidth={2.4} />
      </View>
    </Pressable>
  );

  const dialogs = (
    <>
      {asking ? (
        <NxDialog visible compact onClose={() => setAsking(false)} title="Pay security deposit" locked={busy} footer={<NxButton title="Pay now" accessibilityLabel={`Pay ${formatINR(remaining)}`} loading={busy} disabled={remaining <= 0} onPress={() => void start()} />}>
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
        <NxDialog visible compact onClose={() => setHistory(false)} title="Deposit history">
          {paymentsFailed ? <NxFormError message="The history could not be loaded. Please try again." /> : null}
          {!paymentsFailed && payments === null ? <Text style={styles.rechargeNote}>Loading…</Text> : null}
          {payments && !payments.length ? <Text style={styles.rechargeNote}>No payments yet. Your security deposit payments will appear here.</Text> : null}
          {payments?.map((p, i) => (
            <View key={p.id} style={[styles.payRow, i === payments.length - 1 && { borderBottomWidth: 0 }]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.payTitle} numberOfLines={1}>{p.status === 'Added' ? 'Added to your deposit' : 'Held for NESAM review'}</Text>
                <Text style={styles.rechargeNote} numberOfLines={1}>{formatDateTime(p.at)}</Text>
              </View>
              <Text style={[styles.payAmount, p.status === 'Added' && { color: nx.green }]}>{p.status === 'Added' ? '+' : ''}{formatINR(p.amount)}</Text>
            </View>
          ))}
        </NxDialog>
      ) : null}
      <CheckoutModal order={order} description="Security deposit" onSuccess={(r) => void done(r)} onClose={() => setOrder(null)} />
    </>
  );

  // `due` stays 0 until the driver's own record has loaded.
  return { card, below, historyRow, dialogs, ask, canRecharge, due: deposit ? remaining : 0, message: msg };
}

const QUICK_AMOUNTS = [200, 500, 1000, 2000];

/** "Recharge" on the Wallet: the driver's own amount, added to the working wallet. `dialogs` must be rendered for `ask`. */
export function useWalletRecharge() {
  const [asking, setAsking] = useState(false);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [order, setOrder] = useState<PartnerOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const { topupMin, topupMax } = partnerRules();

  const ask = () => {
    setAmount('');
    setError('');
    setMsg(null);
    setAsking(true);
  };
  const start = async () => {
    const value = Number(amount);
    if (!Number.isSafeInteger(value) || value < topupMin || value > topupMax) {
      setError(`Enter an amount from ${formatINR(topupMin)} to ${formatINR(topupMax)}.`);
      return;
    }
    setError('');
    setBusy(true);
    try {
      const next = await createWalletRecharge(value);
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
      const v = await verifyWalletRecharge(r.orderId, r.paymentId, r.signature);
      setMsg(
        v.status === 'credited'
          ? { tone: 'green', text: 'Money added to your wallet.' }
          : { tone: 'neutral', text: v.message || 'Your payment is being confirmed. The wallet updates shortly.' },
      );
    } catch (e) {
      setMsg({ tone: 'red', text: partnerPaymentError(e) });
    } finally {
      setBusy(false);
    }
  };

  const dialogs = (
    <>
      {asking ? (
        <NxDialog visible compact centred onClose={() => setAsking(false)} title="Recharge wallet" locked={busy} footer={<NxButton title={amount ? `Pay ${formatINR(Number(amount))}` : 'Pay'} loading={busy} disabled={!amount} onPress={() => void start()} />}>
          <View style={styles.amountBox}>
            <Text style={[styles.amountSign, !amount && styles.amountEmpty]}>₹</Text>
            <TextInput
              accessibilityLabel="Amount in rupees"
              autoComplete="off"
              value={amount}
              onChangeText={(t) => {
                setAmount(t.replace(/\D/g, '').slice(0, 6));
                setError('');
              }}
              keyboardType="number-pad"
              placeholder="0"
              placeholderTextColor="#C3C7CF"
              style={[styles.amountInput, { width: Math.max(1, amount.length) * 22 + 6 }]}
            />
          </View>
          <View style={styles.amountPicks}>
            {QUICK_AMOUNTS.filter((v) => v >= topupMin && v <= topupMax).map((v) => (
              <Pressable
                key={v}
                accessibilityRole="button"
                accessibilityState={{ selected: amount === String(v) }}
                onPress={() => {
                  setAmount(String(v));
                  setError('');
                }}
                style={[styles.amountPick, amount === String(v) && styles.amountPickOn]}
              >
                <Text style={[styles.amountPickText, amount === String(v) && { color: nx.red }]}>{formatINR(v)}</Text>
              </Pressable>
            ))}
          </View>
          <NxFormError message={error} />
          <Text style={styles.fine}>UPI, cards and net banking · Razorpay</Text>
        </NxDialog>
      ) : null}
      <CheckoutModal order={order} description="Wallet recharge" onSuccess={(r) => void done(r)} onClose={() => setOrder(null)} />
    </>
  );

  return { dialogs, ask, busy, message: msg };
}

const styles = StyleSheet.create({
  dues: { borderRadius: 16, borderColor: '#E4E7EC', paddingHorizontal: 15, paddingVertical: 14, marginBottom: 12 },
  half: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    backgroundColor: nx.white,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingTop: 12,
    paddingBottom: 12,
    shadowColor: '#162033',
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 1,
  },
  halfStrip: { position: 'absolute', top: 0, left: 0, right: 0 },
  halfTitle: { fontSize: 10, lineHeight: 13, fontWeight: '800', letterSpacing: 1, color: nx.muted, textAlign: 'center' },
  halfValue: { fontSize: 18, lineHeight: 23, fontWeight: '700', letterSpacing: -0.4, color: nx.ink, textAlign: 'center' },
  halfState: { fontSize: 11.5, lineHeight: 15, fontWeight: '800', textAlign: 'center' },
  rechargePay: { alignSelf: 'stretch', marginBottom: 10 },
  rechargeHint: { fontSize: 11, lineHeight: 16, color: nx.muted, textAlign: 'center', marginTop: 8 },
  rechargeNote: { fontSize: 11, lineHeight: 16, color: nx.muted, marginTop: 10 },
  ticket: { flexDirection: 'row', alignItems: 'center', height: 50, marginBottom: 12, borderRadius: 14, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: nx.white, overflow: 'hidden', paddingRight: 12 },
  ticketStub: { width: 52, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', backgroundColor: nx.redSoft },
  ticketTear: { width: 12, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', gap: 3 },
  ticketDash: { width: 1.5, height: 4, borderRadius: 1, backgroundColor: '#D5D9E0' },
  // Half circles bitten out of the top and bottom edge, in the colour of the page behind.
  ticketNotch: { position: 'absolute', left: 0, width: 12, height: 12, borderRadius: 6, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: nx.page },
  ticketNotchTop: { top: -7 },
  ticketNotchBottom: { bottom: -7 },
  ticketText: { flex: 1, minWidth: 0, marginLeft: 6, fontSize: 13, fontWeight: '800', color: nx.ink },
  ticketGo: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.red },
  // The recharge popup: the amount large in the middle, ready amounts under it.
  amountBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2, height: 62, borderRadius: 14, backgroundColor: nx.page },
  amountSign: { fontSize: 24, fontWeight: '700', color: nx.ink },
  amountEmpty: { color: '#C3C7CF' },
  amountInput: { padding: 0, fontSize: 34, fontWeight: '700', color: nx.ink, textAlign: 'center', ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : {}) },
  amountPicks: { flexDirection: 'row', gap: 7, marginTop: 10, marginBottom: 4 },
  amountPick: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: nx.white },
  amountPickOn: { borderColor: nx.red, backgroundColor: nx.redSoft },
  amountPickText: { fontSize: 12.5, fontWeight: '700', color: nx.ink },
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
