// The wallet's own page, opened from Profile, in two parts: the security deposit and the wallet balance side by side (the same
// look as the NESAM Driver app), and the activity. Every number is the server's (wallets/vendor_{uid}, wallet_ledger); the app never
// computes a balance. Activity tabs: All · Trips · Payments · Penalties · Payouts.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { useInbox } from '../../context/Inbox';
import { Segmented, Sheet, TextField } from '../../components/ui';
import { DuesPaymentSheet } from '../../components/DuesPaymentSheet';
import { DepositSheet } from '../../components/DepositSheet';
import { WalletRechargeSheet } from '../../components/WalletRechargeSheet';
import { DepositRing } from '../../components/kit/DepositRing';
import { LedgerDownload } from '../../components/LedgerDownload';
import { Badge, Btn, Empty, Eyebrow, Feedback, Grid, Notice, Panel, Small, Tabs, type IconName, type Tone } from '../../components/kit/core';
import { dayTime, rupees } from '../../components/kit/format';
import { flash } from '../../components/kit/flash';
import { minPayout, requestVendorPayout, validateVendorPayout, VendorActionError, withdrawOn } from '../../services/vendorService';
import { subscribeToDepositPayments, type DepositPaymentRecord } from '../../services/partnerOps';
import { auth } from '../../config/firebase';
import { describeDataError } from '../../utils/retry';
import type { LedgerRecord } from '../../types/operations';
import { heldTripMoney } from '../../utils/wallet';
import { partnerRules } from '../../utils/partnerRules';
import type { RootStackParamList, WalletTab } from '../../navigation/types';
import { Page } from '../../components/shell/Page';
import { penaltyTone } from './PenaltyScreen';
import { NesamStrip } from '../../components/kit/NesamStrip';
import { colors, fontFamily } from '../../theme';
import { TdsNote } from '../../components/TdsNote';

const ENTRY: Record<string, { label: string; tab: WalletTab; icon: IconName }> = {
  trip_earning: { label: 'Trip earning', tab: 'Trips', icon: 'swap-horizontal' },
  toll_reimbursement: { label: 'Toll reimbursement', tab: 'Trips', icon: 'swap-horizontal' },
  cash_collected: { label: 'Cash fare collected by your fleet', tab: 'Trips', icon: 'cash-outline' },
  extra_charge: { label: 'Approved extra charges', tab: 'Trips', icon: 'swap-horizontal' },
  penalty_deduction: { label: 'Confirmed penalty', tab: 'Penalties', icon: 'warning-outline' },
  payout: { label: 'Bank payout', tab: 'Payouts', icon: 'business-outline' },
  wallet_recharge: { label: 'Wallet payment', tab: 'Payments', icon: 'add-circle-outline' },
  due_payment: { label: 'Dues payment', tab: 'Payments', icon: 'add-circle-outline' },
  due_payment_held: { label: 'Dues payment · held for review', tab: 'Payments', icon: 'add-circle-outline' },
  office_adjustment: { label: 'NESAM office adjustment', tab: 'Payments', icon: 'swap-horizontal' },
  duty_refund: { label: 'Duty payment refunded', tab: 'Payments', icon: 'swap-horizontal' },
  deposit_transfer: { label: 'Moved to security deposit', tab: 'Payments', icon: 'swap-horizontal' },
  cash_correction: { label: 'Cash record corrected by NESAM', tab: 'Trips', icon: 'swap-horizontal' },
};
const STATUS: Record<string, string> = {
  pending: 'Awaiting customer payment', available: 'Available', reserved: 'Held for payout', completed: 'Completed', cancelled: 'Released', held: 'Held by NESAM for review',
};

