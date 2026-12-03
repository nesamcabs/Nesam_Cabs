// Earnings & Wallet: one page for the driver's money. The balance and the payout action sit on top, then what was credited
// (7-day chart and totals), what is still under settlement review, and one activity list for trip
// payouts, wallet ledger entries and payout requests. Every figure comes from the server's wallet ledger
// (wallets/driver_{uid}, wallet_ledger, payout_requests); the phone only sums what the server credited.
import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/nx/Text';
import { useDriverData } from '../context/DriverData';
import { NxScreen, useShell } from '../components/nx/Shell';
import { useLayout } from '../components/nx/layout';
import { NxDialog } from '../components/nx/Dialog';
import { NxIcon, type NxIconName } from '../components/nx/Icon';
import { NxBadge, NxButton, NxCardHeading, NxEmpty, NxField, NxFormError, NxInfo, NxListItem, NxPills, NxRow, NxSheet, isHovered, placeName } from '../components/nx/primitives';
import { NxStrip } from '../components/nx/NxStrip';
import { payoutLabel } from '../components/nx/tripFormat';
import { DuesCard, useSecurityRecharge } from '../components/nx/PartnerPayments';
import { goTab } from '../navigation/navItems';
import { DriverActionError, minPayout, requestPayout, validatePayoutAmount, withdrawOn } from '../services/driverService';
import { last7Days, summarizeEarnings, tripEarningStatus } from '../utils/ledger';
import { AreaSwitch } from '../components/nx/AreaSwitch';
import { type DutyArea, dutyAreaOf } from '../utils/dutyArea';
import { formatINR } from '../utils/format';
import { formatDate, formatDateTime12 } from '../utils/time';
import { describeError } from '../utils/retry';
import { nx } from '../theme/nx';

const TRIP_STATUS: Record<string, string> = { pending: 'Awaiting payment', available: 'In wallet', reserved: 'Held for payout', completed: 'Paid out', cancelled: 'Reversed' };
const ENTRY_LABEL: Record<string, string> = {
  trip_earning: 'Trip earning',
  toll_reimbursement: 'Toll reimbursement',
  extra_charge: 'Approved extra charges',
  cash_collected: 'Cash fare you collected',
  payout: 'Payout',
  penalty: 'Penalty',
  office_adjustment: 'NESAM office adjustment',
};
const ENTRY_STATUS: Record<string, string> = {
  pending: 'Awaiting customer payment',
  available: 'Available',
  reserved: 'Held for payout',
  completed: 'Completed',
  cancelled: 'Released',
};
const ENTRY_ICON: Record<string, NxIconName> = { trip_earning: 'car', toll_reimbursement: 'trip', cash_collected: 'wallet', payout: 'bank', penalty: 'alert' };

type Activity = 'trips' | 'ledger' | 'payouts';
/** Rows shown before "Show all"; the full list is capped at the server's latest entries. */
const PREVIEW = 6;
const MAX_ROWS = 50;

/** "₹850", "₹4.9k", "₹1.2L": short enough to sit above a chart bar on a phone. */
function compactINR(v: number): string {
  const trim = (n: number) => n.toFixed(1).replace(/\.0$/, '');
  if (v >= 100000) return `₹${trim(v / 100000)}L`;
  if (v >= 1000) return `₹${v >= 10000 ? Math.round(v / 1000) : trim(v / 1000)}k`;
  return `₹${Math.round(v)}`;
}

/** "8 Nov – 14 Nov": the seven days the chart covers, ending today. */
function weekRange(now = new Date()): string {
  const fmt = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  return `${fmt(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6))} – ${fmt(now)}`;
}

