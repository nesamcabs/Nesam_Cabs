// A live local or rental duty takes over the screen, whichever page is open: it rings and vibrates for 30 seconds with
// Accept / Decline, like a ride request. Which duty rings, and when, is decided by utils/dispatch. Owner drivers and vendor
// drivers, for the duties they may take themselves, while online and free. Accept takes the duty on the server
// (claimMarketplaceDuty); Decline or running out of time moves to the next one.
import { partnerRules } from '../utils/partnerRules';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Modal, Platform, Pressable, StyleSheet, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { Text } from './nx/Text';
import { NxIcon } from './nx/Icon';
import { DutyDialog } from './nx/Duties';
import type { RideRequests } from './NotificationPopups';
import { placeDetail, placeName } from './nx/primitives';
import { useShell } from './nx/Shell';
import { useDriverData } from '../context/DriverData';
import { useNow } from '../hooks/useNow';
import { useOwnPosition } from '../hooks/useOwnPosition';
import { navigationRef } from '../navigation/navigationRef';
import { acceptMarketplaceTrip, declineDispatchOffer, DriverActionError } from '../services/driverService';
import { goToPlace, useDrivePrefs } from '../services/drivePrefs';
import { startRinging } from '../services/notificationService';
import type { MarketplaceOffer } from '../types/driver';
import { INSTANT_MS, isWantedNow, ringsNow } from '../utils/dispatch';
import { takesDirectly } from '../utils/driverRole';
import { formatINR } from '../utils/format';
import { haversineKm, isValidLatLng } from '../utils/geo';
import { describeError } from '../utils/retry';
import { formatTime12 } from '../utils/time';
import { nx } from '../theme/nx';


/** `onRequests` hears which duties ring here and whether one is on screen, so their notices need no popup (NotificationPopups). */
export function IncomingRequest({ onRequests }: { onRequests?: (r: RideRequests) => void }) {
  const { notify } = useShell();
  const { account, offers } = useDriverData();
  const { driver, vehicle } = account;
  const prefs = useDrivePrefs(driver.id);
  const owner = !driver.vendorId;
  // "On Trip" is also what a driver with only a later booking shows; DriverData offers nothing while a trip is in hand.
  const online = driver.presenceStatus !== 'Offline';
  const now = useNow(1000);
  // Only duties this driver may accept themselves ring (the category rule is already applied to the offers, DriverData).
  const direct = offers.filter((o) => !o.viewOnly && takesDirectly(driver, o));
  const here = useOwnPosition(online && (owner || direct.length > 0));
  const headingThere = !!goToPlace(prefs);

  const [skipped, setSkipped] = useState<string[]>([]);
  const [shownId, setShownId] = useState('');
  const [detail, setDetail] = useState<MarketplaceOffer | null>(null);
  const [accepting, setAccepting] = useState(false);

  // Going offline forgets what was declined.
  if (!online && skipped.length) setSkipped([]);

  // `skipped` holds the id of a declined duty, and id + stage of one that rang unanswered: that one rings again when it is due.
  const missKey = (o: MarketplaceOffer) => `${o.id}:${o.pickupMs && o.pickupMs - now > INSTANT_MS ? 'early' : 'due'}`;
  // A priority offer was chosen for this driver by the server (class, area, online): it rings as soon as it is wanted, with no nearby head start.
  const ringing = online ? direct.filter((o) => !skipped.includes(o.id) && !skipped.includes(missKey(o)) && (o.priority ? isWantedNow(o, now) : ringsNow(o, { now, here, headingThere }))) : [];
  // The request on screen stays until it is answered or gone; a newer duty waits its turn.
  const request = ringing.find((o) => o.id === shownId) ?? ringing[0] ?? null;
  const requestId = request?.id ?? '';
  if (requestId !== shownId) setShownId(requestId);
  const asking = !!request && !detail;

  // Includes the duties still waiting for the nearby drivers' head start: they ring here too.
  const ringKey = online ? direct.filter((o) => !skipped.includes(o.id) && !skipped.includes(missKey(o)) && isWantedNow(o, now)).map((o) => o.id).join(',') : '';
  const open = !!request || !!detail;
  useEffect(() => {
    onRequests?.({ open, duties: ringKey ? ringKey.split(',') : [] });
  }, [onRequests, open, ringKey]);

  // The countdown restarts for each request (and after the details dialog closes); state is derived while rendering.
  const timerKey = asking && request ? missKey(request) : '';
  const [timer, setTimer] = useState({ key: '', at: 0 });
  if (timer.key !== timerKey) setTimer({ key: timerKey, at: now });
  // How long a request stays up (the office's setting).
  const seconds = partnerRules().requestScreenSeconds;
  const left = Math.max(0, seconds - Math.floor((now - timer.at) / 1000));

  useEffect(() => {
    if (!timerKey) return undefined;
    const stop = startRinging();
    const t = setTimeout(() => {
      setSkipped((l) => [...l, timerKey]);
      notify('ok', 'Request expired. You are still online.');
    }, partnerRules().requestScreenSeconds * 1000);
    return () => {
      clearTimeout(t);
      stop();
    };
  }, [timerKey, notify]);

  const openTrip = (o: MarketplaceOffer) => {
    if (navigationRef.isReady()) navigationRef.navigate('TripFlow', { bookingId: o.bookingId || o.id });
  };
  const accept = async (o: MarketplaceOffer) => {
    if (accepting) return;
    setAccepting(true);
    try {
      await acceptMarketplaceTrip(driver, vehicle.vehicleNumber, o);
      setSkipped((l) => [...l, o.id]);
      notify('ok', 'Duty assigned. Take the vehicle photos before you head to the pickup.');
      openTrip(o);
    } catch (e) {
      notify('error', e instanceof DriverActionError ? e.message : describeError(e, 'This duty is no longer available.'));
    } finally {
      setAccepting(false);
    }
  };
  const decline = (o: MarketplaceOffer) => {
    setSkipped((l) => [...l, o.id]);
    notify('ok', 'Request declined. You are still online.');
    // A priority offer is declined on the server too: it is not offered again in this cycle, and when the whole first group
    // declines the duty opens to the other drivers at once.
    if (o.priority) void declineDispatchOffer(o).catch(() => undefined);
  };

  return (
    <>
      {asking ? (
        <Modal visible transparent animationType="slide" statusBarTranslucent onRequestClose={() => decline(request)}>
          <View style={styles.backdrop} accessibilityViewIsModal>
            <RequestCard
              offer={request}
              left={left}
              away={isValidLatLng(here) && isValidLatLng(request.pickup) ? haversineKm(here, request.pickup) : null}
              busy={accepting}
              onDecline={() => decline(request)}
              onAccept={() => (request.mode === 'bid_review' && owner ? setDetail(request) : void accept(request))}
              onDetails={() => setDetail(request)}
            />
          </View>
        </Modal>
      ) : null}
      <DutyDialog offer={detail} onClose={() => setDetail(null)} onAccepted={openTrip} />
    </>
  );
}

