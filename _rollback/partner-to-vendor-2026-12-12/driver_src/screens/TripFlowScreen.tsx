// Trip page (reference "Trip Details"). The driver's steps are the app's server-authoritative ones:
//   photos → Reached Pickup → boarding OTP → Trip Started → Trip End (km, tolls, collections).
// Every step is a server call (advanceTrip / verifyBoarding / recordCollection) that checks the order and ignores a
// repeated tap; this screen only presents them. The slide-to-confirm controls trigger the same calls.
import { partnerRules } from '../utils/partnerRules';
import React, { useEffect, useRef, useState } from 'react';
import { Image, Linking, Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Text, TextInput } from '../components/nx/Text';
import { CancellationStatus, HelpCancellationDialog } from '../components/nx/Cancellation';
import { spanText } from '../utils/localDuty';
import { acknowledgeAssignment } from '../services/partnerRequests';
import { useNow } from '../hooks/useNow';
import type { RootStackParamList } from '../navigation/types';
import { goTab } from '../navigation/navItems';
import { DutyPayBar } from '../components/nx/DutyPay';
import { useDriverData } from '../context/DriverData';
import { NxScreen, useShell } from '../components/nx/Shell';
import { NxDialog } from '../components/nx/Dialog';
import { NxIcon } from '../components/nx/Icon';
import { NxBackLink, NxBadge, NxButton, NxEmpty, NxField, NxFormError, NxInfo, NxRouteStack, NxRow, NxSheet, NxStatusLine, isHovered, nxText, placeName } from '../components/nx/primitives';
import { NxSwipe, SWIPE_HELP } from '../components/nx/Swipe';
import { arrivalWindow, durationText, kmText, tripIsActive, tripStageLabel, tripWhen } from '../components/nx/tripFormat';
import { PhotoField } from '../components/forms';
import { DEFAULT_PAYMENT_METHODS, DriverActionError, saveTripTolls, subscribeToPaymentMethods, tollTotal } from '../services/driverService';
import { ActionError } from '../services/callables';
import { refreshDeviceIntegrity } from '../services/deviceSecurity';
import { getCurrentPosition, LocationError } from '../services/locationService';
import { advanceTrip, driverCustomerNoShow, newRequestId, previewTypedEnd, recordCollection, revealCustomerContact, verifyBoarding, type Fix, type TripStep, type TypedBill } from '../services/tripService';
import { AskButtons, CollectBox, DriverBillSlip, EndOdometerPhoto } from '../components/nx/TripClosing';
import { CompletedMark, TripClosedFlash } from '../components/nx/TripClosedFlash';
import { TripPhotoCheck } from '../components/nx/TripPhotoCheck';
import { TripPickup } from '../components/nx/TripPickup';
import { MyTripCard } from '../components/nx/MyTripCard';
import { LocalRideView } from '../components/nx/LocalRideView';
import { TripDone } from '../components/nx/TripDone';
import { CustomerNotHere } from '../components/nx/CustomerNotHere';
import { noShowWaitMinutes } from '../utils/noShow';
import { serviceKind } from '../utils/reporting';
import { clearTripMeter, fetchTripBill, meterUnavailable, pendingTripPoints, type TripBill } from '../services/tripMeter';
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
  const detailsOnly = !!route.params.detailsOnly;
  if (!trip) {
    return (
      <NxScreen maxWidth={TRIP_COLUMN} phoneHeading={false}>
        <NxBackLink label="My Trips" onPress={() => goTab('Trip')} />
        <NxEmpty icon="trip" title="This trip is no longer available" message="It may have been cancelled or reassigned." action={<NxButton title="Go to My Trips" onPress={() => goTab('Trip')} />} />
      </NxScreen>
    );
  }
  // Keyed so per-trip form state (OTP, kilometres, tolls) never leaks between trips.
  return <TripFlow key={trip.id} trip={trip} detailsOnly={detailsOnly} />;
}

/** The same steps run inside the Drive tab. `onClose` puts the map back, once the trip is over. */
export function DriveTrip({ trip, onClose }: { trip: TripDetails; onClose: () => void }) {
  return <TripFlow key={trip.id} trip={trip} onClose={onClose} />;
}

