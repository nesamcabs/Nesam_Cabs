// An agent books for a customer: trip and customer → price, payment and driver pay → booking slip.
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { Btn, Dropdown, Feedback } from '../../components/kit/core';
import { CalendarField } from '../../components/CalendarField';
import { ActionError, newId } from '../../services/callables';
import {
  bookAgentTrip, quoteAgentTrip, searchPlaces,
  type AgentHomeData, type AgentPlace, type AgentQuote, type AgentTrip,
} from '../../services/agentService';
import { formatName } from '../../utils/names';
import { colors } from '../../theme';
import { Chips, Field, Line, money, ui } from './agentUi';

const TRIPS = [['One Way', 'One Way / Local'], ['Round Trip', 'Round Trip'], ['Local Rental', 'Rental'], ['Airport Taxi', 'Airport']] as const;
const range = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
const message = (e: unknown) => (e instanceof ActionError ? e.message : 'Something went wrong. Try again.');

function PlaceField({ label, value, onChange }: { label: string; value: AgentPlace | null; onChange: (p: AgentPlace | null) => void }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<AgentPlace[]>([]);
  const [note, setNote] = useState('');
  const asked = useRef(0);

  // Searches a moment after typing stops; a late reply to an older word is ignored.
  useEffect(() => {
    const id = ++asked.current;
    if (value || query.trim().length < 3) return undefined;
    const timer = setTimeout(() => {
      searchPlaces(query.trim()).then(
        (r) => { if (asked.current === id) { setFound(r.places.slice(0, 5)); setNote(r.places.length ? '' : 'No place found.'); } },
        (e) => { if (asked.current === id) setNote(message(e)); },
      );
    }, 450);
    return () => clearTimeout(timer);
  }, [query, value]);

  if (value) {
    return (
      <Pressable onPress={() => { onChange(null); setQuery(''); setFound([]); setNote(''); }} accessibilityRole="button" accessibilityLabel={`Change ${label}`} style={ui.field}>
        <Text style={ui.label}>{label} · tap to change</Text>
        <Text style={ui.value}>{value.name}</Text>
        <Text style={ui.small}>{value.address}</Text>
      </Pressable>
    );
  }
  return (
    <View>
      <Field label={label} value={query} onChange={setQuery} placeholder="Type a place and choose it" />
      {query.trim().length >= 3 ? found.map((p) => (
        <Pressable key={`${p.lat},${p.lng},${p.name}`} onPress={() => onChange(p)} accessibilityRole="button" style={styles.hit}>
          <Text style={ui.value}>{p.name}</Text>
          <Text style={ui.small}>{p.address}</Text>
        </Pressable>
      )) : null}
      {note && query.trim().length >= 3 ? <Text style={ui.small}>{note}</Text> : null}
    </View>
  );
}

