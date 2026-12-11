// An agent books for a customer: trip and customer → price, payment and driver pay → booking slip.
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { Btn, Dropdown, Feedback } from '../../components/kit/core';
import { CalendarField } from '../../components/CalendarField';
import { TimeField } from '../../components/TimeField';
import { ActionError, newId } from '../../services/callables';
import {
  bookAgentTrip, quoteAgentTrip, searchPlaces,
  type AgentHomeData, type AgentPlace, type AgentQuote, type AgentTrip,
} from '../../services/agentService';
import { formatName } from '../../utils/names';
import { AGENT_BOOKING_DRAFT, tabMemory } from '../../utils/tabMemory';
import { SCHEDULE_MAX_DAYS, clockForDay, defaultPickup, pickupMoment, scheduleProblem, slotOpen } from '../../utils/pickupSchedule';
import { colors } from '../../theme';
import { Chips, Field, money, ui } from './agentUi';

// Local and One Way are both a one-way booking; the server prices it as Local or Outstation from the distance.
type Kind = 'Local' | 'Rental' | 'One Way' | 'Round Trip' | 'Multicity';
const TRIPS = [['Local', 'Local'], ['Rental', 'Rental'], ['One Way', 'One Way'], ['Round Trip', 'Round Trip'], ['Multicity', 'Multicity']] as const;
const TRIP_TYPE: Record<Kind, AgentTrip['tripType']> = { Local: 'One Way', Rental: 'Local Rental', 'One Way': 'One Way', 'Round Trip': 'Round Trip', Multicity: 'Multicity' };
const MAX_STOPS = 8;
const COUNTRY_CODES = [
  { value: '+91', label: '+91', hint: 'India' }, { value: '+971', label: '+971', hint: 'UAE' }, { value: '+966', label: '+966', hint: 'Saudi Arabia' },
  { value: '+974', label: '+974', hint: 'Qatar' }, { value: '+965', label: '+965', hint: 'Kuwait' }, { value: '+968', label: '+968', hint: 'Oman' },
  { value: '+973', label: '+973', hint: 'Bahrain' }, { value: '+65', label: '+65', hint: 'Singapore' }, { value: '+60', label: '+60', hint: 'Malaysia' },
  { value: '+94', label: '+94', hint: 'Sri Lanka' }, { value: '+44', label: '+44', hint: 'United Kingdom' }, { value: '+1', label: '+1', hint: 'USA / Canada' },
  { value: '+61', label: '+61', hint: 'Australia' },
];
const VEHICLE_ORDER = ['Hatchback', 'Sedan', 'Suv', 'Muv', 'Innova', 'Innova Crysta'] as const;
const range = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
const message = (e: unknown) => (e instanceof ActionError ? e.message : 'Something went wrong. Try again.');

/** What is kept over a page refresh. */
interface Draft {
  customerName: string; customerPhone: string; countryCode: string; kind: Kind; pickup: AgentPlace | null; pickedDrop: AgentPlace | null;
  stops: { key: number; place: AgentPlace | null }[]; days: string; hours: string; categoryId: string; notes: string;
}

