// A live local or rental duty takes over the screen, whichever page is open: it rings and vibrates for 15 seconds with
// Accept / Decline, like a ride request. Which duty rings, and when, is decided by utils/dispatch. Owner-drivers only (a
// fleet driver's trips come from the fleet), while online and free. Accept takes the duty on the server
// (claimMarketplaceDuty); Decline or running out of time moves to the next one.
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './nx/Text';
import { NxIcon } from './nx/Icon';
import { NxBadge, NxButton, NxRouteStack } from './nx/primitives';
import { DutyDialog } from './nx/Duties';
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
import { categoryMatches } from '../utils/earnings';
import { takesDirectly } from '../utils/driverRole';
import { formatINR } from '../utils/format';
import { haversineKm, isValidLatLng } from '../utils/geo';
import { describeError } from '../utils/retry';
import { formatTime12 } from '../utils/time';
import { timePackageLine } from '../utils/timePackage';
import { nx } from '../theme/nx';

export const REQUEST_SECONDS = 15;

export function IncomingRequest() {
  const { notify } = useShell();
  const { account, offers } = useDriverData();
  const { driver, vehicle } = account;
  const prefs = useDrivePrefs(driver.id);
  const owner = !driver.vendorId;
  // "On Trip" is also what a driver with only a later booking shows; DriverData offers nothing while a trip is in hand.
  const online = driver.presenceStatus !== 'Offline';
  const now = useNow(1000);
  // Only duties this driver may accept themselves ring.
  const direct = offers.filter((o) => takesDirectly(driver, o));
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
  const ringing = online ? direct.filter((o) => !skipped.includes(o.id) && !skipped.includes(missKey(o)) && (o.priority ? isWantedNow(o, now) : (!owner || categoryMatches(o.vehicleCategory, vehicle.vehicleType)) && ringsNow(o, { now, here, headingThere }))) : [];
  // The request on screen stays until it is answered or gone; a newer duty waits its turn.
  const request = ringing.find((o) => o.id === shownId) ?? ringing[0] ?? null;
  const requestId = request?.id ?? '';
  if (requestId !== shownId) setShownId(requestId);
  const asking = !!request && !detail;

  // The countdown restarts for each request (and after the details dialog closes); state is derived while rendering.
  const timerKey = asking && request ? missKey(request) : '';
  const [timer, setTimer] = useState({ key: '', at: 0 });
  if (timer.key !== timerKey) setTimer({ key: timerKey, at: now });
  const left = Math.max(0, REQUEST_SECONDS - Math.floor((now - timer.at) / 1000));

  useEffect(() => {
    if (!timerKey) return undefined;
    const stop = startRinging();
    const t = setTimeout(() => {
      setSkipped((l) => [...l, timerKey]);
      notify('ok', 'Request expired. You are still online.');
    }, REQUEST_SECONDS * 1000);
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

function RequestCard({ offer, left, away, busy, onDecline, onAccept, onDetails }: { offer: MarketplaceOffer; left: number; away: number | null; busy: boolean; onDecline: () => void; onAccept: () => void; onDetails: () => void }) {
  const rental = offer.tripType === 'Local Rental';
  const bid = offer.mode === 'bid_review';
  const when = offer.pickupMs ? `Pickup ${formatTime12(new Date(offer.pickupMs))}` : 'Pickup now';
  return (
    <View style={styles.card} accessibilityRole="alert">
      <View style={styles.top}>
        <View style={styles.kind}>
          <NxIcon name={rental ? 'clock' : 'pin'} size={15} color={nx.white} />
          <Text style={styles.kindText}>{rental ? 'New rental' : 'New local ride'}</Text>
        </View>
        <View style={styles.timer}>
          <Text style={styles.timerText}>{left}s</Text>
        </View>
      </View>
      <View style={styles.track}>
        <View style={[styles.trackFill, { width: `${Math.min(100, (left / REQUEST_SECONDS) * 100)}%` }]} />
      </View>
      <View style={styles.price}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.small}>{bid ? 'NESAM offer' : 'Your payout'}</Text>
          <Text style={styles.amount}>{formatINR(offer.offeredPayout)}</Text>
        </View>
        <NxBadge label={offer.vehicleCategory || 'Any vehicle'} tone="neutral" icon="car" />
      </View>
      <Text style={styles.when}>
        {when}
        {away != null ? ` · ${away < 1 ? 'less than 1' : Math.round(away)} km away` : ''}
      </Text>
      <NxRouteStack pickup={offer.pickup.address} drop={rental ? '' : offer.drop.address} compact />
      {offer.timePackage ? <NxBadge label={timePackageLine(offer.timePackage)} tone="neutral" icon="clock" style={{ marginTop: 6 }} /> : null}
      <Pressable onPress={onDetails} hitSlop={6} accessibilityRole="button" style={styles.more}>
        <Text style={styles.moreText}>Details</Text>
      </Pressable>
      <View style={styles.actions}>
        <NxButton title="Decline" variant="secondary" onPress={onDecline} style={{ flex: 1 }} />
        <NxButton title={bid ? 'Place bid' : `Accept ${rental ? 'rental' : 'ride'}`} trailingIcon="arrow" loading={busy} onPress={onAccept} style={{ flex: 2 }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: 'rgba(17,21,30,0.72)' },
  card: { width: '100%', maxWidth: 480, backgroundColor: nx.white, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, paddingBottom: 26 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  kind: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 32, paddingHorizontal: 13, borderRadius: 16, backgroundColor: nx.red },
  kindText: { fontSize: 13, fontWeight: '800', color: nx.white },
  timer: { minWidth: 46, height: 32, paddingHorizontal: 8, borderRadius: 16, borderWidth: 2, borderColor: nx.red, alignItems: 'center', justifyContent: 'center' },
  timerText: { fontSize: 13, fontWeight: '800', color: nx.red },
  track: { height: 4, borderRadius: 4, backgroundColor: nx.redSoft, overflow: 'hidden', marginTop: 12 },
  trackFill: { height: '100%', backgroundColor: nx.red },
  price: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12 },
  small: { fontSize: 11, color: nx.muted },
  amount: { fontSize: 38, fontWeight: '800', letterSpacing: -1.2, color: nx.ink },
  when: { fontSize: 13, fontWeight: '700', color: nx.ink, marginTop: 2, marginBottom: 10 },
  more: { alignSelf: 'flex-end', marginTop: 4 },
  moreText: { fontSize: 12, fontWeight: '700', color: nx.red },
  actions: { flexDirection: 'row', gap: 10, marginTop: 12 },
});