function WalletActionTile({ icon, label, onPress, primary, disabled }: { icon: IconName; label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      accessibilityLabel={label}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.walletAction,
        primary && !disabled && styles.walletActionPrimary,
        disabled && styles.walletActionDisabled,
        !disabled && !primary && (pressed || hovered) && styles.walletActionHover,
        !disabled && primary && (pressed || hovered) && styles.walletActionPrimaryHover,
        !disabled && pressed && { transform: [{ scale: 0.985 }] },
      ]}
    >
      <View style={[styles.walletActionIcon, primary && !disabled && styles.walletActionIconPrimary, disabled && styles.walletActionIconDisabled]}>
        <Ionicons name={icon} size={13} color={disabled ? '#8B93A2' : primary ? colors.white : '#2F5BD3'} />
      </View>
      <Text style={[styles.walletActionText, primary && !disabled && { color: colors.white }, disabled && { color: '#8B93A2' }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

/** The Wallet page: money on top, then everything that moved it. */
export function WalletScreen() {
  const asked = useRoute<RouteProp<RootStackParamList, 'Wallet'>>().params?.tab;
  return (
    <Page title="Wallet">
      <View style={styles.page}>
        <WalletOverview />
        <WalletActivity asked={asked} />
      </View>
    </Page>
  );
}

/** What is still to be paid of the security deposit; nothing once the office alone can change it. */
export function depositDue(dep: { status: string; amount: number } | null, policy: { required: boolean; amount: number }): number {
  if (!policy.required || (dep && ['Refund requested', 'Refunded', 'Adjusted'].includes(dep.status))) return 0;
  return Math.max(0, policy.amount - (dep?.status === 'Active' ? dep.amount : 0));
}

/** One of the two equal cards on top of the wallet: a heading, a ring, the amount and one line under it. */
function WalletHalf({ title, ring, value, valueColor, state, stateColor, children }: {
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
      <View style={styles.halfStrip} pointerEvents="none"><NesamStrip height={3} /></View>
      <Text style={styles.halfTitle} numberOfLines={1}>{title}</Text>
      <DepositRing {...ring} />
      <Text style={[styles.halfValue, valueColor ? { color: valueColor } : null]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={[styles.halfState, { color: stateColor }]} numberOfLines={1} adjustsFontSizeToFit>{state}</Text>
      {children}
    </View>
  );
}

/** Withdraw / Pay dues and Recharge, then the security deposit and the wallet balance. */
export function WalletOverview() {
  const d = useVendorData();
  const [sheet, setSheet] = useState<'' | 'payout' | 'dues' | 'recharge' | 'deposit' | 'history'>('');
  const w = d.wallet;
  // A recent trip's money waits before it can be withdrawn (the server refuses it too). Looked at again once a minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const waiting = heldTripMoney(d.ledger, now, partnerRules().withdrawHoldHours);
  // Money paid for cash duties still to be driven stays until they are over (the server holds it too).
  const forDuties = (d.bookings ?? []).reduce((sum, b) => sum + (b.payToConfirm && (b.payToConfirm.status === 'paid' || b.payToConfirm.status === 'covered') && b.status !== 'Completed' && b.status !== 'Cancelled' ? b.payToConfirm.share : 0), 0);
  const withdrawable = Math.max(0, Math.floor(w.available - waiting.held - forDuties));
  const negative = w.available < 0;
  const dep = d.deposit;
  // Once a refund is requested or the deposit is settled, only the office changes it.
  const depositClosed = !!dep && ['Refund requested', 'Refunded', 'Adjusted'].includes(dep.status);
  // The office's mandatory deposit: what is required, what is held, what is still to pay.
  const policy = d.depositPolicy;
  const requiredDeposit = policy.required ? policy.amount : 0;
  const heldDeposit = dep && ['Active', 'Refund requested'].includes(dep.status) ? dep.amount : 0;
  const remainingDeposit = depositDue(dep, policy);
  const depositPct = requiredDeposit > 0 ? Math.min(100, Math.max(0, Math.round((heldDeposit / requiredDeposit) * 100))) : 0;
  const processing = d.dues.filter((x) => ['Due', 'Processing', 'On Hold'].includes(x.status)).length;
  const canWithdraw = withdrawOn() && withdrawable >= minPayout();
  // One red button on top: Withdraw when there is money to take, else Recharge (or Pay dues). The deposit has its own.
  const rechargeFirst = !canWithdraw && !negative;
  const depositTone = depositClosed ? 'amber' : requiredDeposit ? (remainingDeposit > 0 ? 'red' : 'green') : dep?.status === 'Active' ? 'green' : 'neutral';
  const depositColor = { green: colors.success, red: colors.primary, amber: colors.warning, neutral: colors.muted }[depositTone];
  const depositState = depositClosed ? (dep?.status ?? '') : requiredDeposit ? (remainingDeposit > 0 ? `${rupees(remainingDeposit)} due` : 'Paid') : (dep?.status ?? 'Not recorded');

  return (
    <View>
      {d.errors.wallet ? <Notice tone="red" title="Wallet could not load" text={d.errors.wallet} style={{ marginBottom: 14 }} /> : null}
      <View style={styles.actionRow}>
        {negative
          ? <WalletActionTile primary icon="card-outline" label="Pay dues" onPress={() => setSheet('dues')} />
          : <WalletActionTile primary={canWithdraw} icon="arrow-up" label="Withdraw" disabled={!canWithdraw} onPress={() => setSheet('payout')} />}
        <WalletActionTile primary={rechargeFirst} icon="add" label="Recharge" onPress={() => setSheet('recharge')} />
      </View>
      {/* Two cards side by side: the security deposit on the left, the wallet balance on the right. */}
      <View style={styles.pair}>
        <WalletHalf
          title="SECURITY DEPOSIT"
          ring={{
            share: requiredDeposit ? depositPct / 100 : heldDeposit > 0 ? 1 : 0,
            color: depositColor,
            celebrate: !depositClosed && requiredDeposit > 0 && remainingDeposit === 0,
            label: requiredDeposit ? `Security deposit ${depositPct}% funded` : 'Security deposit',
          }}
          value={rupees(heldDeposit)}
          state={depositState}
          stateColor={depositColor}
        />
        <WalletHalf
          title="WALLET BALANCE"
          ring={{ share: 1, color: negative ? colors.danger : colors.info, celebrate: false, still: true, icon: 'wallet-outline', label: 'Wallet balance' }}
          value={negative ? `-${rupees(-w.available)}` : rupees(w.available)}
          valueColor={negative ? colors.danger : undefined}
          state={negative ? 'Amount due' : withdrawOn() ? `Min. withdraw ${rupees(minPayout())}` : 'Withdrawals off'}
          stateColor={negative ? colors.danger : colors.info}
        />
      </View>
      {/* Under the two cards, so both stay the same: the pay button (gone once paid in full) and any note about the deposit. */}
      {remainingDeposit > 0 ? <Btn title={`Pay security deposit ${rupees(remainingDeposit)}`} label={`Pay deposit ${rupees(remainingDeposit)}`} full onPress={() => setSheet('deposit')} style={styles.depositPay} /> : null}
      {!requiredDeposit && !depositClosed && !heldDeposit ? <Text style={styles.halfHint}>NESAM has not set the deposit amount yet.</Text> : null}
      {dep?.status === 'Refund requested' ? <Text style={styles.halfHint}>The refund is processed after open duties and outstanding accounts are cleared.</Text> : null}
      {/* Its own line under the two cards, cut like a ticket: a stub, a row of perforations, then the words. */}
      <Pressable accessibilityRole="button" accessibilityLabel="Deposit history" onPress={() => setSheet('history')} style={({ pressed }) => [styles.ticket, pressed && { opacity: 0.8 }]}>
        <View style={styles.ticketStub}>
          <Ionicons name="time-outline" size={17} color={colors.primary} />
        </View>
        <View style={styles.ticketTear} pointerEvents="none">
          <View style={[styles.ticketNotch, styles.ticketNotchTop]} />
          {[0, 1, 2, 3, 4].map((k) => <View key={k} style={styles.ticketDash} />)}
          <View style={[styles.ticketNotch, styles.ticketNotchBottom]} />
        </View>
        <Text style={styles.ticketText} numberOfLines={1}>Deposit history</Text>
        <View style={styles.ticketGo}>
          <Ionicons name="chevron-forward" size={13} color={colors.white} />
        </View>
      </Pressable>
      {/* Longer explanations sit under the pair, across the full width. */}
      {negative ? (
        <View style={styles.owed} accessibilityRole="alert">
          <View style={styles.owedHead}>
            <View style={styles.owedIcon}><Ionicons name="alert" size={12} color={colors.white} /></View>
            <Text style={styles.owedTitle} numberOfLines={1}>Outstanding amount</Text>
          </View>
          <Text style={styles.owedText}>Cleared from your next earnings, or pay now.</Text>
        </View>
      ) : null}
      {waiting.held > 0 && w.available > 0 ? (
        <View style={styles.heldBanner}>
          <Ionicons name="time-outline" size={13} color={colors.warning} />
          <Text style={styles.heldText}>{rupees(Math.min(waiting.held, w.available))} can be withdrawn after {new Date(waiting.releaseAtMs).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true })}</Text>
        </View>
      ) : null}
      {forDuties > 0 && w.available > 0 ? (
        <View style={styles.heldBanner}>
          <Ionicons name="time-outline" size={13} color={colors.warning} />
          <Text style={styles.heldText}>{rupees(Math.min(forDuties, w.available))} is kept for your cash duties until they are over</Text>
        </View>
      ) : null}
      {w.reserved ? (
        <View style={styles.heldBanner}>
          <Ionicons name="time-outline" size={13} color={colors.warning} />
          <Text style={styles.heldText}>{rupees(w.reserved)} on hold for a pending bank payout</Text>
        </View>
      ) : null}

      {processing ? <Notice tone="neutral" icon="time-outline" title="Adjustment pending" text={`${processing} completed ${processing === 1 ? 'duty needs' : 'duties need'} final bill closure or collection verification.`} style={{ marginTop: 12 }} /> : null}

      {sheet === 'payout' ? <PayoutSheet withdrawable={withdrawable} onClose={() => setSheet('')} /> : null}
      {sheet === 'recharge' ? <WalletRechargeSheet onClose={() => setSheet('')} onDone={(m) => { setSheet(''); flash(m); }} /> : null}
      {sheet === 'deposit' ? <DepositSheet current={heldDeposit} required={requiredDeposit} onClose={() => setSheet('')} onDone={(m) => { setSheet(''); flash(m); }} /> : null}
      {sheet === 'history' ? <DepositHistorySheet onClose={() => setSheet('')} /> : null}
      {sheet === 'dues' ? <DuesPaymentSheet onClose={() => setSheet('')} onDone={(m) => { setSheet(''); flash(m); }} /> : null}
    </View>
  );
}

/** Ledger, penalty notices and bank payouts. `asked`: the tab a link or notification opened. */
export function WalletActivity({ asked }: { asked?: WalletTab }) {
  const navigation = useNavigation();
  const d = useVendorData();
  const { penalties } = useInbox();
  const [tab, setTab] = useState<WalletTab>(asked ?? 'All');
  const [seen, setSeen] = useState(asked);
  if (asked !== seen) { setSeen(asked); if (asked) setTab(asked); }
  const entries = d.ledger.filter((e) => tab === 'All' || (ENTRY[e.type]?.tab ?? 'Trips') === tab);

  return (
    <View>
      <LedgerDownload />
      <View style={{ alignItems: 'center' }}><Eyebrow>TRANSACTION HISTORY</Eyebrow></View>
      <Tabs value={tab} onChange={setTab} style={{ marginTop: 10, marginBottom: 12 }} items={(['All', 'Trips', 'Payments', 'Penalties', 'Payouts'] as WalletTab[]).map((id) => ({ id, label: id, count: id === 'Penalties' ? penalties.length || undefined : undefined }))} />

      {tab === 'Penalties' ? (
        penalties.length ? (
          <View style={{ marginBottom: 18 }}>
            <Grid>
              {penalties.map((p) => (
                // A short card: what it was for and how much, then the duty and time. The full reason is on the notice.
                <Panel key={p.id} onPress={() => navigation.navigate('Penalty', { id: p.id })} label={`Penalty ${rupees(p.amount)}, ${p.category}`} style={styles.penalty}>
                  <View style={styles.between}>
                    <Text style={styles.penaltyReason} numberOfLines={1}>{p.category}</Text>
                    <Text style={styles.penaltyAmount}>{rupees(p.amount)}</Text>
                  </View>
                  <Small lines={1} style={styles.penaltyMeta}>{p.bookingCode || 'General notice'} · {dayTime(p.issuedAt)}</Small>
                  <View style={[styles.between, styles.penaltyFoot]}>
                    <View style={{ flexShrink: 1 }}><Badge label={p.status === 'Pending' && !p.acknowledged ? 'Acknowledgement required' : p.status} tone={penaltyTone(p.status, p.acknowledged)} /></View>
                    <Text style={styles.linkText}>View notice</Text>
                  </View>
                </Panel>
              ))}
            </Grid>
          </View>
        ) : <View style={{ marginBottom: 18 }}><Empty icon="shield-checkmark-outline" title="No penalty notices" text="Notices and office decisions appear here." /></View>
      ) : null}

      {tab === 'Payouts' ? (
        d.payouts.length ? (
          <Panel style={{ marginBottom: 14, padding: 16 }}>
            <View style={{ alignItems: 'center' }}><Eyebrow>BANK PAYOUTS</Eyebrow></View>
            {d.payouts.map((p) => (
              <View key={p.id} style={styles.payRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.payTitle}>{rupees(p.amount)} · {p.method}</Text>
                  <Small>{p.tdsAmount ? `TDS ${rupees(p.tdsAmount)} · Sent ${rupees(p.amount - p.tdsAmount)} · ` : ''}{p.utr ? `UTR ${p.utr} · ` : ''}{p.createdMs ? dayTime(new Date(p.createdMs)) : p.requestedAt}</Small>
                </View>
                <Badge label={p.status} tone={p.status === 'Paid' ? 'green' : p.status === 'Pending' ? 'amber' : p.status === 'Rejected' ? 'red' : 'neutral'} />
              </View>
            ))}
          </Panel>
        ) : <View style={{ marginBottom: 18 }}><Empty icon="business-outline" title="No payout requests yet" text={withdrawOn() ? `You can request a payout once your available balance reaches ${rupees(minPayout())}.` : 'Withdrawals are turned off by NESAM right now.'} /></View>
      ) : null}

      {tab !== 'Penalties' || entries.length ? (
        entries.length ? (
          <Panel style={{ paddingVertical: 4, paddingHorizontal: 6 }}>
            {entries.slice(0, 80).map((e, i) => <LedgerRow key={e.id} e={e} last={i === Math.min(entries.length, 80) - 1} />)}
          </Panel>
        ) : tab !== 'Payouts' ? <Empty icon="receipt-outline" title="No transactions yet" text="Your wallet transactions will appear here." /> : null
      ) : null}

    </View>
  );
}

function LedgerRow({ e, last }: { e: LedgerRecord; last: boolean }) {
  const meta = ENTRY[e.type] ?? { label: e.type.replace(/_/g, ' '), tab: 'Trips' as WalletTab, icon: 'swap-horizontal' as IconName };
  const credit = e.direction === 'credit';
  const tone: Tone = meta.tab === 'Penalties' ? 'red' : meta.tab === 'Payments' ? 'green' : meta.tab === 'Payouts' ? 'blue' : 'neutral';
  const iconBg = { red: '#FFF0EE', green: '#EDF7F1', blue: '#EEF3FB', neutral: '#F6F7F9', amber: '#FFF6E5' }[tone];
  const iconFg = { red: '#B4533F', green: '#3D7D5E', blue: '#4D6E9C', neutral: '#6F7785', amber: '#9A6A2D' }[tone];
  return (
    <Pressable style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.ledger, last && { borderBottomWidth: 0 }, hovered && { backgroundColor: '#FAFAFB' }]} accessibilityLabel={`${meta.label} ${credit ? 'credit' : 'debit'} ${rupees(e.amount)}`}>
      <View style={[styles.ledgerIcon, { backgroundColor: iconBg }]}><Ionicons name={meta.icon} size={17} color={iconFg} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.ledgerTitle} numberOfLines={1}>{meta.label}</Text>
        <Small lines={1}>{[e.bookingCode, dayTime(e.createdAt), STATUS[e.status]].filter(Boolean).join(' · ')}</Small>
      </View>
      <Text style={[styles.ledgerAmount, { color: credit ? colors.success : colors.danger }]}>{credit ? '+' : '−'}{rupees(e.amount)}</Text>
    </Pressable>
  );
}

