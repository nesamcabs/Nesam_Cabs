// The Drive page: a full-screen map with the driver's car on it. One line on top holds the car
// button (trip types on / off), the duty slider (the same duty status as everywhere else) and Go-To
// (heading somewhere: only duties on the way are offered, and a card under the line says so). A panel opens from the bottom for a trip in progress or when something is still missing for orders; a live local or
// rental request takes over the whole screen instead (components/IncomingRequest). On Duty is all a driver does for Local
// and Rental orders (hooks/usePresence, hooks/useDutyKeeper, services/dutySwitch). An online driver is shown
// on riders' maps (services/riderVisibility.ts), and the line under the slider says whether they are.
// The map follows the car until the driver drags it away; "Re-centre" brings it back. With no GPS fix it shows the region and
// no car, and says what is wrong with the location and how to put it right (it also looks again by itself).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { NxMapScreen, useShell } from './Shell';
import { DutySlider, PILL_INSET, TOP_HEIGHT, TOP_PILL_WIDTH } from './DutySlider';
import { DriveCarIcon } from './DriveCarIcon';
import { TripTypesDialog } from './TripTypesDialog';
import { GoToDialog } from './GoToDialog';
import { GoToLapFace } from './GoToLapFace';
import { GoToHeadingCard } from './GoToHeadingCard';
import { BusyAreas } from './BusyAreas';
import { goToPlace, updateDrivePrefs, useDrivePrefs } from '../../services/drivePrefs';
import { haversineKm, ROAD_FACTOR } from '../../utils/geo';
import { TRIP_NAMES } from '../../utils/tripName';
import { LiveMap, type MapData } from './LiveMap';
import { NxButton, NxInfo, placeName } from './primitives';
import { NxSwipe } from './Swipe';
import { TimeNotch, DutyRoute } from './DutyNotch';
import { StartContact } from './StartContact';
import { arrivalWindow, tripIsActive } from './tripFormat';
import { openOnDrive } from '../../services/driveTrip';
import { runningDuty } from '../../services/dutySwitch';
import { retryDuty, useDutyState } from '../../services/dutyState';
import { openDutySelfie } from '../../navigation/openDutySelfie';
import { pingDuty } from '../../services/localDutyService';
import { DutyPayBar } from './DutyPay';
import { useDriverData } from '../../context/DriverData';
import { useFocusedNow } from '../../hooks/useNow';
import { usePresence } from '../../hooks/usePresence';
import { useRiderVisibility } from '../../services/riderVisibility';
import { getCurrentPosition, getLocationPermission, watchPosition, type DevicePosition, type LocationErrorKind } from '../../services/locationService';
import type { TripDetails } from '../../types/driver';
import { formatTime12 } from '../../utils/time';
import { shownAt } from '../../utils/reporting';
import { nx } from '../../theme/nx';

/** What the map shows until the phone gives a position: the region, with no car on it. */
const REGION = { lat: 10.9, lng: 78.4, zoom: 7 };
const BLUE = '#2563EB';
/** How often the location is tried again while it is not working. */
const GPS_RETRY_MS = 15000;
const DUTY_PING_MS = 60000;
const WEB = Platform.OS === 'web';
const NO_SIGNAL = { title: 'No GPS signal', text: 'Move to an open area. Trying again.', action: 'Retry' };
const ALLOW_IN_BROWSER = 'Allow it from the icon in the address bar, then retry.';
const GPS_NOTICE: Record<LocationErrorKind, { title: string; text: string; action: string }> = {
  denied: { title: 'Location is not allowed', text: WEB ? ALLOW_IN_BROWSER : 'Allow it to see your car on the map.', action: WEB ? 'Retry' : 'Allow' },
  blocked: { title: 'Location is blocked', text: WEB ? ALLOW_IN_BROWSER : 'Allow it for NESAM Driver in Settings.', action: WEB ? 'Retry' : 'Settings' },
  disabled: { title: 'GPS is switched off', text: 'Turn on your phone’s location.', action: 'Retry' },
  unavailable: NO_SIGNAL,
  timeout: NO_SIGNAL,
};
const TZ = 'Asia/Kolkata';
const dayKey = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ });

