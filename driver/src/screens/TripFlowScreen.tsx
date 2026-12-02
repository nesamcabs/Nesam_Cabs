// Trip page (reference "Trip Details"). The driver's steps are the app's server-authoritative ones:
//   photos → Reached Pickup → boarding OTP → Trip Started → Trip End (km, tolls, collections).
// Every step is a server call (advanceTrip / verifyBoarding / recordCollection) that checks the order and ignores a
// repeated tap; this screen only presents them. The slide-to-confirm controls trigger the same calls.
import { partnerRules } from '../utils/partnerRules';
import React, { useEffect, useRef, useState } from 'react';
import { Image, Linking, Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Text, TextInput } from '../components/nx/Text';
import { CancellationStatus, HelpCancellationDialog } from '../components/nx/Cancellation';
import { ExtraUsageCard } from '../components/nx/ExtraUsageCard';
import { RentalClock } from '../components/nx/RentalClock';
import { spanText } from '../utils/localDuty';
import { acknowledgeAssignment } from '../services/partnerRequests';
import { useNow } from '../hooks/useNow';
import type { RootStackParamList } from '../navigation/types';
import { goTab } from '../navigation/navItems';
import { useDriverData } from '../context/DriverData';
import { NxScreen, useShell } from '../components/nx/Shell';
import { NxDialog } from '../components/nx/Dialog';
import { NxIcon, type NxIconName } from '../components/nx/Icon';
import { NxBackLink, NxBadge, NxButton, NxEmpty, NxField, NxFormError, NxInfo, NxRouteStack, NxRow, NxSheet, NxStatusLine, isHovered, nxText, placeName } from '../components/nx/primitives';
import { NxSwipe, SWIPE_HELP } from '../components/nx/Swipe';
import { arrivalWindow, durationText, kmText, payoutCaption, payoutLabel, tripStageLabel, tripWhen } from '../components/nx/tripFormat';
import { PhotoField } from '../components/forms';
import { DEFAULT_PAYMENT_METHODS, DriverActionError, saveTripTolls, subscribeToPaymentMethods, tollTotal } from '../services/driverService';
import { ActionError } from '../services/callables';
import { refreshDeviceIntegrity } from '../services/deviceSecurity';
import { getCurrentPosition, LocationError } from '../services/locationService';
import { advanceTrip, newRequestId, recordCollection, revealCustomerContact, verifyBoarding, type Fix, type TripStep } from '../services/tripService';
import { TripPhotoCheck } from '../components/nx/TripPhotoCheck';
import type { TollReceipt, TripDetails } from '../types/driver';
import { formatINR, formatPhone, localMobile } from '../utils/format';
import { describeError } from '../utils/retry';
import { formatTime12 } from '../utils/time';
import { timePackageLine } from '../utils/timePackage';
import { startBlockers } from '../utils/tripFlow';
import { mapsDirections, mapsTour } from '../utils/geo';
import { nx } from '../theme/nx';

export { mapsDirections, mapsTour };

const reason = (err: unknown, fallback: string) =>
  err instanceof ActionError || err instanceof DriverActionError || err instanceof LocationError ? err.message : describeError(err, fallback);

type Closing = 'trip' | 'form' | 'review';
/** The trip page is one readable column, as in the reference. */
const TRIP_COLUMN = 600;

type Props = NativeStackScreenProps<RootStackParamList, 'TripFlow'>;

export function TripFlowScreen({ route }: Props) {
  const { bookings } = useDriverData();
  const trip = bookings.find((b) => b.id === route.params.bookingId) ?? null;
  if (!trip) {
    return (
      <NxScreen maxWidth={TRIP_COLUMN} phoneHeading={false}>
        <NxBackLink label="My Trips" onPress={() => goTab('Trip')} />
        <NxEmpty icon="trip" title="This trip is no longer available" message="It may have been cancelled or reassigned." action={<NxButton title="Go to My Trips" onPress={() => goTab('Trip')} />} />
      </NxScreen>
    );
  }
  // Keyed so per-trip form state (OTP, kilometres, tolls) never leaks between trips.
  return <TripFlow key={trip.id} trip={trip} />;
}

