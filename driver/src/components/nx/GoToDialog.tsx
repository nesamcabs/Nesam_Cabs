// Go-To on the Drive page: the driver's saved places. A place is saved from the phone's position, from an address search
// (Google, through the booking server) or by moving a map under a pin ("Choose on map"). "Start" heads there, so only
// duties on the way are offered (utils/goTo); a place also opens in the map app for directions and can be deleted. A fleet
// driver's trips come from the fleet, so for them it is directions only. Saved on this phone only (services/drivePrefs).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxDialog } from './Dialog';
import { NxIcon } from './Icon';
import { LiveMap, type MapData } from './LiveMap';
import { NxButton, NxField, NxFormError, nxText } from './primitives';
import { goToPlace, isPinned, MAX_PLACES, updateDrivePrefs, useDrivePrefs, type GoPlace } from '../../services/drivePrefs';
import { getCurrentPosition, reverseCity } from '../../services/locationService';
import { addressAt, placeLine, searchPlaces, type FoundPlace } from '../../services/placeSearch';
import { mapsDirections } from '../../utils/geo';
import { describeError } from '../../utils/retry';
import { nx } from '../../theme/nx';

type LatLng = { lat: number; lng: number };
/** What the map shows when neither the phone's position nor a chosen place is known. */
const REGION = { lat: 10.9, lng: 78.4, zoom: 7 };
/** How long typing must pause before the address is searched. */
const SEARCH_DELAY_MS = 400;

/** A place the driver calls home gets the house icon. */
export const placeIcon = (name: string) => (/home|house|veedu|veetu|வீடு/i.test(name) ? 'home' : 'pin') as 'home' | 'pin';

