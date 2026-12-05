// The live screen of a Local or Rental ride: the map, a small route card over it, and a white sheet with one thing to do at
// each step. Go to the pickup → customer's OTP → trip → end. A red cab on the road at the top of the sheet shows the step.
// This file only draws: every step is still the trip page's own server call (screens/TripFlowScreen.tsx), and the closing,
// completed and cancelled screens stay there. Outstation duties never come here.
import React, { useEffect, useState } from 'react';
import { Animated, Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import Svg, { Circle, Path } from 'react-native-svg';
import { KeyboardAvoid } from '../KeyboardAvoid';
import { Text, TextInput } from './Text';
import { NxIcon, type NxIconName } from './Icon';
import { NxMapScreen } from './Shell';
import { LiveMap, type MapData, type MapLine, type MapMarker } from './LiveMap';
import { NxSwipe } from './Swipe';
import { NxButton, NxFormError, placeName } from './primitives';
import { TripPhotoCheck } from './TripPhotoCheck';
import { watchPosition, type DevicePosition } from '../../services/locationService';
import type { TripDetails } from '../../types/driver';
import { formatINR } from '../../utils/format';
import { formatTime12 } from '../../utils/time';
import { haversineKm, mapsDirections, ROAD_FACTOR } from '../../utils/geo';
import { startBlockers } from '../../utils/tripFlow';
import { spanText } from '../../utils/localDuty';
import type { TripBill } from '../../services/tripMeter';
import { nx } from '../../theme/nx';

const NATIVE = Platform.OS !== 'web';
const STEPS = ['Pickup', 'OTP', 'Trip', 'Done'];
/** Where the map looks before it has a position or a pickup point (Erode). */
const REGION = { lat: 11.341, lng: 77.7172, zoom: 13 };

export interface LocalRideContact {
  name: string;
  /** The number as it may be shown now (masked until it opens). */
  number: string;
  open: boolean;
  calling: boolean;
  /** When the number opens, while it is still private. */
  opensText: string;
  onCall: () => void;
}

interface Props {
  trip: TripDetails;
  contact: LocalRideContact;
  busy: boolean;
  error: string;
  otp: string;
  onOtp: (otp: string) => void;
  /** The server accepts "Reached pickup" now; `arrivalNote` says from when, while it does not. */
  arrivalOpen: boolean;
  arrivalNote: string;
  /** When the driver should be at the pickup ("07:45 AM"); '' when the booking does not say. */
  reportBy: string;
  toCollect: number;
  /** A cancellation request: while it is pending it takes the step's place. */
  statusCard: React.ReactNode;
  pendingCancel: boolean;
  /** Fare and extra usage: closed until asked for, so the map stays in view. */
  more: React.ReactNode;
  backLabel: string;
  onBack: () => void;
  helpLabel: string;
  onHelp: () => void;
  onSos: () => void;
  onReached: () => Promise<boolean>;
  /** Checks the OTP (when still needed) and starts the trip. */
  onStart: () => Promise<boolean>;
  /** Works out the bill; the trip ends only when the driver confirms it. */
  onEnd: () => Promise<boolean>;
  bill: TripBill | null;
  onConfirmEnd: () => void;
  onCloseBill: () => void;
  /** Only for a trip whose tolls NESAM reimburses. */
  onAddToll?: () => void;
}

export function LocalRideView(p: Props) {
  const { trip } = p;
  const rental = trip.localMode === 'rental';
  const stage = trip.subStatus === 'Trip Started' ? 'trip' : trip.subStatus === 'Reached Pickup' ? 'otp' : 'pickup';
  const focused = useIsFocused();
  const [fix, setFix] = useState<DevicePosition | null>(null);
  const [recentre, setRecentre] = useState(0);
  const [showMore, setShowMore] = useState(false);
  useEffect(() => {
    if (!focused) return undefined;
    return watchPosition(setFix, () => undefined);
  }, [focused]);

  const at = (l: TripDetails['pickup']) => (l.lat != null && l.lng != null ? { lat: l.lat, lng: l.lng } : null);
  const pickup = at(trip.pickup);
  const drop = rental ? null : at(trip.drop);
  // Where the driver is going now: the pickup, then the drop. A rental has no destination.
  const goingTo = stage === 'trip' ? (rental ? null : trip.drop) : stage === 'pickup' ? trip.pickup : null;
  const target = goingTo ? at(goingTo) : null;
  const away = fix && target ? `about ${Math.max(0.1, haversineKm(fix, target) * ROAD_FACTOR).toFixed(1)} km` : '';

  const markers: MapMarker[] = [];
  if (pickup) markers.push({ id: 'pickup', kind: 'pickup', label: 'P', title: trip.pickup.address, ...pickup });
  if (drop) markers.push({ id: 'drop', kind: 'drop', label: 'D', title: trip.drop.address, ...drop });
  const lines: MapLine[] = fix && target ? [{ from: fix, to: target, tone: 'red' }] : [];
  const map: MapData = {
    me: fix ? { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy } : null,
    markers,
    lines,
    area: null,
    meStyle: 'car',
    view: pickup ? { ...pickup, zoom: 14 } : REGION,
    fitKey: `${trip.id}|${stage}|${fix ? 'gps' : 'none'}|${recentre}`,
  };

  // The bill takes the trip's place: nothing about the road is shown over it.
  const billing = stage === 'trip' && !!p.bill;
  const card: { icon: NxIconName; title: string; sub: string } = billing
    ? { icon: 'check', title: 'Trip bill', sub: 'Check it, then confirm to end the trip' }
    : stage === 'pickup'
      ? { icon: 'navigate', title: 'Head to pickup', sub: [away, placeName(trip.pickup.address)].filter(Boolean).join(' · ') }
      : stage === 'otp'
        ? { icon: 'pin', title: 'You are at the pickup', sub: placeName(trip.pickup.address) }
        : rental
          ? { icon: 'clock', title: 'Rental in progress', sub: 'Drive where the customer asks' }
          : { icon: 'navigate', title: 'Head to drop', sub: [away, placeName(trip.drop.address)].filter(Boolean).join(' · ') };

  const overlay = (
    <>
      <View style={styles.topRow}>
        <Round icon="back" label={`Back to ${p.backLabel}`} onPress={p.onBack} />
        <View style={styles.tag}>
          <Text style={styles.tagText} numberOfLines={1}>
            {trip.bookingId} · {rental ? 'Rental' : 'Local'}
          </Text>
        </View>
        <Round icon="help" label={p.helpLabel} onPress={p.onHelp} />
      </View>
      <View style={styles.routeCard}>
        <View style={styles.routeIcon}>
          <NxIcon name={card.icon} size={17} color={nx.red} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.routeTitle} numberOfLines={1}>{card.title}</Text>
          <Text style={styles.routeSub} numberOfLines={1}>{card.sub}</Text>
        </View>
        {!billing && goingTo && (goingTo.address || target) ? (
          <Pressable
            style={({ pressed }) => [styles.navigate, pressed && { opacity: 0.85 }]}
            onPress={() => void Linking.openURL(mapsDirections(goingTo))}
            accessibilityRole="button"
            accessibilityLabel={`Navigate to ${stage === 'trip' ? 'drop' : 'pickup'} in Google Maps`}
          >
            <NxIcon name="navigate" size={13} color={nx.white} />
            <Text style={styles.navigateText}>Navigate</Text>
          </Pressable>
        ) : null}
      </View>
    </>
  );

  const floating = (
    <View style={styles.floating}>
      {stage !== 'pickup' ? (
        <Pressable style={({ pressed }) => [styles.sos, pressed && { opacity: 0.85 }]} onPress={p.onSos} accessibilityRole="button" accessibilityLabel="SOS: emergency and office help">
          <Text style={styles.sosText}>SOS</Text>
        </Pressable>
      ) : null}
      <Round icon="locate" label="Centre the map" onPress={() => setRecentre((n) => n + 1)} />
    </View>
  );

  return (
    <KeyboardAvoid style={{ flex: 1 }}>
      <NxMapScreen
        title={rental ? 'Rental trip' : 'Local trip'}
        map={({ inset }) => <LiveMap data={map} inset={inset} fill label="Trip map" />}
        overlay={overlay}
        floating={floating}
      >
        <RideRail at={stage === 'pickup' ? 0 : stage === 'otp' ? 1 : p.bill ? 3 : 2} />
        {p.pendingCancel ? (
          p.statusCard
        ) : (
          <>
            {stage === 'pickup' ? <ToPickup {...p} rental={rental} /> : stage === 'otp' ? <AtPickup {...p} /> : p.bill ? <Bill {...p} bill={p.bill} rental={rental} /> : <OnTrip {...p} rental={rental} />}
            {p.statusCard}
          </>
        )}
        {billing ? null : <Pressable style={styles.moreButton} onPress={() => setShowMore((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: showMore }}>
          <Text style={styles.moreText}>{showMore ? 'Hide' : stage === 'trip' ? 'Fare, waiting & extras' : 'Fare details'}</Text>
          <View style={{ transform: [{ rotate: showMore ? '-90deg' : '90deg' }] }}>
            <NxIcon name="chevron" size={12} color={nx.red} />
          </View>
        </Pressable>}
        {showMore && !billing ? p.more : null}
      </NxMapScreen>
    </KeyboardAvoid>
  );
}

// ── The three steps ─────────────────────────────────────────────────────────

function ToPickup(p: Props & { rental: boolean }) {
  const { trip } = p;
  return (
    <>
      <Customer contact={p.contact} />
      <View style={styles.places}>
        <Place kind="pickup" label={p.reportBy ? `Pickup · report by ${p.reportBy}` : 'Pickup'} address={trip.pickup.address} />
        {p.rental ? (
          <Place kind="drop" label="Rental" address={`${trip.rentalHours ?? '—'} h package${trip.includedKm ? ` · ${trip.includedKm} km included` : ''}`} />
        ) : (
          <Place kind="drop" label="Drop" address={trip.drop.address} />
        )}
      </View>
      <Money toCollect={p.toCollect} mode={trip.paymentMode} />
      {trip.notes ? <Text style={styles.customerNote}>Customer note: {trip.notes}</Text> : null}
      {!trip.verificationSubmitted ? (
        <View style={{ marginTop: 10 }}>
          <TripPhotoCheck tripId={trip.id} />
        </View>
      ) : (
        <>
          <NxFormError message={p.error} />
          <NxSwipe key="mark-reached" label="Slide to Mark Reached" disabled={!p.arrivalOpen} busy={p.busy} onCommit={p.onReached} />
        </>
      )}
      {p.arrivalNote ? <Text style={styles.hint}>{p.arrivalNote}</Text> : null}
    </>
  );
}

function AtPickup(p: Props) {
  const { trip } = p;
  const ready = trip.verificationSubmitted && (trip.boardingVerified || p.otp.length === 4);
  const blockers = startBlockers(trip);
  return (
    <>
      {trip.reachedPickupAt ? (
        <View style={styles.reached}>
          <NxIcon name="check" size={12} color={nx.green} />
          <Text style={styles.reachedText}>Reached pickup {formatTime12(trip.reachedPickupAt)}</Text>
        </View>
      ) : null}
      <Customer contact={p.contact} />
      {!trip.verificationSubmitted ? (
        <View style={{ marginTop: 10 }}>
          <Text style={styles.label}>Vehicle photos needed</Text>
          <TripPhotoCheck tripId={trip.id} submitLabel="Submit Photos" />
        </View>
      ) : null}
      {trip.boardingVerified ? (
        <Text style={styles.verified}>Customer on board · OTP verified</Text>
      ) : (
        <OtpBoxes value={p.otp} onChange={p.onOtp} error={p.error} />
      )}
      <NxFormError message={p.error} />
      {/* With only the OTP left, the boxes above already say so. */}
      {!trip.verificationSubmitted ? <Text style={styles.hint}>Still needed: {blockers.join(' and ')}.</Text> : null}
      <NxSwipe key="start-trip" label="Slide to Start Trip" disabled={!ready} busy={p.busy} onCommit={p.onStart} />
      {/* Said before the recording starts (Google Play asks for it). */}
      <Text style={styles.hint}>While the trip runs, your location is recorded to work out the fare, also when you use Google Maps or the screen is off.</Text>
    </>
  );
}

function OnTrip(p: Props & { rental: boolean }) {
  const { trip } = p;
  return (
    <>
      <View style={styles.liveRow}>
        <LiveDot />
        <Text style={styles.liveText}>{p.rental ? 'Rental in progress' : 'Trip in progress'}</Text>
      </View>
      {p.rental ? (
        <Text style={styles.hint}>Drive where the customer asks. End the trip at their final stop.</Text>
      ) : (
        <View style={styles.places}>
          <Place kind="drop" label="Drop" address={trip.drop.address} />
        </View>
      )}
      <View style={styles.tiles}>
        {p.rental ? (
          <>
            <Tile label="Package" value={`${trip.rentalHours ?? '—'} h`} />
            <Tile label="Included" value={trip.includedKm ? `${trip.includedKm} km` : '—'} />
          </>
        ) : (
          <>
            <Tile label="Booked" value={trip.distanceKm > 0 ? `${Math.round(trip.distanceKm * 10) / 10} km` : '—'} />
            <Tile label="Payment" value={trip.paymentMode || '—'} />
          </>
        )}
        <Tile label="To collect" value={formatINR(p.toCollect)} strong />
      </View>
      <Customer contact={p.contact} />
      <NxFormError message={p.error} />
      <NxSwipe key="end-trip" label="Slide to End Trip" pill hint onCommit={p.onEnd} />
    </>
  );
}

/** The ride's bill as the server worked it out. Nothing here is typed. */
function Bill(p: Props & { bill: TripBill; rental: boolean }) {
  const { bill, trip } = p;
  const cash = trip.paymentMode === 'Cash';
  const due = bill.toCollect > 0;
  return (
    <>
      <Text style={styles.billTitle}>Trip bill</Text>
      <View style={[styles.billAmount, !due && { backgroundColor: nx.greenSoft }]}>
        <Text style={styles.billLabel}>{due ? 'Collect from customer' : 'Nothing to collect'}</Text>
        <Text style={[styles.billValue, !due && { color: nx.green }]} numberOfLines={1} adjustsFontSizeToFit>{formatINR(bill.toCollect)}</Text>
        {bill.fare !== bill.toCollect ? <Text style={styles.billLabel}>Trip total {formatINR(bill.fare)}</Text> : null}
      </View>
      <View style={styles.tiles}>
        <Tile label="Distance" value={`${bill.km} km`} />
        <Tile label="Time" value={spanText(bill.usedMinutes)} />
        {p.rental ? <Tile label="Extra hours" value={bill.extraHours ? `${bill.extraHours} h` : 'None'} strong={bill.extraHours > 0} /> : <Tile label="Payment" value={trip.paymentMode || '—'} />}
      </View>
      <Text style={styles.hint}>Worked out by NESAM from this trip’s GPS and clock.{bill.review ? ' The GPS record was incomplete, so the office will check this trip.' : ''}</Text>
      {cash && due ? <Text style={styles.cashFirst}>Take the cash first. Ending the trip records it as received.</Text> : null}
      {p.onAddToll ? <NxButton compact variant="ghost" title="Add toll receipt" icon="plus" onPress={p.onAddToll} style={{ marginTop: 6 }} /> : null}
      <NxFormError message={p.error} />
      <NxButton title={p.busy ? 'Closing…' : 'Confirm & End Trip'} trailingIcon="check" loading={p.busy} onPress={p.onConfirmEnd} style={{ marginTop: 10 }} />
      <NxButton compact variant="ghost" title="Back to trip" disabled={p.busy} onPress={p.onCloseBill} style={{ marginTop: 4 }} />
    </>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

/** The steps as a short road: a red cab drives on to the one the ride is at. */
function RideRail({ at }: { at: number }) {
  const [x] = useState(() => new Animated.Value(Math.max(0, at - 1)));
  const [width, setWidth] = useState(0);
  const column = width / STEPS.length;
  useEffect(() => {
    Animated.spring(x, { toValue: at, useNativeDriver: NATIVE, bounciness: 5, speed: 6 }).start();
  }, [at, x]);
  return (
    <View
      style={styles.rail}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${at + 1} of ${STEPS.length}: ${STEPS[at]}`}
    >
      <View style={styles.cabRoad}>
        {width ? (
          <Animated.View style={[styles.cab, { width: column, transform: [{ translateX: Animated.multiply(x, column) }] }]}>
            <Svg width={26} height={16} viewBox="0 3 26 16">
              <Path d="M2 15V11.4c0-1 .7-1.8 1.7-2l2.8-.5 2.6-3.8C9.6 4.4 10.3 4 11.1 4h4.6c.8 0 1.5.4 2 1l2.8 3.8 2 .6c.9.3 1.5 1.1 1.5 2V14c0 .6-.4 1-1 1z" fill={nx.red} />
              <Path d="M8.3 8.8 10.4 5.8h2.5v3zM14.2 5.8h1.6l2.3 3h-3.9z" fill={nx.white} />
              {[7, 19].map((cx) => <Circle key={cx} cx={cx} cy={15} r={2.8} fill={nx.red} stroke={nx.white} strokeWidth={1.2} />)}
            </Svg>
          </Animated.View>
        ) : null}
      </View>
      <View style={styles.railSteps}>
        {STEPS.map((step, i) => (
          <View key={step} style={styles.railStep}>
            <View style={styles.railLine}>
              <View style={[styles.railHalf, i === 0 && { opacity: 0 }, i <= at && styles.railDone]} />
              <View style={[styles.railDot, i <= at && styles.railDotDone, i === at && styles.railDotNow]} />
              <View style={[styles.railHalf, i === STEPS.length - 1 && { opacity: 0 }, i < at && styles.railDone]} />
            </View>
            <Text style={[styles.railText, i === at && styles.railTextNow]} numberOfLines={1}>{step}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** Four boxes for the customer's OTP; one hidden field over them takes the typing. They shake when it is refused. */
function OtpBoxes({ value, onChange, error }: { value: string; onChange: (v: string) => void; error: string }) {
  const [shake] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!error) return;
    Animated.sequence([-8, 8, -6, 6, 0].map((toValue) => Animated.timing(shake, { toValue, duration: 55, useNativeDriver: NATIVE }))).start();
  }, [error, shake]);
  return (
    <View style={{ marginTop: 10 }}>
      <Text style={styles.label}>Boarding OTP</Text>
      <Animated.View style={{ transform: [{ translateX: shake }] }}>
        <View style={styles.otpRow}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={[styles.otpBox, i === value.length && styles.otpNext, !!value[i] && styles.otpFilled, !!error && styles.otpWrong]}>
              <Text style={styles.otpDigit}>{value[i] ?? ''}</Text>
            </View>
          ))}
        </View>
        <TextInput
          value={value}
          onChangeText={(t) => onChange(t.replace(/\D/g, '').slice(0, 4))}
          keyboardType="number-pad"
          maxLength={4}
          caretHidden
          style={styles.otpInput}
          accessibilityLabel="Boarding OTP"
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
        />
      </Animated.View>
      <Text style={styles.hint}>Ask the customer after they board. 5 wrong tries lock it for 10 minutes.</Text>
    </View>
  );
}

function Customer({ contact }: { contact: LocalRideContact }) {
  const name = contact.name || 'Customer';
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  const off = !contact.open || contact.calling;
  return (
    <View style={styles.customer}>
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{initials}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.customerName} numberOfLines={1}>{name}</Text>
        <Text style={styles.customerSub} numberOfLines={2}>{contact.open ? contact.number : `Number opens ${contact.opensText}`}</Text>
      </View>
      <Pressable
        style={({ pressed }) => [styles.callButton, off && styles.callOff, pressed && { opacity: 0.85 }]}
        disabled={off}
        onPress={contact.onCall}
        accessibilityRole="button"
        accessibilityLabel="Call customer"
        hitSlop={6}
      >
        <NxIcon name="phone" size={17} color={off ? nx.muted : nx.red} />
      </Pressable>
    </View>
  );
}

function Place({ kind, label, address }: { kind: 'pickup' | 'drop'; label: string; address: string }) {
  return (
    <View style={styles.place}>
      <View style={[styles.placeDot, kind === 'drop' && styles.placeDotDrop]} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.placeLabel}>{label}</Text>
        <Text style={styles.placeAddress} numberOfLines={2}>{address || '—'}</Text>
      </View>
    </View>
  );
}

function Money({ toCollect, mode }: { toCollect: number; mode: string }) {
  const due = toCollect > 0;
  return (
    <View style={[styles.money, !due && { backgroundColor: nx.greenSoft }]}>
      <Text style={styles.moneyLabel}>{due ? `Collect from customer${mode ? ` · ${mode}` : ''}` : 'Nothing to collect'}</Text>
      <Text style={[styles.moneyValue, !due && { color: nx.green }]}>{formatINR(toCollect)}</Text>
    </View>
  );
}

function Tile({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={[styles.tile, strong && { backgroundColor: nx.redSoft }]}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={[styles.tileValue, strong && { color: nx.red }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    </View>
  );
}

/** A small beating dot beside "in progress". */
function LiveDot() {
  const [beat] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(beat, { toValue: 1, duration: 1400, useNativeDriver: NATIVE }));
    loop.start();
    return () => loop.stop();
  }, [beat]);
  return (
    <View style={styles.dotBox}>
      <Animated.View style={[styles.dotRing, { opacity: beat.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }), transform: [{ scale: beat.interpolate({ inputRange: [0, 1], outputRange: [1, 2.4] }) }] }]} />
      <View style={styles.dotCore} />
    </View>
  );
}

function Round({ icon, label, onPress }: { icon: NxIconName; label: string; onPress: () => void }) {
  return (
    <Pressable style={({ pressed }) => [styles.round, pressed && { opacity: 0.85 }]} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}>
      <NxIcon name={icon} size={17} color={nx.red} strokeWidth={2.2} />
    </Pressable>
  );
}

const SHADOW = { shadowColor: '#162033', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 4 } as const;

const styles = StyleSheet.create({
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  round: { width: 38, height: 38, borderRadius: 19, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center', ...SHADOW },
  tag: { flexShrink: 1, height: 30, paddingHorizontal: 13, borderRadius: 15, backgroundColor: nx.white, justifyContent: 'center', ...SHADOW },
  tagText: { fontSize: 11.5, fontWeight: '800', color: nx.ink, letterSpacing: 0.2 },
  routeCard: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 9, borderRadius: 16, backgroundColor: nx.white, borderLeftWidth: 4, borderLeftColor: nx.red, ...SHADOW },
  routeIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  routeTitle: { fontSize: 13, fontWeight: '800', color: nx.ink },
  routeSub: { fontSize: 11, color: nx.muted, marginTop: 1 },
  navigate: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 34, paddingHorizontal: 12, borderRadius: 11, backgroundColor: nx.red },
  navigateText: { fontSize: 11.5, fontWeight: '800', color: nx.white },
  floating: { marginLeft: 'auto', alignItems: 'center', gap: 8 },
  sos: { width: 42, height: 42, borderRadius: 21, backgroundColor: nx.red, borderWidth: 2, borderColor: nx.white, alignItems: 'center', justifyContent: 'center', ...SHADOW },
  sosText: { fontSize: 11, fontWeight: '900', color: nx.white, letterSpacing: 0.4 },

  rail: { marginBottom: 8 },
  cabRoad: { height: 17 },
  cab: { position: 'absolute', left: 0, top: 0, alignItems: 'center' },
  railSteps: { flexDirection: 'row' },
  railStep: { flex: 1, alignItems: 'center' },
  railLine: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', height: 10 },
  railHalf: { flex: 1, height: 3, backgroundColor: '#ECEEF2' },
  railDone: { backgroundColor: nx.red },
  railDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: nx.white, borderWidth: 2, borderColor: '#D5D9E0' },
  railDotDone: { borderColor: nx.red, backgroundColor: nx.red },
  railDotNow: { backgroundColor: nx.white, borderWidth: 3 },
  railText: { fontSize: 10, color: nx.muted, marginTop: 3 },
  railTextNow: { color: nx.red, fontWeight: '800' },

  customer: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  avatar: { width: 38, height: 38, borderRadius: 13, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 13, fontWeight: '800', color: nx.red },
  customerName: { fontSize: 13.5, fontWeight: '800', color: nx.ink },
  customerSub: { fontSize: 11, color: nx.muted, marginTop: 1 },
  callButton: { width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, borderColor: nx.red, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center' },
  callOff: { borderColor: nx.line, backgroundColor: nx.page },
  customerNote: { fontSize: 11, lineHeight: 15, color: nx.ink, backgroundColor: nx.page, borderRadius: 9, padding: 8, marginTop: 8 },

  places: { marginTop: 4, gap: 8 },
  place: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  placeDot: { width: 11, height: 11, borderRadius: 6, borderWidth: 3, borderColor: nx.green, marginTop: 3 },
  placeDotDrop: { borderColor: nx.red, borderRadius: 3 },
  placeLabel: { fontSize: 10, fontWeight: '700', color: nx.muted, textTransform: 'uppercase', letterSpacing: 0.4 },
  placeAddress: { fontSize: 12.5, lineHeight: 17, fontWeight: '600', color: nx.ink },

  money: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 10, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, backgroundColor: nx.redSoft },
  moneyLabel: { flexShrink: 1, fontSize: 11.5, fontWeight: '600', color: nx.ink },
  moneyValue: { fontSize: 18, fontWeight: '800', color: nx.red },

  reached: { flexDirection: 'row', alignSelf: 'center', alignItems: 'center', gap: 5, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 11, backgroundColor: nx.greenSoft },
  reachedText: { fontSize: 11, fontWeight: '700', color: nx.green },
  label: { fontSize: 12, fontWeight: '800', color: nx.ink, textAlign: 'center', marginBottom: 6 },
  verified: { fontSize: 12, fontWeight: '700', color: nx.green, textAlign: 'center', marginTop: 12 },
  otpRow: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  otpBox: { width: 50, height: 54, borderRadius: 14, borderWidth: 1.5, borderColor: nx.line, backgroundColor: nx.page, alignItems: 'center', justifyContent: 'center' },
  otpNext: { borderColor: nx.red, backgroundColor: nx.white },
  otpFilled: { borderColor: nx.red, backgroundColor: nx.redSoft },
  otpWrong: { borderColor: nx.red },
  otpDigit: { fontSize: 22, fontWeight: '800', color: nx.ink },
  otpInput: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, opacity: 0, textAlign: 'center' },
  hint: { fontSize: 10.5, lineHeight: 15, color: nx.muted, textAlign: 'center', marginTop: 8 },

  billTitle: { fontSize: 14, fontWeight: '800', color: nx.ink, textAlign: 'center' },
  billAmount: { alignItems: 'center', marginTop: 6, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 14, backgroundColor: nx.redSoft },
  billLabel: { fontSize: 10.5, fontWeight: '700', color: nx.muted },
  billValue: { fontSize: 32, lineHeight: 40, fontWeight: '800', color: nx.red },
  cashFirst: { fontSize: 11, fontWeight: '700', color: nx.ink, textAlign: 'center', marginTop: 6 },

  moreButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 36, marginTop: 6 },
  moreText: { fontSize: 11.5, fontWeight: '800', color: nx.red },

  liveRow: {flexDirection: 'row', alignSelf: 'center', alignItems: 'center', gap: 8, paddingVertical: 4, paddingHorizontal: 11, borderRadius: 12, backgroundColor: nx.greenSoft, marginBottom: 6 },
  liveText: { fontSize: 11, fontWeight: '800', color: nx.green, textTransform: 'uppercase', letterSpacing: 0.5 },
  dotBox: { width: 8, height: 8, alignItems: 'center', justifyContent: 'center' },
  dotRing: { position: 'absolute', width: 8, height: 8, borderRadius: 4, backgroundColor: nx.green },
  dotCore: { width: 8, height: 8, borderRadius: 4, backgroundColor: nx.green },
  tiles: { flexDirection: 'row', gap: 8, marginTop: 10, marginBottom: 4 },
  tile: { flex: 1, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4, borderRadius: 12, backgroundColor: nx.page },
  tileLabel: { fontSize: 9.5, fontWeight: '700', color: nx.muted, textTransform: 'uppercase', letterSpacing: 0.4 },
  tileValue: { fontSize: 13.5, fontWeight: '800', color: nx.ink, marginTop: 2 },
});