function PlaceField({ label, value, onChange }: { label: string; value: AgentPlace | null; onChange: (p: AgentPlace | null) => void }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<AgentPlace[]>([]);
  const [note, setNote] = useState('');
  const [searching, setSearching] = useState(false);
  const asked = useRef(0);

  // Searches a moment after typing stops; a late reply to an older word is ignored.
  useEffect(() => {
    const id = ++asked.current;
    if (value || query.trim().length < 3) { setSearching(false); setFound([]); setNote(''); return undefined; }
    setSearching(true); setNote('');
    const timer = setTimeout(() => {
      searchPlaces(query.trim()).then(
        (r) => { if (asked.current === id) { setFound(r.places.slice(0, 5)); setNote(r.places.length ? '' : 'No place found.'); setSearching(false); } },
        (e) => { if (asked.current === id) { setFound([]); setNote(message(e)); setSearching(false); } },
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [query, value]);

  if (value) {
    return (
      <Pressable onPress={() => { onChange(null); setQuery(''); setFound([]); setNote(''); }} accessibilityRole="button" accessibilityLabel={`Change ${label}`} style={ui.field}>
        <Text style={[ui.label, { textAlign: 'center' }]}>{label} · tap to change</Text>
        <Text style={[ui.value, { textAlign: 'center' }]}>{value.name}</Text>
        <Text style={[ui.small, { textAlign: 'center' }]}>{value.address}</Text>
      </Pressable>
    );
  }
  return (
    <View>
      <Field label={label} value={query} onChange={setQuery} placeholder="Type a place and choose it" centered />
      {query.trim().length >= 3 ? found.map((p) => (
        <Pressable key={`${p.lat},${p.lng},${p.name}`} onPress={() => onChange(p)} accessibilityRole="button" style={styles.hit}>
          <Text style={[ui.value, { textAlign: 'center' }]}>{p.name}</Text>
          <Text style={[ui.small, { textAlign: 'center' }]}>{p.address}</Text>
        </Pressable>
      )) : null}
      {searching && query.trim().length >= 3 ? <Text style={[ui.small, { textAlign: 'center', marginTop: 6 }]}>Searching places…</Text> : null}
      {!searching && note && query.trim().length >= 3 ? <Text style={[ui.small, { textAlign: 'center', marginTop: 6 }]}>{note}</Text> : null}
    </View>
  );
}

export function AgentBookingForm({ home, onDone, onBack }: { home: AgentHomeData; onDone: (text: string) => void; onBack: () => void }) {
  const { rules } = home;
  // A page refresh keeps what was typed on the first page (the price and slip pages are asked from the server again).
  const [saved] = useState(() => tabMemory.get<Partial<Draft>>(AGENT_BOOKING_DRAFT));
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [customerName, setName] = useState(saved?.customerName ?? '');
  const [customerPhone, setPhone] = useState(saved?.customerPhone ?? '');
  const [countryCode, setCountryCode] = useState(saved?.countryCode ?? '+91');
  // The number sent to the server: Indian numbers as 10 digits (as before), any other country as +code + number.
  const fullPhone = countryCode === '+91' ? customerPhone : `${countryCode}${customerPhone}`;
  const [kind, setKind] = useState<Kind>(saved?.kind ?? 'Local');
  const tripType = TRIP_TYPE[kind];
  const [pickup, setPickup] = useState<AgentPlace | null>(saved?.pickup ?? null);
  const [pickedDrop, setDrop] = useState<AgentPlace | null>(saved?.pickedDrop ?? null);
  // A rental stays in the pickup city, so it has no drop to choose: the drop is the "Local City Disposal" place the
  // Nesam Cabs page builds from the pickup (a few hundred metres inland; it is never priced by distance).
  const drop: AgentPlace | null = kind === 'Rental' && pickup
    ? { name: 'Local City Disposal', address: `${pickup.name} & City Limits (Within city disposal)`, lat: pickup.lat + 0.003, lng: pickup.lng - 0.003, type: 'other' }
    : kind === 'Rental' ? null : pickedDrop;
  // Multicity: the cities between pickup and drop. Each has a stable key so removing one keeps the others' text.
  const [stops, setStops] = useState<{ key: number; place: AgentPlace | null }[]>(saved?.stops?.length ? saved.stops : [{ key: 1, place: null }]);
  const nextStop = useRef(Math.max(1, ...(saved?.stops ?? []).map((x) => x.key)) + 1);
  // The pickup starts today, 30 minutes from now (rounded up to 5 minutes), as on the Nesam Cabs booking page. Until the agent
  // picks a date or time it keeps following the clock.
  const [start] = useState(defaultPickup);
  const [date, setDate] = useState(start.date);
  const [dateOpen, setDateOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const [hour, setHour] = useState(start.clock.hour);
  const [minute, setMinute] = useState(start.clock.minute);
  const [half, setHalf] = useState<'AM' | 'PM'>(start.clock.half);
  const scheduleTouched = useRef(false);
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      setTick((n) => n + 1);
      if (scheduleTouched.current) return;
      const next = defaultPickup();
      setDate(next.date); setHour(next.clock.hour); setMinute(next.clock.minute); setHalf(next.clock.half);
    }, 30000);
    return () => clearInterval(timer);
  }, []);
  const [scheduleError, setScheduleError] = useState('');
  const [days, setDays] = useState(saved?.days ?? '1');
  const [hours, setHours] = useState(saved?.hours ?? '4');
  // Only these vehicles are offered to agents, in this order (a name the office has not created is simply not shown).
  const vehicles = VEHICLE_ORDER.flatMap((name) => home.categories.filter((c) => c.name.trim().toLowerCase() === name.toLowerCase()).slice(0, 1));
  const [categoryId, setCategory] = useState(saved?.categoryId && vehicles.some((v) => v.id === saved.categoryId) ? saved.categoryId : vehicles[0]?.id ?? '');
  const [notes, setNotes] = useState(saved?.notes ?? '');
  const [payment, setPayment] = useState<'Cash' | 'Online'>('Cash');
  // What the agent fixes: the fare the customer pays, the km it covers, the rate beyond it, and the bidding range. There is no fixed payout.
  const [fare, setFare] = useState('');
  const [kmLimit, setKmLimit] = useState('');
  const [extraKmRate, setExtraKmRate] = useState('');
  const [bidStart, setBidStart] = useState('');
  const [bidClose, setBidClose] = useState('');
  const [quote, setQuote] = useState<AgentQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef('');
  useEffect(() => {
    tabMemory.set(AGENT_BOOKING_DRAFT, { customerName, customerPhone, countryCode, kind, pickup, pickedDrop, stops, days, hours, categoryId, notes } satisfies Draft);
  }, [customerName, customerPhone, countryCode, kind, pickup, pickedDrop, stops, days, hours, categoryId, notes]);

  const trip = (): AgentTrip => {
    const h = (Number(hour) % 12) + (half === 'PM' ? 12 : 0);
    return {
      tripType, categoryId, pickup: pickup!, drop: drop!, notes: notes.trim(),
      scheduledAt: `${date}T${String(h).padStart(2, '0')}:${minute}:00+05:30`,
      ...(tripType === 'Round Trip' || tripType === 'Multicity' ? { tripDays: Number(days) } : {}),
      ...(tripType === 'Local Rental' ? { rentalHours: Number(hours) } : {}),
      ...(tripType === 'Multicity' ? { stops: stops.flatMap((s) => (s.place ? [s.place] : [])) } : {}),
    };
  };
  const price = async (next: 2 | 3) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (next === 3) {
        const problem = !(Number(fare) >= 1) ? 'Enter the fare the customer pays.'
          : !(Number(kmLimit) >= 1) ? 'Enter the km limit.'
          : !(Number(extraKmRate) >= 1) ? 'Enter the extra km rate.'
          : !(Number(bidStart) >= 1) ? 'Enter the starting bid.'
          : !(Number(bidClose) >= 1) ? 'Enter the closing bid.'
          : Number(bidStart) > Number(bidClose) ? 'The starting bid cannot be more than the closing bid.' : '';
        if (problem) { setError(problem); setBusy(false); return; }
      }
      const q = await quoteAgentTrip(trip(), next === 3 ? Number(fare) : undefined);
      setQuote(q);
      if (next === 2) setKmLimit((k) => k || String(Math.max(1, Math.round(q.roadKm))));
      if (next === 3) {
        // An older server does not know the agent's own fare: its figures would be wrong, so nothing is shown from it.
        if (q.maxBid === undefined || q.taxable === undefined) { setError('The booking service is being updated. Please try again shortly.'); setBusy(false); return; }
        if (Number(bidClose) > q.maxBid) { setError(`The closing bid can be at most ${money(q.maxBid)}, the fare without GST.`); setBusy(false); return; }
        if (!q.bidOpen) { setError('The pickup is too near for bidding. Choose a later pickup time.'); setBusy(false); return; }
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
      : countryCode === '+91' && !/^[6-9]\d{9}$/.test(customerPhone) ? 'Enter the customer’s 10-digit mobile number.'
      : countryCode !== '+91' && (customerPhone.length < 6 || countryCode.length - 1 + customerPhone.length > 15) ? 'Enter the customer’s full mobile number for that country.'
      : !pickup || !drop ? (kind === 'Rental' ? 'Choose the pickup from the list.' : 'Choose the pickup and drop from the list.')
      : tripType === 'Multicity' && stops.some((s) => !s.place) ? 'Choose every city from the list, or remove the empty one.'
      : !date ? 'Choose the pickup date.'
      : scheduleProblem(pickupMoment(date, { hour, minute, half })) ? scheduleProblem(pickupMoment(date, { hour, minute, half }))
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
        requestId: requestId.current, trip: trip(), customerName: formatName(customerName), customerPhone: fullPhone, payment,
        fare: Number(fare), kmLimit: Number(kmLimit), extraKmRate: Number(extraKmRate), bidStart: Number(bidStart), bidClose: Number(bidClose),
      });
      onDone(made.published ? `${made.bookingCode} booked. It is with the drivers now.` : `${made.bookingCode} booked. NESAM will send it to drivers.`);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  const margin = quote?.taxable !== undefined ? Math.max(0, quote.taxable - (Number(bidClose) || 0)) : 0;
  const nesam = quote ? Math.round(margin * quote.companyPercent) / 100 : 0;

  return (
    <View>
      <View style={styles.head}>
        <Text style={ui.title}>New booking</Text>
        <View style={styles.dots} accessibilityLabel={`Step ${step} of 3`}>
          {[1, 2, 3].map((n) => <View key={n} style={[styles.dot, n <= step && styles.dotOn]} />)}
        </View>
        <Text style={styles.step}>Step {step} of 3</Text>
      </View>

      {step === 1 ? (
        <>
          <View style={styles.pair}>
            <Field compact label="Customer name" value={customerName} onChange={setName} style={styles.cell} />
            <Field
              compact label="Customer mobile" placeholder="Number" value={customerPhone} keyboard="phone-pad" style={styles.cell}
              onChange={(v) => setPhone(v.replace(/\D/g, '').slice(0, countryCode === '+91' ? 10 : 14))}
              prefix={<Dropdown bare label="Country code" value={countryCode} options={COUNTRY_CODES} onChange={(c) => { setCountryCode(c); setPhone((p) => p.slice(0, c === '+91' ? 10 : 14)); }} style={styles.codePick} />}
            />
          </View>
          <Chips options={TRIPS} value={kind} onChange={(k) => { setKind(k); setError(''); }} columns={3} />
          <PlaceField label={kind === 'Multicity' ? 'Start city' : 'Pickup'} value={pickup} onChange={setPickup} />
          {kind === 'Multicity' ? stops.map((s, i) => (
            <View key={s.key}>
              <PlaceField label={`City ${i + 1}`} value={s.place} onChange={(p) => setStops((all) => all.map((x) => (x.key === s.key ? { ...x, place: p } : x)))} />
              {stops.length > 1 ? (
                <Pressable onPress={() => setStops((all) => all.filter((x) => x.key !== s.key))} accessibilityRole="button" accessibilityLabel={`Remove city ${i + 1}`} style={styles.remove}>
                  <Text style={styles.removeText}>Remove city {i + 1}</Text>
                </Pressable>
              ) : null}
            </View>
          )) : null}
          {kind === 'Multicity' && stops.length < MAX_STOPS ? (
            <Pressable onPress={() => setStops((all) => [...all, { key: nextStop.current++, place: null }])} accessibilityRole="button" style={styles.add}>
              <Text style={styles.addText}>+ Add another city</Text>
            </Pressable>
          ) : null}
          {kind === 'Rental' ? null : <PlaceField label={kind === 'Multicity' ? 'Final drop' : 'Drop'} value={pickedDrop} onChange={setDrop} />}
          {/* Pickup date and time side by side, like the Nesam Cabs booking page. The tiles never change size; the touched one opens its panel underneath, across the full width, and the other stays closed. */}
          <View style={styles.dateTime}>
            <View style={styles.when}>
              <CalendarField label="Pickup date" value={date} minimumDate={new Date()} maximumDate={new Date(Date.now() + SCHEDULE_MAX_DAYS * 86400000)} boxed part="tile" open={dateOpen} onToggle={() => { setDateOpen((o) => !o); setTimeOpen(false); }} style={{}}
                onChange={(iso) => {
                  scheduleTouched.current = true;
                  const c = clockForDay(iso, { hour, minute, half });
                  setDate(iso); setHour(c.hour); setMinute(c.minute); setHalf(c.half); setScheduleError('');
                }} />
            </View>
            <TimeField part="tile" label="Pickup time" hour={hour} minute={minute} half={half} open={timeOpen} onToggle={() => { setTimeOpen((o) => !o); setDateOpen(false); }} style={styles.when}
              available={(h24, m) => !date || slotOpen(date, h24, m)} error={scheduleError}
              onChange={(next) => { scheduleTouched.current = true; setHour(next.hour); setMinute(next.minute); setHalf(next.half); setScheduleError(''); }} />
            {dateOpen ? (
              <View style={styles.whenOpen}>
                <CalendarField part="panel" open label="Pickup date" value={date} minimumDate={new Date()} maximumDate={new Date(Date.now() + SCHEDULE_MAX_DAYS * 86400000)} boxed onToggle={() => setDateOpen(false)} style={{}}
                  onChange={(iso) => {
                    scheduleTouched.current = true;
                    const c = clockForDay(iso, { hour, minute, half });
                    setDate(iso); setHour(c.hour); setMinute(c.minute); setHalf(c.half); setScheduleError('');
                  }} />
              </View>
            ) : null}
            {timeOpen ? (
              <View style={styles.whenOpen}>
                <TimeField part="panel" open label="Pickup time" hour={hour} minute={minute} half={half} onToggle={() => setTimeOpen(false)} style={{}}
                  available={(h24, m) => !date || slotOpen(date, h24, m)}
                  onChange={(next) => { scheduleTouched.current = true; setHour(next.hour); setMinute(next.minute); setHalf(next.half); setScheduleError(''); }} />
              </View>
            ) : null}
          </View>
          {tripType === 'Round Trip' || tripType === 'Multicity' ? <PickField label="Number of days" icon="calendar-outline"><Dropdown label="Number of days" value={days} options={range(15).map((v) => ({ value: v, label: `${v} day${v === '1' ? '' : 's'}` }))} onChange={setDays} style={styles.pickIn} centered /></PickField> : null}
          {tripType === 'Local Rental' ? <PickField label="Rental hours" icon="time-outline"><Dropdown label="Rental hours" value={hours} options={range(15).map((v) => ({ value: v, label: `${v} hour${v === '1' ? '' : 's'}` }))} onChange={setHours} style={styles.pickIn} centered /></PickField> : null}
          <Chips options={vehicles.map((c) => [c.id, c.name] as const)} value={categoryId} onChange={setCategory} columns={2} />
          <Field label="Note for the driver (optional)" value={notes} onChange={setNotes} centered />
          <Feedback tone="error" message={error} />
          <Btn title={busy ? 'Checking fare…' : 'Check fare'} busy={busy} full onPress={toPrice} style={styles.cta} />
          <Btn title="Back" kind="text" full disabled={busy} onPress={onBack} />
        </>
      ) : null}

      {step === 2 && quote ? (
        <>
          <View style={[ui.card, styles.fareCard]}>
            <Text style={styles.fareTrip}>{quote.categoryName} · {Math.round(quote.roadKm)} km</Text>
          </View>
          <Text style={styles.section}>Customer pays by</Text>
          <Chips options={[['Cash', 'Cash to driver'], ['Online', 'Online link']] as const} value={payment} onChange={setPayment} columns={2} />
          <Text style={styles.section}>Your fare</Text>
          <Field label={payment === 'Cash' ? 'Cash to collect from the customer (₹)' : 'Fare the customer pays (₹)'} value={fare} onChange={(v) => setFare(v.replace(/\D/g, '').slice(0, 7))} keyboard="number-pad" centered />
          <View style={styles.pair}>
            <Field compact label="Km limit" value={kmLimit} onChange={(v) => setKmLimit(v.replace(/\D/g, '').slice(0, 4))} keyboard="number-pad" style={styles.cell} />
            <Field compact label="Extra km rate (₹ per km)" value={extraKmRate} onChange={(v) => setExtraKmRate(v.replace(/\D/g, '').slice(0, 4))} keyboard="number-pad" style={styles.cell} />
          </View>
          <Text style={styles.section}>Driver bidding</Text>
          <View style={styles.pair}>
            <Field compact label="Starting bid (₹)" value={bidStart} onChange={(v) => setBidStart(v.replace(/\D/g, '').slice(0, 7))} keyboard="number-pad" style={styles.cell} />
            <Field compact label="Closing bid (₹)" value={bidClose} onChange={(v) => setBidClose(v.replace(/\D/g, '').slice(0, 7))} keyboard="number-pad" style={styles.cell} />
          </View>
          <Text style={[ui.small, { textAlign: 'center' }]}>Drivers bid from the starting bid up to the closing bid, never above it.</Text>
          <Feedback tone="error" message={error} />
          <Btn title={busy ? 'Checking…' : 'See booking slip'} busy={busy} full disabled={!fare || !kmLimit || !extraKmRate || !bidStart || !bidClose} onPress={() => void price(3)} style={styles.cta} />
          <Btn title="Back" kind="text" full disabled={busy} onPress={() => { setError(''); setStep(1); }} />
        </>
      ) : null}

      {step === 3 && quote ? (
        <>
          <View style={styles.ticket}>
            <Text style={styles.route}>{[pickup?.name, ...(tripType === 'Multicity' ? stops.map((s) => s.place?.name) : []), ...(kind === 'Rental' ? [] : [drop?.name])].join(' → ')}</Text>
            <Text style={styles.centerSmall}>{kind} · {quote.categoryName} · {date.split('-').reverse().join('/')}, {hour}:{minute} {half}</Text>
            <Text style={styles.centerSmall}>{formatName(customerName)} · {countryCode} {customerPhone}</Text>
          </View>

          <View style={styles.block}>
            <Text style={styles.blockTitle}>Customer pays</Text>
            <Text style={styles.bigAmount}>{money(Number(fare))}</Text>
            <Text style={styles.pill}>{payment === 'Cash' ? 'Cash to driver' : 'Online link'}</Text>
            <View style={styles.cells}>
              <Stat label="Km limit" value={`${kmLimit} km`} />
              <Stat label="Beyond the limit" value={`${money(Number(extraKmRate))} / km`} />
            </View>
            <Text style={styles.centerSmall}>GST included · {money(Number(fare) - (quote.taxable ?? Number(fare)))}</Text>
          </View>

          <View style={styles.block}>
            <Text style={styles.blockTitle}>Driver bidding</Text>
            <View style={styles.cells}>
              <Stat label="Starts at" value={money(Number(bidStart))} />
              <Stat label="Closes at" value={money(Number(bidClose))} />
            </View>
          </View>

          <View style={styles.block}>
            <Text style={styles.blockTitle}>Your earnings</Text>
            <View style={styles.cells}>
              <Stat label="NESAM share" value={money(nesam)} />
              <Stat label="You earn at least" value={money(margin - nesam)} strong />
            </View>
          </View>
          <Text style={styles.centerSmall}>Your share reaches your wallet after the trip is completed and paid.{rules.cancelCharge ? ` Cancelling after a driver is assigned costs ${money(rules.cancelCharge)}.` : ''}</Text>
          <Feedback tone="error" message={error} />
          <Btn title={busy ? 'Booking…' : 'Confirm booking'} busy={busy} full onPress={() => void confirm()} style={styles.cta} />
          <Btn title="Back" kind="text" full disabled={busy} onPress={() => { setError(''); setStep(2); }} />
        </>
      ) : null}
    </View>
  );
}