export function AgentBookingForm({ home, onDone, onBack }: { home: AgentHomeData; onDone: (text: string) => void; onBack: () => void }) {
  const { rules } = home;
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [customerName, setName] = useState('');
  const [customerPhone, setPhone] = useState('');
  const [tripType, setTripType] = useState<AgentTrip['tripType']>('One Way');
  const [pickup, setPickup] = useState<AgentPlace | null>(null);
  const [drop, setDrop] = useState<AgentPlace | null>(null);
  const [date, setDate] = useState('');
  const [hour, setHour] = useState('9');
  const [minute, setMinute] = useState('00');
  const [half, setHalf] = useState<'AM' | 'PM'>('AM');
  const [days, setDays] = useState('1');
  const [hours, setHours] = useState('4');
  const [categoryId, setCategory] = useState(home.categories[0]?.id ?? '');
  const [notes, setNotes] = useState('');
  const [extra, setExtra] = useState('');
  const [payment, setPayment] = useState<'Cash' | 'Online'>('Cash');
  const [mode, setMode] = useState<'fixed' | 'bid'>(rules.fixed ? 'fixed' : 'bid');
  const [payout, setPayout] = useState('');
  const [quote, setQuote] = useState<AgentQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef('');

  const trip = (): AgentTrip => {
    const h = (Number(hour) % 12) + (half === 'PM' ? 12 : 0);
    return {
      tripType, categoryId, pickup: pickup!, drop: drop!, notes: notes.trim(),
      scheduledAt: `${date}T${String(h).padStart(2, '0')}:${minute}:00+05:30`,
      ...(tripType === 'Round Trip' ? { tripDays: Number(days) } : {}),
      ...(tripType === 'Local Rental' ? { rentalHours: Number(hours) } : {}),
    };
  };
  const extraValue = rules.priceRule === 'extra' ? Number(extra) || 0 : 0;

  const price = async (next: 2 | 3) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const q = await quoteAgentTrip(trip(), extraValue);
      setQuote(q);
      if (next === 3) {
        const value = Number(payout);
        if (!(value >= q.payoutMin && value <= q.payoutMax)) { setError(`Driver payout must be from ${money(q.payoutMin)} to ${money(q.payoutMax)}.`); setBusy(false); return; }
        if (mode === 'bid' && !q.bidOpen) { setError('The pickup is too near for bidding. Use Fixed payout.'); setBusy(false); return; }
        requestId.current = newId('agb');
      }
      setStep(next);
    } catch (e) {
      setError(message(e));
    }
    setBusy(false);
  };

  const toPrice = () => {
    const missing = customerName.trim().length < 2 ? 'Enter the customer name.'
      : !/^[6-9]\d{9}$/.test(customerPhone) ? 'Enter the customer’s 10-digit mobile number.'
      : !pickup || !drop ? 'Choose the pickup and drop from the list.'
      : !date ? 'Choose the pickup date.'
      : !categoryId ? 'Choose the vehicle.' : '';
    if (missing) return setError(missing);
    void price(2);
    return undefined;
  };

  const confirm = async () => {
    if (busy || !quote) return;
    setBusy(true); setError('');
    try {
      const made = await bookAgentTrip({
        requestId: requestId.current, trip: trip(), customerName: formatName(customerName), customerPhone, payment, mode,
        extra: extraValue, payout: Number(payout), expectedFare: quote.nesamFare,
      });
      onDone(made.published ? `${made.bookingCode} booked. It is with the drivers now.` : `${made.bookingCode} booked. NESAM will send it to drivers.`);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  const margin = quote ? Math.max(0, quote.taxable - (Number(payout) || 0)) : 0;
  const nesam = quote ? Math.round(margin * quote.companyPercent) / 100 : 0;

  return (
    <View>
      <View style={styles.head}>
        <Text style={ui.title}>New booking</Text>
        <Text style={styles.step}>{step} / 3</Text>
      </View>

      {step === 1 ? (
        <>
          <Field label="Customer name" value={customerName} onChange={setName} />
          <Field label="Customer mobile" value={customerPhone} onChange={(v) => setPhone(v.replace(/\D/g, '').slice(0, 10))} keyboard="phone-pad" />
          <Chips options={TRIPS} value={tripType} onChange={setTripType} />
          <PlaceField label="Pickup" value={pickup} onChange={setPickup} />
          <PlaceField label="Drop" value={drop} onChange={setDrop} />
          <CalendarField label="Pickup date" value={date} onChange={setDate} minimumDate={new Date()} boxed />
          <View style={styles.row}>
            <Dropdown label="Hour" value={hour} options={range(12).map((v) => ({ value: v, label: v }))} onChange={setHour} style={styles.cell} />
            <Dropdown label="Minute" value={minute} options={['00', '15', '30', '45'].map((v) => ({ value: v, label: v }))} onChange={setMinute} style={styles.cell} />
            <Dropdown label="AM or PM" value={half} options={[{ value: 'AM', label: 'AM' }, { value: 'PM', label: 'PM' }]} onChange={setHalf} style={styles.cell} />
          </View>
          {tripType === 'Round Trip' ? <Dropdown label="Number of days" value={days} options={range(15).map((v) => ({ value: v, label: `${v} day${v === '1' ? '' : 's'}` }))} onChange={setDays} style={styles.gap} /> : null}
          {tripType === 'Local Rental' ? <Dropdown label="Rental hours" value={hours} options={range(15).map((v) => ({ value: v, label: `${v} hour${v === '1' ? '' : 's'}` }))} onChange={setHours} style={styles.gap} /> : null}
          <Chips options={home.categories.map((c) => [c.id, c.name] as const)} value={categoryId} onChange={setCategory} />
          <Field label="Note for the driver (optional)" value={notes} onChange={setNotes} />
          <Feedback tone="error" message={error} />
          <Btn title={busy ? 'Checking fare…' : 'Check fare'} busy={busy} full onPress={toPrice} style={styles.cta} />
          <Btn title="Back" kind="text" full disabled={busy} onPress={onBack} />
        </>
      ) : null}

      {step === 2 && quote ? (
        <>
          <View style={ui.card}>
            <Line label={`${quote.categoryName} · ${Math.round(quote.roadKm)} km`} value="" />
            <Line label="NESAM fare" value={money(quote.nesamFare)} />
            {quote.total !== quote.nesamFare ? <Line label="With your extra" value={money(quote.total)} bold /> : null}
          </View>
          {rules.priceRule === 'extra' ? <Field label={`Your extra (up to ${money(rules.maxExtra)})`} value={extra} onChange={(v) => setExtra(v.replace(/\D/g, ''))} keyboard="number-pad" /> : null}
          <Text style={styles.section}>Customer pays by</Text>
          <Chips options={[['Cash', 'Cash to driver'], ['Online', 'Online link']] as const} value={payment} onChange={setPayment} />
          <Text style={styles.section}>Driver pay</Text>
          <Chips options={[...(rules.fixed ? [['fixed', 'Fixed payout'] as const] : []), ...(rules.bid ? [['bid', 'Bidding'] as const] : [])]} value={mode} onChange={setMode} />
          <Field label={`${mode === 'bid' ? 'Highest bid allowed' : 'Driver payout'} · ${money(quote.payoutMin)} to ${money(quote.payoutMax)}`} value={payout} onChange={(v) => setPayout(v.replace(/\D/g, ''))} keyboard="number-pad" />
          {mode === 'bid' && Number(payout) > 0 ? <Text style={ui.small}>Bidding starts at {money(Math.round((Number(payout) * (100 - quote.bidBelowPercent)) / 100))}.</Text> : null}
          <Feedback tone="error" message={error} />
          <Btn title={busy ? 'Checking…' : 'See booking slip'} busy={busy} full disabled={!payout} onPress={() => void price(3)} style={styles.cta} />
          <Btn title="Back" kind="text" full disabled={busy} onPress={() => { setError(''); setStep(1); }} />
        </>
      ) : null}

      {step === 3 && quote ? (
        <>
          <View style={styles.ticket}>
            <Text style={ui.value}>{pickup?.name} → {drop?.name}</Text>
            <Text style={ui.small}>{tripType} · {quote.categoryName} · {date.split('-').reverse().join('/')}, {hour}:{minute} {half}</Text>
            <Text style={ui.small}>{formatName(customerName)} · {customerPhone}</Text>
          </View>
          <View style={ui.card}>
            <Line label={`Customer pays (${payment === 'Cash' ? 'cash' : 'online'})`} value={money(quote.total)} bold />
            <Line label="GST in this" value={money(quote.total - quote.taxable)} />
            <Line label={mode === 'bid' ? 'Driver, at most' : 'Driver payout'} value={money(Number(payout))} />
            <Line label="NESAM share" value={money(nesam)} />
            <Line label={mode === 'bid' ? 'You earn at least' : 'You earn'} value={money(margin - nesam)} bold />
          </View>
          <Text style={ui.small}>Your share reaches your wallet after the trip is completed and paid.{rules.cancelCharge ? ` Cancelling after a driver is assigned costs ${money(rules.cancelCharge)}.` : ''}</Text>
          <Feedback tone="error" message={error} />
          <Btn title={busy ? 'Booking…' : 'Confirm booking'} busy={busy} full onPress={() => void confirm()} style={styles.cta} />
          <Btn title="Back" kind="text" full disabled={busy} onPress={() => { setError(''); setStep(2); }} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  step: { fontSize: 13, fontWeight: '700', color: colors.primary },
  row: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  cell: { flex: 1 },
  gap: { marginBottom: 10 },
  hit: { borderWidth: 1, borderColor: colors.primaryBorder, borderRadius: 10, padding: 10, marginTop: 6 },
  section: { fontSize: 13, fontWeight: '700', color: colors.ink, marginTop: 8 },
  ticket: { borderWidth: 1, borderColor: colors.border, borderLeftWidth: 5, borderLeftColor: colors.primary, borderRadius: 12, padding: 12, marginBottom: 10, gap: 3, backgroundColor: colors.white },
  cta: { marginTop: 12 },
});