// ── The request on screen ─────────────────────────────────────────────────
// A small ride pass, like a boarding pass, at the foot of the screen so the map stays in view: a coloured band with the
// seconds, FROM and TO with the car between, four facts, then a torn stub with the payout and the two buttons. The stub's
// barcode is the clock: its bars go out one by one as the seconds pass (amber for the last five).

const LOCAL = { fg: '#D6162A', soft: '#FFF1F3' } as const;
const RENTAL = { fg: '#6D3FD8', soft: '#F5F1FF' } as const;
const AMBER = '#F59E0B';
const GREEN = '#0E8540';
const INK = nx.ink;
const PASS_MAX = 348;
/** The barcode's bars: how thick each one is, in order. */
const BARS = [2, 1, 3, 1, 2, 1, 1, 3, 2, 1, 2, 3, 1, 1, 2, 1, 3, 1, 2, 2, 1, 3, 1, 1, 2, 1, 3, 2, 1, 1, 2, 3, 1, 2, 1, 1];
const native = Platform.OS !== 'web';
/** The browser's focus ring, which react-native styles cannot switch off ('none' is a web-only value). */
const NO_RING = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as ViewStyle) : null;

/** A white dot that breathes in the band. */
function LiveDot() {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
      Animated.timing(v, { toValue: 0, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: native }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [v]);
  return <Animated.View style={[styles.live, { opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0.35] }) }]} />;
}

/** The barcode, counting down: the bars still to come are dark, the spent ones pale. */
function BarcodeClock({ share, urgent }: { share: number; urgent: boolean }) {
  const lit = Math.ceil(BARS.length * share);
  return (
    <View style={styles.barcode} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {BARS.map((w, i) => <View key={i} style={{ flexGrow: w, flexBasis: 0, height: '100%', backgroundColor: i < lit ? (urgent ? AMBER : INK) : '#DFE3E9', marginRight: 1.5 }} />)}
    </View>
  );
}

/** One end of the route. Both ends start on the same line and use one type size, so a longer name only runs further down. */
function Place({ label, name, detail, right }: { label: string; name: string; detail: string; right?: boolean }) {
  const side = right && styles.placeRight;
  return (
    <View style={styles.place}>
      <Text style={[styles.label, side]}>{label}</Text>
      <Text style={[styles.placeName, side]} numberOfLines={3}>{name}</Text>
      {detail ? <Text style={[styles.placeDetail, side]} numberOfLines={2}>{detail}</Text> : null}
    </View>
  );
}

