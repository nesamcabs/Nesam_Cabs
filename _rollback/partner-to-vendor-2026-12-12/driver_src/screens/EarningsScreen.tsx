// Earnings & Wallet. The Earnings page is one account statement: what was credited (totals and 7-day chart), and one
// activity table for trip payouts and payout requests.
// The wallet cards and the ledger are the Wallet page, opened from Profile. Every figure comes from the server's wallet ledger
// (wallets/driver_{uid}, wallet_ledger, payout_requests); the phone only sums what the server credited.
import React, { useMemo, useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/nx/Text';
import { useDriverData } from '../context/DriverData';
import { NxScreen } from '../components/nx/Shell';
import { useLayout } from '../components/nx/layout';
import { NxDialog } from '../components/nx/Dialog';
import { NxIcon, type NxIconName } from '../components/nx/Icon';
import { NxBadge, NxButton, NxField, NxFormError, NxInfo, NxPills, NxRow, isHovered, placeName } from '../components/nx/primitives';
import { payoutLabel } from '../components/nx/tripFormat';
import { DuesCard, useSecurityRecharge, useWalletRecharge, WalletHalf } from '../components/nx/PartnerPayments';
import { LedgerDownload } from '../components/nx/LedgerDownload';
import { DriverActionError, minPayout, requestPayout, validatePayoutAmount, withdrawOn } from '../services/driverService';
import { last7Days, summarizeEarnings, tripEarningStatus, walletLines, type WalletLine } from '../utils/ledger';
import { heldTripMoney } from '../utils/withdrawHold';
import { partnerRules } from '../utils/partnerRules';
import { useNow } from '../hooks/useNow';
import { formatTime12 } from '../utils/time';
import { AreaSwitch } from '../components/nx/AreaSwitch';
import { type DutyArea, dutyAreaOf } from '../utils/dutyArea';
import { formatINR } from '../utils/format';
import type { TripDetails } from '../types/driver';
import { formatDate, formatDateTime12 } from '../utils/time';
import { describeError } from '../utils/retry';
import { nx } from '../theme/nx';
import { TdsNote } from '../components/nx/TdsNote';
import { IncentiveCard } from '../components/nx/IncentiveCard';

const TRIP_STATUS: Record<string, string> = { pending: 'Awaiting payment', available: 'In wallet', reserved: 'Held for payout', completed: 'Paid out', cancelled: 'Reversed' };
const ENTRY_LABEL: Record<string, string> = {
  trip_earning: 'Trip earning',
  toll_reimbursement: 'Toll reimbursement',
  extra_charge: 'Approved extra charges',
  cash_collected: 'Cash fare you collected',
  payout: 'Payout',
  penalty: 'Penalty',
  penalty_deduction: 'Penalty',
  wallet_recharge: 'Wallet recharge',
  due_payment: 'Dues paid',
  due_payment_held: 'Payment held for review',
  duty_refund: 'Duty payment refunded',
  office_adjustment: 'NESAM office adjustment',
  deposit_transfer: 'Moved to security deposit',
  cash_correction: 'Cash record corrected by NESAM',
};
const ENTRY_STATUS: Record<string, string> = {
  pending: 'Awaiting customer payment',
  available: 'Available',
  reserved: 'Held for payout',
  completed: 'Completed',
  cancelled: 'Released',
  held: 'Under review',
};

type Activity = 'trips' | 'payouts';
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

/** Earnings: one white statement sheet with the side switch, the credited figures and the activity table. */
export function EarningsScreen() {
  const { account, wallet, walletError, completedTrips, autoOrBike } = useDriverData();
  const { dashboard } = useLayout();
  const navigation = useNavigation();
  const [picked, setPicked] = useState<DutyArea>('Local');
  // An auto or a bike takes local rides only: no switch, everything is shown.
  const area = autoOrBike ? null : picked;

  // A fleet driver is paid by the fleet partner: the page shows how much they drove (trips and km), never money owed to them.
  if (account.driver.vendorId) {
    return (
      <NxScreen>
        <View style={[styles.sheet, dashboard && styles.sheetWide]}>
          {area ? (
            <AreaSwitch
              value={area}
              counts={{ Local: completedTrips.filter((t) => dutyAreaOf(t) === 'Local').length, Outstation: completedTrips.filter((t) => dutyAreaOf(t) === 'Outstation').length }}
              onChange={setPicked}
            />
          ) : null}
          <DrivenSection area={area} />
          <DrivenTrips area={area} />
        </View>
        <Text style={styles.fleetNote}>{`${account.driver.vendorName || 'Your fleet partner'} pays you for these trips.`}</Text>
      </NxScreen>
    );
  }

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
      <View style={[styles.sheet, dashboard && styles.sheetWide]}>
        {area ? (
          <AreaSwitch
            value={area}
            counts={{ Local: completedTrips.filter((t) => dutyAreaOf(t) === 'Local').length, Outstation: completedTrips.filter((t) => dutyAreaOf(t) === 'Outstation').length }}
            onChange={setPicked}
          />
        ) : null}
        <CreditedSection area={area} />
        <IncentiveCard refresh={completedTrips.length} />
        <ActivitySection area={area} />
        <View style={styles.walletLink}>
          <NxButton title="Open wallet" icon="wallet" variant="ghost" trailingIcon="arrow" onPress={() => navigation.navigate('ProfileSection', { section: 'wallet' })} style={styles.walletLinkButton} />
        </View>
      </View>
    </NxScreen>
  );
}