/** Earnings: what was credited (7-day chart and totals), what is under settlement review, and the trip activity. */
export function EarningsScreen() {
  const { account, wallet, walletError, completedTrips, autoOrBike } = useDriverData();
  const { dashboard } = useLayout();
  const [picked, setPicked] = useState<DutyArea>('Local');
  // An auto or a bike takes local rides only: no switch, everything is shown.
  const area = autoOrBike ? null : picked;

  if (account.driver.vendorId) {
    return (
      <NxScreen>
        <NxEmpty icon="wallet" title="Paid by your fleet" message={`${account.driver.vendorName || 'Your fleet operator'} receives the settlement for your trips and pays you directly, so NESAM keeps no wallet balance for you.`} />
      </NxScreen>
    );
  }

  const openWallet = <NxButton title="Open wallet" icon="wallet" variant="secondary" trailingIcon="arrow" onPress={() => goTab('Profile')} />;
  return (
    <NxScreen>
      {walletError ? (
        <NxInfo tone="red" style={styles.pageNote}>
          {walletError}
        </NxInfo>
      ) : null}
      {wallet.available < 0 ? (
        <NxInfo tone="amber" style={styles.pageNote}>
          Cash fares you collected exceed your earnings; upcoming earnings settle this first.
        </NxInfo>
      ) : null}
      {area ? (
        <AreaSwitch
          value={area}
          counts={{ Local: completedTrips.filter((t) => dutyAreaOf(t) === 'Local').length, Outstation: completedTrips.filter((t) => dutyAreaOf(t) === 'Outstation').length }}
          onChange={setPicked}
        />
      ) : null}
      {dashboard ? (
        <View style={styles.columns}>
          <View style={styles.mainCol}>
            <EarningsCard area={area} />
            <ActivityCard area={area} />
          </View>
          <View style={styles.sideCol}>
            <ReviewCard area={area} />
            {openWallet}
          </View>
        </View>
      ) : (
        <>
          <EarningsCard area={area} />
          <ReviewCard area={area} />
          <ActivityCard area={area} />
          {openWallet}
        </>
      )}
    </NxScreen>
  );
}

/** The owner-driver's wallet on the Profile page: withdraw and recharge, the two balances and dues. */
export function WalletSections() {
  const { account, walletError } = useDriverData();
  if (account.driver.vendorId) return null;
  return (
    <View>
      {walletError ? (
        <NxInfo tone="red" style={styles.walletNote}>
          {walletError}
        </NxInfo>
      ) : null}
      <WalletOverview />
      <DuesCard />
    </View>
  );
}

// ── Balance ─────────────────────────────────────────────────────────────────

