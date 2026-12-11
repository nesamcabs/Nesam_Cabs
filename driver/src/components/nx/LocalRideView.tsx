// The live screen of a Local or Rental ride ("Cash First" design): the map, then a white sheet headed in red with the money
// to collect, and one thing to do at each step. Go to the pickup → customer's OTP → trip → end.
// This file only draws: every step is still the trip page's own server call (screens/TripFlowScreen.tsx), and the closing,
// completed and cancelled screens stay there. Outstation duties never come here.
import React, { useEffect, useState } from 'react';
import { useNow } from '../../hooks/useNow';
import { useRoadRoute } from '../../hooks/useRoadRoute';
import { LOCAL_RIDE_WAIT_MINUTES, noShowOpensAt, waitText } from '../../utils/noShow';
import { Animated, Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { KeyboardAvoid } from '../KeyboardAvoid';
import { Text, TextInput } from './Text';
import { NxIcon, type NxIconName } from './Icon';
import { NxMapScreen } from './Shell';
import { LiveMap, type MapData, type MapLine, type MapMarker } from './LiveMap';
import { NxSwipe } from './Swipe';
import { NxDialog } from './Dialog';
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
  backLabel: string;
  onBack: () => void;
  helpLabel: string;
  onHelp: () => void;
  onSos: () => void;
  onReached: () => Promise<boolean>;
  /** Local ride only: cancels it because the customer did not come, once the wait is over. */
  onNoShow?: () => Promise<boolean>;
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
  // Once the customer is on board the pickup is behind: the map frames only the car and the drop.
  if (pickup && !(stage === 'trip' && drop)) markers.push({ id: 'pickup', kind: 'pickup', label: 'P', title: trip.pickup.address, ...pickup });
  if (drop) markers.push({ id: 'drop', kind: 'drop', label: 'D', title: trip.drop.address, ...drop });
  const road = useRoadRoute(`${trip.id}|${stage}`, fix, target);
  const lines: MapLine[] = fix && target ? [{ from: fix, to: target, tone: 'red', path: road ?? undefined }] : [];
  const map: MapData = {
    me: fix ? { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy } : null,
    markers,
    lines,
    area: null,
    meStyle: 'car',
    view: pickup ? { ...pickup, zoom: 14 } : REGION,
    fitKey: `${trip.id}|${stage}|${fix ? 'gps' : 'none'}|${road ? 'road' : 'line'}|${recentre}`,
  };

  // The bill takes the trip's place: nothing about the road is shown over it.
  const billing = stage === 'trip' && !!p.bill;
  const navigate = !billing && goingTo && (goingTo.address || target) ? () => void Linking.openURL(mapsDirections(goingTo)) : undefined;
  const navLabel = `Navigate to ${stage === 'trip' ? 'drop' : 'pickup'} in Google Maps`;
  const ride = { ...p, rental, away, navigate, navLabel };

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
        // The sheet's height is known only after it is drawn: frame again then, so nothing stays hidden behind it.
        map={({ inset }) => <LiveMap data={{ ...map, fitKey: `${map.fitKey}|${inset.top}|${inset.bottom}` }} inset={inset} fill label="Trip map" />}
        overlay={overlay}
        floating={floating}
        // The bill shows its own amount, and a pending cancellation takes the step's place.
        notch={billing || p.pendingCancel ? undefined : <CashHead toCollect={p.toCollect} mode={trip.paymentMode} />}
      >
        {p.pendingCancel ? (
          p.statusCard
        ) : (
          <>
            {stage === 'pickup' ? <ToPickup {...ride} /> : stage === 'otp' ? <AtPickup {...p} /> : p.bill ? <Bill {...p} bill={p.bill} rental={rental} /> : <OnTrip {...ride} />}
            {p.statusCard}
          </>
        )}
      </NxMapScreen>
    </KeyboardAvoid>
  );
}

// ── The three steps ─────────────────────────────────────────────────────────

type RideProps = Props & { rental: boolean; away: string; navigate?: () => void; navLabel: string };

