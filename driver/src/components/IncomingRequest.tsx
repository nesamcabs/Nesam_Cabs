// A live local or rental duty takes over the screen, whichever page is open: it rings and vibrates for 30 seconds with
// Accept / Decline, like a ride request. Which duty rings, and when, is decided by utils/dispatch. Owner drivers and vendor
// drivers, for the duties they may take themselves, while online and free. Accept takes the duty on the server
// (claimMarketplaceDuty); Decline or running out of time moves to the next one.
import { partnerRules } from '../utils/partnerRules';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, StyleSheet, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { Text } from './nx/Text';
import { NxIcon } from './nx/Icon';
import { DutyDialog, RefusalBox } from './nx/Duties';
import { DropTripCard } from './nx/DropTripCard';
import type { RideRequests } from './NotificationPopups';
import { useShell } from './nx/Shell';
import { useDriverData } from '../context/DriverData';
import { useNow } from '../hooks/useNow';
import { useOwnPosition } from '../hooks/useOwnPosition';
import { afterAccept } from '../navigation/afterAccept';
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
  const { account, offers, canBid } = useDriverData();
  const { driver, vehicle } = account;
  const prefs = useDrivePrefs(driver.id);
  const owner = !driver.vendorId;
  const mayBid = canBid ?? owner;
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

  // The server refused this request: the reason stays on the sheet, with no ringing or countdown, until the driver closes it.
  const [refusal, setRefusal] = useState({ id: '', why: '' });
  const refused = refusal.id === requestId ? refusal.why : '';

  // The countdown restarts for each request (and after the details dialog closes); state is derived while rendering.
  const timerKey = asking && request && !refused ? missKey(request) : '';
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

  const accept = async (o: MarketplaceOffer) => {
    if (accepting) return;
    setAccepting(true);
    try {
      await acceptMarketplaceTrip(driver, vehicle.vehicleNumber, o);
      setSkipped((l) => [...l, o.id]);
      notify('ok', 'Duty assigned. Take the vehicle photos before you head to the pickup.');
      afterAccept(o);
    } catch (e) {
      const why = e instanceof DriverActionError ? e.message : describeError(e, 'This duty is no longer available.');
      setRefusal({ id: o.id, why });
      // The toast is for when the sheet has already gone (the duty left the list).
      notify('error', why);
    } finally {
      setAccepting(false);
    }
  };
  const decline = (o: MarketplaceOffer) => {
    setSkipped((l) => [...l, o.id]);
    // Closing a refused request is not the driver declining it.
    if (refused) return;
    notify('ok', 'Request declined. You are still online.');
    // A priority offer is declined on the server too: it is not offered again in this cycle, and when the whole first group
    // declines the duty opens to the other drivers at once.
    if (o.priority) void declineDispatchOffer(o).catch(() => undefined);
  };

  return (
    <>
      {asking ? (
        <Modal supportedOrientations={['portrait', 'landscape']} visible transparent animationType="slide" statusBarTranslucent onRequestClose={() => decline(request)}>
          <View style={styles.backdrop} accessibilityViewIsModal>
            <RequestSheet
              fleet={!owner}
              offer={request}
              mayBid={mayBid}
              left={left}
              away={isValidLatLng(here) && isValidLatLng(request.pickup) ? haversineKm(here, request.pickup) : null}
              busy={accepting}
              refused={refused}
              onDecline={() => decline(request)}
              onAccept={() => (request.mode === 'bid_review' && mayBid ? setDetail(request) : void accept(request))}
              onDetails={() => setDetail(request)}
            />
          </View>
        </Modal>
      ) : null}
      <DutyDialog offer={detail} onClose={() => setDetail(null)} onAccepted={afterAccept} />
    </>
  );
}

// ── The request on screen ─────────────────────────────────────────────────
// A sheet at the foot of the screen, so the map stays in view: what rang, the car and the seconds left, a line that
// shortens as they pass (amber for the last five), the payout beside the pickup time, pickup (how far away) and drop with the
// drop trip card beside them (how long the ride takes, and its km), then Decline and a wide Accept.

