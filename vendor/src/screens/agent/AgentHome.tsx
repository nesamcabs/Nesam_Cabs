// An approved agent's home: wallet and security deposit, New booking, and their bookings with driver details, bids,
// payment link and cancel.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { Btn, Feedback } from '../../components/kit/core';
import { FullScreenLoader, Screen } from '../../components/ui';
import { SUPPORT } from '../../config/constants';
import { ActionError, newId } from '../../services/callables';
import {
  agentPaymentLink, awardAgentBid, cancelAgentBooking, loadAgentHome, requestAgentPayout,
  type AgentBookingCard, type AgentHomeData,
} from '../../services/agentService';
import { formatName } from '../../utils/names';
import { colors } from '../../theme';
import { AgentBookingForm } from './AgentBookingForm';
import { AGENT_BOOKING_DRAFT, AGENT_BOOKING_OPEN, tabMemory } from '../../utils/tabMemory';
import { Field, money, ui } from './agentUi';

const message = (e: unknown) => (e instanceof ActionError ? e.message : 'Something went wrong. Try again.');
const share = (text: string) => void Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`);
const ENTRY = { share: 'Booking share', cancel_charge: 'Cancel charge', payout: 'Withdrawal', adjustment: 'NESAM adjustment' } as const;

function BookingCard({ card, brand, onChanged }: { card: AgentBookingCard; brand: string; onChanged: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');

  const run = async (work: () => Promise<string>) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const done = await work();
      setCancelling(false);
      if (done) onChanged(done);
    } catch (e) {
      setError(message(e));
    }
    setBusy(false);
  };
  // The customer's message carries only the agent's own travels name, never NESAM's name or booking number.
  const details = () => share([
    `*${brand}*`,
    card.driver ? 'Your cab booking is confirmed' : 'Your cab booking is received',
    '',
    `*${card.pickup} → ${card.drop}*`,
    `${card.date}, ${card.time}`,
    `${card.tripType} · ${card.vehicle}`,
    `Fare: ${money(card.fare)} (${card.payment})`,
    ...(card.driver ? [
      '',
      `*Driver:* ${formatName(card.driver.name)}`,
      ...(card.driver.phone ? [`*Phone:* ${card.driver.phone}`] : []),
      ...(card.driver.vehicle ? [`*Vehicle:* ${card.driver.vehicle}`] : []),
      ...(card.otp ? [`*Trip OTP:* ${card.otp}`] : []),
    ] : []),
    '',
    `Thank you for choosing ${brand}.`,
  ].join('\n'));
  const payLink = () => run(async () => {
    const link = card.paymentLink || (await agentPaymentLink(card.id)).url;
    share(`*${brand}*\nPlease pay ${money(card.fare)} for your ${card.pickup} → ${card.drop} booking:\n${link}`);
    return '';
  });
  const closed = ['Completed', 'Cancelled', 'Rejected'].includes(card.status);

  return (
    <View style={styles.ticket}>
      <View style={ui.line}>
        <Text style={ui.value}>{card.code}</Text>
        <Text style={styles.status}>{card.status}</Text>
      </View>
      <View style={styles.body}>
        <Text style={styles.route}>{card.pickup} → {card.drop}</Text>
        <Text style={styles.sub}>{card.date}, {card.time} · {card.tripType} · {card.vehicle}</Text>
        <Text style={styles.sub}>{card.customer}{card.paid ? ' · Paid' : ''}</Text>
      </View>
      <View style={styles.cells}>
        <View style={styles.cell}>
          <Text style={styles.cellLabel}>Fare · {card.payment}</Text>
          <Text style={styles.cellValue}>{money(card.fare)}</Text>
        </View>
        {card.status !== 'Cancelled' ? (
          <View style={styles.cell}>
            <Text style={styles.cellLabel}>{card.shareFinal ? 'Your share' : 'Your share (expected)'}</Text>
            <Text style={[styles.cellValue, { color: colors.success }]}>{money(card.share)}</Text>
          </View>
        ) : null}
      </View>
      {card.driver ? (
        <View style={styles.driver}>
          <Text style={styles.driverName}>{formatName(card.driver.name)}</Text>
          {card.driver.vehicle ? <Text style={styles.driverCar}>{card.driver.vehicle}</Text> : null}
          <View style={styles.driverRow}>
            {card.driver.phone ? (
              <Pressable onPress={() => void Linking.openURL(`tel:${card.driver?.phone}`)} accessibilityRole="button" accessibilityLabel={`Call ${card.driver.name}`}
                style={({ pressed }) => [styles.call, pressed && { opacity: 0.7 }]}>
                <Ionicons name="call-outline" size={14} color={colors.primary} />
                <Text style={styles.callText}>{card.driver.phone}</Text>
              </Pressable>
            ) : null}
            {card.otp ? (
              <View style={styles.otp}>
                <Text style={styles.otpLabel}>OTP</Text>
                <Text style={styles.otpValue}>{card.otp}</Text>
              </View>
            ) : null}
          </View>
        </View>
      ) : null}

      {card.bids.length ? (
        <View style={styles.bids}>
          <Text style={styles.cellLabel}>Bids</Text>
          {card.bids.map((bid) => (
            <View key={bid.id} style={ui.line}>
              <Text style={ui.lineLabel}>{formatName(bid.name)} · {money(bid.amount)}</Text>
              <Btn title="Choose" small busy={busy} onPress={() => void run(async () => { await awardAgentBid(card.id, bid.id); return `${card.code}: driver chosen.`; })} />
            </View>
          ))}
        </View>
      ) : card.mode === 'bid' && !card.driver && !closed ? (
        <Text style={styles.waiting}>Waiting for bids{card.bidStart ? ` · ${money(card.bidStart)} to ${money(card.payout)}` : ''}</Text>
      ) : null}

      {cancelling ? (
        <>
          <Field label={card.cancelCharge ? `Why? Cancelling now costs ${money(card.cancelCharge)}` : 'Why are you cancelling?'} value={reason} onChange={setReason} />
          <Btn title={busy ? 'Cancelling…' : 'Cancel this booking'} kind="danger" busy={busy} disabled={reason.trim().length < 5} full
            onPress={() => void run(async () => { const r = await cancelAgentBooking(card.id, reason.trim()); return `${card.code} cancelled.${r.charge ? ` ${money(r.charge)} taken from your wallet.` : ''}`; })} />
          <Btn title="Keep booking" kind="text" full disabled={busy} onPress={() => setCancelling(false)} />
        </>
      ) : closed ? null : (
        <View style={styles.actions}>
          <Btn title="Send to customer" kind="secondary" small onPress={details} />
          {card.payment === 'Online' && !card.paid ? <Btn title="Payment link" kind="secondary" small busy={busy} onPress={() => void payLink()} /> : null}
          {card.canCancel ? <Btn title="Cancel" kind="text" small onPress={() => setCancelling(true)} /> : null}
        </View>
      )}
      <Feedback tone="error" message={error} />
    </View>
  );
}

type AgentTab = 'profile' | 'booking' | 'history';
const TABS: { key: AgentTab; label: string; icon: [keyof typeof Ionicons.glyphMap, keyof typeof Ionicons.glyphMap] }[] = [
  { key: 'profile', label: 'Profile', icon: ['person-outline', 'person'] },
  { key: 'booking', label: 'New booking', icon: ['add-circle-outline', 'add-circle'] },
  { key: 'history', label: 'History', icon: ['time-outline', 'time'] },
];

// Flat white bar like the partner app's: the open tab has a short red line above it and a filled red icon.
function AgentTabs({ current, onSelect }: { current: AgentTab; onSelect: (tab: AgentTab) => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.tabs, { paddingBottom: 6 + insets.bottom }]} accessibilityRole="tablist">
      {TABS.map((t) => {
        const on = current === t.key;
        const color = on ? colors.primary : colors.muted;
        return (
          <Pressable key={t.key} onPress={() => onSelect(t.key)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={t.label}
            style={({ pressed }) => [styles.tab, pressed && { opacity: 0.7 }]}>
            {on ? <View style={styles.tabLine} /> : null}
            <Ionicons name={t.icon[on ? 1 : 0]} size={24} color={color} />
            <Text style={[styles.tabText, on && { fontWeight: '600' }, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function AgentHome({ onSignOut }: { onSignOut: () => void }) {
  const [home, setHome] = useState<AgentHomeData | null>(null);
  const [tab, setTab] = useState<'profile' | 'history'>('history');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  // The open New booking page stays open over a browser refresh.
  const [booking, setBookingState] = useState(() => tabMemory.get<boolean>(AGENT_BOOKING_OPEN) === true);
  const setBooking = (open: boolean) => {
    setBookingState(open);
    if (open) tabMemory.set(AGENT_BOOKING_OPEN, true); else tabMemory.remove(AGENT_BOOKING_OPEN, AGENT_BOOKING_DRAFT);
  };
  const signOut = () => { tabMemory.remove(AGENT_BOOKING_OPEN, AGENT_BOOKING_DRAFT); onSignOut(); };
  const [amount, setAmount] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);
  const [payoutError, setPayoutError] = useState('');
  const payoutId = useRef('');

  const reload = useCallback(
    () => loadAgentHome().then(
      (data) => { setHome(data); setError(''); },
      (e) => setError(message(e)),
    ).finally(() => setLoading(false)),
    [],
  );
  // Fresh bids, drivers and money every half a minute while the home is open.
  useEffect(() => {
    if (booking) return undefined;
    void reload();
    const timer = setInterval(() => void reload(), 30000);
    return () => clearInterval(timer);
  }, [booking, reload]);

  // After a refresh with New booking open the list effect above does not run, so the account is loaded once here.
  useEffect(() => { if (booking) void reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => { setLoading(true); void reload(); };
  // A booking that was just placed (or any change) lands on History, where the new booking and its bids are.
  const done = (text: string) => { setNotice(text); setBooking(false); setTab('history'); refresh(); };
  const choose = (next: AgentTab) => {
    setNotice('');
    if (next === 'booking') { setBooking(true); return; }
    if (booking) setBooking(false);
    setTab(next);
  };

  const withdraw = async () => {
    if (withdrawing) return;
    setWithdrawing(true); setPayoutError('');
    // The same id until it succeeds, so a retry cannot ask twice.
    payoutId.current ||= newId('agp');
    try {
      await requestAgentPayout(payoutId.current, Number(amount));
      payoutId.current = '';
      setAmount('');
      // Stays on Profile, where the wallet and the withdrawal are.
      setNotice('Withdrawal requested. NESAM will pay to your UPI.');
      refresh();
    } catch (e) {
      setPayoutError(message(e));
    }
    setWithdrawing(false);
  };

  if (!home) {
    if (!error) return <FullScreenLoader label="Loading your agent account…" />;
    return (
      <Screen>
        <Feedback tone="error" message={error} />
        <Btn title="Try again" full onPress={refresh} />
        <Btn title="Sign out" kind="text" full onPress={signOut} />
      </Screen>
    );
  }

  const { rules, wallet } = home;
  const short = Math.max(0, rules.deposit - home.depositHeld);
  const blocked = !rules.on ? 'Agent booking is switched off for now.'
    : !rules.ready ? 'NESAM has not set the agent rules yet.'
    : short ? `Pay the security deposit of ${money(short)} to NESAM to start booking.`
    : wallet.available < 0 ? 'Your wallet is in minus. Clear it with NESAM to book again.' : '';
  const bar = <AgentTabs current={booking ? 'booking' : tab} onSelect={choose} />;
  // What the customer sees on a shared message: the agent's own travels name.
  const brand = formatName(home.agent.business || home.agent.name);
  const credits = home.entries.filter((e) => e.status !== 'cancelled');
  const blockedCard = blocked ? (
    <View style={styles.notice} accessibilityRole="alert">
      <Ionicons name="alert-circle-outline" size={18} color={colors.warning} />
      <Text style={styles.noticeText}>{blocked}</Text>
      {short || wallet.available < 0 ? <Btn title={`Call ${SUPPORT.display}`} icon="call-outline" kind="secondary" small onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} /> : null}
    </View>
  ) : null;

  if (booking) {
    return (
      <Screen footer={bar} flushFooter>
        <View style={styles.column}>
          {blockedCard ?? <AgentBookingForm home={home} onDone={done} onBack={() => setBooking(false)} />}
        </View>
      </Screen>
    );
  }

  return (
    <Screen refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} />} footer={bar} flushFooter>
      <View style={styles.column}>
        <Feedback message={notice} />
        <Feedback tone="error" message={error} />

        {tab === 'profile' ? (
        <>
        <View style={styles.head}>
          <View style={styles.headMid}>
            <Text style={styles.name}>{formatName(home.agent.name)}</Text>
            <Text style={styles.centred}>{home.agent.code} · {home.agent.business}</Text>
          </View>
        </View>

        <View style={styles.hero}>
          <Text style={styles.centred}>Wallet balance</Text>
          <Text style={styles.balance}>{money(wallet.available)}</Text>
          <View style={styles.stats}>
            {([['Waiting for trip payment', wallet.pending], ['Withdrawal requested', wallet.reserved], ['Earned so far', wallet.earned]] as const).map(([label, value]) => (
              <View key={label} style={styles.stat}>
                <Text style={styles.statValue}>{money(value)}</Text>
                <Text style={styles.statLabel}>{label}</Text>
              </View>
            ))}
          </View>
          {home.withdraw.on && wallet.available >= Math.max(1, home.withdraw.min) ? (
            <>
              <Field label={`Withdraw${home.agent.upi ? ` to ${home.agent.upi}` : ''} · at least ${money(home.withdraw.min)}`} value={amount} onChange={(v) => { setAmount(v.replace(/\D/g, '')); payoutId.current = ''; }} keyboard="number-pad" />
              {home.withdraw.tdsPercent && amount ? <Text style={ui.small}>TDS {home.withdraw.tdsPercent}% is taken off: you receive {money(Number(amount) - Math.round((Number(amount) * home.withdraw.tdsPercent) / 100))}.</Text> : null}
              <Btn title={withdrawing ? 'Sending…' : 'Withdraw'} busy={withdrawing} disabled={!amount} full onPress={() => void withdraw()} />
            </>
          ) : null}
          <Feedback tone="error" message={payoutError} />
        </View>

        <View style={ui.card}>
          <View style={styles.depRow}>
            <View style={styles.depIcon}><Ionicons name="shield-checkmark-outline" size={18} color={colors.primary} /></View>
            <View style={{ flex: 1 }}>
              <Text style={ui.value}>Security deposit held</Text>
              <Text style={ui.small}>{!rules.deposit ? 'Not required' : short ? `Required ${money(rules.deposit)}` : 'Fully paid'}</Text>
            </View>
            <Text style={styles.depAmount}>{money(home.depositHeld)}</Text>
          </View>
          {short ? <Text style={styles.centred}>Pay by UPI or cash to NESAM. The office records it here.</Text> : null}
        </View>

        <Text style={styles.section}>Credit details</Text>
        {credits.length ? (
          <View style={ui.card}>
            {credits.map((e, i) => (
              <View key={i} style={[styles.entry, i > 0 && styles.entryRule]}>
                <View style={{ flex: 1 }}>
                  <Text style={ui.value}>{ENTRY[e.type as keyof typeof ENTRY] ?? e.type}</Text>
                  {e.note || e.status === 'pending' ? <Text style={ui.small}>{[e.note, e.status === 'pending' ? 'waiting' : ''].filter(Boolean).join(' · ')}</Text> : null}
                </View>
                <Text style={[styles.entryAmount, { color: e.direction === 'credit' ? colors.success : colors.primary }]}>{e.direction === 'credit' ? '+' : '-'}{money(e.amount)}</Text>
              </View>
            ))}
          </View>
        ) : <View style={styles.empty}><Text style={styles.centred}>No credits yet. Your share of each booking appears here.</Text></View>}

        {blockedCard}
        <Btn title="Sign out" kind="text" full onPress={signOut} />
        </>
        ) : (
        <>
        <Text style={styles.section}>My bookings</Text>
        {home.bookings.length ? home.bookings.map((card) => <BookingCard key={card.id} card={card} brand={brand} onChanged={done} />) : <View style={styles.empty}><Text style={styles.centred}>No bookings yet.</Text></View>}
        </>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  column: { width: '100%', maxWidth: 520, alignSelf: 'center', gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 2 },
  tabs: { flexDirection: 'row', backgroundColor: colors.white, paddingHorizontal: 4 },
  tab: { flex: 1, minWidth: 0, minHeight: 62, alignItems: 'center', justifyContent: 'center', gap: 5, paddingTop: 4 },
  tabLine: { position: 'absolute', top: -1, width: 34, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: colors.primary },
  tabText: { fontSize: 11, lineHeight: 15, fontWeight: '500', textAlign: 'center' },
  headMid: { flex: 1, alignItems: 'center', gap: 2 },
  name: { fontSize: 18, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  centred: { fontSize: 12, lineHeight: 18, color: colors.muted, textAlign: 'center' },
  hero: { borderWidth: 1, borderColor: colors.primaryBorder, borderRadius: 18, padding: 16, gap: 8, backgroundColor: colors.primarySoft },
  balance: { fontSize: 32, lineHeight: 40, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  stats: { flexDirection: 'row', gap: 8, marginTop: 4 },
  stat: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 9, paddingHorizontal: 4, borderRadius: 12, backgroundColor: colors.white },
  statValue: { fontSize: 14, fontWeight: '700', color: colors.ink },
  statLabel: { fontSize: 10.5, lineHeight: 14, color: colors.muted, textAlign: 'center' },
  depRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  depIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  depAmount: { fontSize: 16, fontWeight: '700', color: colors.ink },
  notice: { alignItems: 'center', gap: 4, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, backgroundColor: colors.warningSoft, borderWidth: 1, borderColor: colors.warningBorder },
  noticeText: { fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: colors.warning, textAlign: 'center' },
  empty: { paddingVertical: 18, borderRadius: 14, borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed', backgroundColor: colors.white },
  section: { fontSize: 15, fontWeight: '700', color: colors.ink, marginTop: 10, textAlign: 'center' },
  ticket: { borderWidth: 1, borderColor: colors.border, borderTopWidth: 4, borderTopColor: colors.primary, borderRadius: 12, padding: 12, gap: 8, backgroundColor: colors.white },
  status: { fontSize: 11.5, fontWeight: '700', color: colors.primary, backgroundColor: colors.primarySoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, overflow: 'hidden' },
  body: { alignItems: 'center', gap: 2 },
  route: { fontSize: 15, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  sub: { fontSize: 12, lineHeight: 18, color: colors.muted, textAlign: 'center' },
  cells: { flexDirection: 'row', gap: 8 },
  cell: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 12, backgroundColor: colors.primarySoft },
  cellLabel: { fontSize: 11, fontWeight: '600', color: colors.muted, textAlign: 'center' },
  cellValue: { fontSize: 16, fontWeight: '800', color: colors.ink, textAlign: 'center' },
  entry: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 },
  entryRule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  entryAmount: { fontSize: 15, fontWeight: '800' },
  driver: { alignItems: 'center', gap: 3, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  driverName: { fontSize: 14, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  driverCar: { fontSize: 12.5, fontWeight: '600', color: colors.muted, textAlign: 'center', letterSpacing: 0.3 },
  driverRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center', alignItems: 'center', marginTop: 4 },
  call: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  callText: { fontSize: 12.5, fontWeight: '600', color: colors.ink },
  otp: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: colors.primarySoft },
  otpLabel: { fontSize: 11, fontWeight: '600', color: colors.muted },
  otpValue: { fontSize: 14, fontWeight: '800', color: colors.primary, letterSpacing: 1.5 },
  bids: { gap: 6, paddingTop: 2 },
  waiting: { fontSize: 12, fontWeight: '600', color: colors.muted, textAlign: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2, justifyContent: 'center', alignItems: 'center' },
});
