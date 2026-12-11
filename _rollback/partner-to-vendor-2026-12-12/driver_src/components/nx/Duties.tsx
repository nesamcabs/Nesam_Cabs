// Open duties (reference "Available duties"): the duty card, the pickup-date filter and the accept / bid dialog.
// Home and the Duties page share these, so accepting or bidding behaves the same everywhere. The server decides every
// acceptance (acceptMarketplaceTrip) and every bid (submitDutyBid / withdrawDutyBid); the app only presents them.
import { byTripOrder, tripName } from '../../utils/tripName';
import { isLocalOrRental } from '../../utils/dispatch';
import React, { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './Text';
import { useDriverData } from '../../context/DriverData';
import { usePresence } from '../../hooks/usePresence';
import { acceptMarketplaceTrip, declineDispatchOffer, DriverActionError, requestRoundTripDuty, submitDutyBid, withdrawBid, withdrawDutyBid, type DriverBid } from '../../services/driverService';
import { useNow } from '../../hooks/useNow';
import type { DutyTerms, MarketplaceOffer, TermValue } from '../../types/driver';
import { useOwnPosition } from '../../hooks/useOwnPosition';
import { formatTime12 } from '../../utils/time';
import { kmBetween, placeParts, stateRoute, townOf } from '../../utils/places';
import { DutyTicket, type TicketAction } from './DutyTicket';
import { SUPPORT } from '../../config/constants';
import { formatINR } from '../../utils/format';
import { describeError } from '../../utils/retry';
import { nx } from '../../theme/nx';
import { Checkbox } from '../Checkbox';
import { NxDialog } from './Dialog';
import { NxIcon } from './Icon';
import { NxBadge, NxButton, NxFormError, NxInfo, NxRow, isHovered, placeDetail, placeName } from './primitives';
import { useShell } from './Shell';
import { kmText, offerWhen } from './tripFormat';
import { timePackageLine } from '../../utils/timePackage';

/**
 * Every open duty on Bookings as one list, earliest pickup first: the advance bookings, plus any live duty that is not
 * Local or Rental. DriverData has already left out other vehicle categories. With it, the pickup dates and trip types among
 * them, and the ones matching the filters.
 */
export function useDutyFeed(dateFilter: string, typeFilter = 'all') {
  const { offers: live, myBookingsOffers } = useDriverData();
  // Immediate Local and Rental orders run from Local Duty (and ring), not from Bookings, for every driver.
  const offers = useMemo(() => live.filter((o) => !isLocalOrRental(o)), [live]);
  const pool = useMemo(
    () => [...myBookingsOffers, ...offers].sort((a, b) => (a.pickupMs || Infinity) - (b.pickupMs || Infinity)),
    [myBookingsOffers, offers],
  );
  const dates = useMemo(() => [...new Set(pool.map((o) => offerWhen(o).key).filter(Boolean))], [pool]);
  const types = useMemo(() => [...new Set(pool.map((o) => tripName(o)).filter(Boolean))].sort(byTripOrder), [pool]);
  const visible = pool.filter((o) => (dateFilter === 'all' || offerWhen(o).key === dateFilter) && (typeFilter === 'all' || tripName(o) === typeFilter));
  return { pool, dates, types, visible };
}

// ── Duty card ───────────────────────────────────────────────────────────────

/** "in 45 min", "in 3 hr 20 min", "in 9 hr", "in 2 days". */
function untilText(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 24) return h < 6 && r ? `in ${h} hr ${r} min` : `in ${h} hr`;
  const d = Math.round(h / 24);
  return `in ${d} day${d === 1 ? '' : 's'}`;
}