/** "Today", "Tomorrow", else "21 Nov". */
export function dutyDay(d: Date | null | undefined, now: number): string {
  if (!d) return '';
  if (dayKey(d) === dayKey(new Date(now))) return 'Today';
  if (dayKey(d) === dayKey(new Date(now + 24 * 3600000))) return 'Tomorrow';
  return d.toLocaleDateString('en-IN', { timeZone: TZ, day: '2-digit', month: 'short' });
}

/** "6:00 PM · Madurai → Theni" (a rental has no drop). */
export function dutyLine(t: TripDetails): string {
  const at = shownAt(t);
  const time = at ? formatTime12(at) : '';
  const from = placeName(t.pickup.address);
  const to = t.localMode === 'rental' || !t.drop.address ? '' : placeName(t.drop.address);
  return [time, to ? `${from} → ${to}` : from].filter(Boolean).join(' · ');
}

export function DriveHome() {
  const navigation = useNavigation();
  const focused = useIsFocused();
  const { notify } = useShell();
  const { account, nextTrip, upcomingTrips, activeTrip, requestsPaused, unreadCount, shifts, shiftsLoaded, refreshShifts, vehicleMissing, dutyTypesOff: typesOff, autoOrBike, offersError, rules } = useDriverData();
  // On the narrowest phones Go-To keeps only its icon, so the top line still fits.
  const narrow = useWindowDimensions().width < 360;
  const { driver } = account;
  const presence = usePresence(notify);
  const riders = useRiderVisibility();
  const fleet = !!driver.vendorId;
  // Ticks every second only while the Drive page is in front.
  const now = useFocusedNow(1000);
  const [fix, setFix] = useState<DevicePosition | null>(null);
  const [recentre, setRecentre] = useState(0);
  const [gps, setGps] = useState<LocationErrorKind | null>(null);
  const [gpsAttempt, setGpsAttempt] = useState(0);
  const [following, setFollowing] = useState(true);
  const [locating, setLocating] = useState(false);
  const [panel, setPanel] = useState<'types' | 'goto' | null>(null);
  const prefs = useDrivePrefs(driver.id);
  const heading = fleet ? null : goToPlace(prefs);
  const localPaused = typesOff.includes('Local');
  const rentalPaused = typesOff.includes('Rental');
  const bothLocalPaused = localPaused && rentalPaused;
  const fleetAlert = fleet && (driver.fleetSuspended || !!vehicleMissing);
  const shownTypes = autoOrBike ? TRIP_NAMES.filter((n) => n === 'Local' || n === 'Rental') : TRIP_NAMES;
  const offCount = shownTypes.filter((n) => typesOff.includes(n)).length;
  const activeTypesCount = shownTypes.length - offCount;
  const carButtonLabel = fleet
    ? offCount
      ? `Fleet drive controls, ${activeTypesCount} of ${shownTypes.length} duty types on`
      : 'Fleet drive controls'
    : offCount
      ? `Trip types, ${activeTypesCount} of ${shownTypes.length} on`
      : 'Trip types';

  const toggleOnline = () => {
    if (presence.locked) return notify('error', 'Finish your current trip before changing your duty status.');
    return void presence.toggle().then(() => undefined);
  };
  // The car follows the phone while this page is on screen.
  useEffect(() => {
    if (!focused) return undefined;
    return watchPosition(
      (p) => {
        setFix(p);
        setGps(null);
      },
      (e) => setGps(e.kind),
    );
  }, [focused, gpsAttempt]);

  // While the location is not working, look again now and then and when the driver comes back to the app.
  useEffect(() => {
    if (!focused || !gps) return undefined;
    const again = async () => {
      // A refused permission is not asked for again by itself (the phone would prompt over and over): wait until it is given.
      if ((gps === 'denied' || gps === 'blocked') && (await getLocationPermission().catch(() => 'denied')) !== 'granted') return;
      setGpsAttempt((n) => n + 1);
    };
    const timer = setInterval(() => void again(), GPS_RETRY_MS);
    const back = AppState.addEventListener('change', (state) => {
      if (state === 'active') void again();
    });
    return () => {
      clearInterval(timer);
      back?.remove();
    };
  }, [focused, gps]);

  // A fleet partner can plan or end a duty from their panel: look again each time the page is shown.
  useEffect(() => {
    if (focused) refreshShifts();
  }, [focused, refreshShifts]);

  // While on duty the position goes to the duty about once a minute: its area follows the driver.
  const dutyId = presence.online ? runningDuty(shifts, now)?.id ?? null : null;
  const lastFix = useRef<DevicePosition | null>(null);
  useEffect(() => {
    lastFix.current = fix;
  }, [fix]);
  const hasFix = !!fix;
  useEffect(() => {
    if (!focused || !dutyId || !hasFix) return undefined;
    const send = () => {
      const p = lastFix.current;
      if (p) void pingDuty(dutyId, { lat: p.lat, lng: p.lng, accuracy: p.accuracy }).catch(() => undefined);
    };
    send();
    const timer = setInterval(send, DUTY_PING_MS);
    return () => clearInterval(timer);
  }, [focused, dutyId, hasFix]);
  // On duty but orders cannot reach the driver yet: the app is putting it right (hooks/useDutyKeeper), or says what it
  // needs. Nothing to say while Local and Rental are both switched off.
  const readiness = useDutyState();
  const notReady = presence.online && shiftsLoaded && !dutyId && !bothLocalPaused;

  const live = !!fix;
  const data = useMemo<MapData>(
    () => ({
      // The arrow shows which way the car is going, only while it moves (a parked phone's heading wanders).
      me: fix ? { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, heading: (fix.speed ?? 0) > 1.5 ? fix.heading : null } : null,
      markers: [], lines: [], area: null, view: REGION, fitKey: `${live ? 'gps' : 'region'}|${recentre}`, meStyle: 'car', plain: true, follow: true,
    }),
    [fix, live, recentre],
  );

  // Re-centre at once on the position in hand, then read a fresh one.
  const locate = async () => {
    setRecentre((n) => n + 1);
    if (locating) return;
    setLocating(true);
    try {
      setFix(await getCurrentPosition(8000));
      setGps(null);
      // The watch that failed has ended: start it again, so the car keeps moving.
      if (gps) setGpsAttempt((n) => n + 1);
    } catch (e) {
      const kind = (e as { kind?: LocationErrorKind }).kind;
      if (kind) setGps(kind);
      notify('error', e instanceof Error && e.message ? e.message : 'Could not get your location.');
    } finally {
      setLocating(false);
    }
  };

  // Only rejected documents are flagged here: nothing is said while they are in review.
  const doc = driver.docStatus === 'Rejected';
  // A duty in progress is named in the bottom panel; the card on top is only for a different duty.
  const held = activeTrip && requestsPaused !== false ? activeTrip : null;
  // The start slider comes as soon as the start window opens (3 hours before), which is earlier than the duty begins to
  // hold the driver. It stays for 3 hours past the pickup time. Local and Rental rides have no window.
  const startable = rules
    ? (upcomingTrips ?? []).find((t) => t.status === 'Assigned' && !tripIsActive(t) && !t.localMode && !!t.pickupAt && now - t.pickupAt.getTime() <= 3 * 3600000 && arrivalWindow(t, rules, now).open)
    : undefined;
  const paused = held && tripIsActive(held) ? held : startable ?? held;
  const topDuty = nextTrip && nextTrip.id !== paused?.id ? nextTrip : null;
  // Until the trip has started the panel carries the start slider; the start steps then take over this tab (screens/DriveScreen).
  const toStart = !!paused && paused.subStatus !== 'Trip Started';
  const startWindow = paused && toStart ? arrivalWindow(paused, rules, now) : null;
  const pausedAt = paused ? shownAt(paused) : null;

  // A passing loss of signal after a good fix is not worth a banner: the last position stays on the map.
  const problem = gps && !(fix && (gps === 'unavailable' || gps === 'timeout')) ? GPS_NOTICE[gps] : null;
  const searching = !fix && !gps;

  // Under the top line while online: who assigns the trips, or whether riders can see the car.
  const status = !presence.online || activeTrip ? null
    : fleet ? { text: autoOrBike ? `${driver.vendorName || 'Your fleet'} assigns your trips. They appear here, and in My Trips under Profile.` : `${driver.vendorName || 'Your fleet'} assigns your trips, and you can accept open duties for them. All appear in My Trips.`, color: nx.muted }
    : { text: riders.state === 'visible' ? 'Riders nearby can see your vehicle.' : riders.state === 'hidden' ? `Riders cannot see you. ${riders.reason}` : 'Sharing your location with riders…', color: riders.state === 'visible' ? nx.green : riders.state === 'hidden' ? nx.amber : nx.muted };

  const overlay = (
    <>
      {/* One size for all: two round buttons (trip types / fleet controls, notifications) and two equal pills (duty switch, Go-To). */}
      <View style={[styles.card, styles.topBar]}>
        <Pressable onPress={() => setPanel('types')} style={({ pressed }) => [styles.card, styles.flat, styles.carButton, styles.carButtonLight, styles.outlined, pressed && { opacity: 0.88 }]} accessibilityRole="button" accessibilityLabel={carButtonLabel}>
          <DriveCarIcon moving={focused} localOnly={autoOrBike} />
          {offCount ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{activeTypesCount}</Text>
            </View>
          ) : fleetAlert ? (
            <View style={[styles.badge, { backgroundColor: driver.fleetSuspended ? nx.red : nx.amber }]}>
              <Text style={styles.badgeText}>!</Text>
            </View>
          ) : null}
        </Pressable>
        <DutySlider on={presence.online} onTrip={!!activeTrip} busy={presence.busy || (notReady && readiness.phase === 'starting')} notReady={notReady} onToggle={toggleOnline} />
        <View style={styles.topEnd}>
          {/* A car laps the button's edge: white while off, red while heading somewhere. */}
          <Pressable onPress={() => setPanel('goto')} style={({ pressed }) => [styles.card, styles.flat, styles.goTo, narrow && styles.goToNarrow, pressed && { opacity: 0.88 }]} accessibilityRole="button" accessibilityLabel={heading ? `Go-To on, heading to ${heading.name}` : 'Go-To saved locations'}>
            {heading ? <View style={styles.goToOn} /> : null}
            <GoToLapFace on={!!heading} width={narrow ? TOP_HEIGHT : TOP_PILL_WIDTH} height={TOP_HEIGHT} moving={focused} />
            {narrow ? null : <Text style={[styles.goToText, heading && { color: nx.white }]} numberOfLines={1}>Go-To</Text>}
          </Pressable>
          <Pressable onPress={() => navigation.navigate('Notifications')} style={({ pressed }) => [styles.card, styles.flat, styles.bell, styles.outlined, pressed && { opacity: 0.88 }]} accessibilityRole="button" accessibilityLabel={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}>
            <NxIcon name="bell" size={18} color={nx.ink} strokeWidth={2.2} />
            {unreadCount ? (
              <View style={[styles.badge, { backgroundColor: nx.red }]}>
                <Text style={styles.badgeText}>{unreadCount > 9 ? '9+' : unreadCount}</Text>
              </View>
            ) : null}
          </Pressable>
        </View>
      </View>
      <DutyPayBar />
      {heading ? (
        <GoToHeadingCard
          name={heading.name}
          km={fix ? Math.max(1, Math.round(haversineKm(fix, heading) * ROAD_FACTOR)) : undefined}
          moving={focused}
          onStop={() => void updateDrivePrefs(driver.id, (p) => ({ ...p, goTo: '' }))}
        />
      ) : null}
      {status ? (
        <View style={[styles.card, styles.note]} accessibilityLiveRegion="polite">
          <Text style={[styles.noteText, { color: status.color }]}>{status.text}</Text>
        </View>
      ) : null}
      {/* Where the bookings are coming from now. A fleet driver's trips come from the fleet, so it is not for them. */}
      <BusyAreas active={focused && presence.online && !activeTrip && !fleet && !bothLocalPaused} here={fix} />
      {doc ? (
        <View style={[styles.card, styles.note, { backgroundColor: nx.redSoft }]}>
          <NxIcon name="alert" size={13} color={nx.red} />
          <Text style={[styles.noteText, { color: nx.red }]}>Documents: Action needed</Text>
        </View>
      ) : null}
      {problem ? (
        <View style={[styles.card, styles.gps]} accessibilityRole="alert">
          <View style={styles.gpsIcon}>
            <NxIcon name="alert" size={18} color={nx.amber} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.gpsTitle}>{problem.title}</Text>
            <Text style={styles.gpsText}>{problem.text}</Text>
          </View>
          <Pressable
            onPress={() => (problem.action === 'Settings' ? void Linking.openSettings() : void locate())}
            style={({ pressed }) => [styles.gpsButton, pressed && { opacity: 0.85 }]}
            accessibilityRole="button"
            accessibilityLabel={problem.action === 'Settings' ? 'Open the location settings' : 'Try the location again'}
          >
            {locating ? <ActivityIndicator size="small" color={nx.white} /> : <Text style={styles.gpsButtonText}>{problem.action}</Text>}
          </Pressable>
        </View>
      ) : null}
      {searching ? (
        <View style={[styles.card, styles.searching]} accessibilityLiveRegion="polite">
          <ActivityIndicator size="small" color={BLUE} />
          <Text style={styles.searchingText}>Finding your location…</Text>
        </View>
      ) : null}
      {topDuty ? (
        <Pressable
          onPress={() => navigation.navigate('TripFlow', { bookingId: topDuty.id })}
          style={({ pressed }) => [styles.card, styles.duty, pressed && { opacity: 0.92 }]}
          accessibilityRole="button"
          accessibilityLabel={`${tripIsActive(topDuty) ? 'Current duty' : 'Next assigned duty'}, ${dutyDay(shownAt(topDuty), now)}. ${dutyLine(topDuty)}. View`}
        >
          <View style={styles.dutyIcon}>
            <NxIcon name="calendar" size={18} color={nx.red} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.dutyLabel} numberOfLines={1}>
              {tripIsActive(topDuty) ? 'Current duty' : 'Next assigned duty'}
              {topDuty.pickupAt ? ` · ${dutyDay(shownAt(topDuty), now)}` : ''}
            </Text>
            <Text style={styles.dutyLine} numberOfLines={1}>
              {dutyLine(topDuty)}
            </Text>
          </View>
          <Text style={styles.dutyView}>View ›</Text>
        </Pressable>
      ) : null}
    </>
  );

  const centred = following && live;
  const floating = (
    <Pressable
      onPress={() => void locate()}
      style={({ pressed }) => [styles.card, styles.locate, pressed && { opacity: 0.9 }]}
      accessibilityRole="button"
      accessibilityLabel="Centre the map on my location"
      accessibilityState={{ selected: centred, busy: locating }}
    >
      {locating ? <ActivityIndicator size="small" color={BLUE} /> : <NxIcon name="locate" size={22} color={centred ? BLUE : nx.ink} />}
      {live && !following ? <Text style={styles.recentreText}>Re-centre</Text> : null}
    </Pressable>
  );

  return (
    <>
      <NxMapScreen
        map={({ inset }) => <LiveMap data={data} inset={inset} onFollowChange={setFollowing} fill label="Drive map" />}
        overlay={overlay}
        floating={floating}
        notch={paused && toStart && pausedAt ? <TimeNotch day={dutyDay(pausedAt, now)} time={formatTime12(pausedAt)} /> : undefined}
      >
        {paused ? (
          <>
            <DutyRoute
              label={tripIsActive(paused) ? 'Duty in progress' : 'Your duty'}
              running={tripIsActive(paused)}
              from={placeName(paused.pickup.address)}
              to={paused.localMode === 'rental' || !paused.drop.address ? '' : placeName(paused.drop.address)}
            />
            {requestsPaused !== false ? <Text style={[styles.readyNote, styles.centred]}>Local requests are paused while you are on this duty.</Text> : null}
            {toStart ? <StartContact trip={paused} now={now} /> : null}
            {toStart ? (
              <>
                {/* Narrower than the panel, centred. */}
                <View style={styles.startSlide}>
                  <NxSwipe
                    key={paused.id}
                    label="Slide to Start Trip"
                    tone="green"
                    pill
                    ignition
                    shortLabel="Start Trip"
                    subLabel="Slide to begin"
                    disabled={!startWindow?.open}
                    onCommit={async () => {
                      openOnDrive(paused.id);
                      // The knob goes back, ready for the next time this page is shown.
                      return false;
                    }}
                  />
                </View>
                {startWindow && !startWindow.open && startWindow.opensAt ? <Text style={[styles.readyNote, styles.centred]}>{`Trip start opens ${dutyDay(startWindow.opensAt, now)} at ${formatTime12(startWindow.opensAt)}.`}</Text> : null}
              </>
            ) : (
              <NxButton title="Resume duty" trailingIcon="arrow" onPress={() => openOnDrive(paused.id)} style={{ marginTop: 16 }} />
            )}
          </>
        ) : notReady ? (
          <>
            {offersError ? (
              <NxInfo tone="red" icon="alert" style={{ marginTop: 0, marginBottom: 12 }}>
                {`Couldn't load bookings. ${offersError}`}
              </NxInfo>
            ) : null}
            {readiness.phase === 'selfie' ? (
              <>
                <Text style={styles.readyNote}>One selfie and orders start ringing.</Text>
                <NxButton title="Take selfie" trailingIcon="arrow" onPress={() => openDutySelfie(readiness.shiftId)} style={{ marginTop: 12 }} />
              </>
            ) : readiness.phase === 'blocked' ? (
              <>
                <View style={styles.blockedBox} accessibilityRole="alert">
                  <NxIcon name="alert" size={18} color={nx.amber} />
                  <Text style={styles.blockedTitle}>Orders can't reach you yet</Text>
                  {(() => {
                    const plate = /vehicle ([A-Z0-9 ]{6,14}) to your account/i.exec(readiness.reason || '')?.[1];
                    return plate ? (
                      <>
                        <Text style={styles.blockedPlate}>{plate}</Text>
                        <Text style={styles.blockedText}>is not linked to your account. Ask NESAM to link and approve it, then try again.</Text>
                      </>
                    ) : (
                      <Text style={styles.blockedText}>{readiness.reason}</Text>
                    );
                  })()}
                </View>
                <NxButton title="Try again" trailingIcon="arrow" onPress={retryDuty} style={{ marginTop: 12 }} />
              </>
            ) : (
              <Text style={styles.readyNote} accessibilityLiveRegion="polite">Getting you ready for orders…</Text>
            )}
          </>
        ) : presence.online && bothLocalPaused ? (
          <>
            <Text style={styles.readyNote}>
              {fleet
                ? `The NESAM office has switched off Local and Rental orders for you. Fleet-assigned trips still arrive in My Trips${autoOrBike ? ' under Profile' : ''}.`
                : 'Local and Rental orders are paused in Trip types.'}
            </Text>
            <NxButton
              title={fleet ? 'See my duty types' : 'Open Trip types'}
              variant="secondary"
              compact
              onPress={() => setPanel('types')}
              style={{ marginTop: 12 }}
            />
          </>
        ) : offersError ? (
          <NxInfo tone="red" icon="alert" style={{ marginTop: 0 }}>
            {`Couldn't load bookings. ${offersError}`}
          </NxInfo>
        ) : (
          <Text style={styles.readyNote}>
            {!presence.online
              ? 'Go on duty to get Local and Rental requests.'
              : localPaused
                ? 'On duty: Rental requests ring here (Local paused).'
                : rentalPaused
                  ? 'On duty: Local requests ring here (Rental paused).'
                  : 'On duty: Local and Rental requests ring here.'}
          </Text>
        )}
      </NxMapScreen>
      {panel === 'types' ? (
        <TripTypesDialog driverId={driver.id} onClose={() => setPanel(null)} />
      ) : null}
      {panel === 'goto' ? <GoToDialog driverId={driver.id} canHead={!fleet} onClose={() => setPanel(null)} /> : null}
    </>
  );
}