/** The NESAM Partner wallet layout: Withdraw and Recharge tiles on top, then Working Wallet and Security Recharge. */
function WalletOverview() {
  const { wallet } = useDriverData();
  const recharge = useSecurityRecharge();
  const [open, setOpen] = useState(false);
  const withdrawable = Math.max(0, Math.floor(wallet.available));
  const canWithdraw = withdrawOn() && withdrawable >= minPayout();
  const negative = wallet.available < 0;
  // One red button at a time: what is owed has its own button below, else the recharge, else withdraw.
  const rechargeFirst = recharge.canRecharge && !negative;
  return (
    <>
      <View style={styles.walletActions}>
        <WalletAction icon="arrow" turn label="Withdraw" primary={canWithdraw && !rechargeFirst} disabled={!canWithdraw} onPress={() => setOpen(true)} />
        <WalletAction icon="plus" label="Recharge" primary={rechargeFirst} disabled={!recharge.canRecharge} onPress={recharge.ask} />
      </View>
      <View style={styles.balance}>
        <View style={styles.balanceStrip} pointerEvents="none"><NxStrip height={3} /></View>
        <View style={styles.balanceHeader}>
          <View style={styles.walletTag}>
            <View style={styles.walletTagDot} />
            <Text style={styles.walletTagText}>WORKING WALLET</Text>
          </View>
          {negative ? (
            <View style={[styles.statusChip, styles.statusChipRed]}>
              <Text style={[styles.statusChipText, { color: nx.redDark }]}>Dues pending</Text>
            </View>
          ) : wallet.reserved ? (
            <View style={[styles.statusChip, styles.statusChipAmber]}>
              <Text style={[styles.statusChipText, { color: nx.amber }]}>Payout held</Text>
            </View>
          ) : withdrawOn() ? (
            <View style={styles.statusChip}>
              <Text style={styles.statusChipText}>Min {formatINR(minPayout())}</Text>
            </View>
          ) : null}
        </View>
        <Text style={[styles.balanceValue, negative && { color: nx.red }]} numberOfLines={1} adjustsFontSizeToFit>
          {formatINR(wallet.available)}
        </Text>
        <Text style={styles.balanceHint}>
          {negative ? 'Cash fares you collected exceed your earnings. Upcoming earnings settle this first, or you can pay below.' : withdrawOn() ? `Available balance · Minimum withdrawal ${formatINR(minPayout())}` : 'Available balance · Withdrawals are turned off by NESAM right now'}
        </Text>
        {wallet.reserved ? (
          <View style={styles.heldBanner}>
            <NxIcon name="clock" size={13} color={nx.amber} />
            <Text style={styles.reserved}>{formatINR(wallet.reserved)} on hold for a pending bank payout</Text>
          </View>
        ) : null}
        <View style={styles.figures}>
          <Figure label="Pending" value={wallet.pending} dotColor={nx.amber} />
          <View style={styles.figureDivider} />
          <Figure label="Total paid out" value={wallet.paidOut} dotColor={nx.green} />
          <View style={styles.figureDivider} />
          <Figure label="Cash collected" value={wallet.cashCollected} dotColor="#2F5BD3" />
        </View>
      </View>
      {recharge.card}
      {recharge.message ? <NxInfo tone={recharge.message.tone} style={styles.walletNote}>{recharge.message.text}</NxInfo> : null}
      {recharge.dialogs}
      {open ? <PayoutDialog key="payout" withdrawable={withdrawable} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** One wallet action tile on Profile: a tinted icon badge beside the label; `turn` points the arrow up. */
function WalletAction({ icon, turn, label, primary, disabled, onPress }: { icon: NxIconName; turn?: boolean; label: string; primary?: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={(s) => [
        styles.walletAction,
        primary && !disabled && styles.walletActionPrimary,
        disabled && styles.walletActionOff,
        !disabled && !primary && (s.pressed || isHovered(s)) && styles.walletActionHover,
        !disabled && primary && (s.pressed || isHovered(s)) && styles.walletActionPrimaryHover,
        !disabled && s.pressed && { transform: [{ scale: 0.985 }] },
      ]}
    >
      <View style={[styles.walletActionIcon, primary && !disabled && styles.walletActionIconPrimary, disabled && styles.walletActionIconOff]}>
        <View style={turn ? styles.turnUp : undefined}><NxIcon name={icon} size={13} color={disabled ? nx.faint : primary ? nx.white : '#2F5BD3'} strokeWidth={2.2} /></View>
      </View>
      <Text style={[styles.walletActionText, primary && !disabled && { color: nx.white }, disabled && { color: nx.faint }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

function Figure({ label, value, dotColor }: { label: string; value: number; dotColor?: string }) {
  return (
    <View style={styles.figure}>
      <View style={styles.figureHead}>
        {dotColor ? <View style={[styles.figureDot, { backgroundColor: dotColor }]} /> : null}
        <Text style={styles.figureLabel} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Text style={styles.figureValue} numberOfLines={1} adjustsFontSizeToFit>
        {formatINR(value)}
      </Text>
    </View>
  );
}

// ── Credited earnings ───────────────────────────────────────────────────────

/** The completed trips and ledger entries of the open side; everything when there is no switch. */
function useAreaData(area: DutyArea | null) {
  const { completedTrips, upcomingTrips, cancelledTrips, ledger } = useDriverData();
  return useMemo(() => {
    if (!area) return { trips: completedTrips, credited: ledger, entries: ledger };
    const sides = new Map([...completedTrips, ...upcomingTrips, ...cancelledTrips].map((t) => [t.id, dutyAreaOf(t)]));
    return {
      trips: completedTrips.filter((t) => dutyAreaOf(t) === area),
      credited: ledger.filter((e) => sides.get(e.bookingId) === area),
      // A payout or an office entry belongs to no trip, so the ledger list keeps it on both sides.
      entries: ledger.filter((e) => (sides.get(e.bookingId) ?? area) === area),
    };
  }, [area, completedTrips, upcomingTrips, cancelledTrips, ledger]);
}

function EarningsCard({ area }: { area: DutyArea | null }) {
  const { credited } = useAreaData(area);
  const { phone } = useLayout();
  const earnings = useMemo(() => summarizeEarnings(credited), [credited]);
  const days = useMemo(() => last7Days(credited), [credited]);
  const max = Math.max(0, ...days.map((d) => d.amount));
  const stats: [string, number][] = [
    ['Today', earnings.todayEarnings],
    ['This month', earnings.thisMonthEarnings],
    ['Lifetime', earnings.lifetimeEarnings],
    ['Toll refunds', earnings.tollReimbursements],
  ];
  return (
    <NxSheet>
      <NxCardHeading title="Credited earnings" right={<NxBadge label="Credited" tone="green" icon="check" />} />
      <View style={styles.summary}>
        <View style={styles.summaryHero}>
          <Text style={styles.summaryLabel} numberOfLines={1}>Last 7 days</Text>
          <Text style={styles.summaryValue} numberOfLines={1} adjustsFontSizeToFit>{formatINR(earnings.thisWeekEarnings)}</Text>
          <Text style={styles.summarySub} numberOfLines={1}>{weekRange()}</Text>
        </View>
        <View style={styles.summaryLines}>
          {stats.map(([label, value], i) => (
            <View key={label} style={[styles.summaryLine, i === stats.length - 1 && { borderBottomWidth: 0 }]}>
              <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
              <Text style={styles.statValue} numberOfLines={1}>{formatINR(value)}</Text>
            </View>
          ))}
        </View>
      </View>
      <View
        style={[styles.chart, phone ? { height: 104, gap: 4 } : { height: 144, gap: 10 }]}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Credited daily earnings: ${days.map((d) => `${d.label} ${formatINR(d.amount)}`).join(', ')}`}
      >
        {days.map((d, i) => {
          const today = i === days.length - 1;
          return (
            <View key={d.key} style={styles.col}>
              <Text style={[styles.barValue, today && { color: nx.red }]} numberOfLines={1}>
                {d.amount > 0 ? compactINR(d.amount) : ' '}
              </Text>
              <View style={styles.track}>
                <View style={[styles.bar, today && styles.barNow, { height: `${max > 0 ? Math.max(3, (d.amount / max) * 100) : 3}%` }]} />
              </View>
              <Text style={[styles.day, today && styles.dayNow]} numberOfLines={1}>
                {today ? 'Today' : d.label}
              </Text>
            </View>
          );
        })}
        {max === 0 ? (
          <View style={styles.chartEmpty} pointerEvents="none">
            <Text style={styles.chartEmptyText}>No credited earnings in the last 7 days</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.note}>Earnings are credited once NESAM verifies the trip fare. Approved toll receipts on non-cash trips are reimbursed.</Text>
    </NxSheet>
  );
}

// ── Under settlement review ─────────────────────────────────────────────────

function ReviewCard({ area }: { area: DutyArea | null }) {
  const { ledger } = useDriverData();
  const { trips: completedTrips } = useAreaData(area);
  const { openSupport } = useShell();
  // Completed trips whose earning is not credited yet, or is credited but waiting for the customer's payment.
  const waiting = completedTrips.filter((t) => {
    if (t.fleetTrip) return false;
    const status = tripEarningStatus(ledger, t.id);
    return status === '' || status === 'pending';
  });
  const total = waiting.reduce((s, t) => s + (t.payoutRecorded ? t.driverEarnings : 0), 0);
  return (
    <NxSheet>
      <NxCardHeading
        title="Under settlement review"
        caption={waiting.length ? `${waiting.length} completed trip${waiting.length === 1 ? '' : 's'} awaiting approval` : 'No trips waiting for approval'}
        right={<Text style={styles.total}>{formatINR(total)}</Text>}
      />
      <Text style={styles.note}>Quoted driver payouts. Closing a trip does not mark its payment as received; earnings move to your balance once NESAM verifies the customer’s payment.</Text>
      <NxButton title="Get settlement help" icon="help" variant="secondary" compact onPress={() => openSupport()} style={{ marginTop: 12 }} />
    </NxSheet>
  );
}

// ── Activity: trip payouts, ledger, payout requests ─────────────────────────

function ActivityCard({ area }: { area: DutyArea | null }) {
  const { account, ledger, payouts } = useDriverData();
  const { trips: areaTrips, credited, entries: areaEntries } = useAreaData(area);
  const earnings = useMemo(() => summarizeEarnings(credited), [credited]);
  const [tab, setTab] = useState<Activity>('trips');
  const [all, setAll] = useState(false);
  const choose = (t: Activity) => {
    setTab(t);
    setAll(false);
  };

  const trips = areaTrips.slice(0, MAX_ROWS);
  const entries = areaEntries.slice(0, MAX_ROWS);
  const count = tab === 'trips' ? trips.length : tab === 'ledger' ? entries.length : payouts.length;
  const limit = all ? count : PREVIEW;

  let body: React.ReactNode;
  if (count === 0) {
    body = (
      <Text style={styles.empty}>
        {tab === 'trips' ? 'Finished trips and their payouts appear here.' : tab === 'ledger' ? 'Earnings, cash collected and payouts recorded by NESAM appear here.' : 'No payout requests yet.'}
      </Text>
    );
  } else if (tab === 'trips') {
    const shown = trips.slice(0, limit);
    body = shown.map((t, i) => {
      const status = tripEarningStatus(ledger, t.id);
      return (
        <NxListItem
          key={t.id}
          icon="car"
          title={`${placeName(t.pickup.address)} → ${placeName(t.drop.address)}`}
          caption={`${t.bookingId} · ${t.completedAt ? formatDate(t.completedAt) : t.scheduledDate}`}
          value={t.payoutRecorded && !t.fleetTrip ? `+${payoutLabel(t)}` : payoutLabel(t)}
          valueColor={t.payoutRecorded ? nx.green : nx.muted}
          valueCaption={t.fleetTrip ? 'Settled by fleet' : status ? TRIP_STATUS[status] || status : 'Not credited yet'}
          last={i === shown.length - 1}
        />
      );
    });
  } else if (tab === 'ledger') {
    const shown = entries.slice(0, limit);
    body = shown.map((e, i) => (
      <NxListItem
        key={e.id}
        icon={ENTRY_ICON[e.type] ?? 'wallet'}
        title={`${ENTRY_LABEL[e.type] ?? e.type}${e.bookingCode ? ` · ${e.bookingCode}` : ''}`}
        caption={[e.createdAt ? formatDateTime12(e.createdAt) : '', ENTRY_STATUS[e.status] ?? ''].filter(Boolean).join(' · ')}
        value={`${e.direction === 'debit' ? '−' : '+'}${formatINR(e.amount)}`}
        valueColor={e.direction === 'debit' ? nx.red : nx.green}
        strike={e.status === 'cancelled'}
        last={i === shown.length - 1}
      />
    ));
  } else {
    const shown = payouts.slice(0, limit);
    body = shown.map((po, i) => (
      <NxListItem
        key={po.id}
        icon="bank"
        title={`${po.method} · ${formatINR(po.amount)}`}
        caption={[po.details, `Requested ${po.requestedAt}`, po.utr ? `UTR ${po.utr}` : '', po.processedAt ? `Processed ${formatDateTime12(po.processedAt)}` : ''].filter(Boolean).join(' · ')}
        right={<NxBadge label={po.status} tone={po.status === 'Paid' ? 'green' : po.status === 'Pending' || po.status === 'Deferred' ? 'amber' : 'neutral'} />}
        last={i === shown.length - 1}
      />
    ));
  }

  const caption =
    tab === 'trips'
      ? `${earnings.totalTripsCompleted} credited · tolls ${formatINR(earnings.tollReimbursements)}`
      : tab === 'ledger'
        ? 'Credits and debits recorded by NESAM'
        : 'Reviewed by NESAM finance';

  return (
    <NxSheet>
      <NxCardHeading title="Activity" caption={caption} />
      <NxPills<Activity>
        label="Activity type"
        value={tab}
        onChange={choose}
        fill
        style={styles.tabs}
        options={[
          { value: 'trips', label: `Trips (${trips.length})` },
          { value: 'ledger', label: `Ledger (${entries.length})` },
          { value: 'payouts', label: `Payouts (${payouts.length})` },
        ]}
      />
      {body}
      {count > PREVIEW ? <NxButton title={all ? 'Show less' : `Show all ${count}`} variant="secondary" compact onPress={() => setAll((v) => !v)} style={{ marginTop: 14 }} /> : null}
      {tab === 'ledger' ? <Text style={[styles.note, { marginTop: 14 }]}>Driver ID {account.driver.id.slice(0, 8).toUpperCase()}</Text> : null}
    </NxSheet>
  );
}

// ── Payout request dialog ───────────────────────────────────────────────────

function PayoutDialog({ withdrawable, onClose }: { withdrawable: number; onClose: () => void }) {
  const { account } = useDriverData();
  const { bank } = account;
  const [amount, setAmount] = useState(String(withdrawable));
  const [method, setMethod] = useState<'UPI' | 'Bank Transfer'>(bank.accountNumber || !bank.upiId ? 'Bank Transfer' : 'UPI');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async () => {
    const value = Number(amount);
    const invalid = validatePayoutAmount(value, withdrawable);
    if (invalid) return setError(invalid);
    // The server pays only to the account saved in the profile.
    if (method === 'UPI' && !bank.upiId) return setError('No UPI ID in your profile. Add one from Profile first.');
    if (method === 'Bank Transfer' && !bank.accountNumber) return setError('No bank account in your profile. Add one from Profile first.');
    setSubmitting(true);
    setError('');
    try {
      await requestPayout(value, withdrawable, method);
      setDone(true);
    } catch (e) {
      setError(e instanceof DriverActionError ? e.message : describeError(e, 'Could not submit the payout request.'));
    } finally {
      setSubmitting(false);
    }
    return undefined;
  };

  return (
    <NxDialog
      visible
      onClose={onClose}
      eyebrow={`Available ${formatINR(withdrawable)} · minimum ${formatINR(minPayout())}`}
      title={done ? 'Payout requested' : 'Request payout'}
      locked={submitting}
      footer={
        done ? (
          <NxButton title="Done" trailingIcon="check" onPress={onClose} />
        ) : (
          <NxButton title={submitting ? 'Submitting…' : 'Confirm request'} trailingIcon="check" loading={submitting} onPress={() => void submit()} />
        )
      }
    >
      {done ? (
        <NxInfo tone="green" icon="check" style={{ marginTop: 0 }}>
          Payout request submitted. The amount is held from your balance until NESAM finance pays it.
        </NxInfo>
      ) : (
        <>
          <NxField
            label="Amount (₹)"
            value={amount}
            onChangeText={(t) => {
              setAmount(t.replace(/\D/g, '').slice(0, 7));
              setError('');
            }}
            keyboardType="number-pad"
            style={{ marginTop: 0 }}
          />
          <View style={{ marginTop: 16 }}>
            <NxPills<'UPI' | 'Bank Transfer'>
              label="Payout method"
              value={method}
              onChange={setMethod}
              style={{ marginBottom: 6 }}
              options={[
                { value: 'Bank Transfer', label: 'Bank (NEFT/IMPS)' },
                { value: 'UPI', label: 'UPI' },
              ]}
            />
          </View>
          <NxRow
            label="Paid to"
            value={method === 'UPI' ? bank.upiId || 'No UPI ID in your profile' : bank.accountNumber ? `${bank.accountHolder} · A/c ••••${bank.accountNumber.slice(-4)}` : bank.accountHolder || 'No account on file'}
          />
          {method === 'Bank Transfer' && bank.accountNumber ? <NxRow label="IFSC" value={bank.ifsc} last /> : null}
          <NxFormError message={error} />
        </>
      )}
    </NxDialog>
  );
}

const styles = StyleSheet.create({
  pageNote: { marginTop: 0, marginBottom: 16 },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: 20 },
  mainCol: { flex: 1.5, minWidth: 0 },
  sideCol: { flex: 1, minWidth: 0 },
  total: { fontSize: 18, fontWeight: '700', letterSpacing: -0.4, color: nx.ink },
  note: { fontSize: 11, lineHeight: 17, color: nx.muted, marginTop: 8 },
  empty: { fontSize: 12, lineHeight: 19, color: nx.muted, paddingVertical: 18, textAlign: 'center' },
  tabs: { marginTop: 4, marginBottom: 4, maxWidth: '100%' },

  // The Profile page's wallet cards follow the NESAM Cabs theme: crisp white card, top strip and inset stats tray.
  walletNote: { marginTop: 0, marginBottom: 12 },
  walletActions: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  walletAction: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#DCE2EC',
    backgroundColor: nx.white,
    shadowColor: '#162033',
    shadowOpacity: 0.05,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  walletActionHover: { backgroundColor: '#F8FAFC', borderColor: '#C5D3F6' },
  walletActionPrimary: {
    backgroundColor: nx.red,
    borderColor: nx.red,
    shadowColor: nx.red,
    shadowOpacity: 0.24,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
    elevation: 3,
  },
  walletActionPrimaryHover: { backgroundColor: nx.redDark, borderColor: nx.redDark },
  walletActionOff: { backgroundColor: '#F1F4F8', borderColor: '#E2E6EE', shadowOpacity: 0, elevation: 0 },
  walletActionIcon: { width: 26, height: 26, borderRadius: 8, backgroundColor: '#EEF3FF', alignItems: 'center', justifyContent: 'center' },
  walletActionIconPrimary: { backgroundColor: 'rgba(255, 255, 255, 0.20)' },
  walletActionIconOff: { backgroundColor: '#E4E8F0' },
  walletActionText: { flexShrink: 1, fontSize: 13.5, lineHeight: 18, fontWeight: '700', color: nx.ink },
  turnUp: { transform: [{ rotate: '-90deg' }] },
  balance: {
    overflow: 'hidden',
    backgroundColor: nx.white,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    borderRadius: 16,
    paddingHorizontal: 15,
    paddingTop: 15,
    paddingBottom: 14,
    marginBottom: 12,
    shadowColor: '#162033',
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 1,
  },
  balanceStrip: { position: 'absolute', top: 0, left: 0, right: 0 },
  balanceHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  walletTag: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, paddingVertical: 3.5, borderRadius: 999, backgroundColor: '#FFF1F3', borderWidth: 1, borderColor: '#FAD0D7' },
  walletTagDot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: nx.red },
  walletTagText: { fontSize: 10, lineHeight: 13, fontWeight: '700', letterSpacing: 0.8, color: nx.redDark },
  statusChip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7, backgroundColor: nx.page, borderWidth: 1, borderColor: '#E4E7EC' },
  statusChipRed: { backgroundColor: '#FFF1F3', borderColor: '#FAD0D7' },
  statusChipAmber: { backgroundColor: nx.amberSoft, borderColor: '#F3DFAE' },
  statusChipText: { fontSize: 10, lineHeight: 14, fontWeight: '700', color: nx.text },
  balanceValue: { fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -0.9, color: nx.ink, marginTop: 11 },
  balanceHint: { fontSize: 11.5, lineHeight: 17, color: nx.muted, marginTop: 3 },
  heldBanner: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: nx.amberSoft, borderWidth: 1, borderColor: '#F3DFAE' },
  reserved: { flex: 1, fontSize: 11, lineHeight: 15, fontWeight: '600', color: nx.amber },
  figures: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: nx.page,
    borderWidth: 1,
    borderColor: '#E9ECF1',
    borderRadius: 12,
    marginTop: 14,
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  figureDivider: { width: 1, height: 28, backgroundColor: '#E2E6EE', marginHorizontal: 6 },
  figure: { flex: 1, minWidth: 0, gap: 2 },
  figureHead: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  figureDot: { width: 5, height: 5, borderRadius: 2.5 },
  figureLabel: { flexShrink: 1, fontSize: 10, lineHeight: 14, fontWeight: '500', color: nx.muted },
  figureValue: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: nx.ink },

  // Credited: the week in a red block beside the other totals
  summary: { flexDirection: 'row', overflow: 'hidden', borderWidth: 1, borderColor: '#F7CDD3', borderRadius: 14, marginTop: 2 },
  summaryHero: { width: '40%', maxWidth: 220, justifyContent: 'center', paddingVertical: 10, paddingHorizontal: 12, backgroundColor: nx.red },
  summaryLabel: { fontSize: 10.5, fontWeight: '600', color: nx.white },
  summaryValue: { fontSize: 22, fontWeight: '700', letterSpacing: -0.5, color: nx.white, marginTop: 1 },
  summarySub: { fontSize: 9.5, color: '#FFE3E7', marginTop: 1 },
  summaryLines: { flex: 1, minWidth: 0, justifyContent: 'center', paddingVertical: 4, paddingHorizontal: 12 },
  summaryLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 4, borderBottomWidth: 1, borderStyle: 'dashed', borderBottomColor: '#E7EAF0' },

  // Chart
  chart: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 12 },
  col: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'flex-end', gap: 6, minWidth: 0 },
  barValue: { fontSize: 9.5, fontWeight: '600', color: nx.muted, height: 14 },
  track: { flex: 1, width: '100%', justifyContent: 'flex-end', alignItems: 'center' },
  bar: { width: '100%', maxWidth: 38, minHeight: 3, backgroundColor: nx.redBar, borderTopLeftRadius: 6, borderTopRightRadius: 6, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 },
  barNow: { backgroundColor: nx.red },
  day: { fontSize: 10, color: nx.muted },
  dayNow: { color: nx.red, fontWeight: '700' },
  chartEmpty: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 24, alignItems: 'center', justifyContent: 'center' },
  chartEmptyText: { fontSize: 11.5, color: nx.muted, backgroundColor: nx.white, paddingHorizontal: 10, paddingVertical: 4, textAlign: 'center' },

  statLabel: { flexShrink: 1, fontSize: 11, color: nx.muted },
  statValue: { fontSize: 12.5, fontWeight: '700', color: nx.ink },
});