const TERM_NAMES: [keyof DutyTerms, string][] = [['driverBata', 'Driver Bata'], ['toll', 'Toll'], ['parking', 'Parking'], ['stateTax', 'State Tax']];
const joinNames = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}` : names[0] ?? '');

/**
 * What a duty's pay covers and what the customer pays on top: from the terms it was published on, or, without them, the
 * standing rules (an outstation fare carries the driver's bata; toll, parking and state tax are paid by the customer).
 */
export function dutyTags(o: Pick<MarketplaceOffer, 'terms' | 'tripType' | 'service'>): { included: string; extras: string } {
  const terms = o.terms;
  if (terms) {
    const pick = (v: TermValue) => TERM_NAMES.filter(([key]) => terms[key] === v).map(([, name]) => name);
    const included = pick('Included');
    const extras = pick('At actuals');
    return { included: included.length ? `${joinNames(included)} Included` : '', extras: extras.length ? `${joinNames(extras)} Extra` : '' };
  }
  const outstation = !/local|rental|airport/i.test(`${o.tripType} ${o.service}`);
  return { included: outstation ? 'Driver Bata Included' : '', extras: 'Toll, Parking & State Tax Extra' };
}

const dayOf = (at: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }).format(at);

const VIEW_ONLY_LINE = 'View only · above your vehicle category';

/** Which part of a duty a card button opens: taking it at the offer, or sending a counter amount. */
export type DutyIntent = 'accept' | 'bid';

/**
 * One open duty, as a ticket: the route with its states and time to pickup, date and trip type, car and fuel, the pickup
 * point and how far it is, what the pay covers, then the driver pay and Accept (a bidding duty: Place bid and Accept with
 * the pay on it). The ticket and its buttons open the duty (the accept / bid dialog).
 */
export function DutyCard({ offer, onOpen, pending, requestOnly }: { offer: MarketplaceOffer; onOpen: (intent?: DutyIntent) => void; pending?: boolean; requestOnly?: boolean }) {
  const { account, canBid } = useDriverData();
  const mayBid = canBid ?? !account.driver.vendorId;
  const { notify } = useShell();
  const vehicleType = account.vehicle.vehicleType;
  const here = useOwnPosition();
  const declinePriority = async () => {
    try {
      await declineDispatchOffer(offer);
      notify('ok', 'Duty declined. It will not be offered to you again.');
    } catch (e) {
      notify('error', e instanceof DriverActionError ? e.message : describeError(e, 'This offer is no longer open.'));
    }
  };
  // The time to pickup counts down while the list stays open.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const w = offerWhen(offer);
  // Shown to the driver before accepting: the booked pickup time, and the time left to it. The reporting time shows after accepting.
  const at = offer.pickupMs ? new Date(offer.pickupMs) : null;
  const untilMs = at ? at.getTime() - now : 0;
  // A fleet driver is never shown the partner payout.
  const fleet = !!account.driver.vendorId;
  const pay = fleet ? '' : formatINR(offer.offeredPayout);
  const tags = dutyTags(offer);
  // District to district; a duty published before the district was sent keeps its town.
  const from = offer.pickup.district || townOf(offer.pickup.address);
  const to = offer.drop.district || townOf(offer.drop.address);
  const { lat, lng } = offer.pickup;
  // A duty's pickup position is rounded to about a kilometre, so the distance is a whole number.
  const away = here && lat != null && lng != null ? kmBetween(here, { lat, lng }) : null;
  const awayText = away === null ? '' : away < 1 ? '< 1 km' : `~${Math.round(away)} km`;
  const openPickup = () => {
    const query = lat != null && lng != null ? `${lat},${lng}` : encodeURIComponent(offer.pickup.address);
    void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${query}`);
  };
  // A view-only duty has no Accept: the driver calls the office, which assigns it if the customer agrees to their vehicle.
  // A bidding duty can also be taken at its offer: Place bid, then Accept carrying the pay.
  const actions: TicketAction[] = offer.viewOnly
    ? [{ label: 'Call office', icon: 'call-outline', tone: 'quiet', onPress: () => void Linking.openURL(`tel:${SUPPORT.phone}`) }]
    : pending
    ? [{ label: 'View request', icon: 'time-outline', tone: 'quiet', onPress: () => onOpen() }]
    : requestOnly ? [{ label: 'Request trip', icon: 'checkmark-done', tone: 'accept', onPress: () => onOpen('accept') }]
    : offer.mode === 'bid_review' && mayBid ? [
      { label: 'Place bid', icon: 'trending-up', tone: 'bid', onPress: () => onOpen('bid') },
      { label: 'Accept', icon: 'checkmark-done', tone: 'accept', amount: pay || undefined, onPress: () => onOpen('accept') },
    ]
    : offer.priority ? [
      // A priority offer: Decline tells the server (it is not offered again this cycle); Accept is the ordinary accept.
      { label: 'Decline', icon: 'close', tone: 'quiet', onPress: () => void declinePriority() },
      { label: 'Accept duty', icon: 'checkmark-done', tone: 'accept', onPress: () => onOpen('accept') },
    ]
    : [{ label: 'Accept duty', icon: 'checkmark-done', tone: 'accept', onPress: () => onOpen('accept') }];
  const lines = [
    offer.viewOnly ? VIEW_ONLY_LINE : '',
    offer.timePackage ? timePackageLine(offer.timePackage) : '',
    offer.via?.length ? `Via ${offer.via.join(', ')}` : '',
    [offer.addOns?.roofCarrier ? 'Roof carrier required' : '', offer.addOns?.pets ? 'Pet travel' : ''].filter(Boolean).join(' · '),
    pending ? 'Pending approval' : '',
  ].filter(Boolean);

  return (
    <View>
      <DutyTicket
        from={from}
        to={to}
        bookingId={offer.bookingId}
        region={stateRoute(offer.pickup.address, offer.drop.address)}
        // A duty can still be claimed for a while after its pickup time, so the tag stays and says so.
        eta={at ? (untilMs > 0 ? untilText(untilMs) : 'due now') : undefined}
        etaMs={at ? untilMs : undefined}
        time={at ? formatTime12(at) : w.time}
        date={at ? dayOf(at) : w.date}
        service={tripName(offer) || 'Duty'}
        duration={offer.duration || undefined}
        distance={kmText(offer.distanceKm) || undefined}
        vehicle={offer.carName || offer.vehicleCategory || vehicleType || 'Any vehicle'}
        fuel={offer.fuelType ? (offer.fuelType === 'cng' ? 'CNG' : 'Diesel / Petrol') : undefined}
        point={placeParts(offer.pickup.address).join(', ') || from}
        dropPoint={placeParts(offer.drop.address).join(', ')}
        pointAction={{ label: 'Map', accessibilityLabel: 'Open the pickup on the map', onPress: openPickup }}
        away={awayText ? { distance: awayText, accessibilityLabel: away! < 1 ? 'Pickup is less than a kilometre away' : `Pickup is about ${Math.round(away!)} kilometres away` } : undefined}
        included={tags.included}
        extras={tags.extras}
        payout={pay}
        payoutLabel="Payout"
        actions={actions}
        onPress={() => onOpen()}
        accessibilityLabel={`${from} to ${to}${pay ? `, ${pay}` : ''}. Open duty`}
      >
        {offer.priority ? <PriorityLine endsAtMs={offer.priority.stage === 1 ? offer.priority.endsAtMs : 0} /> : null}
        {lines.length ? (
          <View style={styles.lines}>
            {lines.map((line) => <Text key={line} style={[styles.line, line === 'Pending approval' && { color: nx.amber }]} numberOfLines={2}>{line}</Text>)}
          </View>
        ) : null}
      </DutyTicket>
    </View>
  );
}