function TripFlow({ trip }: { trip: TripDetails }) {
  const navigation = useNavigation();
  const { notify, openSupport } = useShell();
  const { rules, cancellations, cancelPolicy } = useDriverData();
  const cancellation = cancellations.find((c) => c.bookingId === trip.id) ?? null;
  const pendingCancel = cancellation?.status === 'Pending';
  const [helpOpen, setHelpOpen] = useState(false);
  // The vendor sees "Viewed" once the assigned driver opens the duty.
  const needsView = !trip.driverResponse?.viewedAt && !['Completed', 'Cancelled', 'Rejected'].includes(trip.status);
  useEffect(() => {
    if (needsView) acknowledgeAssignment(trip.id, 'viewed');
  }, [needsView, trip.id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [otp, setOtp] = useState('');
  const [closing, setClosing] = useState<Closing>('trip');
  const [totalKm, setTotalKm] = useState('');
  const [tolls, setTolls] = useState<TollReceipt[]>(trip.tolls);
  const [tollOpen, setTollOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  // The collection methods the server accepts (admin-configurable; Cash / UPI / Bank Transfer by default).
  const [methods, setMethods] = useState<string[]>(DEFAULT_PAYMENT_METHODS);
  useEffect(() => subscribeToPaymentMethods(setMethods), []);
  const [chosenMethod, setPayMethod] = useState('Cash');
  const payMethod = methods.includes(chosenMethod) ? chosenMethod : methods[0] ?? 'Cash';
  const [payRef, setPayRef] = useState('');
  const [revealedPhone, setRevealedPhone] = useState('');
  const [calling, setCalling] = useState(false);
  const now = useNow();
  // One request id per action attempt, kept until it succeeds, so a retry is recognised by the server.
  const ids = useRef<Record<string, string>>({});
  const requestId = (key: string) => (ids.current[key] ??= newRequestId());

  const sub = trip.subStatus;
  // A Multicity tour: it passes through other cities between the pickup and the final drop.
  const tour = (trip.via?.length ?? 0) > 0;
  const tourCities = [trip.pickup.address, ...(trip.via ?? []), trip.drop.address].map(placeName).join(' → ');
  const finished = trip.status === 'Completed' || sub === 'Trip Ended';
  const cancelled = trip.status === 'Cancelled' || trip.status === 'Rejected';
  const when = tripWhen(trip);
  const arrival = arrivalWindow(trip, rules, now);
  const opensText = arrival.opensAt ? `${arrival.opensAt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' })}, ${formatTime12(arrival.opensAt)} IST` : '';
  const arrivalNote = !arrival.open && rules ? `Marking arrival opens ${opensText} — ${durationText(rules.startWindowMs)} before the pickup time. You can take the vehicle photos now.` : '';
  const phone = localMobile(revealedPhone || trip.customerPhone);
  const blockers = startBlockers(trip);
  const km = Number(totalKm);
  const totalTolls = tollTotal(tolls);

  /** Runs one action: one at a time, with the error shown on the screen. Resolves true when it succeeded. */
  const act = async (fn: () => Promise<void>, fallback: string): Promise<boolean> => {
    if (busy) return false;
    setError('');
    setBusy(true);
    try {
      await fn();
      return true;
    } catch (err) {
      setError(reason(err, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** Position for the step, or null when the phone can't give one (the server notes that). */
  const hereOrNull = (): Promise<Fix | null> => getCurrentPosition(8000).catch(() => null);

  /** Runs a trip step; if the server says this phone needs a fresh integrity check, does it and retries once. */
  const step = async (to: TripStep, extra: { location?: Fix | null; totalKm?: number; tolls?: TollReceipt[] } = {}) => {
    const call = () => advanceTrip({ bookingId: trip.id, to, requestId: requestId(to), ...extra });
    try {
      await call();
    } catch (err) {
      const needs = err instanceof ActionError && (err.details as { integrity?: string } | undefined)?.integrity === 'required';
      if (!needs) throw err;
      await refreshDeviceIntegrity();
      await call();
    }
    delete ids.current[to];
  };

  const reachedPickup = () =>
    act(async () => {
      await step('Reached Pickup');
    }, 'Could not update the trip.');

  const startTrip = () => act(async () => step('Trip Started', { location: await hereOrNull() }), 'Could not start the trip.');

  const checkOtp = () =>
    act(async () => {
      await verifyBoarding(trip.id, otp);
      setOtp('');
      notify('ok', trip.verificationSubmitted ? 'Boarding OTP verified. Slide to start the trip when the customer is on board.' : 'Boarding OTP verified. Complete the vehicle photos, then start the trip.');
    }, 'Could not verify the OTP.');

  const endTrip = () =>
    act(async () => {
      await step('Trip Ended', { location: await hereOrNull(), totalKm: km, tolls });
      notify('ok', 'Trip closed. Your final balance is ready.');
    }, 'Could not end the trip. Please try again.');

  const removeToll = (id: string) =>
    act(async () => {
      const next = tolls.filter((t) => t.id !== id);
      await saveTripTolls(trip.id, next);
      setTolls(next);
    }, 'Could not remove the receipt.');

  const collect = () => {
    const amount = Number(payAmount);
    if (!(amount > 0)) return setError('Enter the amount you collected.');
    if (payMethod !== 'Cash' && payRef.trim().length < 4) return setError(`Enter the ${payMethod === 'UPI' ? 'UPI transaction' : 'transfer'} reference (at least 4 characters).`);
    return act(async () => {
      await recordCollection({ bookingId: trip.id, amount, method: payMethod, reference: payRef.trim(), requestId: requestId('collect') });
      delete ids.current.collect;
      setPayAmount('');
      setPayRef('');
      notify('ok', `Recorded ${formatINR(amount)} (${payMethod}).`);
    }, 'Could not record the payment.');
  };

  const goReview = () => {
    if (!(km > 0)) return setError('Enter the total kilometres driven for the whole trip.');
    if (km > 6000) return setError('That distance looks wrong — please check it.');
    setError('');
    setClosing('review');
    return undefined;
  };

  const callCustomer = async () => {
    setCalling(true);
    setError('');
    try {
      const known = revealedPhone || (await revealCustomerContact(trip.id)).phone;
      setRevealedPhone(known);
      const digits = localMobile(known);
      if (digits) await Linking.openURL(`tel:+91${digits}`);
    } catch (err) {
      setError(reason(err, 'The customer’s number is not available yet.'));
    } finally {
      setCalling(false);
    }
  };

  // ── Progress ──────────────────────────────────────────────────────────────
  const phase = finished ? 4 : closing !== 'trip' ? 3 : sub === 'Trip Started' ? 2 : sub === 'Reached Pickup' || trip.verificationSubmitted ? 1 : 0;
  const labels = ['Start', 'Pickup', 'On trip', 'Close'];

  // ── Customer card ─────────────────────────────────────────────────────────
  const revealHours = partnerRules().phoneRevealHours;
  const unlockAt = trip.pickupAt ? trip.pickupAt.getTime() - revealHours * 3600000 : NaN;
  // The server enforces the window; an unknown pickup time or a number already held never blocks the call.
  const contactOpen = !!(revealedPhone || trip.customerPhone) || !Number.isFinite(unlockAt) || now >= unlockAt;
  const revealSpan = `${revealHours} ${revealHours === 1 ? 'hour' : 'hours'}`;
  const unlockText = Number.isFinite(unlockAt) ? `${new Date(unlockAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' })} · ${formatTime12(new Date(unlockAt))} IST` : `${revealSpan} before pickup`;

  const customerCard =
    !finished && !cancelled ? (
      <NxSheet style={styles.head}>
        <View style={styles.spread}>
          <Text style={[styles.cardTitle, styles.custTitle]}>Customer details</Text>
          <NxBadge label={contactOpen ? 'Available' : 'Private'} tone={contactOpen ? 'green' : 'neutral'} icon={contactOpen ? 'check' : 'shield'} />
        </View>
        <View style={styles.custRow}>
          <View style={styles.custIcon}>
            <NxIcon name="user" size={14} color={nx.red} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.custValue} numberOfLines={1}>{trip.customerName || 'Customer'}</Text>
            <Text style={[styles.custPhone, !phone && { letterSpacing: 1.2, color: '#8E959F' }]}>{phone ? formatPhone(phone) : trip.customerPhoneMasked || '**********'}</Text>
          </View>
          <Pressable
            style={(s) => [styles.call, (!contactOpen || calling) && { backgroundColor: nx.page }, contactOpen && !calling && isHovered(s) && { backgroundColor: nx.redFill }]}
            disabled={!contactOpen || calling}
            onPress={() => void callCustomer()}
            accessibilityRole="button"
            accessibilityLabel={contactOpen ? 'Call customer' : `Customer calling opens ${revealSpan} before pickup`}
            hitSlop={7}
          >
            <NxIcon name="phone" size={12} color={contactOpen && !calling ? nx.tripRed : '#9BA2AC'} />
            <Text style={[styles.callText, (!contactOpen || calling) && { color: '#9BA2AC' }]}>{calling ? '…' : 'Call'}</Text>
          </Pressable>
        </View>
        {contactOpen ? null : (
          <View style={styles.unlock}>
            <NxIcon name="clock" size={15} color={nx.muted} />
            <View style={{ flex: 1 }}>
              <Text style={styles.unlockTitle}>Opens {revealSpan} before pickup</Text>
              <Text style={nxText.small}>{unlockText}</Text>
            </View>
          </View>
        )}
        {trip.notes ? <NxInfo style={{ marginTop: 12 }}>Customer note: {trip.notes}</NxInfo> : null}
      </NxSheet>
    ) : null;

  // ── Fare card ─────────────────────────────────────────────────────────────
  // Extra KM is left out: the server prices it from the kilometres entered at Trip End.
  const extras = (trip.fareLines ?? []).filter((l) => l.treatment === 'extra' && l.key !== 'extraKm');
  const toCollect = trip.balanceDue ?? Math.max(0, trip.fareAmount - (trip.totalPaid ?? 0));
  const fareCard = !finished && !cancelled ? <FareCard trip={trip} extras={extras} toCollect={toCollect} /> : null;

  // ── Stage panels ──────────────────────────────────────────────────────────
  const photoChecks = (heading?: string) => (
    <NxSheet>
      {heading ? <Text style={nxText.heading}>{heading}</Text> : null}
      <View style={[styles.pickupSummary, !heading && { marginTop: 0 }]}>
        <NxIcon name="pin" size={17} color={nx.red} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={nxText.small}>Pickup</Text>
          <Text style={styles.pickupAddr}>{trip.pickup.address || '—'}</Text>
        </View>
        {trip.pickup.address || trip.pickup.lat != null ? (
          <Pressable
            style={(s) => [styles.call, isHovered(s) && { backgroundColor: nx.redFill }]}
            onPress={() => void Linking.openURL(mapsDirections(trip.pickup))}
            accessibilityRole="button"
            accessibilityLabel="Navigate to pickup in Google Maps"
            hitSlop={7}
          >
            <NxIcon name="pin" size={12} color={nx.tripRed} />
            <Text style={styles.callText}>Navigate</Text>
          </Pressable>
        ) : null}
      </View>
      <TripPhotoCheck tripId={trip.id} />
      {arrivalNote ? <Text style={nxText.note}>{arrivalNote}</Text> : null}
    </NxSheet>
  );

  const locationBlock = (loc: TripDetails['pickup'], caption: string) => (
    <View style={styles.location}>
      <View style={styles.pin}>
        <NxIcon name="pin" size={22} color={nx.red} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.locationAddr}>{loc.address || '—'}</Text>
        <Text style={nxText.small}>{caption}</Text>
      </View>
    </View>
  );

  let content: React.ReactNode;
  if (cancelled) {
    content = (
      <NxSheet>
        <NxBadge label="Cancelled by NESAM" tone="neutral" />
        <Text style={[nxText.heading, { marginTop: 16 }]}>Duty cancelled</Text>
        <Text style={[nxText.copy, { marginTop: 7 }]}>This duty is no longer assigned to you. Call the NESAM office if you have a question about it.</Text>
        <NxButton title="Browse available duties" trailingIcon="arrow" onPress={() => goTab('Home')} style={{ marginTop: 20 }} />
      </NxSheet>
    );
  } else if (finished) {
    const balance = trip.balanceDue;
    const paid = balance != null && balance <= 0;
    // A cash trip is recorded as paid when it ends. The driver still has to take that money, so the amount stays in front.
    const takeCash = paid ? trip.cashAtTripEnd ?? 0 : 0;
    const settled = paid && !takeCash;
    content = (
      <NxSheet>
        <View style={styles.successIcon}>
          <NxIcon name="check" size={29} color={nx.green} />
        </View>
        <Text style={nxText.heading}>Trip completed</Text>
        <Text style={[nxText.copy, { marginTop: 4 }]}>
          {tour ? tourCities : `${placeName(trip.pickup.address)} → ${placeName(trip.drop.address)}`}
        </Text>
        <View style={[styles.collection, settled && { backgroundColor: nx.greenSoft }]}>
          <Text style={[styles.collectionLabel, settled && { color: '#286B4C' }]}>{settled ? 'Trip payment' : 'Cash to collect'}</Text>
          <Text style={[styles.collectionValue, settled && { color: nx.green }]} numberOfLines={1} adjustsFontSizeToFit>
            {takeCash ? formatINR(takeCash) : balance == null ? 'Pending' : paid ? formatINR(0) : formatINR(balance)}
          </Text>
          <Text style={[styles.collectionNote, settled && { color: '#286B4C' }]}>
            {takeCash ? 'Recorded as cash received. If the customer did not pay, tell the NESAM office.' : balance == null ? 'Payment confirmation required' : paid ? 'No additional trip payment due' : 'Collect from the customer and record it'}
          </Text>
        </View>
        {(trip.totalPaid ?? 0) > 0 && !takeCash ? <NxStatusLine>{formatINR(trip.totalPaid ?? 0)} paid so far</NxStatusLine> : null}
        <View style={{ marginTop: 10 }}>
          {trip.rentalUsage ? (
            <NxRow
              label="Rental time used"
              value={`${spanText(trip.rentalUsage.usedMinutes)} of ${trip.rentalUsage.packageHours} h${trip.rentalUsage.overtimeMinutes > 0 ? ` · ${spanText(trip.rentalUsage.overtimeMinutes)} extra` : ''}`}
              valueStyle={trip.rentalUsage.overtimeMinutes > 0 ? { color: nx.amber } : undefined}
            />
          ) : null}
          <NxRow label={trip.localMode === 'rental' ? 'Package' : 'Booked route'} value={trip.localMode === 'rental' ? `${trip.rentalHours ?? '—'} h${trip.includedKm ? ` · ${trip.includedKm} km included` : ''}` : trip.distanceKm > 0 ? kmText(trip.distanceKm) : '—'} />
          {totalTolls > 0 || trip.tollCharges > 0 ? <NxRow label="Toll & parking receipts" value={formatINR(Math.max(totalTolls, trip.tollCharges))} /> : null}
          {!trip.fleetTrip ? <NxRow label="Your payout" value={payoutLabel(trip)} last /> : null}
        </View>
        <SeparateCharges />
        <View style={styles.settlement}>
          <NxIcon name="shield" size={14} color={nx.muted} />
          <Text style={styles.settlementText}>{trip.fleetTrip ? 'Your fleet operator settles your pay for this trip.' : 'Driver settlement awaits NESAM approval.'}</Text>
        </View>
        {trip.localShiftId ? (
          // On local duty the next order is one tap away.
          <>
            <NxButton title="Next order · Drive" icon="taxi" trailingIcon="arrow" onPress={() => goTab('Local', { tab: trip.localMode ?? undefined, at: Date.now() })} style={{ marginTop: 20 }} />
            <NxButton title="My Trips" variant="ghost" onPress={() => goTab('Trip', { tab: 'completed' })} style={{ marginTop: 6 }} />
          </>
        ) : (
          <NxButton title="Back to My Trips" trailingIcon="arrow" onPress={() => goTab('Trip', { tab: 'completed' })} style={{ marginTop: 20 }} />
        )}
      </NxSheet>
    );
  } else if (closing === 'form') {
    content = (
      <>
        <NxSheet>
          <SectionHead icon="distance" eyebrow="Trip closing" title="Enter trip distance" />
          <Text style={nxText.copy}>
            {tour ? 'Enter the actual distance for the whole tour, through every city, from customer pickup to final drop.' : 'Enter the actual distance from customer pickup to final drop, add toll receipts and record the payments you collected.'}
          </Text>
          <Text style={styles.runningLabel}>Total running KM</Text>
          <View style={styles.kmControl}>
            <TextInput
              value={totalKm}
              onChangeText={(t) => {
                setTotalKm(t.replace(/[^\d.]/g, '').slice(0, 7));
                setError('');
              }}
              keyboardType="decimal-pad"
              placeholder={trip.distanceKm ? String(Math.round(trip.distanceKm)) : '0'}
              placeholderTextColor="#B8BEC9"
              style={styles.kmInput}
              accessibilityLabel="Total running kilometres"
            />
            <Text style={styles.kmUnit}>km</Text>
          </View>
          <Text style={nxText.note}>
            {trip.distanceKm > 0 ? `Booked route about ${Math.round(trip.distanceKm)} km. ` : ''}
            {tour ? 'Count the whole tour, pickup → every city → final drop. NESAM works out the fare from the booked Multicity rates.' : 'Customer pickup → final drop only. NESAM works out the fare from the booked rates.'}
          </Text>
          <SeparateCharges />
        </NxSheet>

        <NxSheet>
          <SectionHead icon="document" eyebrow="Receipts" title="Toll & parking" />
          {tolls.length === 0 ? <Text style={nxText.copy}>No tolls added.</Text> : null}
          {tolls.map((t) => (
            <View key={t.id} style={styles.toll}>
              {t.receiptPhotoUrl ? <Image source={{ uri: t.receiptPhotoUrl }} style={styles.tollImg} accessibilityIgnoresInvertColors /> : null}
              <Text style={styles.tollName} numberOfLines={1}>
                {t.name}
              </Text>
              <Text style={styles.tollAmt}>{formatINR(t.amount)}</Text>
              <Pressable onPress={() => void removeToll(t.id)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${t.name}`}>
                <NxIcon name="trash" size={17} color={nx.muted} />
              </Pressable>
            </View>
          ))}
          {tolls.length ? <NxRow label="Total tolls" value={formatINR(totalTolls)} last /> : null}
          <NxButton title="Add toll receipt" icon="plus" variant="secondary" onPress={() => setTollOpen(true)} style={{ marginTop: 14 }} />
          <Text style={nxText.note}>
            {trip.paymentMode === 'Cash' ? 'Cash trip: collect tolls with the fare from the customer. NESAM reimburses tolls only on non-cash trips.' : 'Reimbursed to your wallet once NESAM approves the receipts.'}
          </Text>
        </NxSheet>

        <NxSheet>
          <SectionHead icon="wallet" eyebrow="Collections" title="Payment from the customer" />
          <Text style={nxText.copy}>
            Balance still to be paid: <Text style={{ fontWeight: '700', color: nx.tripInk }}>{formatINR(toCollect)}</Text>. Record cash or other payments you receive; each one is kept with your name.
          </Text>
          <View style={styles.methods}>
            {methods.map((m) => (
              <Pressable key={m} style={[styles.method, payMethod === m && styles.methodOn]} onPress={() => setPayMethod(m)} accessibilityRole="radio" accessibilityState={{ selected: payMethod === m }}>
                <Text style={[styles.methodText, payMethod === m && { color: nx.white }]}>{m}</Text>
              </Pressable>
            ))}
          </View>
          <NxField label="Amount collected (₹)" value={payAmount} onChangeText={(t) => setPayAmount(t.replace(/[^\d.]/g, '').slice(0, 8))} keyboardType="decimal-pad" placeholder="0" />
          {payMethod !== 'Cash' ? <NxField label={payMethod === 'UPI' ? 'UPI transaction ID' : 'Transfer reference'} value={payRef} onChangeText={setPayRef} autoCapitalize="characters" /> : null}
          <NxButton title={busy ? 'Saving…' : 'Record payment'} variant="secondary" disabled={busy || toCollect <= 0} onPress={() => void collect()} style={{ marginTop: 16 }} />
        </NxSheet>

        <NxSheet>
          <NxFormError message={error} />
          <NxButton title="Review & Close" trailingIcon="arrow" onPress={goReview} style={{ marginTop: error ? 12 : 0 }} />
          <NxButton
            title="Back to trip"
            variant="ghost"
            onPress={() => {
              setClosing('trip');
              setError('');
            }}
            style={{ marginTop: 6 }}
          />
        </NxSheet>
      </>
    );
  } else if (closing === 'review') {
    content = (
      <NxSheet>
        <NxBadge label="Distance confirmed" tone="green" icon="check" />
        <Text style={[nxText.heading, { marginTop: 15 }]}>Close this trip?</Text>
        <Text style={[nxText.copy, { marginTop: 6 }]}>Check the distance before closing your duty.</Text>
        <View style={{ marginTop: 14 }}>
          <NxRow label="Total running KM" value={`${km} km`} />
          {trip.distanceKm > 0 ? <NxRow label="Booking coverage" value={`about ${Math.round(trip.distanceKm)} km`} /> : null}
          {tolls.length ? <NxRow label="Toll & parking receipts" value={`${tolls.length} · ${formatINR(totalTolls)}`} /> : null}
          {!trip.fleetTrip ? <NxRow label="Your payout" value={payoutLabel(trip)} last /> : null}
        </View>
        <View style={{ marginTop: 14 }}>
          {toCollect > 0 ? (
            <NxStatusLine tone="amber" icon="clock">{`${formatINR(toCollect)} still to be collected from the customer`}</NxStatusLine>
          ) : (
            <NxStatusLine>{(trip.totalPaid ?? 0) > 0 ? 'Booking paid in full' : 'No balance due'}</NxStatusLine>
          )}
        </View>
        <Text style={styles.paymentHint}>{trip.paymentMode === 'Cash' ? 'The cash to collect appears after you close the trip, and closing records it as received.' : 'Your final cash balance will appear after the trip is closed.'} {trip.fleetTrip ?'Your fleet operator settles your pay.' : 'Your payout is credited once NESAM verifies the fare.'}</Text>
        <NxFormError message={error} />
        <NxButton title={busy ? 'Closing…' : 'Confirm & Close'} trailingIcon="check" loading={busy} onPress={() => void endTrip()} style={{ marginTop: 18 }} />
        <NxButton title="Edit kilometres" variant="ghost" disabled={busy} onPress={() => setClosing('form')} style={{ marginTop: 6 }} />
      </NxSheet>
    );
  } else if (sub === 'Trip Started') {
    content = (
      <NxSheet>
        <NxStatusLine>Customer on board · OTP verified</NxStatusLine>
        <Text style={[nxText.heading, { marginTop: 18 }]}>{trip.localMode === 'rental' ? 'Rental in progress' : 'Trip in progress'}</Text>
        {trip.localMode === 'rental' ? (
          // An hourly rental has no destination: the car stays with the customer for the booked hours.
          <>
            <Text style={[nxText.copy, { marginTop: 6 }]}>Stay with the customer and drive where they ask until the booked hours are used or they are done. End the trip at their final stop.</Text>
            <RentalClock trip={trip} />
            <View style={{ height: 6 }} />
          </>
        ) : (
          <>
            <Text style={[nxText.copy, { marginTop: 6 }]}>
              {tour ? `Have a safe journey: ${tourCities}.` : `Have a safe journey to ${placeName(trip.drop.address)}.`}
            </Text>
            {tour ? <NxRouteStack pickup={trip.pickup.address} drop={trip.drop.address} via={trip.via} compact /> : null}
            {locationBlock(trip.drop, 'Customer’s drop location')}
            <NxButton title={tour ? 'Navigate through tour cities' : 'Navigate to Drop'} icon="pin" onPress={() => void Linking.openURL(mapsTour(trip))} />
          </>
        )}
        {trip.distanceKm > 0 ? (
          <View style={{ marginTop: 14 }}>
            <NxRow label="Trip estimate" value={kmText(trip.distanceKm)} last />
          </View>
        ) : null}
        <NxSwipe
          key="end-trip"
          label="Slide to End Trip"
          onCommit={async () => {
            setError('');
            setClosing('form');
            return true;
          }}
        />
      </NxSheet>
    );
  } else if (sub === 'Reached Pickup') {
    const ready = trip.boardingVerified && trip.verificationSubmitted;
    content = (
      <>
        {!trip.boardingVerified ? (
          <NxSheet>
            <View style={styles.otpIcon}>
              <NxIcon name="shield" size={24} color={nx.tripRed} />
            </View>
            <Text style={nxText.heading}>Boarding OTP</Text>
            <Text style={[nxText.copy, { marginTop: 6 }]}>Ask {trip.customerName || 'the customer'} for the 4-digit OTP from their app or message after they board. Five wrong tries lock the check for 10 minutes.</Text>
            <Text style={styles.otpLabel}>Enter the 4-digit boarding OTP</Text>
            <TextInput
              value={otp}
              onChangeText={(t) => {
                setOtp(t.replace(/\D/g, '').slice(0, 4));
                setError('');
              }}
              keyboardType="number-pad"
              maxLength={4}
              placeholder="••••"
              placeholderTextColor="#B4BAC4"
              style={styles.otpInput}
              accessibilityLabel="Boarding OTP"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
            />
            <NxFormError message={error} />
            <NxButton title={busy ? 'Verifying…' : 'Verify & Continue'} trailingIcon="arrow" loading={busy} disabled={otp.length !== 4} onPress={() => void checkOtp()} style={{ marginTop: 18 }} />
            <Text style={nxText.note}>Pickup-to-drop distance begins after OTP verification and the slide to start.</Text>
          </NxSheet>
        ) : null}
        {!trip.verificationSubmitted ? photoChecks('Vehicle photos needed') : null}
        <NxSheet>
          {trip.boardingVerified ? <NxStatusLine>Customer on board · OTP verified</NxStatusLine> : null}
          <Text style={[nxText.heading, { marginTop: trip.boardingVerified ? 18 : 0 }]}>Start the trip</Text>
          <Text style={[nxText.copy, { marginTop: 6 }]}>Sliding to start records the real start of the customer’s journey.</Text>
          <View style={{ marginTop: 12 }}>
            <NxRow label="Boarding OTP" value={trip.boardingVerified ? 'Verified' : 'Needed'} valueStyle={{ color: trip.boardingVerified ? nx.green : nx.amber }} />
            <NxRow label="Selfie & vehicle photos" value={trip.verificationSubmitted ? 'Submitted' : 'Needed'} valueStyle={{ color: trip.verificationSubmitted ? nx.green : nx.amber }} last />
          </View>
          {trip.boardingVerified ? <NxFormError message={error} /> : null}
          <NxSwipe key="start-trip" label="Slide to Start Trip" disabled={!ready} busy={busy} onCommit={startTrip} />
          {!ready ? <Text style={nxText.note}>Still needed: {blockers.join(' and ')}.</Text> : null}
        </NxSheet>
      </>
    );
  } else if (!trip.verificationSubmitted) {
    content = photoChecks();
  } else {
    content = (
      <>
        <NxSheet>
          <NxBadge label="On the way to pickup" tone="green" icon="car" />
          <Text style={[nxText.heading, { marginTop: 15 }]}>Reached the location?</Text>
          <Text style={[nxText.copy, { marginTop: 6 }]}>Confirm when you arrive at the pickup point.</Text>
          <NxFormError message={error} />
          <NxSwipe
            key="mark-reached"
            label="Slide to Mark Reached"
            disabled={!arrival.open}
            busy={busy}
            onCommit={() => {
              acknowledgeAssignment(trip.id, 'acknowledged');
              return reachedPickup();
            }}
          />
          <Text style={nxText.note}>{arrivalNote || `Vehicle photos submitted · pickup ${placeName(trip.pickup.address)}`}</Text>
        </NxSheet>
        <NxSheet>
          <Text style={nxText.eyebrow}>Navigate to pickup</Text>
          {locationBlock(trip.pickup, 'Customer’s pickup location')}
          <NxButton title="Navigate to Pickup" icon="pin" onPress={() => void Linking.openURL(mapsDirections(trip.pickup))} />
          <Text style={nxText.note}>Opens directions in Google Maps.</Text>
        </NxSheet>
      </>
    );
  }

  const statusCard = cancellation && cancellation.status !== 'Approved' ? <CancellationStatus request={cancellation} /> : null;
  const helpLabel = pendingCancel ? 'Request help' : sub === 'Not Started' ? (trip.fleetTrip ? 'Help / Call office' : 'Help / Request Cancellation') : 'Trip help / Call office';

  return (
    <NxScreen maxWidth={TRIP_COLUMN} phoneHeading={false}>
      <View style={styles.toolbar}>
        <NxBackLink label={trip.localShiftId ? 'Drive' : 'My Trips'} onPress={() => (navigation.canGoBack() ? navigation.goBack() : goTab(trip.localShiftId ? 'Local' : 'Trip'))} small />
        {!finished && !cancelled ? (
          <Pressable
            style={(s) => [styles.help, isHovered(s) && { backgroundColor: nx.page }]}
            hitSlop={6}
            onPress={() => (sub === 'Not Started' ? setHelpOpen(true) : openSupport({ tripCode: trip.bookingId, started: true }))}
            accessibilityRole="button"
            accessibilityLabel={sub === 'Not Started' ? 'Help and request cancellation for this duty' : 'Trip help and call the NESAM office'}
          >
            <NxIcon name="help" size={13} color={nx.red} />
            <Text style={styles.helpText} numberOfLines={2}>
              {helpLabel}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <NxSheet style={styles.head}>
        <View style={styles.headTop}>
          <Text style={styles.meta} numberOfLines={2}>
            {trip.bookingId}
            {trip.serviceType ? ` · ${trip.serviceType.toUpperCase()}` : ''}
          </Text>
          <NxBadge label={tripStageLabel(trip)} tone={cancelled ? 'neutral' : 'green'} />
        </View>
        {trip.timePackage ? <Text style={[styles.meta, { marginBottom: 4, textAlign: 'center' }]}>{timePackageLine(trip.timePackage)}</Text> : null}
        <Text style={styles.route}>
          {tour ? tourCities : `${placeName(trip.pickup.address)} → ${placeName(trip.drop.address)}`}
        </Text>
        <View style={styles.dateRow}>
          <NxIcon name="calendar" size={13} color={nx.tripMuted} />
          <Text style={styles.dateText}>
            {when.date}
            {when.time ? ` · Report by ${when.time} IST` : ''}
            {trip.pickupAt ? ` · Pickup ${formatTime12(trip.pickupAt)} IST` : ''}
            {trip.paymentMode ? ` · ${trip.paymentMode}` : ''}
          </Text>
        </View>
        {trip.reachedPickupAt ? (
          <View style={[styles.dateRow, { marginTop: 4 }]}>
            <NxIcon name="clock" size={13} color={nx.tripMuted} />
            <Text style={styles.dateText}>Reached pickup {formatTime12(trip.reachedPickupAt)}</Text>
          </View>
        ) : null}
        {!cancelled ? (
          <View style={styles.progress} accessibilityRole="progressbar" accessibilityLabel="Trip progress" accessibilityValue={{ min: 0, max: 4, now: Math.min(phase, 4) }} accessibilityHint={SWIPE_HELP}>
            {labels.map((label, i) => {
              const state = phase >= 4 || i < phase ? 'done' : i === phase ? 'active' : 'waiting';
              return (
                <View key={label} style={styles.progressItem}>
                  <View style={[styles.progressBar, state === 'done' && { backgroundColor: nx.green }, state === 'active' && { backgroundColor: nx.tripRed }]} />
                  <Text style={[styles.progressText, state === 'done' && { color: nx.green }, state === 'active' && { color: nx.tripRed, fontWeight: '700' }]}>{label}</Text>
                </View>
              );
            })}
          </View>
        ) : null}
      </NxSheet>

      {pendingCancel ? statusCard : null}
      {customerCard}
      {pendingCancel ? null : content}
      {!pendingCancel ? statusCard : null}
      {trip.localMode === 'rental' && !finished && !cancelled && sub !== 'Trip Started' && closing === 'trip' ? (
        <NxSheet>
          <Text style={styles.cardTitle}>Rental package</Text>
          <RentalClock trip={trip} />
        </NxSheet>
      ) : null}
      {closing === 'trip' ? fareCard : null}
      {error && closing === 'trip' && !(sub === 'Reached Pickup' || (sub === 'Not Started' && trip.verificationSubmitted)) ? <NxInfo tone="red" style={{ marginTop: 0, marginBottom: 16 }}>{error}</NxInfo> : null}
      {/* Waiting / hill / roof carrier: once the trip is under way, until the office has approved it. */}
      {!cancelled && (trip.status === 'Ongoing' || trip.status === 'Completed') ? <ExtraUsageCard trip={trip} onDone={(m) => notify('ok', m)} /> : null}
      {!finished && !cancelled ? (
        <Pressable style={styles.bottomHelp} onPress={() => openSupport({ tripCode: trip.bookingId, started: sub !== 'Not Started' })} accessibilityRole="button" accessibilityLabel="Help with this trip">
          <NxIcon name="help" size={14} color={nx.tripMuted} />
          <Text style={styles.bottomHelpText}>Need help with this trip? Call the NESAM office</Text>
        </Pressable>
      ) : null}

      <HelpCancellationDialog visible={helpOpen} onClose={() => setHelpOpen(false)} trip={trip} request={cancellation} policy={cancelPolicy} onDone={(m) => notify('ok', m)} />
      <TollDialog
        key={tollOpen ? 'open' : 'closed'}
        visible={tollOpen}
        trip={trip}
        onClose={() => setTollOpen(false)}
        onSaved={async (toll) => {
          const next = [...tolls, toll];
          await saveTripTolls(trip.id, next);
          setTolls(next);
          setTollOpen(false);
        }}
      />
    </NxScreen>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

function SeparateCharges() {
  return (
    <View style={styles.separate}>
      <NxIcon name="info" size={16} color={nx.tripMuted} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.separateTitle}>Toll, parking & state tax are extra</Text>
        <Text style={styles.separateText}>Collect separately against actual receipts. These are excluded from this amount.</Text>
      </View>
    </View>
  );
}

function SectionHead({ icon, eyebrow, title }: { icon: NxIconName; eyebrow: string; title: string }) {
  return (
    <View style={styles.sectionHead}>
      <View style={styles.pin}>
        <NxIcon name={icon} size={21} color={nx.red} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={nxText.eyebrow}>{eyebrow}</Text>
        <Text style={[nxText.heading, { fontSize: 19 }]}>{title}</Text>
      </View>
    </View>
  );
}

function FareRow({ label, detail, value, last }: { label: string; detail?: string; value: string; last?: boolean }) {
  return (
    <View style={[styles.fareRow, last && { borderBottomWidth: 0 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.fareLabel}>{label}</Text>
        {detail ? <Text style={styles.fareDetail}>{detail}</Text> : null}
      </View>
      <Text style={styles.fareValue}>{value}</Text>
    </View>
  );
}

/** The customer invoice the driver collects against: fare, what is already paid, what is left to collect. */
function FareCard({ trip, extras, toCollect }: { trip: TripDetails; extras: NonNullable<TripDetails['fareLines']>; toCollect: number }) {
  const [open, setOpen] = useState(false);
  return (
    <NxSheet style={styles.head}>
      <Text style={[styles.cardTitle, styles.custTitle, { marginBottom: 2 }]}>Fare & collection</Text>
      {trip.fleetTrip ? null : <FareRow label={`Your payout · ${payoutCaption(trip)}`} value={payoutLabel(trip)} />}
      <FareRow label="Customer fare" value={formatINR(trip.fareAmount)} />
      <FareRow label="Advance paid" value={formatINR(trip.totalPaid ?? 0)} />
      <View style={styles.balance}>
        <Text style={styles.balanceLabel}>Balance to collect</Text>
        <Text style={[styles.balanceValue, { color: toCollect > 0 ? nx.red : nx.green }]}>{formatINR(toCollect)}</Text>
      </View>
      {/* The open breakup lists the extras itself. */}
      {extras.length && !open ? <Text style={styles.fareNote}>Extra at actual cost: {extras.map((l) => `${l.label}${l.amount ? ` ${formatINR(l.amount)}` : ''}`).join(', ')}.</Text> : null}
      {/* Only what the driver collects extra. How the fare is built up (rate, allowance, GST) is for the customer alone. */}
      {extras.length ? (
        <>
          <Pressable style={styles.disclosure} onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityState={{ expanded: open }}>
            <Text style={styles.disclosureText}>{open ? 'Hide extra charges' : 'Extra charges'}</Text>
            <View style={{ transform: [{ rotate: open ? '-90deg' : '90deg' }] }}>
              <NxIcon name="chevron" size={12} color={nx.tripRed} />
            </View>
          </Pressable>
          {open ? extras.map((l, i) => <FareRow key={l.key} label={l.label} detail={l.detail} value={l.amount === null ? 'At actuals' : formatINR(l.amount)} last={i === extras.length - 1} />) : null}
        </>
      ) : null}
    </NxSheet>
  );
}

function TollDialog({ visible, trip, onClose, onSaved }: { visible: boolean; trip: TripDetails; onClose: () => void; onSaved: (t: TollReceipt) => Promise<void> }) {
  const [kind, setKind] = useState<'Toll' | 'Parking'>('Toll');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [photo, setPhoto] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    const value = Number(amount);
    if (!name.trim()) return setError(`Enter the ${kind === 'Toll' ? 'toll plaza' : 'parking'} name.`);
    if (!(value > 0) || value > 10000) return setError('Enter a valid amount (up to ₹10,000).');
    if (!photo) return setError('Upload a photo of the receipt.');
    setSaving(true);
    setError('');
    try {
      await onSaved({ id: `TOLL-${Date.now()}`, name: `${kind}: ${name.trim()}`, amount: Math.round(value * 100) / 100, receiptPhotoUrl: photo, uploadedAt: new Date().toISOString() });
    } catch (e) {
      setError(describeError(e, 'Could not save the receipt.'));
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  return (
    <NxDialog
      visible={visible}
      onClose={onClose}
      eyebrow={trip.bookingId}
      title="Add toll / parking receipt"
      locked={saving || uploading}
      footer={<NxButton title={saving ? 'Saving…' : 'Save receipt'} trailingIcon="check" loading={saving} disabled={uploading} onPress={() => void save()} />}
    >
      <View style={[styles.methods, { marginTop: 0 }]}>
        {(['Toll', 'Parking'] as const).map((k) => (
          <Pressable key={k} style={[styles.method, kind === k && styles.methodOn]} onPress={() => setKind(k)} accessibilityRole="radio" accessibilityState={{ selected: kind === k }}>
            <Text style={[styles.methodText, kind === k && { color: nx.white }]}>{k}</Text>
          </Pressable>
        ))}
      </View>
      <NxField label={kind === 'Toll' ? 'Toll plaza name' : 'Parking location'} value={name} onChangeText={setName} />
      <NxField label="Amount (₹)" value={amount} onChangeText={(t) => setAmount(t.replace(/[^\d.]/g, '').slice(0, 7))} keyboardType="decimal-pad" />
      <View style={{ marginTop: 16 }}>
        <PhotoField label="Receipt photo" value={photo} folder={`trips/${trip.id}/tolls`} name={kind.toLowerCase()} required onBusyChange={setUploading} onChange={setPhoto} />
      </View>
      <NxFormError message={error} />
    </NxDialog>
  );
}

const styles = StyleSheet.create({
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 },
  // The two toolbar pills share one height, border and type, so they sit on one line.
  help: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1, minHeight: 30, paddingVertical: 3, paddingLeft: 9, paddingRight: 11, borderRadius: 15, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: nx.white },
  helpText: { flexShrink: 1, fontSize: 11, fontWeight: '700', lineHeight: 15, color: nx.ink },
  // The trip header card: small and centred.
  head: { paddingVertical: 11 },
  headTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 4 },
  meta: { flexShrink: 1, fontSize: 10.5, letterSpacing: 0.3, color: nx.tripMuted },
  route: { fontSize: 16, fontWeight: '700', letterSpacing: -0.3, lineHeight: 22, color: nx.tripInk, textAlign: 'center' },
  dateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 4 },
  dateText: { fontSize: 10.5, color: nx.tripMuted, flexShrink: 1, textAlign: 'center' },
  progress: { flexDirection: 'row', gap: 6, marginTop: 9, paddingTop: 9, borderTopWidth: 1, borderTopColor: nx.line },
  progressItem: { flex: 1, alignItems: 'center', gap: 4 },
  progressBar: { alignSelf: 'stretch', height: 3, borderRadius: 2, backgroundColor: '#E0E5ED' },
  progressText: { fontSize: 10, color: nx.tripMuted },
  spread: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 4 },
  cardTitle: { fontSize: 13.5, lineHeight: 20, fontWeight: '700', color: nx.red },
  custTitle: { fontSize: 12, lineHeight: 17 },
  custRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 2 },
  custIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  custValue: { fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: nx.tripInk },
  custPhone: { fontSize: 11, lineHeight: 15, fontWeight: '500', color: nx.tripInk },
  call: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30, paddingHorizontal: 11, borderRadius: 8, backgroundColor: nx.redSoft },
  callText: { fontSize: 11, fontWeight: '700', color: nx.tripRed },
  unlock: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: nx.page, borderRadius: 9, paddingVertical: 10, paddingHorizontal: 11, marginTop: 12 },
  unlockTitle: { fontSize: 11.5, fontWeight: '500', color: nx.tripInk, marginBottom: 2 },
  pickupSummary: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 9, paddingHorizontal: 11, marginTop: 10, marginBottom: 4, borderRadius: 10, backgroundColor: nx.page },
  pickupAddr: { fontSize: 12.5, fontWeight: '600', color: nx.tripInk, marginTop: 1 },
  location: { flexDirection: 'row', alignItems: 'flex-start', gap: 11, marginTop: 14, marginBottom: 13 },
  pin: { width: 36, height: 36, borderRadius: 11, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  locationAddr: { fontSize: 14, fontWeight: '700', letterSpacing: -0.3, color: nx.tripInk, marginBottom: 4 },
  successIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: nx.greenSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  collection: { alignItems: 'center', backgroundColor: nx.redSoft, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16, marginTop: 14, marginBottom: 10 },
  collectionLabel: { fontSize: 12, fontWeight: '500', color: '#96414C' },
  collectionValue: { fontSize: 34, fontWeight: '700', letterSpacing: -1.2, color: nx.red, marginTop: 3, marginBottom: 2 },
  collectionNote: { fontSize: 11, color: '#96414C', textAlign: 'center' },
  separate: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: nx.line },
  separateTitle: { fontSize: 11.5, fontWeight: '600', color: nx.ink },
  separateText: { fontSize: 11.5, lineHeight: 19, color: nx.tripMuted, marginTop: 3 },
  settlement: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 13 },
  settlementText: { fontSize: 11, color: nx.tripMuted, textAlign: 'center' },
  paymentHint: { fontSize: 11.5, lineHeight: 19, color: nx.tripMuted, marginTop: 14 },
  runningLabel: { fontSize: 12.5, fontWeight: '600', color: nx.tripInk, marginTop: 16 },
  kmControl: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64, marginTop: 8, paddingHorizontal: 14, paddingVertical: 4, borderWidth: 1.5, borderColor: nx.fieldLine, borderRadius: 13, backgroundColor: nx.white },
  kmInput: { flex: 1, minWidth: 0, fontSize: 28, fontWeight: '700', letterSpacing: -0.8, color: nx.tripInk, paddingVertical: 8 },
  kmUnit: { fontSize: 16, color: nx.tripMuted },
  otpIcon: { width: 38, height: 38, borderRadius: 11, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  otpLabel: { fontSize: 12, color: nx.tripMuted, marginTop: 16 },
  otpInput: { minHeight: 60, marginTop: 8, borderWidth: 1, borderColor: nx.fieldLine, borderRadius: 12, textAlign: 'center', fontSize: 31, fontWeight: '700', letterSpacing: 12, color: nx.tripInk, paddingVertical: 12, backgroundColor: nx.white },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 13, marginBottom: 12 },
  toll: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: nx.line },
  tollImg: { width: 36, height: 36, borderRadius: 8 },
  tollName: { flex: 1, fontSize: 12.5, color: nx.tripInk },
  tollAmt: { fontSize: 12.5, fontWeight: '700', color: nx.tripInk },
  methods: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  method: { flexGrow: 1, flexBasis: 90, paddingHorizontal: 10, minHeight: 40, borderRadius: 9, borderWidth: 1, borderColor: nx.line, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center' },
  methodOn: { backgroundColor: nx.red, borderColor: nx.red },
  methodText: { fontSize: 12, fontWeight: '600', color: nx.muted },
  disclosure: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 34, marginTop: 4 },
  disclosureText: { fontSize: 11, fontWeight: '700', color: nx.tripRed },
  fareRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: nx.line },
  fareLabel: { fontSize: 11.5, lineHeight: 16, color: nx.tripInk },
  fareDetail: { fontSize: 10, lineHeight: 14, color: nx.tripMuted },
  fareValue: { fontSize: 11.5, fontWeight: '700', color: nx.tripInk },
  balance: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 4, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 9, backgroundColor: nx.page },
  balanceLabel: { fontSize: 12, fontWeight: '700', color: nx.tripInk },
  balanceValue: { fontSize: 15, fontWeight: '700' },
  fareNote: { fontSize: 10, lineHeight: 14, color: nx.tripMuted, marginTop: 6 },
  bottomHelp: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, marginTop: 4 },
  bottomHelpText: { fontSize: 11.5, color: nx.tripMuted },
});