export function GoToDialog({ driverId, onClose, canHead = true }: { driverId: string; onClose: () => void; /** False for a fleet driver, whose trips the fleet assigns. */ canHead?: boolean }) {
  const prefs = useDrivePrefs(driverId);
  const { places } = prefs;
  const headingId = canHead ? goToPlace(prefs)?.id ?? '' : '';
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  /** The point of the address, once it came from a search result or the map. Typing over the address forgets it. */
  const [spot, setSpot] = useState<LatLng | null>(null);
  const [found, setFound] = useState<FoundPlace[]>([]);
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState<'' | 'here' | 'typed' | 'map'>('');
  const [removing, setRemoving] = useState('');
  const [error, setError] = useState('');
  /** "Choose on map" is open, starting at this view. */
  const [picking, setPicking] = useState<(LatLng & { zoom: number }) | null>(null);
  const [centre, setCentre] = useState<LatLng | null>(null);
  const here = useRef<LatLng | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const query = useRef(0);

  // The phone's position, if it is given, ranks nearby results first and opens the map where the driver is.
  useEffect(() => {
    getCurrentPosition(8000).then((p) => { here.current = { lat: p.lat, lng: p.lng }; }).catch(() => undefined);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const typeAddress = (text: string) => {
    setAddress(text);
    setSpot(null);
    if (timer.current) clearTimeout(timer.current);
    const q = text.trim();
    const n = ++query.current;
    if (q.length < 3) {
      setFound([]);
      setLooking(false);
      return;
    }
    setLooking(true);
    timer.current = setTimeout(() => {
      searchPlaces(q, here.current)
        .then((list) => { if (n === query.current) setFound(list); })
        .catch(() => { if (n === query.current) setFound([]); })
        .finally(() => { if (n === query.current) setLooking(false); });
    }, SEARCH_DELAY_MS);
  };
  const choose = (p: FoundPlace) => {
    query.current += 1;
    if (timer.current) clearTimeout(timer.current);
    setAddress(placeLine(p));
    setSpot({ lat: p.lat, lng: p.lng });
    setFound([]);
    setLooking(false);
    setError('');
  };

  const openMap = () => {
    query.current += 1;
    setFound([]);
    setLooking(false);
    setError('');
    const at = spot ?? here.current;
    setCentre(at);
    setPicking(at ? { ...at, zoom: 16 } : REGION);
  };
  const takePoint = async () => {
    if (!centre || busy) return;
    setBusy('map');
    try {
      setAddress(await addressAt(centre.lat, centre.lng));
      setSpot(centre);
      setPicking(null);
    } finally {
      setBusy('');
    }
  };
  const mapData = useMemo<MapData | null>(
    () => (picking ? { me: null, markers: [], lines: [], area: null, view: picking, fitKey: `pick|${picking.lat}|${picking.lng}`, pick: true } : null),
    [picking],
  );

  /** What stops a new place being saved; '' when it can be. */
  const problem = () => {
    if (places.length >= MAX_PLACES) return `You can save up to ${MAX_PLACES} places. Delete one first.`;
    if (name.trim().length < 2) return 'Give the place a name, for example Home.';
    if (places.some((p) => p.name.toLowerCase() === name.trim().toLowerCase())) return 'You already saved a place with that name.';
    return '';
  };
  const save = async (place: Omit<GoPlace, 'id' | 'name'>) => {
    await updateDrivePrefs(driverId, (p) => ({ ...p, places: [...p.places, { ...place, id: `go-${Date.now().toString(36)}`, name: name.trim() }] }));
    setName('');
    setAddress('');
    setSpot(null);
    setFound([]);
  };
  const run = async (how: 'here' | 'typed') => {
    if (busy) return;
    // Go-To needs the place's map point, so a typed address must be picked from the results or pinned on the map.
    const stop = problem() || (how === 'typed' && (!spot || address.trim().length < 3) ? 'Pick the place from the search results or choose it on the map.' : '');
    setError(stop);
    if (stop) return;
    setBusy(how);
    try {
      if (how === 'typed') await save({ address: address.trim(), lat: spot!.lat, lng: spot!.lng });
      else {
        const at = await getCurrentPosition(10000);
        const town = await reverseCity(at.lat, at.lng);
        await save({ address: address.trim() || town || `${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`, lat: at.lat, lng: at.lng });
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : describeError(e, 'The place could not be saved.'));
    } finally {
      setBusy('');
    }
  };
  const remove = (id: string) => {
    // The first tap asks, the second deletes.
    if (removing !== id) return setRemoving(id);
    setRemoving('');
    void updateDrivePrefs(driverId, (p) => ({ ...p, goTo: p.goTo === id ? '' : p.goTo, places: p.places.filter((x) => x.id !== id) }));
  };
  /** Starts heading to a place (and goes back to the map), or stops. */
  const head = (place: GoPlace) => {
    const stopping = place.id === headingId;
    if (!stopping && !isPinned(place)) return setError(`${place.name} has no map point. Delete it and save it again from the search or the map.`);
    setError('');
    void updateDrivePrefs(driverId, (p) => ({ ...p, goTo: stopping ? '' : place.id }));
    if (!stopping) onClose();
  };

  if (picking && mapData) {
    return (
      <NxDialog visible onClose={() => setPicking(null)} locked={!!busy} eyebrow="Go-To" title="Choose on map">
        <View style={styles.mapBox}>
          <LiveMap data={mapData} height={320} onCentre={setCentre} label="Map. Move it to put the pin on the place" />
          <View style={styles.pin} pointerEvents="none">
            <NxIcon name="pin" size={38} color={nx.red} strokeWidth={2.2} />
          </View>
        </View>
        <Text style={[nxText.small, { marginTop: 10 }]}>Move the map until the pin sits on the place.</Text>
        <NxButton title="Use this point" icon="check" loading={busy === 'map'} disabled={!centre || !!busy} onPress={() => void takePoint()} style={{ marginTop: 14 }} />
        <NxButton title="Back" variant="secondary" disabled={!!busy} onPress={() => setPicking(null)} style={{ marginTop: 8 }} />
      </NxDialog>
    );
  }

  return (
    <NxDialog visible compact onClose={onClose} locked={!!busy} title="Go-To">
      {places.map((p, i) => (
        <View key={p.id} style={[styles.row, i === 0 && { borderTopWidth: 0 }, i === places.length - 1 && { marginBottom: 6 }]}>
          <View style={[styles.icon, p.id === headingId && styles.iconOn]}>
            <NxIcon name={placeIcon(p.name)} size={17} color={p.id === headingId ? nx.white : BLUE} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
            <Text style={nxText.small} numberOfLines={1}>{p.address}</Text>
          </View>
          {canHead ? (
            <Pressable onPress={() => head(p)} style={({ pressed }) => [styles.go, p.id === headingId && styles.stop, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={p.id === headingId ? `Stop Go-To ${p.name}` : `Start Go-To ${p.name}`}>
              <Text style={[styles.goText, p.id === headingId && { color: nx.red }]}>{p.id === headingId ? 'Stop' : 'Start'}</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={() => void Linking.openURL(mapsDirections(p))} hitSlop={4} style={({ pressed }) => [styles.directions, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`Directions to ${p.name}`}>
            <NxIcon name="navigate" size={16} color={BLUE} />
          </Pressable>
          <Pressable onPress={() => remove(p.id)} hitSlop={6} style={[styles.bin, removing === p.id && styles.binAsk]} accessibilityRole="button" accessibilityLabel={removing === p.id ? `Confirm delete ${p.name}` : `Delete ${p.name}`}>
            {removing === p.id ? <Text style={styles.binText}>Delete?</Text> : <NxIcon name="trash" size={16} color={nx.muted} />}
          </Pressable>
        </View>
      ))}
      <NxField compact label="Name" value={name} onChangeText={setName} placeholder="e.g. Home" maxLength={30} style={places.length ? undefined : { marginTop: 0 }} />
      <NxField compact label="Place or address" value={address} onChangeText={typeAddress} placeholder="e.g. New Bus Stand, Theni" maxLength={160} autoCorrect={false} />
      {looking || found.length ? (
        <View style={styles.results}>
          {looking && !found.length ? (
            <View style={styles.resultsNote}>
              <ActivityIndicator size="small" color={BLUE} />
              <Text style={nxText.small}>Searching…</Text>
            </View>
          ) : (
            found.map((p, i) => (
              <Pressable key={p.id} onPress={() => choose(p)} style={({ pressed }) => [styles.result, i > 0 && styles.resultLine, pressed && { backgroundColor: '#F2F6FF' }]} accessibilityRole="button" accessibilityLabel={placeLine(p)}>
                <NxIcon name="pin" size={15} color={nx.muted} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.resultName} numberOfLines={1}>{p.name}</Text>
                  <Text style={nxText.small} numberOfLines={1}>{p.address}</Text>
                </View>
              </Pressable>
            ))
          )}
        </View>
      ) : null}
      <Pressable onPress={openMap} disabled={!!busy} style={({ pressed }) => [styles.onMap, pressed && { opacity: 0.8 }]} accessibilityRole="button" accessibilityLabel="Choose the place on the map">
        <NxIcon name="map" size={16} color={BLUE} />
        <Text style={styles.onMapText}>{spot ? 'Pinned on the map · change' : 'Choose on map'}</Text>
      </Pressable>
      <NxFormError message={error} />
      <View style={styles.saves}>
        <NxButton compact title="Save address" accessibilityLabel="Save this address" loading={busy === 'typed'} disabled={!!busy} onPress={() => void run('typed')} style={{ flex: 1 }} />
        <NxButton compact title="My location" accessibilityLabel="Save my current location" variant="secondary" icon="locate" loading={busy === 'here'} disabled={!!busy} onPress={() => void run('here')} style={{ flex: 1 }} />
      </View>
    </NxDialog>
  );
}

const BLUE = '#2563EB';

const styles = StyleSheet.create({
  saves: { flexDirection: 'row', gap: 8, marginTop: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 50, borderTopWidth: StyleSheet.hairlineWidth, borderColor: nx.line },
  icon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EEF4FF' },
  name: { fontSize: 13, fontWeight: '700', color: nx.ink },
  go: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 32, paddingHorizontal: 12, borderRadius: 17, backgroundColor: BLUE },
  goText: { fontSize: 12, fontWeight: '700', color: nx.white },
  iconOn: { backgroundColor: BLUE },
  stop: { backgroundColor: nx.redSoft },
  directions: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EEF4FF' },
  bin: { minWidth: 30, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  binAsk: { paddingHorizontal: 10, backgroundColor: nx.redSoft },
  binText: { fontSize: 11.5, fontWeight: '700', color: nx.red },
  results: { marginTop: 6, borderWidth: 1, borderColor: nx.line, borderRadius: 12, overflow: 'hidden', backgroundColor: nx.white },
  resultsNote: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, minHeight: 44 },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 9, minHeight: 48 },
  resultLine: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: nx.line },
  resultName: { fontSize: 13, fontWeight: '700', color: nx.ink },
  onMap: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, minHeight: 32, marginTop: 4, paddingHorizontal: 2 },
  onMapText: { fontSize: 12.5, fontWeight: '700', color: BLUE },
  mapBox: { position: 'relative' },
  // The pin's point sits on the map's centre, which is the point that is saved.
  pin: { position: 'absolute', left: '50%', top: 160, marginLeft: -19, marginTop: -36 },
});