function ToPickup(p: RideProps) {
  const { trip } = p;
  return (
    <>
      <Customer contact={p.contact} onNavigate={p.navigate} navLabel={p.navLabel} />
      <View style={styles.places}>
        <Place kind="pickup" label={['Pickup', p.reportBy ? `report by ${p.reportBy}` : '', p.away].filter(Boolean).join(' · ')} address={trip.pickup.address} />
        {p.rental ? (
          <Place kind="drop" label="Rental" address={`${trip.rentalHours ?? '—'} h package${trip.includedKm ? ` · ${trip.includedKm} km included` : ''}`} />
        ) : (
          <Place kind="drop" label="Drop" address={trip.drop.address} />
        )}
      </View>
      {trip.notes ? <Text style={styles.customerNote}>Customer note: {trip.notes}</Text> : null}
      {!trip.verificationSubmitted ? (
        <View style={{ marginTop: 10 }}>
          <TripPhotoCheck tripId={trip.id} />
        </View>
      ) : (
        <>
          <NxFormError message={p.error} />
          <NxSwipe key="mark-reached" label="Slide to Mark Reached" tone="orange" finish disabled={!p.arrivalOpen} busy={p.busy} onCommit={p.onReached} />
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
      <NxSwipe key="start-trip" label="Slide to Start Trip" tone="green" finish solid lockedText={trip.verificationSubmitted ? 'Enter OTP to start' : 'Take photos to start'} disabled={!ready} busy={p.busy} onCommit={p.onStart} />
      {/* With the OTP verified the customer is here, so there is nothing to cancel. */}
      {p.onNoShow && !trip.boardingVerified ? <WaitCancel reachedAt={trip.reachedPickupAt} pickupAt={trip.pickupAt} busy={p.busy} onConfirm={p.onNoShow} /> : null}
    </>
  );
}

/** The 5-minute wait after "Reached": the time left, then "Cancel ride". The server checks the time again. */
function WaitCancel({ reachedAt, pickupAt, busy, onConfirm }: { reachedAt: Date | null | undefined; pickupAt: Date | null | undefined; busy: boolean; onConfirm: () => Promise<boolean> }) {
  const [asking, setAsking] = useState(false);
  const now = useNow(1000);
  const opensAt = noShowOpensAt(reachedAt, pickupAt, LOCAL_RIDE_WAIT_MINUTES);
  if (opensAt === null) return null;
  const left = opensAt - now;
  return (
    <>
      {left > 0 ? (
        <NxButton compact variant="soft" icon="clock" title={`Cancel ride in ${waitText(left)}`} disabled onPress={() => undefined} style={styles.waitButton} />
      ) : (
        <NxButton compact variant="secondary" title="Cancel ride" disabled={busy} onPress={() => setAsking(true)} style={styles.waitButton} />
      )}
      <NxDialog
        visible={asking}
        onClose={() => setAsking(false)}
        title="Cancel this ride?"
        centred
        compact
        locked={busy}
        footer={
          <>
            <NxButton compact title={busy ? 'Cancelling…' : 'Yes, customer did not come'} loading={busy} onPress={() => void onConfirm().then(() => setAsking(false))} />
            <NxButton compact variant="ghost" title="No, keep waiting" disabled={busy} onPress={() => setAsking(false)} style={styles.waitButton} />
          </>
        }
      >
        <Text style={styles.hint}>The ride is cancelled as customer no-show. No penalty applies to you.</Text>
      </NxDialog>
    </>
  );
}

function OnTrip(p: RideProps) {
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
          <Place kind="drop" label={['Drop', p.away].filter(Boolean).join(' · ')} address={trip.drop.address} />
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
      </View>
      <Customer contact={p.contact} onNavigate={p.navigate} navLabel={p.navLabel} />
      <NxFormError message={p.error} />
      <NxSwipe key="end-trip" label="Slide to End Trip" pill hint onCommit={p.onEnd} />
    </>
  );
}

/** The ride's bill as the server worked it out. Nothing here is typed. */
function Bill(p: Props & { bill: TripBill; rental: boolean }) {
  const { bill, trip } = p;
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
      {p.onAddToll ? <NxButton compact variant="ghost" title="Add toll receipt" icon="plus" onPress={p.onAddToll} style={{ marginTop: 6 }} /> : null}
      <NxFormError message={p.error} />
      <NxButton title={p.busy ? 'Closing…' : 'Confirm & End Trip'} trailingIcon="check" loading={p.busy} onPress={p.onConfirmEnd} style={{ marginTop: 10 }} />
      <NxButton compact variant="ghost" title="Back to trip" disabled={p.busy} onPress={p.onCloseBill} style={{ marginTop: 4 }} />
    </>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────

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
    </View>
  );
}