/** The route down the middle of the popup: each place centred, an arrow between. */
function CentredRoute({ stops }: { stops: string[] }) {
  return (
    <View style={styles.centreRoute}>
      {stops.map((address, i) => (
        <React.Fragment key={`${i}-${address}`}>
          {i ? <Text style={styles.centreArrow}>↓</Text> : null}
          <Text style={styles.centrePlace} numberOfLines={2}>{placeName(address)}</Text>
          {placeDetail(address) ? <Text style={styles.centreDetail} numberOfLines={2}>{placeDetail(address)}</Text> : null}
        </React.Fragment>
      ))}
    </View>
  );
}

/** A priority offer's tag: the first group's countdown to the server deadline, then "Open to all drivers". */
function PriorityLine({ endsAtMs }: { endsAtMs: number }) {
  const now = useNow(1000);
  const left = endsAtMs ? Math.ceil((endsAtMs - now) / 1000) : 0;
  return (
    <View style={styles.lines}>
      <Text style={[styles.line, { color: nx.red, fontWeight: '700' }]} accessibilityLiveRegion="polite">
        {left > 0 ? `Priority duty for you · ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} before it opens to other drivers` : 'Priority duty · now open to other drivers too'}
      </Text>
    </View>
  );
}

// ── Date filter ─────────────────────────────────────────────────────────────