/** One of the four things a driver checks before answering: what it is, said in full, and its value in large type. */
function Fact({ icon, label, value }: { icon: React.ComponentProps<typeof NxIcon>['name']; label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <View style={styles.factTile}><NxIcon name={icon} size={14} color={nx.red} strokeWidth={2.1} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.label} numberOfLines={1}>{label}</Text>
        <Text style={styles.factValue} numberOfLines={2}>{value}</Text>
      </View>
    </View>
  );
}

function RequestCard({ offer, left, away, busy, onDecline, onAccept, onDetails }: { offer: MarketplaceOffer; left: number; away: number | null; busy: boolean; onDecline: () => void; onAccept: () => void; onDetails: () => void }) {
  const { width } = useWindowDimensions();
  const rental = offer.tripType === 'Local Rental';
  const bid = offer.mode === 'bid_review';
  const tone = rental ? RENTAL : LOCAL;
  const pay = formatINR(offer.offeredPayout);
  // Before accepting, the booked pickup time; the reporting time shows once the ride is taken.
  const when = offer.pickupMs ? formatTime12(new Date(offer.pickupMs)) : 'Now';
  const distance = away == null ? '—' : away < 1 ? 'Under 1 km' : `${Math.round(away)} km`;
  const trip = rental ? offer.timePackage?.label || 'Package' : offer.distanceKm > 0 ? `${Math.round(offer.distanceKm)} km` : '—';
  const share = Math.max(0, Math.min(1, left / partnerRules().requestScreenSeconds));
  const urgent = left <= 5;
  const from = placeName(offer.pickup.address);
  const to = rental ? 'Rental' : placeName(offer.drop.address);
  const label = bid ? 'Place bid' : `Accept ${rental ? 'rental' : 'ride'}`;
  return (
    <View style={[styles.pass, { width: Math.min(PASS_MAX, width - 28) }, NO_RING]} focusable accessibilityRole="alert"
      accessibilityLabel={`${rental ? 'New rental' : 'New local ride'}. ${bid ? 'NESAM offer' : 'Your payout'} ${pay}. Pickup at ${when}, ${distance} away.`}>
      <View style={styles.sheet}>
        <View style={[styles.band, { backgroundColor: tone.fg }]}>
          <View style={styles.bandLeft}>
            <LiveDot />
            <View style={{ minWidth: 0 }}>
              <Text style={styles.bandSmall}>RIDE PASS</Text>
              <Text style={styles.bandTitle} numberOfLines={1}>{rental ? 'New rental' : 'New local ride'}</Text>
            </View>
          </View>
          <View style={[styles.clock, urgent && { backgroundColor: AMBER }]} accessible accessibilityLabel={`${left} seconds left to answer`}>
            <Text style={[styles.clockNumber, urgent && { color: '#1F1300' }]}>{left}</Text>
            <Text style={[styles.clockUnit, urgent && { color: '#1F1300' }]}>s</Text>
          </View>
        </View>

        <Pressable onPress={onDetails} accessibilityRole="button" accessibilityLabel="Open ride details" style={({ pressed }) => [styles.body, pressed && { opacity: 0.85 }]}>
          <View style={styles.route}>
            <Place label="FROM" name={from} detail={placeDetail(offer.pickup.address)} />
            <View style={styles.mid}>
              <NxIcon name={rental ? 'clock' : 'taxi'} size={18} color={tone.fg} strokeWidth={2.1} />
              <View style={styles.dashes}>{[0, 1, 2, 3, 4].map((i) => <View key={i} style={styles.dash} />)}</View>
              <Text style={styles.midText} numberOfLines={1}>{rental ? 'hourly' : trip}</Text>
            </View>
            <Place label="TO" name={to} detail={rental ? offer.timePackage?.label || '' : placeDetail(offer.drop.address)} right />
          </View>
          <View style={styles.facts}>
            <Fact icon="clock" label="PICKUP TIME" value={when} />
            <Fact icon="pin" label="PICKUP DISTANCE" value={distance === 'Under 1 km' ? '< 1 km' : distance} />
            <Fact icon="car" label="CAR BOOKED" value={(offer.carName || offer.vehicleCategory || 'Any').replace(/ or similar$/i, '')} />
            <Fact icon="distance" label={rental ? 'PACKAGE' : 'TRIP DISTANCE'} value={trip} />
          </View>
        </Pressable>
      </View>

      {/* The torn edge: two rounded blocks meet, so the notches are the gaps between them on any background. */}
      <View style={styles.stub}>
        <View style={styles.seam} pointerEvents="none">{Array.from({ length: 24 }, (_, i) => <View key={i} style={styles.seamDash} />)}</View>
        <BarcodeClock share={share} urgent={urgent} />
        <View style={styles.stubRow}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.label}>{bid ? 'NESAM OFFER' : 'YOUR PAYOUT'}</Text>
            <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>{pay}</Text>
          </View>
          <Pressable onPress={onDecline} disabled={busy} accessibilityRole="button" accessibilityLabel="Decline" hitSlop={6}
            style={({ pressed }) => [styles.decline, pressed && { backgroundColor: '#F3F4F6' }]}>
            <NxIcon name="close" size={18} color={INK} strokeWidth={2.4} />
          </Pressable>
          <Pressable onPress={onAccept} disabled={busy} accessibilityRole="button" accessibilityLabel={label}
            style={({ pressed }) => [styles.accept, pressed && { backgroundColor: '#0B6E35' }]}>
            {busy ? <ActivityIndicator color={nx.white} /> : (
              <>
                <Text style={styles.acceptText} numberOfLines={1}>{label}</Text>
                <NxIcon name="arrow" size={15} color={nx.white} strokeWidth={2.5} />
              </>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const passShadow = Platform.select({ web: { boxShadow: '0 16px 40px rgba(8,12,22,0.35)' } as object, default: { shadowColor: '#000', shadowOpacity: 0.28, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 14 } });
const R = 14;

const styles = StyleSheet.create({
  // The map stays in view behind the pass: a light scrim, and the pass at the foot of the screen.
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 26, backgroundColor: 'rgba(12,16,26,0.42)' },
  pass: { alignSelf: 'center', borderRadius: R, ...passShadow },
  sheet: { overflow: 'hidden', borderTopLeftRadius: R, borderTopRightRadius: R, borderBottomLeftRadius: R, borderBottomRightRadius: R, backgroundColor: nx.white },
  band: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingVertical: 9, paddingLeft: 13, paddingRight: 11 },
  bandLeft: { flexDirection: 'row', alignItems: 'center', gap: 9, flexShrink: 1, minWidth: 0 },
  live: { width: 8, height: 8, borderRadius: 4, backgroundColor: nx.white },
  bandSmall: { fontSize: 8.5, fontWeight: '800', letterSpacing: 1.8, color: 'rgba(255,255,255,0.8)' },
  bandTitle: { fontSize: 14, fontWeight: '800', color: nx.white },
  clock: { flexDirection: 'row', alignItems: 'baseline', minWidth: 48, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 14, backgroundColor: nx.white },
  clockNumber: { fontSize: 17, fontWeight: '900', color: INK, fontVariant: ['tabular-nums'] },
  clockUnit: { fontSize: 11, fontWeight: '800', color: nx.muted, marginLeft: 1 },
  body: { paddingHorizontal: 13, paddingTop: 11, paddingBottom: 11, gap: 10 },
  route: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  place: { flex: 1, minWidth: 0 },
  placeRight: { textAlign: 'right' },
  label: { fontSize: 8.5, fontWeight: '800', letterSpacing: 1.1, color: nx.muted },
  placeName: { fontSize: 14.5, lineHeight: 19, fontWeight: '900', letterSpacing: -0.3, color: INK, marginTop: 2 },
  placeDetail: { fontSize: 10.5, lineHeight: 14, color: nx.muted, marginTop: 1 },
  mid: { width: 58, alignItems: 'center', gap: 2 },
  dashes: { flexDirection: 'row', gap: 2 },
  dash: { width: 5, height: 2, borderRadius: 1, backgroundColor: '#C9CFD8' },
  midText: { fontSize: 10, fontWeight: '700', color: nx.muted },
  // Two by two, so each name fits in full.
  facts: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 9, columnGap: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#EEF0F4' },
  fact: { flexBasis: '45%', flexGrow: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 7 },
  factTile: { width: 28, height: 28, borderRadius: 9, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  factValue: { fontSize: 14, fontWeight: '800', lineHeight: 18, color: INK },
  seam: { position: 'absolute', left: R, right: R, top: -1, zIndex: 1, flexDirection: 'row', justifyContent: 'space-between' },
  seamDash: { width: 7, height: 2, borderRadius: 1, backgroundColor: '#D5DAE1' },
  stub: { borderRadius: R, backgroundColor: nx.white, paddingHorizontal: 13, paddingTop: 11, paddingBottom: 12, gap: 9 },
  barcode: { flexDirection: 'row', height: 20, overflow: 'hidden' },
  stubRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  amount: { fontSize: 25, fontWeight: '900', letterSpacing: -0.8, lineHeight: 30, color: nx.red },
  decline: { width: 44, height: 46, borderRadius: 13, borderWidth: 1.5, borderColor: '#D8DFE9', alignItems: 'center', justifyContent: 'center', backgroundColor: nx.white },
  accept: { minWidth: 128, height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 14, borderRadius: 13, backgroundColor: GREEN },
  acceptText: { fontSize: 14.5, fontWeight: '800', color: nx.white },
});
