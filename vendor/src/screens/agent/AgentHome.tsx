// An approved agent's home: wallet and security deposit, New booking, and their bookings with driver details, bids,
// payment link and cancel.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, RefreshControl, StyleSheet, View } from 'react-native';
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
import { Field, Line, money, ui } from './agentUi';

const message = (e: unknown) => (e instanceof ActionError ? e.message : 'Something went wrong. Try again.');
const share = (text: string) => void Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`);
const ENTRY = { share: 'Booking share', cancel_charge: 'Cancel charge', payout: 'Withdrawal', adjustment: 'NESAM adjustment' } as const;

function BookingCard({ card, onChanged }: { card: AgentBookingCard; onChanged: (text: string) => void }) {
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
  const details = () => share([
    `NESAM booking ${card.code}`, `${card.pickup} → ${card.drop}`, `${card.date}, ${card.time} · ${card.vehicle}`, `Fare: ${money(card.fare)}`,
    card.driver ? `Driver: ${card.driver.name} ${card.driver.phone}` : '', card.driver?.vehicle ? `Vehicle: ${card.driver.vehicle}` : '', card.otp ? `Trip OTP: ${card.otp}` : '',
  ].filter(Boolean).join('\n'));
  const payLink = () => run(async () => {
    const link = card.paymentLink || (await agentPaymentLink(card.id)).url;
    share(`Pay for NESAM booking ${card.code}: ${link}`);
    return '';
  });
  const closed = ['Completed', 'Cancelled', 'Rejected'].includes(card.status);

  return (
    <View style={styles.ticket}>
      <View style={ui.line}>
        <Text style={ui.value}>{card.code}</Text>
        <Text style={styles.status}>{card.status}</Text>
      </View>
      <Text style={ui.small}>{card.pickup} → {card.drop}</Text>
      <Text style={ui.small}>{card.date}, {card.time} · {card.tripType} · {card.vehicle}</Text>
      <Text style={ui.small}>{card.customer} · {money(card.fare)} · {card.payment}{card.paid ? ' · Paid' : ''}</Text>
      {card.status !== 'Cancelled' ? <Text style={styles.share}>{card.shareFinal ? 'Your share' : 'Your share (expected)'}: {money(card.share)}</Text> : null}
      {card.driver ? <Text style={ui.small}>{card.driver.name} · {card.driver.phone} · {card.driver.vehicle}{card.otp ? ` · OTP ${card.otp}` : ''}</Text> : null}

      {card.bids.length ? (
        <View style={{ gap: 6 }}>
          <Text style={ui.value}>Bids</Text>
          {card.bids.map((bid) => (
            <View key={bid.id} style={ui.line}>
              <Text style={ui.lineLabel}>{formatName(bid.name)} · {money(bid.amount)}</Text>
              <Btn title="Choose" small busy={busy} onPress={() => void run(async () => { await awardAgentBid(card.id, bid.id); return `${card.code}: driver chosen.`; })} />
            </View>
          ))}
        </View>
      ) : card.mode === 'bid' && !card.driver && !closed ? <Text style={ui.small}>Waiting for bids.</Text> : null}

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

export function AgentHome({ onSignOut }: { onSignOut: () => void }) {
  const [home, setHome] = useState<AgentHomeData | null>(null);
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
  const done = (text: string) => { setNotice(text); setBooking(false); refresh(); };

  const withdraw = async () => {
    if (withdrawing) return;
    setWithdrawing(true); setPayoutError('');
    // The same id until it succeeds, so a retry cannot ask twice.
    payoutId.current ||= newId('agp');
    try {
      await requestAgentPayout(payoutId.current, Number(amount));
      payoutId.current = '';
      setAmount('');
      done('Withdrawal requested. NESAM will pay to your UPI.');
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

  if (booking) {
    return (
      <Screen>
        <View style={styles.column}>
          <AgentBookingForm home={home} onDone={done} onBack={() => setBooking(false)} />
        </View>
      </Screen>
    );
  }

  const { rules, wallet } = home;
  const short = Math.max(0, rules.deposit - home.depositHeld);
  const blocked = !rules.on ? 'Agent booking is switched off for now.'
    : !rules.ready ? 'NESAM has not set the agent rules yet.'
    : short ? `Pay the security deposit of ${money(short)} to NESAM to start booking.`
    : wallet.available < 0 ? 'Your wallet is in minus. Clear it with NESAM to book again.' : '';

  return (
    <Screen refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} />}>
      <View style={styles.column}>
        <View style={styles.head}>
          <View style={styles.headSide} />
          <View style={styles.headMid}>
            <Text style={styles.name}>{formatName(home.agent.name)}</Text>
            <Text style={styles.centred}>{home.agent.code} · {home.agent.business}</Text>
          </View>
          <View style={[styles.headSide, { alignItems: 'flex-end' }]}>
            <Btn title="Sign out" kind="text" small onPress={signOut} />
          </View>
        </View>
        <Feedback message={notice} />
        <Feedback tone="error" message={error} />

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
          {short || wallet.available < 0 ? <Btn title={`Call ${SUPPORT.display}`} icon="call-outline" kind="secondary" small onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} /> : null}
        </View>

        {blocked ? (
          <View style={styles.notice} accessibilityRole="alert">
            <Ionicons name="alert-circle-outline" size={18} color={colors.warning} />
            <Text style={styles.noticeText}>{blocked}</Text>
          </View>
        ) : null}
        <Btn title="New booking" icon="add" full disabled={!!blocked} onPress={() => { setNotice(''); setBooking(true); }} />

        <Text style={styles.section}>My bookings</Text>
        {home.bookings.length ? home.bookings.map((card) => <BookingCard key={card.id} card={card} onChanged={done} />) : <View style={styles.empty}><Text style={styles.centred}>No bookings yet.</Text></View>}

        {home.entries.length ? (
          <>
            <Text style={styles.section}>Wallet history</Text>
            <View style={ui.card}>
              {home.entries.filter((e) => e.status !== 'cancelled').map((e, i) => (
                <Line key={i} label={`${ENTRY[e.type as keyof typeof ENTRY] ?? e.type}${e.note ? ` · ${e.note}` : ''}${e.status === 'pending' ? ' · waiting' : ''}`}
                  value={`${e.direction === 'credit' ? '+' : '-'}${money(e.amount)}`} />
              ))}
            </View>
          </>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  column: { width: '100%', maxWidth: 520, alignSelf: 'center', gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 2 },
  headSide: { width: 78 },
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
  ticket: { borderWidth: 1, borderColor: colors.border, borderLeftWidth: 5, borderLeftColor: colors.primary, borderRadius: 12, padding: 12, gap: 4, backgroundColor: colors.white },
  status: { fontSize: 12, fontWeight: '700', color: colors.primary },
  share: { fontSize: 13, fontWeight: '700', color: colors.success },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
});