export function DateFilterDialog({ visible, onClose, dates, value, onChange }: { visible: boolean; onClose: () => void; dates: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <NxDialog visible={visible} onClose={onClose} eyebrow="Available duties" title="Filter by pickup date">
      {['all', ...dates].map((d) => {
        const on = value === d;
        return (
          <Pressable
            key={d}
            style={(s) => [styles.option, isHovered(s) && { backgroundColor: nx.page }]}
            onPress={() => {
              onChange(d);
              onClose();
            }}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
          >
            <Text style={[styles.optionText, on && { color: nx.red }]}>{d === 'all' ? 'All dates' : d}</Text>
            {on ? <NxIcon name="check" size={16} color={nx.red} /> : null}
          </Pressable>
        );
      })}
    </NxDialog>
  );
}

/** The same pick-one list for the trip type (One Way, Round Trip, Local Rental, …). */
export function TypeFilterDialog({ visible, onClose, types, value, onChange }: { visible: boolean; onClose: () => void; types: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <NxDialog visible={visible} onClose={onClose} eyebrow="Available duties" title="Filter by trip type">
      {['all', ...types].map((t) => {
        const on = value === t;
        return (
          <Pressable
            key={t}
            style={(s) => [styles.option, isHovered(s) && { backgroundColor: nx.page }]}
            onPress={() => {
              onChange(t);
              onClose();
            }}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
          >
            <Text style={[styles.optionText, on && { color: nx.red }]}>{t === 'all' ? 'All trip types' : t}</Text>
            {on ? <NxIcon name="check" size={16} color={nx.red} /> : null}
          </Pressable>
        );
      })}
    </NxDialog>
  );
}

// ── My bids ─────────────────────────────────────────────────────────────────

const BID_TEXT: Record<string, { label: string; tone: 'amber' | 'green' | 'neutral' | 'red' }> = {
  'Pending Review': { label: 'Awaiting NESAM review', tone: 'amber' },
  Awarded: { label: 'Awarded to you', tone: 'green' },
  Accepted: { label: 'Awarded to you', tone: 'green' },
  Rejected: { label: 'Not selected', tone: 'neutral' },
  Withdrawn: { label: 'Withdrawn', tone: 'neutral' },
};