const SHADOW = { shadowColor: '#162033', shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 5 } as const;

const styles = StyleSheet.create({
  card: { backgroundColor: nx.white, ...SHADOW },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 10 },
  services: { flexDirection: 'row', gap: 5, flexShrink: 1, flexWrap: 'wrap' },
  service: { paddingHorizontal: 9, minHeight: 35, borderRadius: 7, borderWidth: 1, borderColor: nx.line, alignItems: 'center', justifyContent: 'center' },
  serviceOn: { backgroundColor: nx.redSoft, borderColor: '#EFD3DC' },
  serviceText: { fontSize: 11, fontWeight: '600', color: '#4B5563' },
  duty: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 58, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16 },
  dutyIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  dutyLabel: { fontSize: 10.5, color: nx.muted },
  dutyLine: { fontSize: 13, fontWeight: '700', color: nx.ink, marginTop: 1 },
  dutyView: { fontSize: 11.5, fontWeight: '600', color: nx.muted },
  locate: { flexDirection: 'row', minWidth: 48, height: 48, borderRadius: 24, paddingHorizontal: 13, gap: 7, alignItems: 'center', justifyContent: 'center' },
  recentreText: { fontSize: 13, fontWeight: '700', color: nx.ink },
  gps: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 16, borderWidth: 1, borderColor: '#F4DB9B' },
  gpsIcon: { width: 34, height: 34, borderRadius: 10, backgroundColor: nx.amberSoft, alignItems: 'center', justifyContent: 'center' },
  gpsTitle: { fontSize: 13, fontWeight: '700', color: nx.ink },
  gpsText: { fontSize: 11.5, lineHeight: 16, color: nx.muted, marginTop: 1 },
  gpsButton: { minWidth: 72, minHeight: 38, paddingHorizontal: 12, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.ink },
  gpsButtonText: { fontSize: 12.5, fontWeight: '700', color: nx.white },
  searching: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 40, paddingHorizontal: 14, borderRadius: 20 },
  searchingText: { fontSize: 12.5, fontWeight: '600', color: nx.ink },
  // One white box behind the top line. It reaches a little into the page gutter so all four controls still fit.
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, padding: 6, marginHorizontal: -4, borderRadius: 18 },
  // Inside that box the buttons drop their own shadows; the white ones get a thin line instead.
  flat: { shadowOpacity: 0, elevation: 0 },
  outlined: { borderWidth: 1, borderColor: nx.line },
  topEnd: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bell: { width: TOP_HEIGHT, height: TOP_HEIGHT, borderRadius: TOP_HEIGHT / 2, alignItems: 'center', justifyContent: 'center' },
  // The trip-types button: a round red button with the settings sliders.
  carButton: { width: TOP_HEIGHT, height: TOP_HEIGHT, borderRadius: TOP_HEIGHT / 2, backgroundColor: nx.red, alignItems: 'center', justifyContent: 'center' },
  // The owner's button is white, so the red cab on it stands out; a fleet driver keeps the red one with its shield.
  carButtonLight: { backgroundColor: nx.white },
  badge: { position: 'absolute', top: -6, right: -6, minWidth: 19, height: 19, paddingHorizontal: 4, borderRadius: 10, borderWidth: 1.5, borderColor: nx.white, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.ink },
  badgeText: { fontSize: 10, lineHeight: 14, fontWeight: '800', color: nx.white },
  // The pin and the car's road are drawn behind; the word starts clear of the pin.
  goTo: { flexDirection: 'row', alignItems: 'center', paddingLeft: 46, width: TOP_PILL_WIDTH, height: TOP_HEIGHT, borderRadius: TOP_HEIGHT / 2 },
  goToNarrow: { width: TOP_HEIGHT, paddingLeft: 0 },
  // The red while heading: the same size as the outline, and as the duty button.
  goToOn: { position: 'absolute', top: PILL_INSET, right: PILL_INSET, bottom: PILL_INSET, left: PILL_INSET, borderRadius: TOP_HEIGHT / 2 - PILL_INSET, backgroundColor: nx.red },
  goToText: { fontSize: 13, fontWeight: '800', color: nx.ink },
  note: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  noteText: { flexShrink: 1, fontSize: 11, fontWeight: '600', textAlign: 'center' },
  readyNote: { fontSize: 12.5, lineHeight: 18, color: nx.muted, marginTop: 6, textAlign: 'center' },
  centred: { textAlign: 'center' },
  // The Start Trip slider is narrower than the panel, in the middle.
  startSlide: { alignSelf: 'center', width: '78%', minWidth: 230, maxWidth: 300 },
  blockedBox: { backgroundColor: nx.amberSoft, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 16, alignItems: 'center', gap: 4 },
  blockedTitle: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: nx.amber, textAlign: 'center' },
  blockedPlate: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: nx.ink, letterSpacing: 0.6, textAlign: 'center' },
  blockedText: { fontSize: 12.5, lineHeight: 18, color: nx.amber, textAlign: 'center' },
});
