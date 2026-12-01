// Marketplace duty row (the reference's q-duty-row) and the accept / bid dialogs used on Trips, Duty details and My bids.
import React, { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useVendorData } from '../../context/VendorData';
import { useInbox } from '../../context/Inbox';
import { Sheet } from '../../components/ui';
import { Btn, Feedback, KV, Notice, RouteTitle } from '../../components/kit/core';
import { DutyTicket, type TicketAction } from '../../components/kit/DutyTicket';
import { askForPosition, distanceAway, useOwnPosition } from '../../hooks/useOwnPosition';
import { dayText, dayTime, marketFrom, marketPickup, marketTo, marketType, placeParts, rupees, stateRoute, timeText } from '../../components/kit/format';
import { flash } from '../../components/kit/flash';
import { NesamStrip } from '../../components/kit/NesamStrip';
import { missedPenaltyOf, missedPenaltyText, noShowOf, noShowText } from '../../services/partnerOps';
import { acceptOfferedRate, declinePriorityOffer, isEligibleVehicle, submitCounterBid, withdrawBid } from '../../services/vendorService';
import type { DutyTerms, FleetDriver, FleetVehicle, MarketTrip, TermValue, VendorBid } from '../../types/operations';
import { colors, fontFamily } from '../../theme';

export const OPEN_BID = 'Pending Review';

/** How a duty was published: a fixed payout to accept, or bidding (the payout rises over time and vendors bid the lowest they accept). */
export const isBidding = (t: MarketTrip) => t.mode === 'bid_review';
export const isFixed = (t: MarketTrip) => t.mode === 'accept_offer';
/** "5% every 1 hour": how the payout of a bidding duty rises ('' when it does not). */
export const risesText = (t: MarketTrip) => {
  if (!(t.stepPercent > 0) || !(t.intervalMinutes > 0)) return '';
  const m = t.intervalMinutes;
  const every = m % 60 === 0 ? (m === 60 ? '1 hour' : `${m / 60} hours`) : `${m} min`;
  return `${t.stepPercent}% every ${every}`;
};

/** Any duty with a payout can be accepted at that payout: the fixed offer, or a bidding duty's current payout. */
export const canAccept = (t: MarketTrip) => t.offeredPayout > 0;

/** When a duty opens to vendors (release waves offer it to owner-drivers first); 0 = already open. */
export const opensToVendorsAt = (t: MarketTrip, releaseSeconds: number, now = Date.now()) => {
  const at = t.publishedMs && releaseSeconds ? t.publishedMs + releaseSeconds * 1000 : 0;
  return at > now ? at : 0;
};