const RED = '#D6162A';
const AMBER = '#F59E0B';
const ON_AMBER = '#1F1300';
const INK = nx.ink;
const SHEET_MAX = 480;
/** Used only when a duty carries no road time: the same town speed the customer app estimates with. */
const TOWN_KMPH = 24;
/** The browser's focus ring, which react-native styles cannot switch off ('none' is a web-only value). */
const NO_RING = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as ViewStyle) : null;

/** One end of the route: a round green mark for pickup, a square red one for the drop. */
function Stop({ drop, label, district, address }: { drop?: boolean; label: string; /** Read first, with the address small under it. */ district?: string; address: string }) {
  return (
    <View style={styles.stop}>
      <View style={[styles.mark, drop && styles.markDrop]}><View style={[styles.markCore, drop && styles.markCoreDrop]} /></View>
      <View style={styles.stopText}>
        <Text style={[styles.stopLabel, drop && { color: RED }]} numberOfLines={1}>{label}</Text>
        {district ? <Text style={styles.district} numberOfLines={1}>{district}</Text> : null}
        <Text style={district ? styles.addressSmall : styles.address} numberOfLines={2}>{address || '—'}</Text>
      </View>
    </View>
  );
}

/** The ride from pickup to drop: the booked road time, or one worked out from the km (marked ≈) when none came. */
function rideTime(minutes: number | undefined, km: number) {
  const m = Math.round(minutes || (km > 0 ? Math.max(1, (km / TOWN_KMPH) * 60) : 0));
  if (!m) return null;
  const said = m < 60 ? `${m} min` : [`${Math.floor(m / 60)} hr`, m % 60 ? `${m % 60} min` : ''].filter(Boolean).join(' ');
  return minutes ? { shown: said, said } : { shown: `≈${said}`, said: `about ${said}` };
}