function TripFlow({ trip, detailsOnly = false, onClose }: { trip: TripDetails; detailsOnly?: boolean; onClose?: () => void }) {
  const navigation = useNavigation();
  const { notify, openSupport } = useShell();
  const { rules, cancellations, cancelPolicy, account } = useDriverData();
  const cancellation = cancellations.find((c) => c.bookingId === trip.id) ?? null;
  const pendingCancel = cancellation?.status === 'Pending';
  const [helpOpen, setHelpOpen] = useState(false);
  // The selfie or vehicle photo is on screen: its card stretches to what is left, so the page needs no scrolling.
  const [photoStep, setPhotoStep] = useState(false);
  // The vendor sees "Viewed" once the assigned driver opens the duty.
  const needsView = !trip.driverResponse?.viewedAt && !['Completed', 'Cancelled', 'Rejected'].includes(trip.status);
  useEffect(() => {
    if (needsView) acknowledgeAssignment(trip.id, 'viewed');
  }, [needsView, trip.id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [otp, setOtp] = useState('');
  const [closingState, setClosing] = useState<Closing>('trip');
  // The Trip closed moment after Confirm & Close.
  const [flash, setFlash] = useState<{ amount: number } | null>(null);
  // The Distance details rows on the Trip completed page.
  const [details, setDetails] = useState(false);
  const [totalKm, setTotalKm] = useState('');
  const [tolls, setTolls] = useState<TollReceipt[]>(trip.tolls);
  const [tollOpen, setTollOpen] = useState(false);
  // A One Way, Round Trip, Multicity or Airport trip closes with an odometer photo, the typed kilometres and a bill to confirm.
  const typed = !trip.localMode;
  const [endPhoto, setEndPhoto] = useState('');
  const [typedBill, setTypedBill] = useState<TypedBill | null>(null);
  const [ask, setAsk] = useState<'close' | 'km' | null>(null);
  const [kmConfirmed, setKmConfirmed] = useState(false);
  // A Local or Rental ride's bill, worked out by the server; shown before the driver confirms the end.
  const [bill, setBill] = useState<TripBill | null>(null);
  const [payAmount, setPayAmount] = useState('');
  // The collection methods the server accepts (admin-configurable; Cash / UPI / Bank Transfer by default).
  const [methods, setMethods] = useState<string[]>(DEFAULT_PAYMENT_METHODS);
  useEffect(() => subscribeToPaymentMethods(setMethods), []);
  const [chosenMethod, setPayMethod] = useState('Cash');
  const payMethod = methods.includes(chosenMethod) ? chosenMethod : methods[0] ?? 'Cash';
  const [payRef, setPayRef] = useState('');
  const [revealedPhone, setRevealedPhone] = useState('');
  const [calling, setCalling] = useState(false);
  const [calledCustomer, setCalledCustomer] = useState(false);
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
  // One Way, Round Trip, Multicity and Airport trips have no "On trip" page or slide: once the OTP starts the trip, the page is the closing form.
  const closing: Closing = closingState === 'trip' && typed && sub === 'Trip Started' && !finished && !cancelled ? 'form' : closingState;
  const when = tripWhen(trip);
  const arrival = arrivalWindow(trip, rules, now);
  const opensText = arrival.opensAt ? `${arrival.opensAt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' })}, ${formatTime12(arrival.opensAt)} IST` : '';
  const arrivalNote = !arrival.open && rules ? `Marking arrival opens ${opensText} — ${durationText(rules.startWindowMs)} before the pickup time.` : '';
  // The trip-start steps (photos, arrival, OTP) appear only inside the start window; earlier the page is the booking alone.
  const notYet = !finished && !cancelled && !tripIsActive(trip) && !arrival.open;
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
  const step = async (to: TripStep, extra: { location?: Fix | null; totalKm?: number; tolls?: TollReceipt[]; meter?: { endAtMs: number }; points?: object[]; flow?: 2; kmConfirmed?: boolean; collectedBy?: 'Cash' | 'UPI' } = {}) => {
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
      // Recorded for the office only: arriving never depends on it.
      await step('Reached Pickup', { location: await hereOrNull() });
    }, 'Could not update the trip.');

  const startTrip = () => act(async () => step('Trip Started', { location: await hereOrNull() }), 'Could not start the trip.');

  const closeNoShow = () =>
    act(async () => {
      await driverCustomerNoShow(trip.id, await hereOrNull(), calledCustomer);
      notify('ok', 'Trip closed: the customer did not come.');
    }, 'Could not close the trip.');

  // The right OTP starts the trip by itself; only a trip still missing its photos waits.
  const checkOtp = () =>
    act(async () => {
      await verifyBoarding(trip.id, otp);
      setOtp('');
      if (!trip.verificationSubmitted) return notify('ok', 'Boarding OTP verified. Complete the vehicle photos, then start the trip.');
      await step('Trip Started', { location: await hereOrNull() });
      return notify('ok', 'Trip started.');
    }, 'Could not verify the OTP and start the trip.');

  const endTrip = () =>
    act(async () => {
      // The balance shown is taken by the driver, so ending the trip records it as cash with the driver (no method to pick).
      const collect = typedBill && !typedBill.companyPays && typedBill.toCollect > 0;
      await step('Trip Ended', { location: await hereOrNull(), totalKm: km, tolls, ...(typed && typedBill ? { flow: 2 as const, kmConfirmed, ...(collect ? { collectedBy: 'Cash' as const } : {}) } : {}) });
      notify('ok', 'Trip closed.');
    }, 'Could not end the trip. Please try again.');

  /** Asks the server what the ride comes to. A server without the meter closes the trip the earlier way. */
  const showBill = (withTolls: TollReceipt[] = tolls) =>
    act(async () => {
      try {
        setBill(await fetchTripBill(trip.id, await hereOrNull(), withTolls));
      } catch (err) {
        if (!meterUnavailable(err)) throw err;
        setClosing('form');
      }
    }, 'Could not work out the bill. Check your connection and slide again.');

  const confirmBill = () =>
    act(async () => {
      if (!bill) return;
      const here = await hereOrNull();
      // An old bill is worked out again, and the driver confirms the new figure.
      if (Date.now() - bill.endAtMs > 8 * 60000) {
        setBill(await fetchTripBill(trip.id, here, tolls));
        return;
      }
      await step('Trip Ended', { location: here, tolls, meter: { endAtMs: bill.endAtMs }, points: await pendingTripPoints(trip.id) });
      await clearTripMeter(trip.id);
      setBill(null);
      notify('ok', 'Trip closed.');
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

  const endPhotoDone = !!endPhoto || !!trip.endOdometerPhoto || account.driver.photoCheckTest === true;

  const goReview = () => {
    if (typed && !endPhotoDone) return setError('Take the ending odometer photo first.');
    if (!(km > 0)) return setError('Enter the total kilometres driven for the whole trip.');
    if (km > 6000) return setError('That distance looks wrong — please check it.');
    setError('');
    if (!typed) {
      setClosing('review');
      return undefined;
    }
    setKmConfirmed(false);
    return void act(async () => {
      let next: TypedBill | null = null;
      try {
        next = await previewTypedEnd(trip.id, km, tolls);
      } catch (err) {
        // A server without the bill preview closes the trip the earlier way.
        if (!meterUnavailable(err) && !/trip meter/i.test(reason(err, ''))) throw err;
      }
      setTypedBill(next);
      if (next?.kmCheck === 'confirm') setAsk('km');
      else setClosing('review');
    }, 'Could not work out the fare. Check your connection and try again.');
  };

  const callCustomer = async () => {
    setCalling(true);
    setError('');
    try {
      const known = revealedPhone || (await revealCustomerContact(trip.id)).phone;
      setRevealedPhone(known);
      const digits = localMobile(known);
      if (digits) {
        await Linking.openURL(`tel:+91${digits}`);
        setCalledCustomer(true);
      }
    } catch (err) {
      setError(reason(err, 'The customer’s number is not available yet.'));
    } finally {
      setCalling(false);
    }
  };

  // ── Progress ──────────────────────────────────────────────────────────────
  const labels = typed ? ['Start', 'Pickup', 'Close'] : ['Start', 'Pickup', 'On trip', 'Close'];
  const lastPhase = labels.length - 1;
  const phase = finished ? labels.length : closing !== 'trip' ? lastPhase : sub === 'Trip Started' ? 2 : sub === 'Reached Pickup' || trip.verificationSubmitted ? 1 : 0;

  // ── Customer card ─────────────────────────────────────────────────────────
  const revealHours = partnerRules().phoneRevealHours;
  const unlockAt = trip.pickupAt ? trip.pickupAt.getTime() - revealHours * 3600000 : NaN;
  // The server enforces the window; an unknown pickup time or a number already held never blocks the call.
  const contactOpen = !!(revealedPhone || trip.customerPhone) || !Number.isFinite(unlockAt) || now >= unlockAt;
  const revealSpan = `${revealHours} ${revealHours === 1 ? 'hour' : 'hours'}`;
  const unlockText = Number.isFinite(unlockAt) ? `${new Date(unlockAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' })} · ${formatTime12(new Date(unlockAt))} IST` : `${revealSpan} before pickup`;

  // The place the driver is heading to: the pickup, then the drop. An hourly rental has no drop.
  const heading = sub === 'Trip Started' || closing !== 'trip' ? ('Drop' as const) : ('Pickup' as const);
  const headingTo = heading === 'Pickup' ? trip.pickup : trip.localMode === 'rental' ? null : trip.drop;
  // Not shown while the trip is being closed: the customer has been dropped.
  const customerCard =
    !finished && !cancelled && closingState === 'trip' ? (
      <NxSheet style={[styles.head, styles.folder]}>
        {/* Same look as the Drive page's Start Trip contact: name and number in the outlined box, then solid Call and Map tiles. */}
        <View style={styles.custRow}>
          <View style={styles.custBox}>
            <Text style={styles.custName} numberOfLines={1}>{trip.customerName || 'Customer'}</Text>
            <Text style={[styles.custNumber, !phone && { letterSpacing: 1.2 }]} numberOfLines={1}>{phone ? formatPhone(phone) : trip.customerPhoneMasked || '**********'}</Text>
          </View>
          <Pressable
            style={(s) => [styles.custTile, { backgroundColor: contactOpen && !calling ? (isHovered(s) ? '#0B6E35' : '#0E8540') : '#B4BAC4', shadowColor: '#0E8540' }, contactOpen && !calling && styles.custLift]}
            disabled={!contactOpen || calling}
            onPress={() => void callCustomer()}
            accessibilityRole="button"
            accessibilityLabel={contactOpen ? 'Call customer' : `Customer calling opens ${revealSpan} before pickup`}
          >
            <NxIcon name="phoneCall" size={21} color={nx.white} strokeWidth={2.2} />
          </Pressable>
          {headingTo && (headingTo.address || headingTo.lat != null) ? (
            <Pressable
              style={(s) => [styles.custTile, styles.custLift, { backgroundColor: isHovered(s) ? '#1257B8' : '#1A73E8', shadowColor: '#1A73E8' }]}
              onPress={() => void Linking.openURL(heading === 'Drop' ? mapsTour(trip) : mapsDirections(trip.pickup))}
              accessibilityRole="button"
              accessibilityLabel={`Open the ${heading.toLowerCase()} in Google Maps`}
            >
              <NxIcon name="navigate" size={21} color={nx.white} strokeWidth={2.2} />
            </Pressable>
          ) : null}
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
  const toCollect = trip.balanceDue ?? Math.max(0, trip.fareAmount - (trip.totalPaid ?? 0));
  // Local and Rental trips show no fare card: the amount to collect heads the ride screen.
  const fareCard = !finished && !cancelled && !trip.localMode ? <FareCard trip={trip} toCollect={toCollect} /> : null;

  // ── Stage panels ──────────────────────────────────────────────────────────
  const navigateButton = (label: 'Pickup' | 'Drop') => {
    const loc = label === 'Pickup' ? trip.pickup : trip.drop;
    return loc.address || loc.lat != null ? (
      <Pressable
        style={(s) => [styles.call, isHovered(s) && { backgroundColor: '#D6E4FB' }]}
        onPress={() => void Linking.openURL(label === 'Pickup' ? mapsDirections(loc) : mapsTour(trip))}
        accessibilityRole="button"
        accessibilityLabel={`Navigate to ${label.toLowerCase()} in Google Maps`}
        hitSlop={7}
      >
        <NxIcon name="pin" size={12} color="#1A73E8" />
        <Text style={styles.callText}>Navigate</Text>
      </Pressable>
    ) : null;
  };

  /** A pickup or drop place with its Navigate button, on one line. */
  const placeBox = (label: 'Pickup' | 'Drop', style?: StyleProp<ViewStyle>) => {
    const loc = label === 'Pickup' ? trip.pickup : trip.drop;
    return (
      <View style={[styles.pickupSummary, style]}>
        <NxIcon name="pin" size={17} color={nx.red} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={nxText.small}>{label}</Text>
          <Text style={styles.pickupAddr}>{loc.address || '—'}</Text>
        </View>
        {navigateButton(label)}
      </View>
    );
  };

  const photoChecks = (submitLabel?: string) => (
    <NxSheet style={[styles.head, photoStep && styles.stretch]}>
      <TripPhotoCheck tripId={trip.id} submitLabel={submitLabel} onPhotoStep={setPhotoStep} />
      {arrivalNote ? <Text style={nxText.note}>{arrivalNote}</Text> : null}
    </NxSheet>
  );

  const pickupStage = (arrived: boolean) => (
    <TripPickup
      customerName={trip.customerName}
      arrived={arrived}
      verified={arrived && trip.boardingVerified}
      otp={otp}
      onOtp={(t) => {
        setOtp(t);
        setError('');
      }}
      busy={busy}
      error={error}
      canArrive={arrival.open}
      arrivalNote={arrivalNote}
      canStart={trip.boardingVerified && trip.verificationSubmitted}
      stillNeeded={trip.boardingVerified && trip.verificationSubmitted ? '' : blockers.join(' and ')}
      verifyLabel="Verify"
      onArrive={() => {
        acknowledgeAssignment(trip.id, 'acknowledged');
        return reachedPickup();
      }}
      onVerify={() => void checkOtp()}
      onStart={() => void startTrip()}
    />
  );

  let content: React.ReactNode;
  if (cancelled) {
    content = (
      <NxSheet>
        <NxBadge label={trip.closedAsNoShow ? 'Customer no-show' : 'Cancelled by NESAM'} tone="neutral" />
        <Text style={[nxText.heading, { marginTop: 16 }]}>{trip.closedAsNoShow ? 'Customer did not come' : 'Duty cancelled'}</Text>
        <Text style={[nxText.copy, { marginTop: 7 }]}>{trip.closedAsNoShow ? 'This trip is closed. No penalty applies to you.' : 'This duty is no longer assigned to you. Call the NESAM office if you have a question about it.'}</Text>
        {onClose ? <NxButton title="Done" trailingIcon="check" onPress={onClose} style={{ marginTop: 20 }} /> : <NxButton title="Browse available duties" trailingIcon="arrow" onPress={() => goTab('Home')} style={{ marginTop: 20 }} />}
      </NxSheet>
    );
  } else if (finished) {
    const balance = trip.balanceDue;
    const paid = balance != null && balance <= 0;
    // A cash trip is recorded as paid when it ends. The driver still has to take that money, so the amount stays in front.
    const takeCash = paid ? trip.cashAtTripEnd ?? 0 : 0;
    const settled = paid && !takeCash;
    const note = takeCash ? `Recorded as ${trip.cashAtTripEndMethod === 'UPI' ? 'UPI' : 'cash'} received. If the customer did not pay, tell the NESAM office.` : balance == null ? 'Payment confirmation required' : paid ? 'No additional trip payment due' : typed ? 'Collect from the customer. The NESAM office will check and record it.' : 'Collect from the customer. The NESAM office will record it.';
    const rentalTime = trip.rentalUsage ? (
      <FareRow
        key="used"
        label="Rental time used"
        value={`${spanText(trip.rentalUsage.usedMinutes)} of ${trip.rentalUsage.packageHours} h${trip.rentalUsage.overtimeMinutes > 0 ? ` · ${spanText(trip.rentalUsage.overtimeMinutes)} extra` : ''}`}
        valueColor={trip.rentalUsage.overtimeMinutes > 0 ? nx.amber : undefined}
      />
    ) : null;
    const bookedKm = trip.distanceKm > 0 ? kmText(trip.distanceKm) : '—';
    const nextStep = trip.localShiftId ? (
      // On local duty the next order is one tap away.
      <NxButton compact title="Next order · Drive" icon="taxi" trailingIcon="arrow" onPress={() => { onClose?.(); goTab('Local', { tab: trip.localMode ?? undefined, at: Date.now() }); }} />
    ) : onClose ? (
      <NxButton compact title="Done" trailingIcon="check" onPress={onClose} />
    ) : (
      <NxButton compact title="Back to My Trips" trailingIcon="arrow" onPress={() => goTab('Trip', { tab: 'completed' })} />
    );
    content = trip.localMode ? (
      <TripDone
        bookingId={trip.bookingId}
        label={takeCash ? (trip.cashAtTripEndMethod === 'UPI' ? 'RECEIVED BY UPI' : 'COLLECT CASH') : balance == null ? 'PAYMENT' : paid ? 'PAID · NOTHING TO COLLECT' : 'COLLECT CASH'}
        amount={takeCash ? takeCash : balance == null ? null : paid ? 0 : balance}
        settled={settled}
        lines={[
          rentalTime,
          trip.localMode === 'rental' ? <FareRow key="package" label="Package" value={`${trip.rentalHours ?? '—'} h${trip.includedKm ? ` · ${trip.includedKm} km included` : ''}`} last /> : null,
          trip.totalKm ? <FareRow key="km" label="Distance billed" value={kmText(trip.totalKm)} last /> : trip.localMode !== 'rental' ? <FareRow key="km" label="Booked route" value={bookedKm} last /> : null,
          ...billLines(trip, takeCash || (balance ?? 0), Math.max(0, (trip.totalPaid ?? 0) - takeCash)),
        ].filter(Boolean)}
        note={note}
        action={nextStep}
      />
    ) : (
      <NxSheet style={styles.head}>
        {/* The route is already in the header card above: a tick, the amount to take, and the distance rows only when asked. */}
        <View style={styles.doneHero}>
          <CompletedMark settled={settled} />
          <Text style={[styles.doneHeroTitle, settled && { color: nx.green }]}>Trip completed</Text>
          <Text style={[styles.doneHeroAmount, settled && { color: nx.green }]} numberOfLines={1} adjustsFontSizeToFit>
            {takeCash ? formatINR(takeCash) : balance == null ? 'Pending' : paid ? formatINR(0) : formatINR(balance)}
          </Text>
          <Text style={styles.doneHeroSub}>{`${settled ? 'Trip payment' : takeCash && trip.cashAtTripEndMethod === 'UPI' ? 'Received by UPI' : 'Cash to collect'} · ${trip.bookingId}`}</Text>
        </View>
        {(trip.totalPaid ?? 0) > 0 && !takeCash ? <NxStatusLine>{formatINR(trip.totalPaid ?? 0)} paid so far</NxStatusLine> : null}
        <Pressable style={styles.detailsToggle} onPress={() => setDetails((on) => !on)} accessibilityRole="button" accessibilityState={{ expanded: details }}>
          <Text style={styles.detailsToggleText}>{details ? 'Hide distance details' : 'Distance details'}</Text>
          <View style={{ transform: [{ rotate: details ? '-90deg' : '90deg' }] }}>
            <NxIcon name="chevron" size={14} color={nx.red} />
          </View>
        </Pressable>
        {details ? (
          <View>
            {rentalTime}
            {trip.finalBill ? (
              <DriverBillSlip plain bill={trip.finalBill.bill} totalKm={trip.finalBill.totalKm} coveredKm={trip.finalBill.coveredKm} extraKm={trip.finalBill.extraKm} tolls={trip.tollCharges} paid={Math.max(0, (trip.totalPaid ?? 0) - takeCash)} />
            ) : <FareRow label="Booked route" value={bookedKm} last={!(totalTolls > 0 || trip.tollCharges > 0)} />}
            {!trip.finalBill && (totalTolls > 0 || trip.tollCharges > 0) ? <FareRow label="Toll & parking receipts" value={formatINR(Math.max(totalTolls, trip.tollCharges))} last /> : null}
          </View>
        ) : null}
        <View style={{ marginTop: 14 }}>{nextStep}</View>
      </NxSheet>
    );
  } else if (closing === 'form') {
    content = (
      <>
        {/* The trip is running: the way to the drop stays at the top until the driver is there and takes the closing photo. */}
        {typed && closingState === 'trip' ? (
          <NxSheet style={styles.head}>
            {tour ? (
              <>
                <NxRouteStack pickup={trip.pickup.address} drop={trip.drop.address} via={trip.via} compact />
                <NxButton compact title="Navigate through tour cities" icon="pin" onPress={() => void Linking.openURL(mapsTour(trip))} />
              </>
            ) : (
              placeBox('Drop', { marginBottom: 0 })
            )}
          </NxSheet>
        ) : null}
        {typed ? (
          <NxSheet style={styles.head}>
            <EndOdometerPhoto tripId={trip.id} taken={endPhoto || !!trip.endOdometerPhoto} onTaken={(uri) => { setEndPhoto(uri); setError(''); }} />
          </NxSheet>
        ) : null}
        <NxSheet style={styles.head}>
          <Text style={[styles.cardTitle, styles.custTitle, styles.otpText]}>Total running KM</Text>
          {trip.distanceKm > 0 ? <Text style={[nxText.small, styles.otpText]}>Booked about {Math.round(trip.distanceKm)} km</Text> : null}
          <View style={styles.kmControl}>
            {/* Balances the "km" on the right, so the number sits in the middle of the box. */}
            <View style={styles.kmSide} />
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
            <Text style={[styles.kmUnit, styles.kmSide]}>km</Text>
          </View>
          <Text style={[styles.closingHint, styles.otpText]}>
            {tour ? 'Whole tour: pickup → every city → final drop.' : 'Customer pickup to final drop only.'}
          </Text>
        </NxSheet>

        <NxSheet style={styles.head}>
          <Text style={[styles.cardTitle, styles.custTitle, styles.otpText]}>Toll & parking</Text>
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
          <Text style={[styles.closingHint, styles.otpText, { marginTop: 4 }]}>
            {trip.paymentMode === 'Cash' ? 'Collect toll, parking & state tax from the customer with the fare.' : 'Tolls are reimbursed to your wallet once NESAM approves the receipts.'}
          </Text>
          {/* A cash trip's tolls are paid by the customer directly; only other trips need receipts for reimbursement. */}
          {trip.paymentMode !== 'Cash' ? <NxButton compact variant="soft" title="Add toll receipt" icon="plus" onPress={() => setTollOpen(true)} style={{ marginTop: 10 }} /> : null}
        </NxSheet>

        {typed ? null : (
        <NxSheet style={styles.head}>
          <View style={styles.spread}>
            <Text style={[styles.cardTitle, styles.custTitle]}>Payment from customer</Text>
            <Text style={nxText.small}>
              Balance <Text style={{ fontWeight: '700', color: nx.tripInk }}>{formatINR(toCollect)}</Text>
            </Text>
          </View>
          <View style={styles.methods}>
            {methods.map((m) => (
              <Pressable key={m} style={[styles.method, payMethod === m && styles.methodOn]} onPress={() => setPayMethod(m)} accessibilityRole="radio" accessibilityState={{ selected: payMethod === m }}>
                <Text style={[styles.methodText, payMethod === m && { color: nx.white }]}>{m}</Text>
              </Pressable>
            ))}
          </View>
          <NxField compact label="Amount collected (₹)" value={payAmount} onChangeText={(t) => setPayAmount(t.replace(/[^\d.]/g, '').slice(0, 8))} keyboardType="decimal-pad" placeholder="0" />
          {payMethod !== 'Cash' ? <NxField compact label={payMethod === 'UPI' ? 'UPI transaction ID' : 'Transfer reference'} value={payRef} onChangeText={setPayRef} autoCapitalize="characters" /> : null}
          <NxButton compact title={busy ? 'Saving…' : 'Record payment'} variant="secondary" disabled={busy || toCollect <= 0} onPress={() => void collect()} style={{ marginTop: 10 }} />
        </NxSheet>
        )}

        <NxFormError message={error} />
        <NxButton title={typed ? (busy ? 'Working out…' : 'Show Fare') : 'Review & Close'} trailingIcon="arrow" loading={typed && busy} onPress={goReview} style={{ marginTop: error ? 10 : 0 }} />
        {typed ? null : (
          <NxButton
            compact
            title="Back to trip"
            variant="ghost"
            onPress={() => {
              setClosing('trip');
              setError('');
            }}
            style={{ marginTop: 4, marginBottom: 8 }}
          />
        )}
      </>
    );
  } else if (closing === 'review') {
    content = (
      <NxSheet>
        <NxBadge label="Distance confirmed" tone="green" icon="check" style={{ alignSelf: 'center' }} />
        <Text style={[nxText.heading, { marginTop: 15, textAlign: 'center' }]}>Close this trip?</Text>
        <Text style={[nxText.copy, { marginTop: 6, textAlign: 'center' }]}>Check the distance before closing your duty.</Text>
        {typedBill?.bill ? (
          <DriverBillSlip bill={typedBill.bill} totalKm={km} coveredKm={typedBill.coveredKm ?? 0} extraKm={typedBill.extraKm ?? 0} tolls={typedBill.tolls} paid={typedBill.paid ?? 0} />
        ) : (
          <View style={{ marginTop: 14 }}>
            <NxRow label="Total running KM" value={`${km} km`} />
            {trip.distanceKm > 0 ? <NxRow label="Booking coverage" value={`about ${Math.round(trip.distanceKm)} km`} /> : null}
            {typedBill ? <NxRow label="Final fare" value={formatINR(typedBill.fare)} /> : null}
            {tolls.length ? <NxRow label="Toll & parking receipts" value={`${tolls.length} · ${formatINR(totalTolls)}`} /> : null}
          </View>
        )}
        {typedBill ? (
          <>
            <CollectBox amount={typedBill.toCollect} companyPays={typedBill.companyPays} />
            {typedBill.kmCheck === 'confirm' ? <NxInfo tone="amber" icon="alert" style={{ marginTop: 12 }}>The office will check this trip before the payment is recorded.</NxInfo> : null}
            {typedBill.heldTolls?.length ? (
              <NxInfo tone="amber" icon="alert" style={{ marginTop: 12 }}>
                {`Not added to the bill: ${typedBill.heldTolls.map((h) => `${h.name} ${formatINR(h.amount)} (${h.reasonText})`).join(', ')}. Add the receipt photo, or the office will check it.`}
              </NxInfo>
            ) : null}
          </>
        ) : (
          <View style={{ marginTop: 14 }}>
            {toCollect > 0 ? (
              <NxStatusLine tone="amber" icon="clock">{`${formatINR(toCollect)} still to be collected from the customer`}</NxStatusLine>
            ) : (
              <NxStatusLine>{(trip.totalPaid ?? 0) > 0 ? 'Booking paid in full' : 'No balance due'}</NxStatusLine>
            )}
          </View>
        )}
        <NxFormError message={error} />
        <NxButton title={busy ? 'Closing…' : 'Confirm & Close'} trailingIcon="check" loading={busy} onPress={() => void endTrip().then((ok) => { if (ok) setFlash({ amount: typedBill && !typedBill.companyPays ? typedBill.toCollect : 0 }); })} style={{ marginTop: 18 }} />
        <NxButton title="Edit kilometres" variant="ghost" disabled={busy} onPress={() => setClosing('form')} style={{ marginTop: 6 }} />
      </NxSheet>
    );
  } else if (sub === 'Trip Started') {
    content = (
      <NxSheet style={styles.head}>
        <View style={[styles.spread, styles.spreadCentre]}>
          <Text style={[styles.cardTitle, styles.custTitle]}>{trip.localMode === 'rental' ? 'Rental in progress' : 'Trip in progress'}</Text>
          {trip.distanceKm > 0 ? <Text style={nxText.small}>Estimate {kmText(trip.distanceKm)}</Text> : null}
        </View>
        {trip.localMode === 'rental' ? (
          // An hourly rental has no destination: the car stays with the customer for the booked hours.
          <Text style={nxText.small}>Drive where the customer asks. End the trip at their final stop.</Text>
        ) : tour ? (
          <>
            <NxRouteStack pickup={trip.pickup.address} drop={trip.drop.address} via={trip.via} compact />
            <NxButton compact title="Navigate through tour cities" icon="pin" onPress={() => void Linking.openURL(mapsTour(trip))} />
          </>
        ) : (
          placeBox('Drop', { marginTop: 4, marginBottom: 0 })
        )}
        <NxSwipe
          key="end-trip"
          label="Slide to End Trip"
          pill
          hint
          onCommit={async () => {
            setError('');
            if (typed) {
              setAsk('close');
              return false;
            }
            setClosing('form');
            return true;
          }}
        />
      </NxSheet>
    );
  } else if (sub === 'Reached Pickup') {
    content = (
      <>
        {pickupStage(true)}
        {!trip.verificationSubmitted ? photoChecks('Submit Photos') : null}
        {trip.pickupButtons && !trip.boardingVerified && !trip.customerCannotFindMe ? (
          <CustomerNotHere
            reachedAt={trip.reachedPickupAt}
            pickupAt={trip.pickupAt}
            waitMinutes={noShowWaitMinutes(trip.noShowTerms, rules?.noShowOff?.includes(serviceKind([trip.tripType, trip.serviceType])) ? null : rules?.noShowWaitMinutes ?? null)}
            called={calledCustomer}
            canCall={contactOpen}
            calling={calling}
            onCall={() => void callCustomer()}
            busy={busy}
            onConfirm={closeNoShow}
          />
        ) : null}
      </>
    );
  } else if (!trip.verificationSubmitted) {
    content = photoChecks();
  } else {
    content = pickupStage(false);
  }

  const statusCard = cancellation && cancellation.status !== 'Approved' ? <CancellationStatus request={cancellation} /> : null;
  const helpLabel = pendingCancel ? 'Request help' : sub === 'Not Started' ? (trip.fleetTrip ? 'Help / Call office' : 'Help / Request Cancellation') : 'Trip help / Call office';
  // On Drive there is no page to go back to: the ride screen's back button opens My Trips, and the trip waits here.
  const goBack = () => (onClose ? goTab('Trip') : navigation.canGoBack() ? navigation.goBack() : goTab(detailsOnly ? 'Trip' : trip.localShiftId ? 'Local' : 'Trip'));

  // A booking not being run: the same one card My Trips shows.
  if ((detailsOnly || notYet) && !finished && !cancelled) {
    return (
      <NxScreen maxWidth={TRIP_COLUMN} phoneHeading={false}>
        <View style={styles.toolbar}>
          <NxBackLink label="My Trips" onPress={goBack} small />
        </View>
        <MyTripCard trip={trip} startNote={notYet && rules ? `Trip start opens on the Drive tab on ${opensText}, ${durationText(rules.startWindowMs)} before pickup.` : undefined} />
      </NxScreen>
    );
  }

  // A finished Local or Rental ride is a page of its own: no step tabs or trip header above it.
  if (trip.localMode && finished && !cancelled) {
    return (
      <NxScreen maxWidth={TRIP_COLUMN} phoneHeading={false} fit>
        {onClose ? null : (
          <View style={styles.toolbar}>
            <NxBackLink label="My Trips" onPress={goBack} small />
          </View>
        )}
        {content}
        {statusCard}
      </NxScreen>
    );
  }

  // A Local or Rental ride has its own map screen while it is live; the steps and server calls are the ones above.
  // Closing the trip, a completed or cancelled one and the details view stay on this page.
  if (trip.localMode && !detailsOnly && !notYet && !finished && !cancelled && closing === 'trip') {
    // One slide: the customer's OTP is checked first (when it still needs to be), then the trip starts.
    const checkOtpAndStart = () =>
      act(async () => {
        if (!trip.boardingVerified) {
          await verifyBoarding(trip.id, otp);
          setOtp('');
        }
        await step('Trip Started', { location: await hereOrNull() });
      }, 'Could not start the trip.');
    return (
      <>
        <LocalRideView
          trip={trip}
          contact={{ name: trip.customerName, number: phone ? formatPhone(phone) : trip.customerPhoneMasked || '**********', open: contactOpen, calling, opensText: unlockText, onCall: () => void callCustomer() }}
          busy={busy}
          error={error}
          otp={otp}
          onOtp={(t) => {
            setOtp(t);
            setError('');
          }}
          arrivalOpen={arrival.open}
          arrivalNote={sub === 'Not Started' ? arrivalNote : ''}
          reportBy={when.time}
          toCollect={toCollect}
          statusCard={statusCard}
          pendingCancel={pendingCancel}
          backLabel={trip.localShiftId && !onClose ? 'Drive' : 'My Trips'}
          onBack={goBack}
          helpLabel={helpLabel}
          onHelp={() => (sub === 'Not Started' ? setHelpOpen(true) : openSupport({ tripCode: trip.bookingId, started: true }))}
          onSos={() => openSupport({ tripCode: trip.bookingId, started: sub !== 'Not Started' })}
          onReached={() => {
            acknowledgeAssignment(trip.id, 'acknowledged');
            return reachedPickup();
          }}
          onStart={checkOtpAndStart}
          onNoShow={trip.localMode === 'rental' ? undefined : closeNoShow}
          onEnd={() => showBill()}
          bill={bill}
          onConfirmEnd={() => void confirmBill()}
          onCloseBill={() => {
            setBill(null);
            setError('');
          }}
          // A cash trip's tolls are paid by the customer directly; only other trips need receipts.
          onAddToll={trip.paymentMode !== 'Cash' ? () => setTollOpen(true) : undefined}
        />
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
            void showBill(next);
          }}
        />
      </>
    );
  }

  return (
    <NxScreen maxWidth={TRIP_COLUMN} phoneHeading={false} fit>
      {onClose ? null : (
        <View style={styles.toolbar}>
          <NxBackLink label={detailsOnly ? 'My Trips' : trip.localShiftId ? 'Drive' : 'My Trips'} onPress={goBack} small />
        </View>
      )}
      {pendingCancel ? statusCard : null}
      {trip.payToConfirm?.status === 'pending' ? <DutyPayBar /> : null}
      {trip.customerCannotFindMe && !finished && !cancelled && sub !== 'Trip Started' ? <NxInfo tone="red" style={{ marginTop: 0, marginBottom: 12 }}>The customer says you are not at the pickup. Go there and call them now.</NxInfo> : null}
      {/* Top of the page: the steps as folder tabs, then who the customer is, then the trip. */}
      {!cancelled && !detailsOnly && !notYet ? (
        <View style={styles.tabs} accessibilityRole="progressbar" accessibilityLabel="Trip progress" accessibilityValue={{ min: 0, max: labels.length, now: Math.min(phase, labels.length) }} accessibilityHint={SWIPE_HELP}>
          {labels.map((label, i) => {
            const state = phase >= labels.length || i < phase ? 'done' : i === phase ? 'active' : 'waiting';
            return (
              <View key={label} style={[styles.tab, state === 'done' && { backgroundColor: nx.greenLine }, state === 'active' && { backgroundColor: nx.tripRed }]}>
                <Text style={[styles.tabText, state === 'done' && { color: nx.statusGreen }, state === 'active' && { color: nx.white }]}>{label}</Text>
              </View>
            );
          })}
        </View>
      ) : null}
      {customerCard}

      <NxSheet style={[styles.head, styles.folder]}>
        <View style={styles.headTop}>
          {/* Booking ID on the left, trip type in the middle, stage on the right: equal sides keep the middle in the centre. */}
          <View style={styles.headSide}>
            <Text style={styles.meta} numberOfLines={2}>{trip.bookingId}</Text>
          </View>
          {trip.serviceType ? <Text style={styles.meta} numberOfLines={1}>{trip.serviceType.toUpperCase()}</Text> : null}
          <View style={[styles.headSide, styles.headEnd]}>
            <NxBadge label={tripStageLabel(trip)} tone={cancelled ? 'neutral' : 'green'} style={{ alignSelf: 'flex-end' }} />
          </View>
        </View>
        {trip.timePackage ? <Text style={[styles.meta, { marginBottom: 4, textAlign: 'center' }]}>{timePackageLine(trip.timePackage)}</Text> : null}
        <Text style={styles.route}>
          {tour ? tourCities : `${placeName(trip.pickup.address)} → ${placeName(trip.drop.address)}`}
        </Text>
        <Text style={styles.dateText}>
          {when.date}
          {trip.paymentMode ? ` · ${trip.paymentMode}` : ''}
        </Text>
        {when.time || trip.pickupAt ? (
          <View style={styles.slip}>
            {when.time ? (
              <View style={styles.slipCell}>
                <Text style={styles.slipLabel}>Reporting time</Text>
                <Text style={[styles.slipTime, { color: nx.tripRed }]}>{when.time}</Text>
              </View>
            ) : null}
            {when.time && trip.pickupAt ? <View style={styles.slipRule} /> : null}
            {trip.pickupAt ? (
              <View style={styles.slipCell}>
                <Text style={styles.slipLabel}>Pickup time</Text>
                <Text style={styles.slipTime}>{formatTime12(trip.pickupAt)}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
        {trip.reachedPickupAt ? (
          <View style={[styles.dateRow, { marginTop: 4 }]}>
            <NxIcon name="clock" size={13} color={nx.tripMuted} />
            <Text style={styles.dateText}>Reached pickup {formatTime12(trip.reachedPickupAt)}</Text>
          </View>
        ) : null}
      </NxSheet>

      {pendingCancel ? null : content}
      {!pendingCancel ? statusCard : null}
      {closing === 'trip' ? fareCard : null}
      {error && closing === 'trip' && !(sub === 'Reached Pickup' || (sub === 'Not Started' && trip.verificationSubmitted)) ? <NxInfo tone="red" style={{ marginTop: 0, marginBottom: 16 }}>{error}</NxInfo> : null}

      {flash ? <TripClosedFlash amount={flash.amount} onDone={() => setFlash(null)} /> : null}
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
      <NxDialog visible={ask === 'close'} onClose={() => setAsk(null)} title="Close this trip?" compact centred maxWidth={380}>
        <Text style={[nxText.copy, { marginBottom: 14, textAlign: 'center' }]}>Has the customer reached the final drop? Next: the ending odometer photo and the kilometres.</Text>
        <AskButtons back="Not yet" go="Yes, close trip" onBack={() => setAsk(null)} onGo={() => { setAsk(null); setClosing('form'); }} />
      </NxDialog>
      <NxDialog visible={ask === 'km'} onClose={() => setAsk(null)} title="Check the kilometres" compact maxWidth={380}>
        <Text style={[nxText.copy, { marginBottom: 14 }]}>{`Booked about ${typedBill?.bookedKm ?? 0} km, you entered ${km} km. Is ${km} km correct?`}</Text>
        <AskButtons back="Edit KM" go="Yes, correct" onBack={() => setAsk(null)} onGo={() => { setAsk(null); setKmConfirmed(true); setClosing('review'); }} />
      </NxDialog>
    </NxScreen>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

function FareRow({ label, detail, value, valueColor, last }: { label: string; detail?: string; value: string; valueColor?: string; last?: boolean }) {
  return (
    <View style={[styles.fareRow, last && { borderBottomWidth: 0 }]}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.fareLabel}>{label}</Text>
        {detail ? <Text style={styles.fareDetail}>{detail}</Text> : null}
      </View>
      <Text style={[styles.fareValue, valueColor ? { color: valueColor } : null]}>{value}</Text>
    </View>
  );
}

/** A receipt's dotted tear line. */
function Perforation() {
  return <View style={styles.perforation} />;
}

/**
 * The money lines of a Local bill: the fare, its GST and the total, never the rate or allowance build-up. `due` is what the
 * driver takes now; any amount in it beyond the fare and tolls (approved extras, taxes at actuals) is one "Other charges"
 * line, so it adds up. GST is split only while the server's breakdown still matches the fare.
 */
function billLines(trip: TripDetails, due: number, paidBefore: number): React.ReactNode[] {
  const paise = (n: number) => Math.round(n * 100) / 100;
  const other = due > 0 ? paise(due + paidBefore - trip.fareAmount - trip.tollCharges) : 0;
  const tax = trip.fareTax && Math.abs(trip.fareTax.total - trip.fareAmount) < 0.01 && trip.fareTax.gst > 0 && trip.fareTax.gst < trip.fareAmount ? trip.fareTax : null;
  return [
    <FareRow key="fare" label="Trip fare" value={formatINR(tax ? paise(trip.fareAmount - tax.gst) : trip.fareAmount)} last />,
    tax ? <FareRow key="gst" label={tax.rate ? `GST (${paise(tax.rate * 100)}%)` : 'GST'} value={formatINR(tax.gst)} last /> : null,
    trip.tollCharges > 0 ? <FareRow key="toll" label="Toll & parking" value={formatINR(trip.tollCharges)} last /> : null,
    other > 0 ? <FareRow key="other" label="Other charges" value={formatINR(other)} last /> : null,
    <View key="total">
      <Perforation />
      <View style={styles.billTotal}>
        <Text style={styles.billTotalText}>Total</Text>
        <Text style={styles.billTotalText}>{formatINR(paise(trip.fareAmount + trip.tollCharges + Math.max(0, other)))}</Text>
      </View>
    </View>,
    paidBefore > 0 ? <FareRow key="paid" label="Already paid" value={`− ${formatINR(paidBefore)}`} valueColor={nx.green} last /> : null,
  ];
}

function FareStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    </View>
  );
}

/** The customer invoice the driver collects against: fare, what is already paid, what is left to collect. */
function FareCard({ trip, toCollect }: { trip: TripDetails; toCollect: number }) {
  return (
    <NxSheet style={styles.head}>
      <Text style={[styles.cardTitle, styles.custTitle, { marginBottom: 2, textAlign: 'center' }]}>Fare & collection</Text>
      {/* Side by side, so the trip page fits one screen. */}
      <View style={styles.stats}>
        <FareStat label="Customer fare" value={formatINR(trip.fareAmount)} />
        <FareStat label="Advance paid" value={formatINR(trip.totalPaid ?? 0)} />
      </View>
      <View style={styles.balance}>
        <Text style={styles.balanceLabel}>Balance to collect</Text>
        <Text style={[styles.balanceValue, { color: toCollect > 0 ? nx.red : nx.green }]}>{formatINR(toCollect)}</Text>
      </View>
      {/* Only what the driver collects extra, in view (no drop-down). How the fare is built up (rate, allowance, GST) is for the customer alone. */}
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
  // The trip header card: small and centred.
  head: { paddingVertical: 6, paddingHorizontal: 12, marginBottom: 6 },
  stretch: { flexGrow: 1 },
  headTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 2 },
  headSide: { flex: 1, minWidth: 0, alignItems: 'flex-start' },
  headEnd: { alignItems: 'flex-end' },
  meta: { flexShrink: 1, fontSize: 11.5, lineHeight: 15, fontWeight: '700', color: nx.ink },
  route: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3, lineHeight: 23, color: nx.tripInk, textAlign: 'center' },
  dateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 2 },
  dateText: { fontSize: 11.5, lineHeight: 15, fontWeight: '700', color: nx.ink, flexShrink: 1, textAlign: 'center' },
  folder: { borderTopWidth: 4, borderTopColor: nx.tripRed, borderRadius: 12, paddingVertical: 8, marginBottom: 8 },
  tabs: { flexDirection: 'row', gap: 3, paddingHorizontal: 8 },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 6, borderTopLeftRadius: 12, borderTopRightRadius: 12, backgroundColor: '#E6E9EF' },
  tabText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: nx.tripMuted },
  slip: { flexDirection: 'row', alignItems: 'stretch', marginTop: 7, marginBottom: 2, paddingVertical: 5, borderRadius: 12, borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#F2B6B9', backgroundColor: '#FFF9F9' },
  slipCell: { flex: 1, alignItems: 'center' },
  slipRule: { width: 1, backgroundColor: '#F2B6B9' },
  slipLabel: { fontSize: 9, lineHeight: 12, letterSpacing: 0.8, textTransform: 'uppercase', color: nx.tripMuted },
  slipTime: { fontSize: 13.5, lineHeight: 18, fontWeight: '700', color: nx.tripInk },
  spread: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 4 },
  spreadCentre: { justifyContent: 'center', flexWrap: 'wrap' },
  cardTitle: { fontSize: 13.5, lineHeight: 20, fontWeight: '700', color: nx.red },
  custTitle: { fontSize: 12, lineHeight: 17 },
  custRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  custBox: { flex: 1, minWidth: 0, height: 58, borderRadius: 16, borderWidth: 1.5, borderColor: '#CFE7DA', backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  custTile: { width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  custName: { fontSize: 13.5, lineHeight: 18, fontWeight: '700', color: nx.tripInk, textAlign: 'center' },
  custNumber: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: '#2A3140', textAlign: 'center' },
  custLift: { shadowOpacity: 0.4, shadowRadius: 6, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  custNameRow: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingLeft: 16, paddingRight: 4 },
  call: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30, paddingHorizontal: 11, borderRadius: 8, backgroundColor: '#E8F0FE' },
  callText: { fontSize: 11, fontWeight: '700', color: '#1A73E8' },
  unlock: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: nx.page, borderRadius: 9, paddingVertical: 7, paddingHorizontal: 11, marginTop: 8 },
  unlockTitle: { fontSize: 11.5, fontWeight: '500', color: nx.tripInk, marginBottom: 2 },
  pickupSummary: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 9, paddingHorizontal: 11, marginTop: 10, marginBottom: 4, borderRadius: 10, backgroundColor: nx.page },
  pickupAddr: { fontSize: 12.5, fontWeight: '600', color: nx.tripInk, marginTop: 1 },
  legs: { marginTop: 6, borderWidth: 1, borderColor: nx.line, borderRadius: 12, overflow: 'hidden' },
  leg: { paddingTop: 7, paddingBottom: 9, paddingHorizontal: 11 },
  legDivided: { borderTopWidth: 1, borderTopColor: nx.line },
  legTop: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 30 },
  legLabel: { flex: 1, fontSize: 11, fontWeight: '700', color: nx.tripMuted },
  legAddr: { fontSize: 12.5, lineHeight: 18, fontWeight: '600', color: nx.tripInk, marginTop: 2 },
  doneHero: { alignItems: 'center', paddingTop: 6, paddingBottom: 4 },
  doneHeroTitle: { marginTop: 10, fontSize: 17, lineHeight: 24, fontWeight: '800', color: nx.green, textAlign: 'center' },
  doneHeroAmount: { marginTop: 2, fontSize: 38, lineHeight: 48, fontWeight: '800', letterSpacing: -0.8, color: nx.red, textAlign: 'center', alignSelf: 'stretch' },
  doneHeroSub: { fontSize: 12, lineHeight: 17, color: nx.muted, textAlign: 'center' },
  detailsToggle: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12, paddingHorizontal: 18, minHeight: 38, borderRadius: 19, backgroundColor: nx.redSoft },
  detailsToggleText: { fontSize: 13, fontWeight: '800', color: nx.red },
  doneRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  doneTitle: { fontSize: 13.5, fontWeight: '700', color: nx.tripInk },
  successIcon: { width: 22, height: 22, borderRadius: 11, backgroundColor: nx.greenSoft, alignItems: 'center', justifyContent: 'center' },
  collection: { alignItems: 'center', backgroundColor: nx.redSoft, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, marginTop: 8, marginBottom: 6 },
  collectionLabel: { fontSize: 11, fontWeight: '500', color: '#96414C' },
  collectionValue: { fontSize: 24, fontWeight: '700', letterSpacing: -0.7, color: nx.red },
  collectionNote: { fontSize: 10.5, lineHeight: 15, color: '#96414C', textAlign: 'center' },
  perforation: { height: 1, marginVertical: 3, borderWidth: 1, borderStyle: 'dashed', borderColor: '#D5D9E0', borderRadius: 1 },
  billTotal: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 4 },
  billTotalText: { fontSize: 15, lineHeight: 21, fontWeight: '800', color: nx.tripInk },
  closingHint: { fontSize: 10.5, lineHeight: 15, color: nx.tripMuted, marginTop: 8 },
  kmControl: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, marginTop: 4, paddingHorizontal: 12, borderWidth: 1, borderColor: nx.fieldLine, borderRadius: 10, backgroundColor: nx.white },
  kmInput: { flex: 1, minWidth: 0, fontSize: 20, fontWeight: '700', letterSpacing: -0.4, color: nx.tripInk, paddingVertical: 6, textAlign: 'center' },
  kmUnit: { fontSize: 13, color: nx.tripMuted, textAlign: 'right' },
  kmSide: { width: 24 },
  otpText: { textAlign: 'center' },
  toll: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: nx.line },
  tollImg: { width: 36, height: 36, borderRadius: 8 },
  tollName: { flex: 1, fontSize: 12.5, color: nx.tripInk },
  tollAmt: { fontSize: 12.5, fontWeight: '700', color: nx.tripInk },
  methods: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  method: { flexGrow: 1, flexBasis: 80, paddingHorizontal: 8, minHeight: 32, borderRadius: 8, borderWidth: 1, borderColor: nx.line, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center' },
  methodOn: { backgroundColor: nx.red, borderColor: nx.red },
  methodText: { fontSize: 12, fontWeight: '600', color: nx.muted },
  fareRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: nx.line },
  fareLabel: { fontSize: 11.5, lineHeight: 16, color: nx.tripInk },
  fareDetail: { fontSize: 10, lineHeight: 14, color: nx.tripMuted },
  fareValue: { fontSize: 11.5, fontWeight: '700', color: nx.tripInk },
  stats: { flexDirection: 'row', gap: 6, marginTop: 2 },
  stat: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4, paddingHorizontal: 4, borderRadius: 9, borderWidth: 1, borderColor: nx.line },
  statLabel: { fontSize: 10, lineHeight: 13, color: nx.tripMuted, textAlign: 'center' },
  statValue: { fontSize: 12, lineHeight: 17, fontWeight: '700', color: nx.tripInk },
  balance: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center',gap: 10, marginTop: 4, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: nx.line, backgroundColor: nx.white },
  balanceLabel: { fontSize: 12, fontWeight: '700', color: nx.tripInk },
  balanceValue: { fontSize: 15, fontWeight: '700' },
});