/** Every bid the driver has placed, with its status; one under review can be withdrawn. */
export function MyBidsDialog({ visible, onClose, bids, loaded }: { visible: boolean; onClose: () => void; bids: DriverBid[]; loaded: boolean }) {
  const { notify } = useShell();
  const fleet = !!useDriverData().account.driver.vendorId;
  const [busyId, setBusyId] = useState('');
  const [failed, setFailed] = useState({ code: '', why: '' });
  // A closed popup forgets the last failure.
  if (!visible && failed.why) setFailed({ code: '', why: '' });
  const withdraw = async (b: DriverBid) => {
    setBusyId(b.id + b.tripId);
    setFailed({ code: '', why: '' });
    try {
      await withdrawBid(b);
      notify('ok', 'Your bid was withdrawn.');
    } catch (e) {
      const why = e instanceof DriverActionError ? e.message : describeError(e, 'Your bid could not be withdrawn.');
      setFailed({ code: b.bookingId, why });
      // The toast is for when the popup has already been closed.
      notify('error', why);
    } finally {
      setBusyId('');
    }
  };
  const footer = (
    <>
      <RefusalBox title={`Bid ${failed.code} not withdrawn`} message={failed.why} />
      <NxButton title="Done" variant="secondary" onPress={onClose} />
    </>
  );
  return (
    <NxDialog visible={visible} onClose={onClose} eyebrow="Available duties" title="My bids" footer={footer}>
      {!loaded ? <Text style={styles.optionText}>Loading your bids…</Text> : null}
      {loaded && !bids.length ? <Text style={styles.optionText}>No bids yet. Open a bidding duty and send your amount.</Text> : null}
      {bids.map((b) => {
        const t = BID_TEXT[b.status] ?? { label: b.status, tone: 'neutral' as const };
        return (
          <View key={b.tripId + b.id} style={styles.bid}>
            <View style={styles.bidTop}>
              <Text style={styles.bidCode}>{b.bookingId}</Text>
              <NxBadge label={t.label} tone={t.tone} />
            </View>
            <NxRow label={fleet ? 'Your bid amount' : 'Your minimum payout'} value={formatINR(b.counterRate)} />
            {fleet ? null : <NxRow label="NESAM offer when you bid" value={formatINR(b.offeredPayout)} />}
            {b.note ? <Text style={styles.bidNote}>{b.note}</Text> : null}
            {b.status === 'Pending Review' ? <NxButton title={busyId === b.id + b.tripId ? 'Withdrawing…' : 'Withdraw bid'} variant="secondary" compact loading={busyId === b.id + b.tripId} onPress={() => void withdraw(b)} style={{ marginTop: 10 }} /> : null}
          </View>
        );
      })}
    </NxDialog>
  );
}

// ── Accept / bid dialog ─────────────────────────────────────────────────────

const ACCEPT_TERMS = 'I have read and accept the duty rules and cancellation charges.';

/** Why the duty could not be taken, in the server's words. It sits inside the popup: a toast would be hidden behind it. */
export function RefusalBox({ title, message }: { title: string; message: string }) {
  if (!message) return null;
  return (
    <View style={styles.refusal} accessibilityRole="alert" accessibilityLiveRegion="assertive">
      <NxIcon name="alert" size={16} color={nx.red} />
      <View style={styles.refusalText}>
        <Text style={styles.refusalTitle}>{title}</Text>
        <Text style={styles.refusalReason}>{message}</Text>
      </View>
    </View>
  );
}

/**
 * Duty details with Accept (or, for duties NESAM reviews, a counter bid). `onAccepted` runs after a successful accept.
 * `scheduled` is for an advance/scheduled booking: being online and having no active trip stop an
 * on-demand duty, but never a trip booked for later — the server's own schedule-overlap check is the real gate.
 * `requestOnly` additionally asks a vendor driver's own fleet for the trip instead of claiming it outright.
 */