function Customer({ contact, onNavigate, navLabel }: { contact: LocalRideContact; onNavigate?: () => void; navLabel?: string }) {
  const name = contact.name || 'Customer';
  const off = !contact.open || contact.calling;
  // Same look as the trip page's customer card: name and number in the outlined box, then solid Call and Navigate tiles.
  return (
    <View style={styles.customer}>
      <View style={styles.customerBox}>
        <Text style={styles.customerName} numberOfLines={1}>{name}</Text>
        <Text style={styles.customerSub} numberOfLines={2}>{contact.open ? contact.number : `Number opens ${contact.opensText}`}</Text>
      </View>
      <Pressable
        style={({ pressed }) => [styles.callButton, off ? styles.callOff : styles.tileLift, pressed && { opacity: 0.85 }]}
        disabled={off}
        onPress={contact.onCall}
        accessibilityRole="button"
        accessibilityLabel="Call customer"
      >
        <NxIcon name="phoneCall" size={21} color={nx.white} strokeWidth={2.2} />
      </Pressable>
      {onNavigate ? (
        <Pressable style={({ pressed }) => [styles.navButton, styles.tileLift, { shadowColor: '#1A73E8' }, pressed && { opacity: 0.85 }]} onPress={onNavigate} accessibilityRole="button" accessibilityLabel={navLabel}>
          <NxIcon name="navigate" size={21} color={nx.white} strokeWidth={2.2} />
        </Pressable>
      ) : null}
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

/** The red head of the sheet: what the driver collects from the customer. */
function CashHead({ toCollect, mode }: { toCollect: number; mode: string }) {
  const due = toCollect > 0;
  return (
    <View style={[styles.cashHead, !due && { backgroundColor: nx.green }]} accessible>
      <Text style={styles.cashLabel}>{!due ? 'NOTHING TO COLLECT' : mode === 'Cash' ? 'COLLECT CASH' : `COLLECT FROM CUSTOMER${mode ? ` · ${mode.toUpperCase()}` : ''}`}</Text>
      <Text style={styles.cashValue} numberOfLines={1} adjustsFontSizeToFit>{formatINR(toCollect)}</Text>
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
  floating: { marginLeft: 'auto', alignItems: 'center', gap: 8 },
  sos: { width: 42, height: 42, borderRadius: 21, backgroundColor: nx.red, borderWidth: 2, borderColor: nx.white, alignItems: 'center', justifyContent: 'center', ...SHADOW },
  sosText: { fontSize: 11, fontWeight: '900', color: nx.white, letterSpacing: 0.4 },


  customer: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 2 },
  customerBox: { flex: 1, minWidth: 0, minHeight: 58, borderRadius: 16, borderWidth: 1.5, borderColor: '#CFE7DA', backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 4 },
  customerName: { fontSize: 13.5, lineHeight: 18, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  customerSub: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: '#2A3140', textAlign: 'center' },
  callButton: { width: 46, height: 46, borderRadius: 15, backgroundColor: '#0E8540', shadowColor: '#0E8540', alignItems: 'center', justifyContent: 'center' },
  tileLift: { shadowOpacity: 0.4, shadowRadius: 6, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  callOff: { backgroundColor: '#B4BAC4' },
  navButton: { width: 46, height: 46, borderRadius: 15, backgroundColor: '#1A73E8', alignItems: 'center', justifyContent: 'center' },
  cashHead: { alignItems: 'center', paddingTop: 9, paddingBottom: 8, paddingHorizontal: 12, borderTopLeftRadius: 21, borderTopRightRadius: 21, backgroundColor: nx.red, marginBottom: 6 },
  cashLabel: { fontSize: 9.5, fontWeight: '700', letterSpacing: 2, color: nx.white, textAlign: 'center' },
  cashValue: { alignSelf: 'stretch', fontSize: 26, lineHeight: 33, fontWeight: '800', color: nx.white, textAlign: 'center' },
  customerNote: { fontSize: 11, lineHeight: 15, color: nx.ink, backgroundColor: nx.page, borderRadius: 9, padding: 8, marginTop: 8 },

  places: { marginTop: 4, gap: 8 },
  place: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  placeDot: { width: 11, height: 11, borderRadius: 6, borderWidth: 3, borderColor: nx.green, marginTop: 3 },
  placeDotDrop: { borderColor: nx.red, borderRadius: 3 },
  placeLabel: { fontSize: 10, fontWeight: '700', color: nx.muted, textTransform: 'uppercase', letterSpacing: 0.4 },
  placeAddress: { fontSize: 12.5, lineHeight: 17, fontWeight: '600', color: nx.ink },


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
  waitButton: { marginTop: 8 },
  hint: { fontSize: 10.5, lineHeight: 15, color: nx.muted, textAlign: 'center', marginTop: 8 },

  billTitle: { fontSize: 14, fontWeight: '800', color: nx.ink, textAlign: 'center' },
  billAmount: { alignItems: 'center', marginTop: 6, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 14, backgroundColor: nx.redSoft },
  billLabel: { fontSize: 10.5, fontWeight: '700', color: nx.muted },
  billValue: { fontSize: 32, lineHeight: 40, fontWeight: '800', color: nx.red },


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