function RequestSheet({ fleet, offer, mayBid, left, away, busy, refused, onDecline, onAccept, onDetails }: { /** A fleet driver is not shown the partner payout. */ fleet: boolean; offer: MarketplaceOffer; mayBid: boolean; left: number; away: number | null; busy: boolean; refused: string; onDecline: () => void; onAccept: () => void; onDetails: () => void }) {
  const { width } = useWindowDimensions();
  const rental = offer.tripType === 'Local Rental';
  const bid = offer.mode === 'bid_review' && mayBid;
  const pay = formatINR(offer.offeredPayout);
  // Before accepting, the booked pickup time; the reporting time shows once the ride is taken.
  const when = offer.pickupMs ? formatTime12(new Date(offer.pickupMs)) : 'Now';
  const distance = away == null ? '' : away < 1 ? 'under 1 km' : `${away < 10 ? Math.round(away * 10) / 10 : Math.round(away)} km`;
  const pack = rental ? offer.timePackage?.label || 'Package' : '';
  // The trip itself, shown on the card beside the route. A rental has no drop, so no road time.
  const tripKm = offer.distanceKm > 0 ? `${Math.round(offer.distanceKm)} km` : '';
  const ride = rental ? null : rideTime(offer.durationMin, offer.distanceKm);
  const car = (offer.carName || offer.vehicleCategory || 'Any').replace(/ or similar$/i, '');
  const share = Math.max(0, Math.min(1, left / partnerRules().requestScreenSeconds));
  const urgent = left <= 5;
  const label = bid ? 'Place bid' : `Accept ${rental ? 'rental' : 'ride'}`;
  return (
    <View style={[styles.sheet, { width: Math.min(SHEET_MAX, width) }, NO_RING]} focusable accessibilityRole="alert"
      accessibilityLabel={`${rental ? 'New rental' : 'New local ride'}. ${fleet ? '' : `${bid ? 'NESAM offer' : 'Your payout'} ${pay}. `}Pickup at ${when}${distance ? `, ${distance} away` : ''}.${ride ? ` Ride to drop ${ride.said}.` : ''}`}>
      <View style={styles.grab} />

      <View style={styles.chips}>
        <View style={styles.newChip}>
          <Text style={styles.newText} numberOfLines={1}>{rental ? 'New rental' : 'New local ride'}</Text>
        </View>
        <View style={styles.carChip}><Text style={styles.carText} numberOfLines={1}>{car}</Text></View>
        {refused ? null : (
          <View style={[styles.clock, urgent && { backgroundColor: AMBER }]} accessible accessibilityLabel={`${left} seconds left to answer`}>
            <NxIcon name="clock" size={13} color={urgent ? ON_AMBER : RED} strokeWidth={2.4} />
            <Text style={[styles.clockText, urgent && { color: ON_AMBER }]}>{`${left}s`}</Text>
          </View>
        )}
      </View>
      <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {refused ? null : <View style={[styles.trackFill, { width: `${share * 100}%` }, urgent && { backgroundColor: AMBER }]} />}
      </View>

      {offer.bookingId ? (
        <View style={styles.idTag}><Text style={styles.idText} numberOfLines={1}><Text style={styles.idName}>Booking ID: </Text>{offer.bookingId}</Text></View>
      ) : null}

      <Pressable onPress={onDetails} accessibilityRole="button" accessibilityLabel="Open ride details" style={({ pressed }) => pressed && { opacity: 0.85 }}>
        <View style={styles.pay}>
          {fleet ? null : (
            <View style={{ flexShrink: 1, minWidth: 0 }}>
              <Text style={styles.payLabel}>{bid ? 'NESAM OFFER' : 'YOUR PAYOUT'}</Text>
              <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>{pay}</Text>
            </View>
          )}
          <View style={[styles.trip, fleet && styles.tripAlone]}>
            <Text style={styles.tripMain} numberOfLines={2}>{pack || when}</Text>
            <Text style={styles.tripSub} numberOfLines={1}>{pack ? `Pickup ${when}` : 'Pickup time'}</Text>
          </View>
        </View>
        <View style={styles.route}>
          <View style={styles.stops}>
            <Stop label={distance ? `PICKUP • ${distance.toUpperCase()} AWAY` : 'PICKUP'} district={offer.pickup.district} address={offer.pickup.address} />
            <View style={styles.link} />
            <Stop drop label={rental ? 'RENTAL' : 'DROP'} district={rental ? undefined : offer.drop.district} address={rental ? 'Drive as the customer asks, within the package' : offer.drop.address} />
          </View>
          {ride ? <DropTripCard time={ride.shown} km={tripKm} label={`Ride to drop ${ride.said}${tripKm ? `, ${tripKm}` : ''}`} /> : null}
        </View>
      </Pressable>

      {refused ? <View style={styles.refusedBox}><RefusalBox title="You can't accept this duty" message={refused} /></View> : null}

      <View style={styles.buttons}>
        <Pressable onPress={onDecline} disabled={busy} accessibilityRole="button" accessibilityLabel={refused ? 'Close' : 'Decline'}
          style={({ pressed }) => [styles.decline, pressed && { backgroundColor: '#F3F4F6' }]}>
          <Text style={styles.declineText}>{refused ? 'Close' : 'Decline'}</Text>
        </Pressable>
        <Pressable onPress={onAccept} disabled={busy} accessibilityRole="button" accessibilityLabel={label}
          style={({ pressed }) => [styles.accept, pressed && { backgroundColor: nx.redDark }]}>
          {busy ? <ActivityIndicator color={nx.white} /> : <Text style={styles.acceptText} numberOfLines={1}>{label}</Text>}
        </Pressable>
      </View>
    </View>
  );
}

const sheetShadow = Platform.select({ web: { boxShadow: '0 -10px 34px rgba(8,12,22,0.25)' } as object, default: { shadowColor: '#000', shadowOpacity: 0.28, shadowRadius: 18, shadowOffset: { width: 0, height: -6 }, elevation: 14 } });