export function DutyDialog({ offer, onClose, onAccepted, scheduled, requestOnly, pending, intent }: { offer: MarketplaceOffer | null; onClose: () => void; onAccepted?: (offer: MarketplaceOffer) => void; scheduled?: boolean; requestOnly?: boolean; pending?: boolean; intent?: DutyIntent }) {
  const { account, activeTrip, cancelPolicy, canBid } = useDriverData();
  const { notify } = useShell();
  const presence = usePresence(notify);
  const { driver, vehicle } = account;
  const [accepting, setAccepting] = useState(false);
  const [rate, setRate] = useState('');
  const [error, setError] = useState('');
  const [refused, setRefused] = useState('');
  const [busy, setBusy] = useState(false);
  // The tick that has to be given before Accept.
  const [agreed, setAgreed] = useState(false);
  const [forId, setForId] = useState<string | null>(null);
  // A new offer resets the form (state is derived during render, the React-recommended pattern).
  if (offer && offer.id !== forId) {
    setForId(offer.id);
    setRate(!driver.vendorId && offer.offeredPayout > 0 ? String(offer.offeredPayout) : '');
    setError('');
  }
  // A closed popup forgets the last refusal, so opening it again starts clean.
  if (!offer && refused) setRefused('');
  if (!offer && agreed) { setAgreed(false); setForId(null); }
  // A bidding duty opens its bid form, unless "Accept duty" was chosen: then it is taken at the current offer.
  // Owner drivers bid; a fleet driver bids while their partner has it switched on, and an accepted bid is paid to the fleet.
  const viewOnly = offer?.viewOnly === true;
  const bid = !viewOnly && !requestOnly && offer?.mode === 'bid_review' && intent !== 'accept' && (canBid ?? !driver.vendorId);
  const blocked = scheduled ? '' : !presence.online ? (bid ? 'Go online to bid' : 'Go online to accept') : activeTrip ? 'Finish your active trip first' : '';

  const accept = async () => {
    if (!offer || offer.viewOnly || (!scheduled && activeTrip)) return;
    setAccepting(true);
    setRefused('');
    try {
      if (requestOnly) {
        await requestRoundTripDuty(offer);
        onClose();
        notify('ok', 'Request sent. Your fleet will approve or decline it.');
      } else {
        await acceptMarketplaceTrip(driver, vehicle.vehicleNumber, offer);
        onClose();
        notify('ok', 'Duty assigned. Take the vehicle photos before you head to the pickup.');
      }
      onAccepted?.(offer);
    } catch (e) {
      const why = e instanceof DriverActionError ? e.message : describeError(e, requestOnly ? 'This trip could not be requested.' : 'This duty is no longer available.');
      setRefused(why);
      // The toast is for when the popup has already gone (the duty left the list).
      notify('error', why);
    } finally {
      setAccepting(false);
    }
  };

  const sendBid = async () => {
    if (!offer) return;
    const value = Number(rate);
    if (!Number.isFinite(value) || value <= 0 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) {
      setError('Enter your counter amount in rupees (up to 2 decimals).');
      return;
    }
    setError('');
    setBusy(true);
    try {
      await submitDutyBid(offer, value, '');
      onClose();
      notify('ok', 'Bid sent. NESAM reviews bids and will notify you if it is accepted.');
    } catch (e) {
      setError(e instanceof DriverActionError ? e.message : describeError(e, 'Your bid could not be sent.'));
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    if (!offer) return;
    setBusy(true);
    try {
      await withdrawDutyBid(offer);
      onClose();
      notify('ok', 'Your bid was withdrawn.');
    } catch (e) {
      setError(e instanceof DriverActionError ? e.message : describeError(e, 'Your bid could not be withdrawn.'));
    } finally {
      setBusy(false);
    }
  };

  const p = cancelPolicy;
  const tiers = [
    { amount: formatINR(0), when: `Within ${p.graceHours} h of accepting`, free: true },
    { amount: formatINR(p.afterGraceCharge), when: 'After that' },
    { amount: formatINR(p.lastMinuteCharge), when: `Within ${p.lastMinuteHours} h of pickup` },
  ];
  const w = offer ? offerWhen(offer) : null;
  /** Cancellation charges matter only where this popup itself accepts the duty. */
  const charged = !viewOnly && !bid && !requestOnly;
  const facts = offer && w ? [
    ['Pickup date', w.date],
    ...(w.time ? [['Pickup time', `${w.time} IST`]] : []),
    ['Vehicle', offer.vehicleCategory || 'Any vehicle'],
    ...(offer.distanceKm > 0 ? [['Estimated distance', kmText(offer.distanceKm)]] : []),
  ] : [];

  return (
    <>
      <NxDialog
        visible={offer !== null}
        onClose={onClose}
        eyebrow={offer?.bookingId || 'Duty details'}
        title={viewOnly ? 'View only duty' : requestOnly ? 'Round Trip request' : bid ? 'Duty bidding' : 'Available duty'}
        locked={accepting || busy}
        compact
        centred
        footer={
          viewOnly ? (
            <>
              <NxButton title="Call NESAM office" icon="phone" onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} />
              <Text style={styles.footnote}>{`You cannot accept this duty. If the booked car is not available and the customer agrees to yours, the office (${SUPPORT.display}) assigns it to you.`}</Text>
            </>
          ) : bid ? (
            <>
              <NxButton title={busy ? 'Sending…' : blocked || 'Place bid'} trailingIcon="check" loading={busy} disabled={!!blocked} onPress={() => void sendBid()} />
              <NxButton title="Withdraw my earlier bid" variant="ghost" compact disabled={busy} onPress={() => void withdraw()} />
              <Text style={styles.footnote}>NESAM reviews bids. The duty is assigned to you only if your bid is accepted.{driver.vendorId ? ' The amount is paid to your fleet.' : ''}</Text>
            </>
          ) : requestOnly ? (
            <>
              <RefusalBox title="Request not sent" message={refused} />
              <NxButton title={pending ? 'Request sent' : accepting ? 'Sending…' : 'Request this trip'} trailingIcon="check" loading={accepting} disabled={pending} onPress={() => void accept()} />
              <Text style={styles.footnote}>{pending ? "Waiting for your fleet to approve or decline it." : "Sent to your fleet for approval. It's yours only once they approve it."}</Text>
            </>
          ) : (
            <>
              <RefusalBox title="You can't accept this duty" message={refused} />
              {blocked ? null : <Checkbox small checked={agreed} onChange={setAgreed} label={ACCEPT_TERMS} tone={nx.red} />}
              <NxButton title={accepting ? 'Accepting…' : blocked || 'Accept duty'} trailingIcon="check" loading={accepting} disabled={!!blocked || !agreed} onPress={() => void accept()} />
            </>
          )
        }
      >
        {offer && w ? (
          <>
            {driver.vendorId ? null : (
              <View style={styles.payoutBox}>
                  <Text style={styles.payoutBoxLabel}>{bid ? 'NESAM offer' : 'Your base payout'}</Text>
                <Text style={styles.payoutBoxValue}>{formatINR(offer.offeredPayout)}</Text>
                <Text style={styles.payoutBoxNote}>{bid ? 'Send a counter amount below' : 'Driver allowance included'}</Text>
              </View>
            )}
            <CentredRoute stops={[offer.pickup.address, ...(offer.via ?? []), offer.drop.address]} />
            <View style={styles.facts}>
              {facts.map(([label, value], i) => (
                <View key={label} style={[styles.fact, i > 1 && styles.factNext]}>
                  <Text style={styles.factLabel}>{label}</Text>
                  <Text style={styles.factValue}>{value}</Text>
                </View>
              ))}
            </View>
            {bid ? (
              <>
                <Text style={styles.amountLabel}>{driver.vendorId ? 'Your bid amount (₹)' : 'Your counter amount (₹)'}</Text>
                <TextInput style={styles.amountInput} accessibilityLabel={driver.vendorId ? 'Your bid amount' : 'Your counter amount'} value={rate} onChangeText={(t) => { setRate(t.replace(/[^\d.]/g, '').slice(0, 9)); setError(''); }} keyboardType="decimal-pad" />
                <Text style={styles.bidHint}>Your bid can be accepted while the duty is open. The duty is then yours at this amount.</Text>
                <NxFormError message={error} />
              </>
            ) : null}
            <View style={styles.rules}>
              <View style={styles.rulesHead}>
                <Text style={styles.rulesTitle} accessibilityRole="header">Duty rules</Text>
              </View>
              <View style={styles.rule}>
                <View style={styles.ruleBody}>
                  <Text style={styles.ruleName}>Toll, parking, state tax are extra</Text>
                  <Text style={styles.ruleNote}>Collect with receipts · record at trip end</Text>
                </View>
              </View>
              {charged ? (
                <View style={[styles.rule, styles.ruleSplit]}>
                  <View style={styles.ruleBody}>
                    <Text style={styles.ruleName}>If you cancel</Text>
                    {tiers.map((t) => (
                      <View key={t.when} style={styles.tier}>
                        <Text style={styles.tierWhen}>{t.when}</Text>
                        <Text style={[styles.tierAmount, t.free && styles.tierFree]}>{t.amount}</Text>
                      </View>
                    ))}
                    <Text style={styles.ruleNote}>{`Pickup within ${p.lastMinuteHours} h: charged even if just accepted. Valid reasons may be waived.`}</Text>
                  </View>
                </View>
              ) : null}
            </View>
            {!scheduled && activeTrip ? <NxInfo tone="amber" icon="clock">You already have an active trip. Finish it before accepting another.</NxInfo> : null}
          </>
        ) : null}
      </NxDialog>
    </>
  );
}