/** Every security-deposit (recharge) payment: when, how much, and whether it was added or is held for review. */
function DepositHistorySheet({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<DepositPaymentRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return undefined;
    return subscribeToDepositPayments(uid, setList, () => setFailed(true));
  }, []);
  return (
    <Sheet visible onClose={onClose} title="Deposit history">
      {failed ? <Feedback tone="error" message="The history could not be loaded. Please try again." /> : null}
      {!failed && list === null ? <Small>Loading…</Small> : null}
      {list && !list.length ? <Empty icon="receipt-outline" title="No payments yet" text="Your security deposit payments will appear here." /> : null}
      {list?.length ? (
        <Panel style={{ paddingVertical: 4, paddingHorizontal: 6 }}>
          {list.map((p, i) => (
            <View key={p.id} style={[styles.ledger, i === list.length - 1 && { borderBottomWidth: 0 }]}>
              <View style={[styles.ledgerIcon, { backgroundColor: p.status === 'Added' ? '#EDF7F1' : '#FFF6E5' }]}>
                <Ionicons name={p.status === 'Added' ? 'add-circle-outline' : 'time-outline'} size={17} color={p.status === 'Added' ? '#3D7D5E' : '#9A6A2D'} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.ledgerTitle} numberOfLines={1}>Security deposit</Text>
                <Small lines={1}>{[p.at ? dayTime(p.at) : '', p.status === 'Added' ? 'Added to your deposit' : 'Held for NESAM review'].filter(Boolean).join(' · ')}</Small>
              </View>
              <Text style={[styles.ledgerAmount, { color: p.status === 'Added' ? colors.success : colors.text }]}>{p.status === 'Added' ? '+' : ''}{rupees(p.amount)}</Text>
            </View>
          ))}
        </Panel>
      ) : null}
    </Sheet>
  );
}