const styles = StyleSheet.create({
  // The map stays in view above the sheet: a light scrim, and the sheet at the foot of the screen.
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', backgroundColor: 'rgba(12,16,26,0.42)' },
  sheet: { backgroundColor: nx.white, borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 20, ...sheetShadow },
  grab: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: nx.fieldLine, marginBottom: 13 },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  newChip: { flexShrink: 0, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, backgroundColor: RED },
  newText: { fontSize: 12, lineHeight: 16, fontWeight: '800', textTransform: 'uppercase', color: nx.white },
  carChip: { flexShrink: 1, minWidth: 0, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 9, borderWidth: 1, borderColor: '#F8D3DA', backgroundColor: nx.redSoft },
  carText: { fontSize: 12, lineHeight: 16, fontWeight: '800', color: RED },
  clock: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 5, borderRadius: 20, backgroundColor: nx.redSoft },
  clockText: { fontSize: 13, lineHeight: 17, fontWeight: '900', color: RED, fontVariant: ['tabular-nums'] },
  track: { height: 4, borderRadius: 2, backgroundColor: nx.redBar, overflow: 'hidden', marginTop: 12, marginBottom: 12 },
  trackFill: { height: '100%', borderRadius: 2, backgroundColor: RED },
  pay: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 15, paddingVertical: 12, borderRadius: 14, borderWidth: 1, borderColor: nx.redBar, backgroundColor: '#FFF8F9', marginBottom: 14 },
  payLabel: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8, color: nx.muted },
  amount: { fontSize: 29, lineHeight: 35, fontWeight: '900', letterSpacing: -0.8, color: INK },
  trip: { flexShrink: 1, minWidth: 0, alignItems: 'flex-end' },
  tripAlone: { flex: 1, alignItems: 'center' },
  tripMain: { fontSize: 15, lineHeight: 20, fontWeight: '800', color: INK, textAlign: 'right' },
  tripSub: { fontSize: 12, lineHeight: 16, color: nx.muted, marginTop: 2 },
  stop: { flexDirection: 'row', gap: 12 },
  stopText: { flex: 1, minWidth: 0 },
  mark: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#DDF2E7', alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  markDrop: { borderRadius: 6, backgroundColor: nx.redFill },
  markCore: { width: 10, height: 10, borderRadius: 5, backgroundColor: nx.green },
  markCoreDrop: { borderRadius: 2, backgroundColor: RED },
  stopLabel: { fontSize: 10.5, lineHeight: 15, fontWeight: '800', letterSpacing: 0.8, color: nx.green },
  address: { fontSize: 14, lineHeight: 19, fontWeight: '700', color: INK, marginTop: 1 },
  district: { fontSize: 17, lineHeight: 22, fontWeight: '900', color: INK },
  addressSmall: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: nx.muted },
  idTag: { alignSelf: 'center', maxWidth: '100%', marginBottom: 10, paddingHorizontal: 12, paddingVertical: 3, borderRadius: 20, borderWidth: 1, borderColor: nx.fieldLine, backgroundColor: nx.white },
  idText: { fontSize: 11.5, lineHeight: 16, fontWeight: '800', color: '#000000' },
  idName: { fontWeight: '700' },
  link: { width: 2, height: 12, marginLeft: 9, marginVertical: 1, backgroundColor: nx.fieldLine },
  route: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stops: { flex: 1, minWidth: 0 },
  refusedBox: { marginTop: 14 },
  buttons: { flexDirection: 'row', gap: 11, marginTop: 16 },
  decline: { width: 108, height: 54, borderRadius: 15, borderWidth: 1.5, borderColor: nx.fieldLine, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center' },
  declineText: { fontSize: 14, fontWeight: '800', color: INK },
  accept: { flex: 1, height: 54, borderRadius: 15, backgroundColor: RED, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  acceptText: { fontSize: 16.5, fontWeight: '900', letterSpacing: 0.5, textTransform: 'uppercase', color: nx.white },
});