const styles = StyleSheet.create({
  lines: { gap: 3, paddingHorizontal: 4 },
  line: { fontSize: 11.5, fontWeight: '600', color: '#5B6472', textAlign: 'center' },
  option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 50, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: nx.line },
  optionText: { fontSize: 13.5, fontWeight: '600', color: nx.ink },
  bid: { paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: nx.line },
  bidTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 6 },
  bidCode: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, color: nx.muted },
  bidNote: { fontSize: 11.5, color: nx.muted, marginTop: 6 },
  footnote: { fontSize: 11, color: nx.muted, textAlign: 'center' },
  refusal: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: nx.redBar, backgroundColor: nx.redSoft },
  refusalText: { flex: 1, minWidth: 0 },
  refusalTitle: { fontSize: 12.5, lineHeight: 17, fontWeight: '800', color: nx.redDark },
  refusalReason: { fontSize: 12, lineHeight: 17, color: nx.ink, marginTop: 2 },
  rules: { borderWidth: 1, borderColor: nx.line, borderRadius: 12, paddingHorizontal: 12 },
  rulesHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: nx.line },
  rulesTitle: { fontSize: 12.5, fontWeight: '700', color: nx.ink },
  rule: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, paddingVertical: 9 },
  ruleSplit: { borderTopWidth: 1, borderTopColor: nx.line },
  ruleBody: { flex: 1, minWidth: 0 },
  ruleName: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: nx.ink, textAlign: 'center' },
  ruleNote: { fontSize: 10.5, lineHeight: 15, color: nx.muted, marginTop: 3, textAlign: 'center' },
  tier: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 5 },
  tierWhen: { flexShrink: 1, fontSize: 11.5, color: nx.muted },
  tierAmount: { fontSize: 12.5, fontWeight: '700', color: nx.red },
  tierFree: { color: nx.green },
  facts: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10, marginBottom: 10, borderTopWidth: 1, borderBottomWidth: 1, borderColor: nx.line },
  fact: { flexGrow: 1, flexBasis: '50%', alignItems: 'center', paddingVertical: 8 },
  factNext: { borderTopWidth: 1, borderTopColor: nx.line },
  factLabel: { fontSize: 10.5, color: nx.muted, textAlign: 'center' },
  factValue: { fontSize: 13, fontWeight: '600', color: nx.ink, marginTop: 1, textAlign: 'center' },
  payoutBox: { alignItems: 'center', backgroundColor: nx.redSoft, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 9, marginBottom: 6 },
  centreRoute: { alignItems: 'center', paddingVertical: 4 },
  centrePlace: { fontSize: 14.5, lineHeight: 20, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  centreDetail: { fontSize: 11, lineHeight: 15, color: nx.muted, textAlign: 'center' },
  centreArrow: { fontSize: 13, lineHeight: 18, color: nx.red },
  amountLabel: { fontSize: 12, fontWeight: '600', color: nx.ink, textAlign: 'center', marginTop: 2 },
  bidHint: { fontSize: 11.5, color: nx.muted, textAlign: 'center', marginBottom: 10 },
  amountInput: { height: 42, marginTop: 6, marginBottom: 6, borderWidth: 1, borderColor: nx.fieldLine, borderRadius: 10, backgroundColor: nx.white, fontSize: 16, color: nx.ink, textAlign: 'center' },
  payoutBoxLabel: { fontSize: 12, color: '#A6515A', fontWeight: '600', textAlign: 'center' },
  payoutBoxNote: { fontSize: 11, color: '#A6515A', marginTop: 1, opacity: 0.85, textAlign: 'center' },
  payoutBoxValue: { fontSize: 23, fontWeight: '700', letterSpacing: -0.7, color: nx.red },
});