/** Re-renders every `ms` so countdowns and closing offers stay current. */
export function useNow(ms = 15000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
export const canBid = (t: MarketTrip, now = Date.now()) => t.mode !== 'accept_offer' && (!t.cutoffMs || now < t.cutoffMs) && (!t.pickupMs || now < t.pickupMs);

export function assignByIfAcceptedNow(t: MarketTrip, windowH: number, beforeH: number): Date {
  const now = Date.now();
  const byWindow = now + windowH * 3600000;
  if (!t.pickupMs) return new Date(byWindow);
  const preferred = Math.min(byWindow, t.pickupMs - beforeH * 3600000);
  return new Date(preferred > now ? preferred : Math.min(byWindow, t.pickupMs));
}

export function ExtraTag() {
  return (
    <View style={styles.extra}>
      <Ionicons name="receipt-outline" size={14} color="#8B919C" />
      <Text style={styles.extraText}>Toll, parking, state permit & hill charges<Text style={styles.extraStrong}> · the driver collects them from the customer and gives a receipt</Text></Text>
    </View>
  );
}

/** Why the vendor may not be able to staff this duty right now (shown before accepting or bidding; the server re-checks at assignment). */
export function fleetWarning(t: MarketTrip, vehicles: FleetVehicle[], drivers: FleetDriver[]): string {
  const ready = vehicles.filter(isEligibleVehicle);
  const wanted = (t.vehicleCategory || '').trim().toLowerCase();
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const w = norm(wanted);
  const matching = w ? ready.filter((v) => { const c = norm(v.category || ''); return !!c && (c.includes(w) || w.includes(c)); }) : ready;
  const team = drivers.filter((d) => d.approvalStatus === 'Approved' && d.fleetStatus !== 'Suspended');
  if (!ready.length) return 'You have no approved vehicle in service yet. You will not be able to assign this duty.';
  if (!matching.length) return `You have no approved ${t.vehicleCategory} in service. The duty needs one of that category.`;
  if (!team.length) return 'You have no approved driver yet. You will not be able to assign this duty.';
  return '';
}

export type DutyAction = { kind: 'accept'; trip: MarketTrip } | { kind: 'bid'; trip: MarketTrip } | { kind: 'bid-detail'; bid: VendorBid };

/** "in 45 min", "in 3 hr 20 min", "in 9 hr", "in 2 days". */
export function untilText(ms: number): string {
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
 * What a duty's payout covers and what the customer pays on top: from the terms it was published on, or, without them, the
 * standing rules (an outstation fare carries the driver's bata; toll, parking and state tax are paid by the customer).
 */
export function dutyTags(t: MarketTrip): { included: string; extras: string } {
  const terms = t.terms;
  if (terms) {
    const pick = (v: TermValue) => TERM_NAMES.filter(([key]) => terms[key] === v).map(([, name]) => name);
    const included = pick('Included');
    const extras = pick('At actuals');
    return { included: included.length ? `${joinNames(included)} Included` : '', extras: extras.length ? `${joinNames(extras)} Extra` : '' };
  }
  const outstation = !/local|rental|airport/i.test(`${t.tripType} ${t.service}`);
  return { included: outstation ? 'Driver Bata Included' : '', extras: 'Toll, Parking & State Tax Extra' };
}

/** The pickup on Google Maps: its approximate position when the duty has one, else its name. */
function openPickup(t: MarketTrip) {
  const q = t.pickup.lat != null && t.pickup.lng != null ? `${t.pickup.lat},${t.pickup.lng}` : encodeURIComponent(t.pickup.address || marketFrom(t));
  void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${q}`);
}

/**
 * One available duty, as a ticket: the route with its states and time to pickup, date and trip type, car and fuel, the pickup
 * point, what the payout covers, then the payout and Accept (a bidding duty: Place bid and Accept with the payout on it).
 * Tapping the ticket opens the duty.
 */
export function DutyRow({ trip: t, bid, onAction, list }: { trip: MarketTrip; bid?: VendorBid; onAction: (a: DutyAction) => void; list?: boolean }) {
  const navigation = useNavigation();
  const { ops } = useVendorData();
  // A priority countdown ticks every second.
  const now = useNow(t.priority ? 1000 : 15000);
  const here = useOwnPosition();
  const away = distanceAway(here.position, t.pickup);
  const hasPoint = t.pickup.lat != null && t.pickup.lng != null;
  const pickup = marketPickup(t);
  // A priority offer is open to this vendor at once: release waves are for ordinary posts.
  const opensAt = t.priority ? 0 : opensToVendorsAt(t, ops.vendorReleaseSeconds, now);
  const accept = canAccept(t) && !opensAt;
  const bidOpen = canBid(t, now) && !opensAt;
  const secondsLeft = t.priority?.stage === 1 ? Math.max(0, Math.ceil((t.priority.endsAtMs - now) / 1000)) : 0;
  const decline = () => {
    void declinePriorityOffer(t)
      .then(() => flash('Duty declined. It will not be offered to you again.'))
      .catch((e) => flash((e as Error).message, 'error'));
  };
  const untilMs = pickup ? pickup.getTime() - now : 0;
  const payout = t.offeredPayout > 0 ? rupees(t.offeredPayout) : 'Your quote';
  const tags = dutyTags(t);
  const addOns = [t.addOns?.roofCarrier ? 'Roof carrier' : '', t.addOns?.pets ? 'Pet travel' : ''].filter(Boolean).join(' · ');
  // One line saying where this duty stands for this vendor (nothing when it is simply open).
  const status = t.priority ? (secondsLeft > 0 ? `Priority duty for you · ${secondsLeft} s before it opens to other partners` : 'Priority duty offered to you')
    : opensAt ? `Opens to vendors at ${timeText(new Date(opensAt))}`
    : isBidding(t) && !bidOpen ? 'Bidding closed'
    : '';

  // A bidding duty that can also be taken: Place bid, then Accept carrying the payout. Otherwise the payout has its own box.
  const actions: TicketAction[] = [];
  if (bid) actions.push({ label: `My bid ${rupees(bid.vendorCounterRate)}`, icon: 'create-outline', tone: 'bid', onPress: () => onAction({ kind: 'bid-detail', bid }) });
  else if (bidOpen) actions.push({ label: 'Place bid', icon: 'trending-up', tone: 'bid', onPress: () => onAction({ kind: 'bid', trip: t }) });
  if (t.priority) actions.push({ label: 'Decline', icon: 'close', tone: 'bid', onPress: decline });
  if (accept) {
    const pair = actions.length > 0;
    actions.push({ label: pair ? 'Accept' : 'Accept duty', icon: 'checkmark-done', tone: 'accept', amount: pair ? payout : undefined, onPress: () => onAction({ kind: 'accept', trip: t }) });
  }
  const lines = [t.packageLine, t.via?.length ? `Via ${t.via.join(', ')}` : '', addOns].filter(Boolean) as string[];

  return (
    <DutyTicket
      from={marketFrom(t)}
      to={marketTo(t)}
      region={stateRoute([t.pickup.address, t.pickup.city].filter(Boolean).join(', '), [t.drop.address, t.drop.city].filter(Boolean).join(', '))}
      eta={untilMs > 0 ? untilText(untilMs) : undefined}
      time={pickup ? timeText(pickup) : t.pickup.time || '—'}
      date={pickup ? dayText(pickup) : t.travelDate || '—'}
      service={marketType(t)}
      duration={t.duration || undefined}
      distance={t.distanceKm ? `${Math.round(t.distanceKm).toLocaleString('en-IN')} km` : undefined}
      // The car name the admin gave the category ("Wagon R or Similar"); VendorData falls back to the class ("Hatchback").
      vehicle={t.carName || t.vehicleCategory || 'Any vehicle'}
      fuel={t.fuelType ? (t.fuelType === 'cng' ? 'CNG' : 'Diesel / Petrol') : undefined}
      point={placeParts(t.pickup.address).join(', ') || marketFrom(t)}
      pointAction={{ label: 'Map', onPress: () => openPickup(t) }}
      away={away}
      onShowAway={hasPoint && here.canAsk ? () => askForPosition((message) => flash(message, 'error')) : undefined}
      included={tags.included}
      extras={tags.extras}
      payout={payout}
      payoutLabel="Payout"
      actions={actions}
      onPress={list ? () => navigation.navigate('Duty', { id: t.id }) : undefined}
      accessibilityLabel={`${marketFrom(t)} to ${marketTo(t)}, vendor payout ${payout}. Open duty`}
    >
      {lines.length || status ? (
        <View style={styles.lines}>
          {lines.map((line) => <Text key={line} style={styles.status} numberOfLines={2}>{line}</Text>)}
          {status ? <Text style={[styles.status, bid ? { color: '#2F5BD3' } : opensAt ? { color: '#946000' } : null]} numberOfLines={1}>{status}</Text> : null}
        </View>
      ) : null}
    </DutyTicket>
  );
}

/** Accept the posted payout. Blocked while a penalty notice waits for acknowledgement. */
export function AcceptDialog({ trip, onClose, onDone }: { trip: MarketTrip; onClose: () => void; onDone: () => void }) {
  const d = useVendorData();
  const navigation = useNavigation();
  const { unacknowledged } = useInbox();
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const by = assignByIfAcceptedNow(trip, d.ops.assignmentWindowHours, d.ops.assignBeforePickupHours);
  const gate = unacknowledged[0];
  const now = useNow(30000);

  if (gate) {
    return (
      <Sheet visible onClose={onClose} title="Before accepting this duty">
        <Notice tone="amber" icon="alert-circle-outline" title="New duty acceptance needs attention" text="Acknowledge your penalty notice before accepting a new duty. Existing accepted and running duties continue." />
        <Btn title="Open penalty notice" icon="checkmark-done" full style={{ marginTop: 16 }} onPress={() => { onClose(); navigation.navigate('Penalty', { id: gate.id }); }} />
      </Sheet>
    );
  }

  const accept = async () => {
    if (!agree) { setError('Confirm the assignment deadline and duty terms to accept.'); return; }
    setBusy(true); setError('');
    try {
      await acceptOfferedRate(d.identity, trip);
      flash(`Duty ${trip.bookingId} accepted. Assign your driver and vehicle by ${dayTime(by)}.`);
      onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const pickup = marketPickup(trip);
  const penalty = missedPenaltyOf(d.ops);
  const warning = fleetWarning(trip, d.vehicles, d.drivers);
  const left = by.getTime() - now;
  const facts: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; value: string; sub: string }[] = [
    { icon: 'calendar-outline', label: 'Pickup', value: pickup ? timeText(pickup) : trip.pickup.time || '—', sub: pickup ? dayText(pickup) : trip.travelDate || '' },
    { icon: 'car-outline', label: 'Vehicle', value: trip.carName || trip.vehicleCategory || '—', sub: trip.fuelType ? (trip.fuelType === 'cng' ? 'CNG' : 'Diesel / Petrol') : '' },
    ...(trip.distanceKm ? [{ icon: 'speedometer-outline' as const, label: 'Included', value: `${Math.round(trip.distanceKm).toLocaleString('en-IN')} km`, sub: trip.duration || '' }] : []),
  ];
  return (
    <Sheet visible onClose={onClose} title="Accept this duty?" dismissible={!busy}>
      {/* The duty as a ticket: the route, a tear line, then what the vendor is paid. */}
      <View style={ad.ticket}>
        <NesamStrip />
        <View style={ad.head}>
          <Text style={ad.code} numberOfLines={1}>{trip.bookingId}</Text>
          <View style={ad.type}><Text style={ad.typeText} numberOfLines={1}>{marketType(trip).toUpperCase()}</Text></View>
        </View>
        <View style={ad.route} accessible accessibilityLabel={`${marketFrom(trip)} to ${marketTo(trip)}`}>
          <View style={ad.routeLine} />
          <View style={ad.stop}><View style={[ad.dot, ad.dotFrom]} /><Text style={ad.place} numberOfLines={2}>{marketFrom(trip)}</Text></View>
          <View style={ad.stop}><View style={[ad.dot, ad.dotTo]} /><Text style={ad.place} numberOfLines={2}>{marketTo(trip)}</Text></View>
        </View>
        <View style={ad.tear}>
          <View style={ad.dashes}>{Array.from({ length: 60 }, (_, i) => <View key={i} style={ad.dash} />)}</View>
          <View style={[ad.notch, { left: -8 }]} />
          <View style={[ad.notch, { right: -8 }]} />
        </View>
        <View style={ad.pay} accessible accessibilityLabel={`Agreed vendor payout ${rupees(trip.offeredPayout)}`}>
          <Text style={ad.payLabel}>AGREED VENDOR PAYOUT</Text>
          <Text style={ad.payValue} numberOfLines={1} adjustsFontSizeToFit>{rupees(trip.offeredPayout)}</Text>
        </View>
      </View>

      <View style={ad.facts}>
        {facts.map((f) => (
          <View key={f.label} style={ad.fact}>
            <View style={ad.factHead}>
              <Ionicons name={f.icon} size={12} color="#2F5BD3" />
              <Text style={ad.factLabel} numberOfLines={1}>{f.label.toUpperCase()}</Text>
            </View>
            <Text style={ad.factValue} numberOfLines={2}>{f.value}</Text>
            {f.sub ? <Text style={ad.factSub} numberOfLines={1}>{f.sub}</Text> : null}
          </View>
        ))}
      </View>

      {/* The one promise accepting makes, and what missing it costs. */}
      <View style={ad.due}>
        <View style={ad.dueTop}>
          <View style={ad.dueIcon}><Ionicons name="alarm-outline" size={19} color="#A15C07" /></View>
          <View style={ad.dueText}>
            <Text style={ad.dueLabel}>Assign driver & vehicle by</Text>
            <Text style={ad.dueTime}>{timeText(by)}<Text style={ad.dueDate}>{'  '}{dayText(by)}</Text></Text>
          </View>
          {left > 0 ? <View style={ad.dueLeft}><Text style={ad.dueLeftText}>{untilText(left)}</Text></View> : null}
        </View>
        <View style={[ad.miss, !(penalty.amount > 0) && ad.missNone]}>
          <Ionicons name={penalty.amount > 0 ? 'warning-outline' : 'information-circle-outline'} size={15} color={penalty.amount > 0 ? '#B4232F' : '#5B6472'} />
          <Text style={[ad.missText, !(penalty.amount > 0) && ad.missTextNone]}>
            If missed: <Text style={ad.missStrong}>{missedPenaltyText(penalty)}</Text>
          </Text>
        </View>
        {d.ops.noShowPenalty > 0 ? (
          <View style={ad.miss}>
            <Ionicons name="warning-outline" size={15} color="#B4232F" />
            <Text style={ad.missText}>
              Driver no-show: <Text style={ad.missStrong}>{noShowText(noShowOf(d.ops))}</Text>
            </Text>
          </View>
        ) : null}
      </View>

      {warning ? <Notice tone="red" icon="car-outline" title="Check your fleet first" text={penalty.amount > 0 ? `${warning} Missing the assignment deadline leads to a ${rupees(penalty.amount)} penalty.` : warning} style={{ marginBottom: 12 }} /> : null}

      <Pressable onPress={() => setAgree(!agree)} accessibilityRole="checkbox" accessibilityState={{ checked: agree }}
        style={({ pressed }) => [ad.agree, agree && ad.agreeOn, pressed && { opacity: 0.9 }]}>
        <View style={[ad.tick, agree && ad.tickOn]}>{agree ? <Ionicons name="checkmark" size={15} color={colors.white} /> : null}</View>
        <Text style={[ad.agreeText, agree && ad.agreeTextOn]}>I accept this duty at the payout shown and will confirm a verified driver and vehicle before the deadline.</Text>
      </Pressable>
      <Feedback tone="error" message={error} />
      <Btn kind="accept" title="Accept duty" icon="checkmark-done" busy={busy} full onPress={() => void accept()} style={{ marginTop: 6 }} />
    </Sheet>
  );
}

/** Quote a payout; NESAM reviews bids (awardMarketplaceBid) and, if it accepts yours, allocates the duty at your quote. */
export function BidDialog({ trip, onClose, onDone }: { trip: MarketTrip; onClose: () => void; onDone: () => void }) {
  const d = useVendorData();
  const existing = d.bids.find((b) => b.tripId === trip.id && b.status === OPEN_BID) ?? null;
  const [amount, setAmount] = useState(existing ? String(existing.vendorCounterRate) : '');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const validUntil = trip.cutoffMs || trip.pickupMs;
  const submit = async () => {
    const rate = Number(amount);
    if (!Number.isSafeInteger(rate) || rate <= 0) { setError('Enter your expected payout in whole rupees.'); return; }
    if (!consent) { setError('Confirm the allocation and assignment terms to place a bid.'); return; }
    setBusy(true); setError('');
    try {
      await submitCounterBid(d.identity, trip, rate, existing?.biddingNote ?? '', true);
      flash(existing ? 'Bid updated.' : `Bid of ${rupees(rate)} placed for ${trip.bookingId}.`);
      onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const penalty = missedPenaltyOf(d.ops);
  const warning = fleetWarning(trip, d.vehicles, d.drivers);
  return (
    <Sheet visible onClose={onClose} title={existing ? 'Update bid' : 'Place bid'} dismissible={!busy} centeredTitle>
      {/* A red header with the route across it; the payout sits on a white card that overlaps its lower edge. */}
      <View style={bd.hero}>
        <View style={bd.ring} />
        <View style={bd.heroTop}>
          <Text style={bd.code} numberOfLines={1}>{trip.bookingId}</Text>
          <View style={bd.type}><Text style={bd.typeText} numberOfLines={1}>{marketType(trip).toUpperCase()}</Text></View>
        </View>
        <View style={bd.route} accessible accessibilityLabel={`${marketFrom(trip)} to ${marketTo(trip)}`}>
          <View style={bd.end}><Text style={bd.endLabel}>FROM</Text><Text style={bd.place} numberOfLines={2}>{marketFrom(trip)}</Text></View>
          <View style={bd.go}><Ionicons name="arrow-forward" size={15} color={colors.primary} /></View>
          <View style={[bd.end, bd.endRight]}><Text style={bd.endLabel}>TO</Text><Text style={[bd.place, bd.right]} numberOfLines={2}>{marketTo(trip)}</Text></View>
        </View>
      </View>
      <View style={bd.now}>
        <Text style={bd.nowLabel}>Current vendor payout</Text>
        <Text style={bd.nowValue} numberOfLines={1} adjustsFontSizeToFit>{trip.offeredPayout > 0 ? rupees(trip.offeredPayout) : '—'}</Text>
      </View>

      {/* The one thing to fill in, large and in the middle. */}
      <Text style={bd.quoteLabel}>Your total payout quote</Text>
      <View style={bd.quoteRow}>
        <View style={bd.rupeeKey}><Text style={bd.rupee}>₹</Text></View>
        <TextInput value={amount} onChangeText={(v) => setAmount(v.replace(/\D/g, '').slice(0, 7))} keyboardType="number-pad" placeholder={trip.offeredPayout ? `e.g. ${Math.round(trip.offeredPayout * 1.15)}` : 'e.g. 1800'} placeholderTextColor="#B9BEC7" accessibilityLabel="Your total payout quote (₹)" style={bd.quoteInput} />
      </View>
      {validUntil ? <View style={bd.valid}><Ionicons name="time-outline" size={12} color={colors.primary} /><Text style={bd.validText}>Valid until {dayTime(new Date(validUntil))}</Text></View> : null}

      {/* The promise a bid makes and what missing it costs, side by side. */}
      <View style={bd.tiles}>
        <View style={bd.tile}>
          <View style={bd.tileIcon}><Ionicons name="alarm-outline" size={15} color={colors.primary} /></View>
          <Text style={bd.tileLabel}>Assignment window</Text>
          <Text style={bd.tileValue}>{d.ops.assignmentWindowHours} hours after NESAM allocates it</Text>
        </View>
        <View style={bd.tile}>
          <View style={bd.tileIcon}><Ionicons name={penalty.amount > 0 ? 'warning-outline' : 'information-circle-outline'} size={15} color={colors.primary} /></View>
          <Text style={bd.tileLabel}>If the window is missed</Text>
          <Text style={[bd.tileValue, penalty.amount > 0 && bd.tileRed]}>{missedPenaltyText(penalty)}</Text>
        </View>
      </View>
      {d.ops.noShowPenalty > 0 ? (
        <View style={bd.tiles}>
          <View style={bd.tile}>
            <View style={bd.tileIcon}><Ionicons name="warning-outline" size={15} color={colors.primary} /></View>
            <Text style={bd.tileLabel}>Driver no-show</Text>
            <Text style={[bd.tileValue, bd.tileRed]}>{noShowText(noShowOf(d.ops))}</Text>
          </View>
        </View>
      ) : null}
      <Text style={bd.help}>Confirm at least {d.ops.assignBeforePickupHours} hour before pickup where possible.</Text>

      {warning ? <Notice tone="red" icon="car-outline" title="Check your fleet first" text={warning} style={{ marginBottom: 8 }} /> : null}
      <Pressable onPress={() => setConsent(!consent)} accessibilityRole="checkbox" accessibilityState={{ checked: consent }} aria-checked={consent}
        style={({ pressed }) => [bd.agree, consent && bd.agreeOn, pressed && { transform: [{ scale: 0.985 }] }]}>
        {/* A heading band with a switch: it fills red once the vendor agrees. */}
        <View style={[bd.agreeHead, consent && bd.agreeHeadOn]}>
          <View style={bd.seal}><Ionicons name={consent ? 'shield-checkmark' : 'document-text-outline'} size={14} color={colors.primary} /></View>
          <Text style={[bd.agreeTitle, consent && bd.agreeTitleOn]} numberOfLines={1}>{consent ? 'I agree' : 'Tap to agree'}</Text>
          <View style={[bd.track, consent && bd.trackOn]}><View style={[bd.knob, consent && bd.knobOn]}>{consent ? <Ionicons name="checkmark" size={11} color={colors.primary} /> : null}</View></View>
        </View>
        <Text style={bd.agreeText}>If NESAM accepts my bid, the duty is allocated to my business at this payout. I will confirm the driver and vehicle within the assignment window.</Text>
      </Pressable>
      <Feedback tone="error" message={error} />
      <Btn title={existing ? 'Update bid' : 'Submit bid'} kind="primary" icon="trending-up" busy={busy} full onPress={() => void submit()} style={bd.submit} />
    </Sheet>
  );
}

export function BidDetailDialog({ bid, onClose, onUpdate }: { bid: VendorBid; onClose: () => void; onUpdate: (t: MarketTrip) => void }) {
  const d = useVendorData();
  const trip = d.marketTrips.find((t) => t.id === bid.tripId) ?? null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = bid.status === OPEN_BID;
  const withdraw = async () => {
    setBusy(true); setError('');
    try { await withdrawBid(bid); flash('Bid withdrawn.'); onClose(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet visible onClose={onClose} title="Your bid" dismissible={!busy}>
      {trip ? <RouteTitle from={marketFrom(trip)} to={marketTo(trip)} size={17} /> : <Text style={styles.offerLabel}>{bid.bookingId}</Text>}
      <View style={styles.offer}>
        <Text style={styles.offerLabel}>Your minimum payout</Text>
        <Text style={styles.offerValue}>{rupees(bid.vendorCounterRate)}</Text>
      </View>
      <KV rows={[['Status', bidLabel(bid.status)], ['Current office offer', rupees(trip?.offeredPayout ?? bid.offeredPayout)], ['Submitted', dayTime(bid.submittedAt)], bid.biddingNote ? ['Your note', bid.biddingNote] : null]} />
      {open && !bid.autoAcceptConsent ? <Notice tone="amber" title="Allocation terms not confirmed" text="Update this bid and confirm the allocation terms so NESAM can allocate the duty to you." style={{ marginTop: 14 }} /> : null}
      <Feedback tone="error" message={error} />
      {open ? (
        <View style={styles.dialogActions}>
          {trip ? <Btn title="Update bid" icon="create-outline" onPress={() => onUpdate(trip)} style={{ flex: 1 }} /> : null}
          <Btn title="Withdraw" kind="secondary" icon="close" busy={busy} onPress={() => void withdraw()} style={{ flex: 1 }} />
        </View>
      ) : null}
    </Sheet>
  );
}

export const bidLabel = (status: string) => (status === OPEN_BID ? 'Submitted · awaiting office' : status === 'Accepted' ? 'Allocated to you' : status);
export const bidTone = (status: string): 'amber' | 'green' | 'neutral' | 'red' => (status === OPEN_BID ? 'amber' : status === 'Accepted' ? 'green' : status === 'Rejected' ? 'red' : 'neutral');

/** Hosts whichever dialog a duty action asked for. */
export function DutyDialogs({ action, setAction, onAccepted }: { action: DutyAction | null; setAction: (a: DutyAction | null) => void; onAccepted?: () => void }) {
  if (!action) return null;
  if (action.kind === 'accept') return <AcceptDialog trip={action.trip} onClose={() => setAction(null)} onDone={() => { setAction(null); onAccepted?.(); }} />;
  if (action.kind === 'bid') return <BidDialog trip={action.trip} onClose={() => setAction(null)} onDone={() => setAction(null)} />;
  return <BidDetailDialog bid={action.bid} onClose={() => setAction(null)} onUpdate={(t) => setAction({ kind: 'bid', trip: t })} />;
}

// The Accept dialog.
const ad = StyleSheet.create({
  ticket: { borderRadius: 16, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.white, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 14, paddingTop: 9 },
  code: { fontFamily, flexShrink: 1, fontSize: 11, fontWeight: '600', color: '#7A8494', letterSpacing: 0.6 },
  type: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 7, borderWidth: 1, borderColor: '#BFE9D0', backgroundColor: '#ECFBF2', flexShrink: 0 },
  typeText: { fontFamily, fontSize: 9.5, fontWeight: '700', letterSpacing: 0.6, color: '#15803D' },
  route: { paddingHorizontal: 14, paddingTop: 7, paddingBottom: 3, gap: 4 },
  routeLine: { position: 'absolute', left: 18, top: 18, bottom: 14, width: 2, borderRadius: 1, backgroundColor: '#F2B8C1' },
  stop: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  dot: { width: 10, height: 10, borderRadius: 5, borderWidth: 2 },
  dotFrom: { backgroundColor: '#16A34A', borderColor: '#D3F5E0' },
  dotTo: { backgroundColor: colors.primary, borderColor: '#FDDDE2' },
  place: { fontFamily, flex: 1, minWidth: 0, fontSize: 16, fontWeight: '700', color: '#0F172A', letterSpacing: -0.3, lineHeight: 22 },
  tear: { height: 16, justifyContent: 'center' },
  dashes: { flexDirection: 'row', gap: 5, marginHorizontal: 16, height: 2, overflow: 'hidden' },
  dash: { width: 7, height: 2, borderRadius: 1, backgroundColor: '#D9DEE5', flexShrink: 0 },
  notch: { position: 'absolute', top: 0, width: 16, height: 16, borderRadius: 8, backgroundColor: colors.white, borderWidth: 1, borderColor: '#E4E7EC' },
  pay: { alignItems: 'center', paddingHorizontal: 14, paddingTop: 4, paddingBottom: 7, backgroundColor: '#F3FCF6' },
  payLabel: { fontFamily, fontSize: 9.5, fontWeight: '700', letterSpacing: 1.4, color: '#15803D' },
  payValue: { fontFamily, marginTop: 1, fontSize: 28, fontWeight: '700', color: '#0F172A', letterSpacing: -0.8, lineHeight: 34 },
  facts: { flexDirection: 'row', alignItems: 'stretch', gap: 7, marginTop: 8 },
  fact: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 7, paddingHorizontal: 4, borderRadius: 12, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: '#FBFCFD' },
  factHead: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  factLabel: { fontFamily, fontSize: 9, fontWeight: '700', letterSpacing: 0.7, color: '#7A8494' },
  factValue: { fontFamily, marginTop: 3, fontSize: 12.5, fontWeight: '700', color: '#0F172A', textAlign: 'center', lineHeight: 17 },
  factSub: { fontFamily, marginTop: 1, fontSize: 10.5, fontWeight: '500', color: '#6F7785', textAlign: 'center' },
  due: { marginTop: 8, marginBottom: 8, borderRadius: 14, borderWidth: 1, borderColor: '#F4DB9B', backgroundColor: '#FFFAEB', overflow: 'hidden' },
  dueTop: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 11, paddingVertical: 8 },
  dueIcon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FDEFC8' },
  dueText: { flex: 1, minWidth: 0 },
  dueLabel: { fontFamily, fontSize: 11.5, fontWeight: '600', color: '#8A5A0B' },
  dueTime: { fontFamily, fontSize: 17, fontWeight: '700', color: '#0F172A', letterSpacing: -0.3, lineHeight: 24 },
  dueDate: { fontFamily, fontSize: 11, fontWeight: '500', color: '#6F7785' },
  dueLeft: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, backgroundColor: '#92520A', flexShrink: 0 },
  dueLeftText: { fontFamily, fontSize: 10.5, fontWeight: '700', color: colors.white },
  miss: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, paddingVertical: 6, borderTopWidth: 1, borderTopColor: '#FAD0D7', backgroundColor: '#FFF1F3' },
  missNone: { borderTopColor: '#F4DB9B', backgroundColor: colors.white },
  missText: { fontFamily, flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 17, color: '#B4232F' },
  missTextNone: { color: '#5B6472' },
  missStrong: { fontWeight: '700' },
  agree: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 11, paddingVertical: 8, borderRadius: 12, borderWidth: 1.5, borderColor: '#DDE2E8', backgroundColor: colors.white },
  agreeOn: { borderColor: '#86D3A5', backgroundColor: '#F3FCF6' },
  tick: { width: 22, height: 22, borderRadius: 7, borderWidth: 2, borderColor: '#B8C0CC', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  tickOn: { borderColor: '#177A43', backgroundColor: '#177A43' },
  agreeText: { fontFamily, flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 17, color: '#4B5565' },
  agreeTextOn: { color: '#14532D' },
});

// The Place bid dialog: bright brand red on white.
const bd = StyleSheet.create({
  hero: { overflow: 'hidden', borderRadius: 15, backgroundColor: colors.primary, paddingHorizontal: 12, paddingTop: 7, paddingBottom: 22 },
  // A large faint ring in the corner, the one ornament.
  ring: { position: 'absolute', right: -30, top: -42, width: 108, height: 108, borderRadius: 54, borderWidth: 15, borderColor: 'rgba(255,255,255,0.10)' },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  code: { fontFamily, flexShrink: 1, fontSize: 9.5, fontWeight: '600', letterSpacing: 0.8, color: 'rgba(255,255,255,0.88)' },
  type: { paddingHorizontal: 10, paddingVertical: 1, borderRadius: 999, backgroundColor: colors.white, flexShrink: 0 },
  typeText: { fontFamily, fontSize: 8.5, fontWeight: '700', letterSpacing: 0.7, color: colors.primary },
  route: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 5 },
  end: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto', minWidth: 0, alignItems: 'flex-start' },
  endRight: { alignItems: 'flex-end' },
  endLabel: { fontFamily, fontSize: 8.5, fontWeight: '700', letterSpacing: 1.4, color: 'rgba(255,255,255,0.75)' },
  place: { fontFamily, fontSize: 12, fontWeight: '700', letterSpacing: -0.3, lineHeight: 16, color: colors.white },
  right: { textAlign: 'right' },
  go: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white, flexShrink: 0 },
  now: { alignItems: 'center', marginTop: -16, marginHorizontal: 26, paddingVertical: 4, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: '#FADADF', backgroundColor: colors.white, shadowColor: '#B4101F', shadowOpacity: 0.16, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 4 },
  nowLabel: { fontFamily, fontSize: 9.5, fontWeight: '600', color: '#5B6472' },
  nowValue: { fontFamily, fontSize: 20, fontWeight: '700', letterSpacing: -0.8, lineHeight: 25, color: colors.primary },
  quoteLabel: { fontFamily, marginTop: 8, marginBottom: 4, textAlign: 'center', fontSize: 11, fontWeight: '700', color: '#14171C' },
  quoteRow: { flexDirection: 'row', alignItems: 'center', padding: 3, borderRadius: 999, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.white },
  rupeeKey: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  rupee: { fontFamily, fontSize: 15, fontWeight: '700', color: colors.white },
  // The right margin matches the ₹ key, so the figure sits in the true middle.
  quoteInput: { fontFamily, flex: 1, minWidth: 0, height: 30, marginRight: 30, paddingVertical: 0, textAlign: 'center', fontSize: 16, fontWeight: '700', color: '#14171C' },
  valid: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 4 },
  validText: { fontFamily, fontSize: 10, fontWeight: '600', color: '#4B5565' },
  tiles: { flexDirection: 'row', alignItems: 'stretch', gap: 6, marginTop: 7 },
  tile: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 5, paddingHorizontal: 6, borderRadius: 12, borderWidth: 1, borderColor: '#F6D5DA', backgroundColor: colors.white },
  tileIcon: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFEDEF' },
  tileLabel: { fontFamily, marginTop: 2, textAlign: 'center', fontSize: 9, fontWeight: '600', color: '#5B6472' },
  tileValue: { fontFamily, marginTop: 1, textAlign: 'center', fontSize: 10.5, fontWeight: '700', lineHeight: 14, color: '#14171C' },
  tileRed: { color: colors.primary },
  help: { fontFamily, marginTop: 4, marginBottom: 6, textAlign: 'center', fontSize: 9.5, lineHeight: 13, color: '#5B6472' },
  // Waiting: a dashed outline, like a line still to be signed. Agreed: a solid red card.
  agree: { overflow: 'hidden', borderRadius: 13, borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#EC9AA5', backgroundColor: colors.white },
  agreeOn: { borderStyle: 'solid', borderColor: colors.primary },
  agreeHead: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 8, paddingVertical: 4, backgroundColor: '#FFEDEF' },
  agreeHeadOn: { backgroundColor: colors.primary },
  seal: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  agreeTitle: { fontFamily, flex: 1, minWidth: 0, fontSize: 11, fontWeight: '700', color: '#A3111F' },
  agreeTitleOn: { color: colors.white },
  track: { width: 36, height: 20, borderRadius: 10, padding: 2, alignItems: 'flex-start', backgroundColor: '#E5A9B1' },
  trackOn: { alignItems: 'flex-end', backgroundColor: 'rgba(255,255,255,0.35)' },
  knob: { width: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  knobOn: { backgroundColor: colors.white },
  agreeText: { fontFamily, paddingHorizontal: 10, paddingVertical: 5, textAlign: 'center', fontSize: 10, lineHeight: 14.5, color: '#333B49' },
  submit: { marginTop: 6, minHeight: 40, borderRadius: 999 },
});

const styles = StyleSheet.create({
  item: { backgroundColor: colors.card, borderWidth: 1, borderColor: '#DCE3EC', borderRadius: 12, marginBottom: 10, overflow: 'hidden' },
  card: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 13, paddingLeft: 15, paddingRight: 12 },
  main: { flex: 1, minWidth: 0 },
  topLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  when: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  time: { fontFamily, fontSize: 12.5, fontWeight: '700', color: '#334155', flexShrink: 0 },
  code: { fontFamily, fontSize: 11.5, color: '#6B7685', letterSpacing: 0.2, marginTop: 4 },
  route: { fontFamily, fontSize: 16, fontWeight: '700', color: '#0F172A', lineHeight: 22, marginTop: 5 },
  bottomLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 10 },
  carLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EEF1F5' },
  carText: { flex: 1, minWidth: 0, fontFamily, fontSize: 14.5, fontWeight: '600', color: '#334155', lineHeight: 20 },
  summary: { fontFamily, fontSize: 12.5, color: '#475569', lineHeight: 18 },
  // The service type leads in bold red, with the distance beside it.
  serviceLine: { flex: 1, minWidth: 0, fontFamily, fontSize: 17, fontWeight: '800', color: colors.primary, lineHeight: 23 },
  km: { fontWeight: '600', color: '#475569', fontSize: 15 },
  // Compact red amount tag: a micro label over the figure, sized to its content so the route keeps the width.
  amount: { alignItems: 'flex-start', backgroundColor: colors.primary, borderRadius: 8, paddingVertical: 5, paddingHorizontal: 10 },
  amountLabel: { fontFamily, fontSize: 8, fontWeight: '600', color: 'rgba(255,255,255,0.82)', letterSpacing: 0.8 },
  amountValue: { fontFamily, fontSize: 15, fontWeight: '700', color: colors.white, letterSpacing: -0.2, marginTop: 1 },
  status: { fontFamily, fontSize: 11.5, fontWeight: '600', color: '#5B6472', flexShrink: 1 },
  lines: { gap: 3, paddingHorizontal: 4 },
  actionsRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 15, paddingBottom: 15 },
  actionsRowList: { paddingHorizontal: 0, paddingBottom: 0 },
  extra: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 11, flexWrap: 'wrap' },
  extraText: { fontFamily, fontSize: 11, color: '#6F7785', lineHeight: 18, flexShrink: 1 },
  extraStrong: { color: '#426E91', fontWeight: '500' },
  offer: { padding: 17, borderWidth: 1, borderColor: '#E0E8F2', backgroundColor: '#F6F7F9', borderRadius: 10, marginTop: 16, marginBottom: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  offerLabel: { fontFamily, fontSize: 12, color: '#6F7785' },
  offerValue: { fontFamily, fontSize: 23, fontWeight: '700', color: '#424B5A', letterSpacing: -0.5 },
  explainer: { fontFamily, fontSize: 12.5, lineHeight: 20, color: '#6F7785', marginTop: 12 },
  dialogActions: { flexDirection: 'row', gap: 10, marginTop: 18 },
});