function PayoutSheet({ withdrawable, onClose }: { withdrawable: number; onClose: () => void }) {
  const { profile } = useVendorData();
  const [amount, setAmount] = useState(String(withdrawable));
  const [method, setMethod] = useState<'UPI' | 'Bank Transfer'>(profile.bankAccountNumber || !profile.upiId ? 'Bank Transfer' : 'UPI');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    const value = Number(amount);
    const invalid = validateVendorPayout(value, withdrawable);
    if (invalid) { setError(invalid); return; }
    if (method === 'UPI' && !profile.upiId) { setError('No UPI ID on file. Contact NESAM support to add one.'); return; }
    if (method === 'Bank Transfer' && !profile.bankAccountNumber) { setError('No bank account on file. Contact NESAM support.'); return; }
    setBusy(true); setError('');
    try {
      await requestVendorPayout(value, withdrawable, method);
      flash('Payout requested. The amount is held until NESAM finance pays it and shares the UTR.');
      onClose();
    } catch (e) { setError(e instanceof VendorActionError ? e.message : describeDataError(e)); } finally { setBusy(false); }
  };
  return (
    <Sheet visible onClose={onClose} title="Request payout" dismissible={!busy}>
      <Small style={{ marginBottom: 14 }}>Available {rupees(withdrawable)} · minimum {rupees(minPayout())}</Small>
      <TextField label="Amount (₹)" value={amount} onChangeText={(t) => setAmount(t.replace(/\D/g, '').slice(0, 8))} keyboardType="number-pad" />
      <Segmented<'UPI' | 'Bank Transfer'> options={[{ value: 'Bank Transfer', label: 'Bank (NEFT/IMPS)' }, { value: 'UPI', label: 'UPI' }]} value={method} onChange={setMethod} />
      <Panel style={{ marginTop: 14, padding: 16, backgroundColor: colors.subtle }}>
        <Eyebrow>PAID TO</Eyebrow>
        {method === 'UPI'
          ? <Text style={styles.payTitle}>{profile.upiId || 'No UPI ID on file'}</Text>
          : <><Text style={[styles.payTitle, { marginTop: 6 }]}>{profile.bankAccountName || 'No account on file'}</Text><Small>{[profile.bankAccountNumber, profile.ifscCode].filter(Boolean).join(' · ')}</Small></>}
      </Panel>
      <TdsNote amount={Number(amount) || 0} />
      <Feedback tone="error" message={error} />
      <Btn title="Confirm request" icon="checkmark" busy={busy} full onPress={() => void submit()} style={{ marginTop: 14 }} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  linkText: { fontFamily, fontSize: 11.5, fontWeight: '700', color: colors.primary, lineHeight: 16 },
  actionRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  walletAction: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#DCE2EC',
    backgroundColor: colors.white,
    shadowColor: '#162033',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  walletActionHover: { backgroundColor: '#F8FAFC', borderColor: '#C5D3F6' },
  walletActionPrimary: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
    shadowColor: colors.primary,
    shadowOpacity: 0.24,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 3,
  },
  walletActionPrimaryHover: { backgroundColor: colors.primaryDark, borderColor: colors.primaryDark },
  walletActionDisabled: {
    backgroundColor: '#F1F4F8',
    borderColor: '#E2E6EE',
    shadowOpacity: 0,
    elevation: 0,
  },
  walletActionIcon: {
    width: 20,
    height: 20,
    borderRadius: 6,
    backgroundColor: '#EEF3FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  walletActionIconPrimary: { backgroundColor: 'rgba(255, 255, 255, 0.20)' },
  walletActionIconDisabled: { backgroundColor: '#E4E8F0' },
  walletActionText: { fontFamily, fontSize: 12.5, lineHeight: 16,fontWeight: '700', color: colors.ink, flexShrink: 1 },
  page: { width: '100%', maxWidth: 760, alignSelf: 'center', gap: 16 },
  pair: { flexDirection: 'row', alignItems: 'stretch', gap: 10, marginBottom: 10 },
  half: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 12,
    shadowColor: '#162033',
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 1,
  },
  halfStrip: { position: 'absolute', top: 0, left: 0, right: 0 },
  halfTitle: { fontFamily, fontSize: 10, lineHeight: 13, fontWeight: '800', letterSpacing: 1, color: colors.muted, textAlign: 'center' },
  halfValue: { fontFamily, fontSize: 18, lineHeight: 23, fontWeight: '700', letterSpacing: -0.4, color: colors.ink, textAlign: 'center' },
  halfState: { fontFamily, fontSize: 11.5, lineHeight: 15, fontWeight: '800', textAlign: 'center' },
  halfHint: { fontFamily, fontSize: 11, lineHeight: 16, color: colors.muted, textAlign: 'center', marginTop: 8 },
  depositPay: { marginBottom: 10 },
  ticket: { flexDirection: 'row', alignItems: 'center', height: 50, borderRadius: 14, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.card, overflow: 'hidden', paddingRight: 12 },
  ticketStub: { width: 52, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  ticketTear: { width: 12, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', gap: 3 },
  ticketDash: { width: 1.5, height: 4, borderRadius: 1, backgroundColor: '#D5D9E0' },
  // Half circles bitten out of the top and bottom edge, in the colour of the page behind.
  ticketNotch: { position: 'absolute', left: 0, width: 12, height: 12, borderRadius: 6, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.bg },
  ticketNotchTop: { top: -7 },
  ticketNotchBottom: { bottom: -7 },
  ticketText: { fontFamily, flex: 1, minWidth: 0, marginLeft: 6, fontSize: 13, fontWeight: '800', color: colors.ink },
  ticketGo: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  owed: { alignItems: 'center', gap: 3, marginTop: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.card },
  owedHead: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  owedIcon: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  owedTitle: { fontFamily, fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: colors.ink },
  owedText: { fontFamily, fontSize: 11, lineHeight: 15, color: colors.muted, textAlign: 'center' },
  heldBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: colors.warningBorder,
  },
  heldText: { flex: 1, fontFamily, fontSize: 11, lineHeight: 15, fontWeight: '600', color: colors.warning },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  penalty: { flexGrow: 1, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 9 },
  penaltyAmount: { fontFamily, fontSize: 16, lineHeight: 21, fontWeight: '700', color: '#C8171D' },
  penaltyReason: { flex: 1, minWidth: 0, fontFamily, fontSize: 12.5, lineHeight: 18, fontWeight: '700', color: colors.ink },
  penaltyMeta: { fontSize: 10.5, lineHeight: 15 },
  penaltyFoot: { marginTop: 7, paddingTop: 7, borderTopWidth: 1, borderTopColor: '#F1F2F5' },
  payRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F1F2F5' },
  payTitle: { fontFamily, fontSize: 13.5, fontWeight: '600', color: colors.ink },
  ledger: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: '#F1F2F5', borderRadius: 8 },
  ledgerIcon: { width: 34, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  ledgerTitle: { fontFamily, fontSize: 13, fontWeight: '500', color: '#6F7785' },
  ledgerAmount: { fontFamily, fontSize: 16, fontWeight: '600' },
});