/** The owner-driver's Wallet page: withdraw and recharge, the two balances, dues and the ledger. */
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
      <LedgerSection />
      <LedgerDownload />
    </View>
  );
}

const WALLET_BLUE = '#2F5BD3';

// ── Balance ─────────────────────────────────────────────────────────────────

/** The NESAM Partner wallet layout: Withdraw and Recharge tiles on top, then Working Wallet and Security Recharge. */
function WalletOverview() {
  const { wallet, ledger, bookings } = useDriverData();
  const recharge = useSecurityRecharge();
  const [open, setOpen] = useState(false);
  // A recent trip's money waits before it can be withdrawn (the server refuses it too).
  const now = useNow();
  const waiting = heldTripMoney(ledger, now, partnerRules().withdrawHoldHours);
  // Money paid for cash duties still to be driven stays until they are over (the server holds it too).
  const forDuties = bookings.reduce((sum, b) => sum + (b.payToConfirm?.party === 'driver' && (b.payToConfirm.status === 'paid' || b.payToConfirm.status === 'covered') && b.status !== 'Completed' && b.status !== 'Cancelled' ? b.payToConfirm.share : 0), 0);
  const withdrawable = Math.max(0, Math.floor(wallet.available - waiting.held - forDuties));
  const canWithdraw = withdrawOn() && withdrawable >= minPayout();
  const negative = wallet.available < 0;
  const topUp = useWalletRecharge();
  // One red button on top: Withdraw when there is money to take, else Recharge. Dues and the deposit have their own.
  const rechargeFirst = !canWithdraw && !negative;
  return (
    <>
      <View style={styles.walletActions}>
        <WalletAction icon="arrow" turn label="Withdraw" primary={canWithdraw} disabled={!canWithdraw} onPress={() => setOpen(true)} />
        <WalletAction icon="plus" label="Recharge" primary={rechargeFirst} disabled={topUp.busy} onPress={topUp.ask} />
      </View>
      {/* Two cards side by side: the security deposit on the left, the wallet balance on the right. */}
      <View style={styles.pair}>
        {recharge.card}
        <WalletHalf
          title="WALLET BALANCE"
          ring={{ share: 1, color: negative ? nx.red : WALLET_BLUE, celebrate: false, still: true, icon: 'wallet', label: 'Wallet balance' }}
          value={formatINR(wallet.available)}
          valueColor={negative ? nx.red : undefined}
          state={negative ? 'Cash to be settled' : withdrawOn() ? `Min. withdraw ${formatINR(minPayout())}` : 'Withdrawals off'}
          stateColor={negative ? nx.red : WALLET_BLUE}
        />
      </View>
      {recharge.below}
      {recharge.historyRow}
      {/* Longer explanations sit under the pair, across the full width. */}
      {negative ? <NxInfo tone="red" style={styles.walletNote}>Cash fares you collected exceed your earnings. Upcoming earnings settle this first, or you can pay below.</NxInfo> : null}
      {waiting.held > 0 && wallet.available > 0 ? (
        <View style={styles.heldBanner}>
          <NxIcon name="clock" size={13} color={nx.amber} />
          <Text style={styles.reserved}>{formatINR(Math.min(waiting.held, wallet.available))} can be withdrawn after {formatTime12(new Date(waiting.releaseAtMs))}</Text>
        </View>
      ) : null}
      {forDuties > 0 && wallet.available > 0 ? (
        <View style={styles.heldBanner}>
          <NxIcon name="clock" size={13} color={nx.amber} />
          <Text style={styles.reserved}>{formatINR(Math.min(forDuties, wallet.available))} is kept for your cash duties until they are over</Text>
        </View>
      ) : null}
      {wallet.reserved ? (
        <View style={styles.heldBanner}>
          <NxIcon name="clock" size={13} color={nx.amber} />
          <Text style={styles.reserved}>{formatINR(wallet.reserved)} on hold for a pending bank payout</Text>
        </View>
      ) : null}
      {topUp.message ? <NxInfo tone={topUp.message.tone} style={styles.walletNote}>{topUp.message.text}</NxInfo> : null}
      {topUp.dialogs}
      {recharge.message ? <NxInfo tone={recharge.message.tone} style={styles.walletNote}>{recharge.message.text}</NxInfo> : null}
      {recharge.dialogs}
      {open ? <PayoutDialog key="payout" withdrawable={withdrawable} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** One wallet action tile: a tinted icon badge beside the label; `turn` points the arrow up. */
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
        <View style={turn ? styles.turnUp : undefined}><NxIcon name={icon} size={11} color={disabled ? nx.faint : primary ? nx.white : '#2F5BD3'} strokeWidth={2.2} /></View>
      </View>
      <Text style={[styles.walletActionText, primary && !disabled && { color: nx.white }, disabled && { color: nx.faint }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

// ── Credited earnings ───────────────────────────────────────────────────────

/** The completed trips and credited entries of the open side; everything when there is no switch. */
function useAreaData(area: DutyArea | null) {
  const { completedTrips, upcomingTrips, cancelledTrips, ledger } = useDriverData();
  return useMemo(() => {
    if (!area) return { trips: completedTrips, credited: ledger };
    const sides = new Map([...completedTrips, ...upcomingTrips, ...cancelledTrips].map((t) => [t.id, dutyAreaOf(t)]));
    return {
      trips: completedTrips.filter((t) => dutyAreaOf(t) === area),
      credited: ledger.filter((e) => sides.get(e.bookingId) === area),
    };
  }, [area, completedTrips, upcomingTrips, cancelledTrips, ledger]);
}

/** The small "i" that opens a section's explanation. */
function InfoToggle({ label, open, onPress }: { label: string; open: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: open }} hitSlop={10} style={[styles.info, open && styles.infoOn]}>
      <Text style={[styles.infoText, open && { color: nx.white }]}>i</Text>
    </Pressable>
  );
}

function CreditedSection({ area }: { area: DutyArea | null }) {
  const { trips, credited } = useAreaData(area);
  const { phone } = useLayout();
  const [help, setHelp] = useState(false);
  // The clock is watched so "today" moves on at midnight while the app stays open.
  const now = new Date(useNow());
  const earnings = summarizeEarnings(credited, now);
  const days = last7Days(credited, now);
  const todayTrips = trips.filter((t) => t.completedAt?.toDateString() === now.toDateString()).length;
  const max = Math.max(0, ...days.map((d) => d.amount));
  const stats: [string, number][] = [
    ['This month', earnings.thisMonthEarnings],
    ['Lifetime', earnings.lifetimeEarnings],
    ['Toll refunds', earnings.tollReimbursements],
  ];
  return (
    <View>
      <View style={styles.today}>
        <View style={styles.todayCell}>
          <Text style={styles.caps} numberOfLines={1} adjustsFontSizeToFit>{"TODAY'S TRIPS"}</Text>
          <Text style={[styles.todayValue, { color: nx.red }]} numberOfLines={1}>{todayTrips}</Text>
        </View>
        <View style={[styles.todayCell, styles.todayCellNext]}>
          <Text style={styles.caps} numberOfLines={1} adjustsFontSizeToFit>{"TODAY'S CREDIT"}</Text>
          <Text style={styles.todayValue} numberOfLines={1} adjustsFontSizeToFit>{formatINR(earnings.todayEarnings)}</Text>
        </View>
      </View>
      <View style={styles.week}>
        <View style={styles.weekLine}>
          <Text style={styles.weekText} numberOfLines={2}>
            Last 7 days <Text style={styles.weekValue}>{formatINR(earnings.thisWeekEarnings)}</Text> · {weekRange()}
          </Text>
          <InfoToggle label="About credited earnings" open={help} onPress={() => setHelp((v) => !v)} />
        </View>
        {help ? <Text style={[styles.note, styles.noteCentre]}>Earnings are credited once NESAM verifies the trip fare. Approved toll receipts on non-cash trips are reimbursed.</Text> : null}
      </View>
      <View style={styles.stats}>
        {stats.map(([label, value], i) => (
          <View key={label} style={[styles.stat, i === stats.length - 1 && { borderRightWidth: 0 }]}>
            <Text style={styles.statLabel} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>
            <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>{formatINR(value)}</Text>
          </View>
        ))}
      </View>
      <View
        style={[styles.chart, phone ? { height: 112, gap: 4 } : { height: 148, gap: 10 }]}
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
    </View>
  );
}

// ── Fleet driver: how much was driven ───────────────────────────────────────

/** The kilometres of a finished trip: the odometer, else the km entered at Trip End, else the bill, else the booked km. */
function tripKm(t: TripDetails): number {
  const odo = t.endOdometer != null && t.startOdometer != null ? t.endOdometer - t.startOdometer : 0;
  if (odo > 0 && odo < 5000) return odo;
  if (t.totalKm && t.totalKm > 0) return t.totalKm;
  if (t.finalBill?.totalKm && t.finalBill.totalKm > 0) return t.finalBill.totalKm;
  return t.distanceKm > 0 ? t.distanceKm : 0;
}

const kmText = (km: number) => `${Math.round(km).toLocaleString('en-IN')} km`;
const sameDay = (a: Date | null | undefined, b: Date) => !!a && a.toDateString() === b.toDateString();

/** Today's trips and km, the last 7 days, this month and lifetime, and a 7-day km chart: the fleet driver's driving record. */
function DrivenSection({ area }: { area: DutyArea | null }) {
  const { trips } = useAreaData(area);
  const { phone } = useLayout();
  const now = new Date(useNow());
  const today = trips.filter((t) => sameDay(t.completedAt, now));
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const week = trips.filter((t) => t.completedAt && t.completedAt >= weekStart);
  const month = trips.filter((t) => t.completedAt && t.completedAt.getMonth() === now.getMonth() && t.completedAt.getFullYear() === now.getFullYear());
  const sum = (list: TripDetails[]) => list.reduce((s, t) => s + tripKm(t), 0);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + i);
    const list = trips.filter((t) => sameDay(t.completedAt, d));
    return { key: d.toDateString(), label: d.toLocaleDateString('en-IN', { weekday: 'short' }), km: sum(list), count: list.length };
  });
  const max = Math.max(0, ...days.map((d) => d.km));
  const stats: [string, string][] = [
    ['This month', `${month.length} trips`],
    ['Month km', kmText(sum(month))],
    ['Lifetime km', kmText(sum(trips))],
  ];
  return (
    <View>
      <View style={styles.today}>
        <View style={styles.todayCell}>
          <Text style={styles.caps} numberOfLines={1} adjustsFontSizeToFit>{"TODAY'S TRIPS"}</Text>
          <Text style={[styles.todayValue, { color: nx.red }]} numberOfLines={1}>{today.length}</Text>
        </View>
        <View style={[styles.todayCell, styles.todayCellNext]}>
          <Text style={styles.caps} numberOfLines={1} adjustsFontSizeToFit>{"TODAY'S KM"}</Text>
          <Text style={styles.todayValue} numberOfLines={1} adjustsFontSizeToFit>{kmText(sum(today))}</Text>
        </View>
      </View>
      <View style={styles.week}>
        <Text style={styles.weekText} numberOfLines={2}>
          Last 7 days <Text style={styles.weekValue}>{week.length} trips · {kmText(sum(week))}</Text> · {weekRange()}
        </Text>
      </View>
      <View style={styles.stats}>
        {stats.map(([label, value], i) => (
          <View key={label} style={[styles.stat, i === stats.length - 1 && { borderRightWidth: 0 }]}>
            <Text style={styles.statLabel} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>
            <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
          </View>
        ))}
      </View>
      <View
        style={[styles.chart, phone ? { height: 112, gap: 4 } : { height: 148, gap: 10 }]}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Km driven each day: ${days.map((d) => `${d.label} ${kmText(d.km)}`).join(', ')}`}
      >
        {days.map((d, i) => {
          const isToday = i === days.length - 1;
          return (
            <View key={d.key} style={styles.col}>
              <Text style={[styles.barValue, isToday && { color: nx.red }]} numberOfLines={1}>
                {d.km > 0 ? Math.round(d.km) : ' '}
              </Text>
              <View style={styles.track}>
                <View style={[styles.bar, isToday && styles.barNow, { height: `${max > 0 ? Math.max(3, (d.km / max) * 100) : 3}%` }]} />
              </View>
              <Text style={[styles.day, isToday && styles.dayNow]} numberOfLines={1}>
                {isToday ? 'Today' : d.label}
              </Text>
            </View>
          );
        })}
        {max === 0 ? (
          <View style={styles.chartEmpty} pointerEvents="none">
            <Text style={styles.chartEmptyText}>No trips in the last 7 days</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** The fleet driver's finished trips: route and date on the left, km driven on the right. */
function DrivenTrips({ area }: { area: DutyArea | null }) {
  const { trips: areaTrips } = useAreaData(area);
  const [all, setAll] = useState(false);
  const trips = areaTrips.slice(0, MAX_ROWS);
  const rows = trips.slice(0, all ? MAX_ROWS : PREVIEW);
  return (
    <View>
      <View style={styles.activityHead}>
        <Text style={styles.activityTitle} accessibilityRole="header">Trips driven</Text>
        <Text style={styles.range} numberOfLines={1}>{`${areaTrips.length} finished`}</Text>
      </View>
      {trips.length ? (
        <View style={styles.columnsRow}>
          <Text style={styles.columnName}>TRIP</Text>
          <Text style={styles.columnName}>KM</Text>
        </View>
      ) : null}
      {trips.length ? (
        rows.map((t) => (
          <Row
            key={t.id}
            title={`${placeName(t.pickup.address)} → ${placeName(t.drop.address)}`}
            caption={`${t.bookingId} · ${t.completedAt ? formatDate(t.completedAt) : t.scheduledDate}`}
            value={kmText(tripKm(t))}
            valueCaption={t.serviceType || t.tripType}
          />
        ))
      ) : (
        <Text style={styles.empty}>Finished trips appear here.</Text>
      )}
      {trips.length > PREVIEW ? <NxButton title={all ? 'Show less' : `Show all ${trips.length}`} variant="secondary" compact onPress={() => setAll((v) => !v)} style={{ marginVertical: 10, marginHorizontal: 14 }} /> : null}
    </View>
  );
}

// ── Wallet ledger ───────────────────────────────────────────────────────────

/** The ledger on the Wallet page, a drop-down closed until tapped: money in or out line by line; a cash trip shows only what NESAM took. */
function LedgerSection() {
  const { ledger } = useDriverData();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const lines = useMemo(() => walletLines(ledger), [ledger]);
  const rows = lines.slice(0, all ? MAX_ROWS : PREVIEW);
  const count = Math.min(lines.length, MAX_ROWS);
  return (
    <View style={styles.ledger}>
      <View style={styles.ledgerSheet}>
        <Pressable
          onPress={() => setOpen((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel="Ledger"
          accessibilityState={{ expanded: open }}
          style={(s) => [styles.ledgerHead, open && styles.ledgerHeadOpen, (s.pressed || isHovered(s)) && { backgroundColor: nx.page }]}
        >
          <Text style={styles.ledgerTitle}>Ledger</Text>
          <View style={open ? styles.turnUp : styles.turnDown}><NxIcon name="chevron" size={14} color={nx.red} strokeWidth={2.2} /></View>
        </Pressable>
        {!open ? null : rows.length ? (
          rows.map((line, i) => <LedgerRow key={line.entry.id} line={line} last={i === rows.length - 1} />)
        ) : (
          <Text style={styles.empty}>Earnings, NESAM amounts and payouts appear here.</Text>
        )}
      </View>
      {open && count > PREVIEW ? <NxButton title={all ? 'Show less' : `Show all ${count}`} variant="secondary" compact onPress={() => setAll((v) => !v)} style={{ marginTop: 10 }} /> : null}
    </View>
  );
}

function LedgerRow({ line, last }: { line: WalletLine; last: boolean }) {
  const { entry, amount, cashTrip } = line;
  const out = amount < 0;
  const title = cashTrip ? (out ? 'NESAM amount' : 'Trip earning') : ENTRY_LABEL[entry.type] ?? entry.type;
  const when = entry.createdAt ? formatDateTime12(entry.createdAt) : '';
  const detail = [when, cashTrip ? `Cash trip ${formatINR(cashTrip)}` : ENTRY_STATUS[entry.status] ?? ''].filter(Boolean).join(' · ');
  return (
    <View style={[styles.ledgerRow, last && { borderBottomWidth: 0 }]}>
      <View style={[styles.ledgerIcon, { backgroundColor: out ? nx.redSoft : '#EAF6F0' }]}>
        <View style={out ? styles.turnUp : styles.turnDown}><NxIcon name="arrow" size={14} color={out ? nx.red : nx.green} strokeWidth={2.2} /></View>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.rowTitle} numberOfLines={1}>{title}</Text>
        {entry.bookingCode ? <Text style={styles.rowCaption} numberOfLines={1}>{entry.bookingCode}</Text> : null}
        <Text style={styles.rowCaption} numberOfLines={2}>{detail}</Text>
      </View>
      <Text style={[styles.rowValue, { color: out ? nx.red : nx.green }, entry.status === 'cancelled' && styles.strike]} numberOfLines={1}>
        {`${out ? '−' : '+'}${formatINR(Math.abs(amount))}`}
      </Text>
    </View>
  );
}

// ── Activity: trip payouts, payout requests ─────────────────────────────────

/** One line of the activity table: what it was on the left, the money or status on the right. */
function Row({ title, caption, value, valueColor = nx.ink, valueCaption, right, strike }: { title: string; caption?: string; value?: string; valueColor?: string; valueCaption?: string; right?: React.ReactNode; strike?: boolean }) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.rowTitle} numberOfLines={2}>{title}</Text>
        {caption ? <Text style={styles.rowCaption} numberOfLines={3}>{caption}</Text> : null}
      </View>
      {right ?? (
        <View style={styles.rowEnd}>
          <Text style={[styles.rowValue, { color: valueColor }, strike && styles.strike]} numberOfLines={1}>{value}</Text>
          {valueCaption ? <Text style={styles.rowCaption} numberOfLines={2}>{valueCaption}</Text> : null}
        </View>
      )}
    </View>
  );
}

function ActivitySection({ area }: { area: DutyArea | null }) {
  const { ledger, payouts } = useDriverData();
  const { trips: areaTrips, credited } = useAreaData(area);
  const earnings = useMemo(() => summarizeEarnings(credited), [credited]);
  const [tab, setTab] = useState<Activity>('trips');
  const [all, setAll] = useState(false);
  const choose = (t: Activity) => {
    setTab(t);
    setAll(false);
  };

  const trips = areaTrips.slice(0, MAX_ROWS);
  const count = tab === 'trips' ? trips.length : payouts.length;
  const limit = all ? count : PREVIEW;

  let body: React.ReactNode;
  if (count === 0) {
    body = (
      <Text style={styles.empty}>
        {tab === 'trips' ? 'Finished trips and their payouts appear here.' : 'No payout requests yet.'}
      </Text>
    );
  } else if (tab === 'trips') {
    body = trips.slice(0, limit).map((t) => {
      const status = tripEarningStatus(ledger, t.id);
      return (
        <Row
          key={t.id}
          title={`${placeName(t.pickup.address)} → ${placeName(t.drop.address)}`}
          caption={`${t.bookingId} · ${t.completedAt ? formatDate(t.completedAt) : t.scheduledDate}`}
          value={t.payoutRecorded && !t.fleetTrip ? `+${payoutLabel(t)}` : payoutLabel(t)}
          valueColor={t.payoutRecorded ? nx.ink : nx.muted}
          valueCaption={t.fleetTrip ? 'Settled by fleet' : status ? TRIP_STATUS[status] || status : 'Not credited yet'}
        />
      );
    });
  } else {
    body = payouts.slice(0, limit).map((po) => (
      <Row
        key={po.id}
        title={`${po.method} · ${formatINR(po.amount)}`}
        caption={[po.details, `Requested ${po.requestedAt}`, po.tdsAmount ? `TDS ${formatINR(po.tdsAmount)} · Sent ${formatINR(po.amount - po.tdsAmount)}` : '', po.utr ? `UTR ${po.utr}` : '', po.processedAt ? `Processed ${formatDateTime12(po.processedAt)}` : ''].filter(Boolean).join(' · ')}
        right={<NxBadge label={po.status} tone={po.status === 'Paid' ? 'green' : po.status === 'Pending' || po.status === 'Deferred' ? 'amber' : 'neutral'} />}
      />
    ));
  }

  const caption = tab === 'trips' ? `${earnings.totalTripsCompleted} credited` : 'Reviewed by NESAM finance';
  const columns = tab === 'trips' ? ['TRIP', 'PAYOUT'] : ['REQUEST', 'STATUS'];
  const tabs: { value: Activity; label: string }[] = [
    { value: 'trips', label: `Trips ${trips.length}` },
    { value: 'payouts', label: `Payouts ${payouts.length}` },
  ];

  return (
    <View>
      <View style={styles.activityHead}>
        <Text style={styles.activityTitle} accessibilityRole="header">Activity</Text>
        <Text style={styles.range} numberOfLines={1}>{caption}</Text>
      </View>
      <View style={styles.chips} accessibilityRole="tablist" accessibilityLabel="Activity type">
        {tabs.map((o) => {
          const on = o.value === tab;
          return (
            <Pressable key={o.value} onPress={() => choose(o.value)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={(s) => [styles.chip, on && styles.chipOn, !on && isHovered(s) && { backgroundColor: nx.page }]}>
              <Text style={[styles.chipText, on && { color: nx.red }]} numberOfLines={1}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {count ? (
        <View style={styles.columnsRow}>
          <Text style={styles.columnName}>{columns[0]}</Text>
          <Text style={styles.columnName}>{columns[1]}</Text>
        </View>
      ) : null}
      {body}
      {count > PREVIEW ? <NxButton title={all ? 'Show less' : `Show all ${count}`} variant="secondary" compact onPress={() => setAll((v) => !v)} style={{ marginTop: 10, marginHorizontal: 14 }} /> : null}
    </View>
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
    if (method === 'UPI' && !bank.upiId) return setError('No UPI ID saved. Add one under Payout account on this page first.');
    if (method === 'Bank Transfer' && !bank.accountNumber) return setError('No bank account saved. Add one under Payout account on this page first.');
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
            value={method === 'UPI' ? bank.upiId || 'No UPI ID saved' : bank.accountNumber ? `${bank.accountHolder} · A/c ••••${bank.accountNumber.slice(-4)}` : bank.accountHolder || 'No account on file'}
          />
          {method === 'Bank Transfer' && bank.accountNumber ? <NxRow label="IFSC" value={bank.ifsc} last /> : null}
          <TdsNote amount={Number(amount) || 0} />
          <NxFormError message={error} />
        </>
      )}
    </NxDialog>
  );
}

const styles = StyleSheet.create({
  pageNote: { marginTop: 0, marginBottom: 16 },
  // The statement sheet: full-width sections split by thin rules.
  sheet: { overflow: 'hidden', backgroundColor: nx.white, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: 16, marginBottom: 12, minWidth: 0 },
  sheetWide: { width: '100%', maxWidth: 720, alignSelf: 'center' },
  today: { flexDirection: 'row' },
  todayCell: { flex: 1, minWidth: 0, alignItems: 'center', paddingHorizontal: 8, paddingTop: 13, paddingBottom: 11 },
  todayCellNext: { borderLeftWidth: 1, borderLeftColor: '#E8EBF0' },
  todayValue: { fontSize: 28, lineHeight: 36, fontWeight: '700', letterSpacing: -0.9, color: nx.ink, textAlign: 'center', marginTop: 4 },
  week: { paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#FAFBFC', borderTopWidth: 1, borderTopColor: '#E8EBF0' },
  weekLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  weekText: { flexShrink: 1, fontSize: 11, lineHeight: 16, color: nx.muted, textAlign: 'center' },
  weekValue: { fontWeight: '700', color: nx.ink },
  caps:{ flexShrink: 1, fontSize: 10, lineHeight: 14, fontWeight: '700', letterSpacing: 0.9, color: nx.muted },
  range: { flexShrink: 1, fontSize: 10.5, lineHeight: 14, color: nx.muted },
  info: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.4, borderColor: nx.red, alignItems: 'center', justifyContent: 'center' },
  infoOn: { backgroundColor: nx.red },
  infoText: { fontSize: 9.5, lineHeight: 12, fontWeight: '700', color: nx.red },
  note: { fontSize: 11, lineHeight: 17, color: nx.muted, marginTop: 8 },
  noteCentre: { textAlign: 'center' },
  stats: { flexDirection: 'row', borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#E8EBF0' },
  stat: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 9, paddingHorizontal: 3, borderRightWidth: 1, borderRightColor: '#E8EBF0' },
  statLabel: { fontSize: 10, lineHeight: 14, color: nx.muted },
  statValue: { fontSize: 12.5, lineHeight: 18, fontWeight: '700', color: nx.ink },

  // Chart
  chart: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 14, marginVertical: 12 },
  col: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'flex-end', gap: 5, minWidth: 0 },
  barValue: { fontSize: 9.5, fontWeight: '600', color: nx.muted, height: 14 },
  track: { flex: 1, width: '100%', justifyContent: 'flex-end', alignItems: 'center' },
  bar: { width: '100%', maxWidth: 20, minHeight: 3, backgroundColor: nx.redBar, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  barNow: { backgroundColor: nx.red },
  day: { fontSize: 10, color: nx.muted },
  dayNow: { color: nx.red, fontWeight: '700' },
  chartEmpty: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 24, alignItems: 'center', justifyContent: 'center' },
  chartEmptyText: { fontSize: 11.5, color: nx.muted, backgroundColor: nx.white, paddingHorizontal: 10, paddingVertical: 4, textAlign: 'center' },

  // Activity table
  activityHead: { alignItems: 'center', paddingHorizontal: 14, paddingTop: 12, paddingBottom: 9, borderTopWidth: 1, borderTopColor: '#E8EBF0' },
  activityTitle: { fontSize: 13.5, lineHeight: 19, fontWeight: '700', color: nx.ink },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6, paddingHorizontal: 14, paddingBottom: 10 },
  chip: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: '#E4E7EC' },
  chipOn: { borderColor: nx.red, backgroundColor: nx.redSoft },
  chipText: { fontSize: 11, lineHeight: 15, fontWeight: '700', color: nx.muted },
  columnsRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 5, backgroundColor: '#FAFBFC', borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#E8EBF0' },
  columnName: { fontSize: 9.5, lineHeight: 13, fontWeight: '700', letterSpacing: 0.8, color: nx.muted },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingHorizontal: 14, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: '#E8EBF0' },
  rowTitle: { fontSize: 12, lineHeight: 17, fontWeight: '600', color: nx.ink },
  rowCaption: { fontSize: 10, lineHeight: 15, color: nx.muted },
  rowEnd: { alignItems: 'flex-end', maxWidth: '42%' },
  rowValue: { fontSize: 12.5, lineHeight: 17, fontWeight: '700' },
  strike: { textDecorationLine: 'line-through' },
  empty: { fontSize: 12, lineHeight: 19, color: nx.muted, paddingVertical: 18, paddingHorizontal: 14, textAlign: 'center' },
  fleetNote: { fontSize: 11, lineHeight: 16, color: nx.muted, textAlign: 'center', marginBottom: 12 },
  walletLink: { padding: 12 },
  walletLinkButton: { borderColor: '#F3C4CD' },

  // The Wallet page's cards follow the NESAM Cabs theme: crisp white card, top strip and inset stats tray.
  walletNote: { marginTop: 0, marginBottom: 12 },
  walletActions: { flexDirection: 'row', gap: 10, marginBottom: 12 },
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
  walletActionIcon: { width: 20, height: 20, borderRadius: 6,backgroundColor: '#EEF3FF', alignItems: 'center', justifyContent: 'center' },
  walletActionIconPrimary: { backgroundColor: 'rgba(255, 255, 255, 0.20)' },
  walletActionIconOff: { backgroundColor: '#E4E8F0' },
  walletActionText: { flexShrink: 1, fontSize: 12.5, lineHeight: 16,fontWeight: '700', color: nx.ink },
  turnUp: { transform: [{ rotate: '-90deg' }] },
  turnDown: { transform: [{ rotate: '90deg' }] },

  // Wallet ledger
  ledger: { marginTop: 4, marginBottom: 12 },
  // The title stays centred; the chevron sits at the right edge.
  ledgerHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 44, paddingLeft: 28, paddingRight: 14 },
  ledgerHeadOpen: { borderBottomWidth: 1, borderBottomColor: '#E8EBF0' },
  ledgerTitle: { flex: 1, fontSize: 13.5, lineHeight: 19, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  ledgerSheet: { overflow: 'hidden', backgroundColor: nx.white, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: 16 },
  ledgerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: '#E8EBF0' },
  ledgerIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  pair: { flexDirection: 'row', alignItems: 'stretch', gap: 10, marginBottom: 10 },
  heldBanner: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, backgroundColor: nx.amberSoft, borderWidth: 1, borderColor: '#F3DFAE' },
  reserved: { flex: 1, fontSize: 11, lineHeight: 15, fontWeight: '600', color: nx.amber },
});
