// The wallet, shown on the Profile page in two parts: the working balance with a separate refundable deposit (reference
// qWalletView), and the activity. Every number is the server's (wallets/vendor_{uid}, wallet_ledger); the app never
// computes a balance. Activity tabs: All · Trips · Payments · Penalties · Payouts.
import React, { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { useInbox } from '../../context/Inbox';
import { Segmented, Sheet, TextField } from '../../components/ui';
import { DuesPaymentSheet } from '../../components/DuesPaymentSheet';
import { DepositSheet } from '../../components/DepositSheet';
import { Badge, Btn, Empty, Eyebrow, Feedback, Grid, Notice, Panel, Small, Tabs, TextLink, type IconName, type Tone } from '../../components/kit/core';
import { dayTime, rupees } from '../../components/kit/format';
import { flash } from '../../components/kit/flash';
import { minPayout, requestVendorPayout, validateVendorPayout, VendorActionError, withdrawOn } from '../../services/vendorService';
import { requestDepositRefund, subscribeToDepositPayments, type DepositPaymentRecord } from '../../services/partnerOps';
import { auth } from '../../config/firebase';
import { describeDataError } from '../../utils/retry';
import type { LedgerRecord } from '../../types/operations';
import { heldTripMoney } from '../../utils/wallet';
import { partnerRules } from '../../utils/partnerRules';
import type { WalletTab } from '../../navigation/types';
import { penaltyTone } from './PenaltyScreen';
import { NesamStrip } from '../../components/kit/NesamStrip';
import { colors, fontFamily } from '../../theme';
import { useLayout } from '../../theme/responsive';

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

/** Balance, Withdraw / Pay dues, Recharge and the security deposit. */
export function WalletOverview() {
  const d = useVendorData();
  const { wide } = useLayout();
  const [sheet, setSheet] = useState<'' | 'payout' | 'dues' | 'deposit' | 'history'>('');
  const w = d.wallet;
  // A recent trip's money waits before it can be withdrawn (the server refuses it too). Looked at again once a minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const waiting = heldTripMoney(d.ledger, now, partnerRules().withdrawHoldHours);
  const withdrawable = Math.max(0, Math.floor(w.available - waiting.held));
  const negative = w.available < 0;
  const dep = d.deposit;
  // Once a refund is requested or the deposit is settled, only the office changes it.
  const depositClosed = !!dep && ['Refund requested', 'Refunded', 'Adjusted'].includes(dep.status);
  // The office's mandatory deposit: what is required, what is held, what is still to pay.
  const policy = d.depositPolicy;
  const requiredDeposit = policy.required ? policy.amount : 0;
  const heldDeposit = dep && ['Active', 'Refund requested'].includes(dep.status) ? dep.amount : 0;
  const remainingDeposit = depositClosed ? 0 : Math.max(0, requiredDeposit - heldDeposit);
  const depositPct = requiredDeposit > 0 ? Math.min(100, Math.max(0, Math.round((heldDeposit / requiredDeposit) * 100))) : 0;
  const processing = d.dues.filter((x) => ['Due', 'Processing', 'On Hold'].includes(x.status)).length;
  // One red button at a time: pay what is owed, else complete the recharge, else withdraw.
  const rechargeDue = !negative && remainingDeposit > 0;
  const canWithdraw = withdrawOn() && withdrawable >= minPayout();

  const askRefund = () => Alert.alert('Request recharge refund?', 'The recharge is refunded at Full & Final settlement, after account closure, completed duties and clearance of outstanding accounts.', [
    { text: 'Not now', style: 'cancel' },
    { text: 'Request refund', onPress: () => { requestDepositRefund().then(() => flash('Refund request sent. The office settles it at full & final settlement.'), (e: Error) => flash(e.message, 'error')); } },
  ]);

  return (
    <View>
      {d.errors.wallet ? <Notice tone="red" title="Wallet could not load" text={d.errors.wallet} style={{ marginBottom: 14 }} /> : null}
      <View style={styles.actionRow}>
        {negative
          ? <WalletActionTile primary icon="card-outline" label="Pay dues" onPress={() => setSheet('dues')} />
          : <WalletActionTile primary={canWithdraw && !rechargeDue} icon="arrow-up" label="Withdraw" disabled={!canWithdraw} onPress={() => setSheet('payout')} />}
        <WalletActionTile primary={rechargeDue} icon="add" label="Recharge" disabled={depositClosed} onPress={() => setSheet('deposit')} />
      </View>
      <Grid columns={wide ? 2 : 1} gap={12}>
        <View style={[styles.balance, { flexGrow: 1 }]}>
          <View style={styles.balanceStrip} pointerEvents="none"><NesamStrip height={3} /></View>
          <View>
            <View style={styles.cardHeader}>
              <View style={styles.cardTag}>
                <View style={styles.cardTagDot} />
                <Text style={styles.cardTagText}>WORKING WALLET</Text>
              </View>
              {negative ? (
                <View style={[styles.statusChip, styles.statusChipRed]}>
                  <Text style={[styles.statusChipText, { color: colors.primaryDark }]}>Dues pending</Text>
                </View>
              ) : w.reserved ? (
                <View style={[styles.statusChip, styles.statusChipAmber]}>
                  <Text style={[styles.statusChipText, { color: colors.warning }]}>Payout held</Text>
                </View>
              ) : withdrawOn() ? (
                <View style={styles.statusChip}>
                  <Text style={styles.statusChipText}>Min {rupees(minPayout())}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.balanceValue, negative && { color: colors.danger }]} numberOfLines={1} adjustsFontSizeToFit>{rupees(w.available)}</Text>
            <Small style={styles.balanceHint}>{negative ? 'Outstanding amount. Upcoming earnings are adjusted first, or you can pay now.' : withdrawOn() ? `Available balance · Minimum withdrawal ${rupees(minPayout())}` : 'Available balance · Withdrawals are turned off by NESAM right now'}</Small>
            {waiting.held > 0 && w.available > 0 ? (
              <View style={styles.heldBanner}>
                <Ionicons name="time-outline" size={13} color={colors.warning} />
                <Text style={styles.heldText}>{rupees(Math.min(waiting.held, w.available))} can be withdrawn after {new Date(waiting.releaseAtMs).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true })}</Text>
              </View>
            ) : null}
            {w.reserved ? (
              <View style={styles.heldBanner}>
                <Ionicons name="time-outline" size={13} color={colors.warning} />
                <Text style={styles.heldText}>{rupees(w.reserved)} on hold for a pending bank payout</Text>
              </View>
            ) : null}
          </View>
          <View style={styles.balanceRow}>
            <Mini label="Pending" value={rupees(w.pending)} dotColor={colors.warning} />
            <View style={styles.statDivider} />
            <Mini label="Total paid out" value={rupees(w.paidOut)} dotColor={colors.success} />
          </View>
        </View>

        <View style={[styles.balance, { flexGrow: 1 }]}>
          <View style={styles.balanceStrip} pointerEvents="none"><NesamStrip height={3} /></View>
          <View>
            <View style={styles.cardHeader}>
              <View style={[styles.cardTag, styles.cardTagBlue]}>
                <View style={[styles.cardTagDot, { backgroundColor: colors.info }]} />
                <Text style={[styles.cardTagText, { color: colors.info }]}>SECURITY DEPOSIT</Text>
              </View>
              <Badge
                label={depositClosed ? (dep?.status ?? '') : requiredDeposit ? (remainingDeposit > 0 ? `${rupees(remainingDeposit)} due` : 'Paid') : (dep?.status ?? 'Not recorded')}
                tone={depositClosed ? 'amber' : requiredDeposit ? (remainingDeposit > 0 ? 'red' : 'green') : dep?.status === 'Active' ? 'green' : 'neutral'} />
            </View>
            <View style={styles.depositTop}>
              <Text style={styles.depositValue} numberOfLines={1}>{rupees(heldDeposit)}{requiredDeposit ? <Text style={styles.depositOf}> of {rupees(requiredDeposit)}</Text> : null}</Text>
              {requiredDeposit ? <Text style={[styles.depositPct, remainingDeposit === 0 && { color: colors.success }]}>{depositPct}%</Text> : null}
            </View>
            {requiredDeposit ? (
              <View style={styles.progressTrack} accessibilityLabel={`Security deposit ${depositPct}% funded`}>
                <View style={[styles.progressFill, { width: `${depositPct}%`, backgroundColor: remainingDeposit > 0 ? colors.primary : colors.success }]} />
              </View>
            ) : null}
            {dep?.status === 'Refund requested' ? <Small style={styles.refundNote}>The refund is processed after open duties and outstanding accounts are cleared.</Small> : null}
          </View>
          <View style={styles.depositFooter}>
            <TextLink title="Recharge history" onPress={() => setSheet('history')} />
            {dep?.status === 'Active' && dep.amount > 0 ? <TextLink title="Request recharge refund" onPress={askRefund} /> : null}
          </View>
        </View>
      </Grid>

      {processing ? <Notice tone="neutral" icon="time-outline" title="Adjustment pending" text={`${processing} completed ${processing === 1 ? 'duty needs' : 'duties need'} final bill closure or collection verification.`} style={{ marginTop: 12 }} /> : null}

      {sheet === 'payout' ? <PayoutSheet withdrawable={withdrawable} onClose={() => setSheet('')} /> : null}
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
                  <Small>{p.utr ? `UTR ${p.utr} · ` : ''}{p.createdMs ? dayTime(new Date(p.createdMs)) : p.requestedAt}</Small>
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

function Mini({ label, value, dotColor }: { label: string; value: string; dotColor?: string }) {
  return (
    <View style={styles.miniItem}>
      <View style={styles.miniHead}>
        {dotColor ? <View style={[styles.miniDot, { backgroundColor: dotColor }]} /> : null}
        <Text style={styles.miniLabel} numberOfLines={1}>{label}</Text>
      </View>
      <Text style={styles.miniValue} numberOfLines={1}>{value}</Text>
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
    <Sheet visible onClose={onClose} title="Recharge history">
      {failed ? <Feedback tone="error" message="The history could not be loaded. Please try again." /> : null}
      {!failed && list === null ? <Small>Loading…</Small> : null}
      {list && !list.length ? <Empty icon="receipt-outline" title="No recharges yet" text="Your security deposit payments will appear here." /> : null}
      {list?.length ? (
        <Panel style={{ paddingVertical: 4, paddingHorizontal: 6 }}>
          {list.map((p, i) => (
            <View key={p.id} style={[styles.ledger, i === list.length - 1 && { borderBottomWidth: 0 }]}>
              <View style={[styles.ledgerIcon, { backgroundColor: p.status === 'Added' ? '#EDF7F1' : '#FFF6E5' }]}>
                <Ionicons name={p.status === 'Added' ? 'add-circle-outline' : 'time-outline'} size={17} color={p.status === 'Added' ? '#3D7D5E' : '#9A6A2D'} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.ledgerTitle} numberOfLines={1}>Security deposit recharge</Text>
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
  balance: {
    overflow: 'hidden',
    justifyContent: 'space-between',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    borderRadius: 16,
    paddingHorizontal: 15,
    paddingTop: 15,
    paddingBottom: 14,
    shadowColor: '#162033',
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 1,
  },
  balanceStrip: { position: 'absolute', top: 0, left: 0, right: 0 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  cardTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 999,
    backgroundColor: '#FFF1F3',
    borderWidth: 1,
    borderColor: '#FAD0D7',
  },
  cardTagBlue: { backgroundColor: colors.infoSoft, borderColor: colors.infoBorder },
  cardTagDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.primary },
  cardTagText: { fontFamily, fontSize: 10, lineHeight: 13, fontWeight: '700', letterSpacing: 0.8, color: '#C81E33' },
  statusChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: '#E4E7EC',
  },
  statusChipRed: { backgroundColor: '#FFF1F3', borderColor: '#FAD0D7' },
  statusChipAmber: { backgroundColor: colors.warningSoft, borderColor: colors.warningBorder },
  statusChipText: { fontFamily, fontSize: 10, lineHeight: 14, fontWeight: '700', color: colors.text },
  balanceValue: { fontFamily, fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -0.9, color: colors.ink, marginTop: 11 },
  balanceHint: { fontSize: 11.5, lineHeight: 17, color: colors.muted, marginTop: 3 },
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
  balanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: '#E9ECF1',
    borderRadius: 12,
    marginTop: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  statDivider: { width: 1, height: 28, backgroundColor: '#E2E6EE', marginHorizontal: 10 },
  miniItem: { flex: 1, minWidth: 0, gap: 2 },
  miniHead: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  miniDot: { width: 6, height: 6, borderRadius: 3 },
  miniLabel: { fontFamily, fontSize: 10.5, lineHeight: 14, fontWeight: '500', color: colors.muted },
  miniValue: { fontFamily, fontSize: 14, lineHeight: 19, fontWeight: '700', color: colors.ink },
  depositTop: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginTop: 12 },
  depositOf: { fontSize: 12.5, fontWeight: '500', color: colors.muted },
  depositValue: { fontFamily, fontSize: 22, lineHeight: 27, fontWeight: '700', color: colors.ink, letterSpacing: -0.5 },
  depositPct: { fontFamily, fontSize: 12, lineHeight: 16, fontWeight: '700', color: '#C81E33' },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: '#EEF1F6',
    overflow: 'hidden',
    marginTop: 10,
  },
  progressFill: { height: '100%', borderRadius: 999 },
  refundNote: { marginTop: 10, fontSize: 11, lineHeight: 16, color: colors.warning },
  depositFooter: {
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  penalty: { flexGrow: 1, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 9 },
  penaltyAmount: { fontFamily, fontSize: 16, lineHeight: 21, fontWeight: '700', color: '#B81C2A' },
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