/** One figure of the booking slip: small label over the value, both centred. */
function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={[styles.statValue, strong && { color: colors.primary }]}>{value}</Text>
    </View>
  );
}

/** A select that looks like the other boxes of this form: small label on top, the choice below, icon at the left. */
function PickField({ label, icon, children }: { label: string; icon: React.ComponentProps<typeof Ionicons>['name']; children: React.ReactNode }) {
  return (
    <View style={ui.field}>
      <View pointerEvents="none" style={styles.pickIcon}><Ionicons name={icon} size={17} color={colors.primary} /></View>
      <Text style={[ui.label, styles.pickLabel]}>{label}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', gap: 6, marginBottom: 12 },
  dots: { flexDirection: 'row', gap: 6 },
  dot: { width: 28, height: 4, borderRadius: 2, backgroundColor: colors.primaryBorder },
  dotOn: { backgroundColor: colors.primary },
  step: { fontSize: 12, fontWeight: '700', color: colors.primary },
  row: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  dateTime: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  when: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 140 },
  whenOpen: { width: '100%' },
  cell: { flex: 1, minWidth: 0 },
  // The country-code picker inside the mobile box: no frame, as tall as the typed line.
  codePick: { minHeight: 26, height: 26, paddingHorizontal: 0, paddingVertical: 0, borderWidth: 0, marginBottom: 0, backgroundColor: 'transparent' },
  // Two fields side by side; each field already carries its own bottom space.
  pair: { flexDirection: 'row', gap: 8 },
  gap: { marginBottom: 10 },
  pickIcon: { position: 'absolute', left: 14, top: 0, bottom: 0, justifyContent: 'center' },
  pickLabel: { paddingHorizontal: 28, textAlign: 'center' },
  // The select inside a PickField: no frame of its own, as tall as the typed line.
  pickIn: { minHeight: 26, height: 26, paddingLeft: 28, paddingRight: 5, paddingVertical: 0, borderWidth: 0, marginBottom: 0, backgroundColor: 'transparent' },
  add: { alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 4, marginBottom: 6 },
  addText: { fontSize: 13, fontWeight: '700', color: colors.primary },
  remove: { alignSelf: 'flex-end', marginTop: -6, marginBottom: 8, paddingVertical: 2, paddingHorizontal: 4 },
  removeText: { fontSize: 12, fontWeight: '600', color: colors.muted },
  hit: { borderWidth: 1, borderColor: colors.primaryBorder, borderRadius: 10, padding: 10, marginTop: 6 },
  section: { fontSize: 13, fontWeight: '700', color: colors.ink, marginTop: 8, textAlign: 'center' },
  fareCard: { alignItems: 'center', gap: 2, paddingVertical: 16 },
  fareTrip: { fontSize: 13, color: colors.text, textAlign: 'center' },
  ticket: { borderWidth: 1, borderColor: colors.border, borderTopWidth: 4, borderTopColor: colors.primary, borderRadius: 12, padding: 12, marginBottom: 10, gap: 3, backgroundColor: colors.white, alignItems: 'center' },
  route: { fontSize: 15, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  centerSmall: { fontSize: 12, lineHeight: 18, color: colors.muted, textAlign: 'center' },
  block: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 12, marginBottom: 10, gap: 6, backgroundColor: colors.white, alignItems: 'center' },
  blockTitle: { fontSize: 12, fontWeight: '700', color: colors.primary, textAlign: 'center' },
  bigAmount: { fontSize: 28, fontWeight: '800', color: colors.ink, textAlign: 'center' },
  pill: { fontSize: 11.5, fontWeight: '700', color: colors.primary, backgroundColor: colors.primarySoft, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 3, overflow: 'hidden', textAlign: 'center' },
  cells: { flexDirection: 'row', width: '100%', marginTop: 2 },
  stat: { flex: 1, alignItems: 'center', gap: 2, paddingHorizontal: 4 },
  statLabel: { fontSize: 11.5, fontWeight: '600', color: colors.muted, textAlign: 'center' },
  statValue: { fontSize: 16, fontWeight: '800', color: colors.ink, textAlign: 'center' },
  cta: { marginTop: 12 },
});
