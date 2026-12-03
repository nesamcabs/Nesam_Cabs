// Go-To on the Drive page, under a little moving map (components/nx/GoToScene). A driver keeps one place: the boxes to add
// it show only while none is saved, so another place means deleting that one first. It comes from an address search
// (Google, through the booking server), from moving a map under a pin ("Choose on map") or from the phone's position
// ("My spot"). "Start Go-To" saves a searched or pinned place and heads there at once, or heads to the saved one; "Save
// only" keeps it for later. Two duties a day can be taken through it (services/drivePrefs). While heading, only duties on the way are
// offered (utils/goTo). The place also opens in the map app for directions. A fleet driver's trips come from the fleet, so
// for them it is saving and directions only. Saved on this phone only.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, View, type TextStyle } from 'react-native';
import { Text, TextInput } from './Text';
import { NxDialog } from './Dialog';
import { NxIcon } from './Icon';
import { GoToRouteScene, GoToStartButton } from './GoToScene';
import { LiveMap, type MapData } from './LiveMap';
import { NxButton, NxFormError, nxText } from './primitives';
import { GOTO_PER_DAY, goToLeft, goToPlace, isPinned, MAX_PLACES, startGoTo, updateDrivePrefs, useDrivePrefs, type GoPlace } from '../../services/drivePrefs';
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
  const left = goToLeft(prefs);
  /** No room for another place: the boxes to add one are put away until it is deleted. */
  const full = places.length >= MAX_PLACES;
  /** The saved place, which the main button heads to. Null while there is none, or several saved under the old limit. */
  const only = places.length === 1 ? places[0]! : null;
  const [address, setAddress] = useState('');
  /** The point of the address, once it came from a search result or the map. Typing over the address forgets it. */
  const [spot, setSpot] = useState<LatLng | null>(null);
  const [found, setFound] = useState<FoundPlace[]>([]);
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState<'' | 'here' | 'typed' | 'map' | 'start'>('');
  /** The driver has started typing: the moving map folds away to leave room for the keyboard and the results. */
  const [typing, setTyping] = useState(false);
  /** Go-To has just started from the main button, which shows it for a moment before the popup closes. */
  const [launched, setLaunched] = useState(false);
  const closer = useRef<ReturnType<typeof setTimeout> | null>(null);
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
      if (closer.current) clearTimeout(closer.current);
    };
  }, []);

  const typeAddress = (text: string) => {
    setAddress(text);
    setSpot(null);
    setError('');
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
  const problem = () => (full ? 'Only one place can be added. Delete the saved one first.' : '');
  const noStarts = () => (left ? '' : `You have taken ${GOTO_PER_DAY} Go-To duties today. Try again tomorrow.`);
  /** Shows that Go-To has started, then closes the popup. */
  const launch = () => {
    setLaunched(true);
    closer.current = setTimeout(onClose, 1300);
  };
  const save = async (place: Omit<GoPlace, 'id' | 'name'>, andStart = false) => {
    const id = `go-${Date.now().toString(36)}`;
    await updateDrivePrefs(driverId, (p) => {
      const next = { ...p, places: [...p.places, { ...place, id, name: nameFor(place.address, p.places) }] };
      return andStart ? startGoTo(next, id) : next;
    });
    setAddress('');
    setSpot(null);
    setFound([]);
    setTyping(false);
  };
  /** Go-To needs the place's map point, so a typed address must be picked from the results or pinned on the map. */
  const unpicked = () => (!spot || address.trim().length < 3 ? 'Pick the place from the search results or choose it on the map.' : '');
  const run = async (how: 'here' | 'typed') => {
    if (busy) return;
    const stop = problem() || (how === 'typed' ? unpicked() : '');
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
  /** The main button: heads to the saved place, or saves the searched or pinned one and heads there at once. */
  const start = async () => {
    if (busy) return;
    const stop = only
      ? (isPinned(only) ? noStarts() : `${only.name} has no map point. Delete it and add it again from the search or the map.`)
      : unpicked() || noStarts() || problem();
    setError(stop);
    if (stop) return;
    setBusy('start');
    try {
      if (only) await updateDrivePrefs(driverId, (p) => startGoTo(p, only.id));
      else await save({ address: address.trim(), lat: spot!.lat, lng: spot!.lng }, true);
      launch();
    } catch (e) {
      setBusy('');
      setError(e instanceof Error && e.message ? e.message : describeError(e, 'Go-To could not be started.'));
    }
  };
  const remove = (id: string) => {
    // The first tap asks, the second deletes.
    if (removing !== id) return setRemoving(id);
    setRemoving('');
    setError('');
    void updateDrivePrefs(driverId, (p) => ({ ...p, goTo: p.goTo === id ? '' : p.goTo, places: p.places.filter((x) => x.id !== id) }));
  };
  /** Starts heading to a place (and goes back to the map), or stops. */
  const head = (place: GoPlace) => {
    const stopping = place.id === headingId;
    if (!stopping && !isPinned(place)) return setError(`${place.name} has no map point. Delete it and save it again from the search or the map.`);
    if (!stopping && !left) return setError(noStarts());
    setError('');
    void updateDrivePrefs(driverId, (p) => (stopping ? { ...p, goTo: '' } : startGoTo(p, place.id)));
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
    <NxDialog visible compact hideHeader maxWidth={312} onClose={onClose} locked={!!busy} title="Go-To">
      <GoToRouteScene short={typing && !full} locked={!!busy} onClose={onClose} />

      {places.map((p) => {
        const on = p.id === headingId;
        return (
          <View key={p.id} style={[styles.row, on && styles.rowOn]}>
            <View style={[styles.icon, on && styles.iconOn]}>
              <NxIcon name={placeIcon(p.name)} size={16} color={on ? nx.white : nx.red} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.name} numberOfLines={1}>{p.name}</Text>
              <Text style={nxText.small} numberOfLines={1}>{p.address}</Text>
            </View>
            {canHead && !only ? (
              <Pressable onPress={() => head(p)} disabled={!!busy} style={({ pressed }) => [styles.go, on && styles.stop, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={on ? `Stop Go-To ${p.name}` : `Start Go-To ${p.name}`}>
                <Text style={[styles.goText, on && { color: nx.red }]}>{on ? 'Stop' : 'Go'}</Text>
                {on ? null : <NxIcon name="arrow" size={13} color={nx.white} strokeWidth={2.8} />}
              </Pressable>
            ) : null}
            <Pressable onPress={() => void Linking.openURL(mapsDirections(p))} hitSlop={4} style={({ pressed }) => [styles.directions, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`Directions to ${p.name}`}>
              <NxIcon name="navigate" size={15} color={nx.red} />
            </Pressable>
            <Pressable onPress={() => remove(p.id)} hitSlop={6} style={[styles.bin, removing === p.id && styles.binAsk]} accessibilityRole="button" accessibilityLabel={removing === p.id ? `Confirm delete ${p.name}` : `Delete ${p.name}`}>
              {removing === p.id ? <Text style={styles.binText}>Delete?</Text> : <NxIcon name="trash" size={15} color={nx.muted} />}
            </Pressable>
          </View>
        );
      })}

      {full ? (
        <Text style={styles.rule}>{places.length > 1 ? 'Only one place can be added. Delete the others.' : 'To add another place, delete this one first.'}</Text>
      ) : (
        <>
          <View style={styles.where}>
            <TextInput value={address} onChangeText={typeAddress} onFocus={() => setTyping(true)} placeholder="Where to?" placeholderTextColor="#8A909B" maxLength={160} autoCorrect={false} accessibilityLabel="Place or address" style={[styles.input, NO_RING]} />
            {spot ? <NxIcon name="check" size={16} color={nx.green} strokeWidth={2.6} /> : null}
            <Pressable onPress={openMap} disabled={!!busy} style={({ pressed }) => [styles.round, pressed && { backgroundColor: nx.redFill }]} accessibilityRole="button" accessibilityLabel="Choose the place on the map">
              <NxIcon name="map" size={18} color={nx.red} />
            </Pressable>
            <Pressable onPress={() => void run('here')} disabled={!!busy} style={({ pressed }) => [styles.round, pressed && { backgroundColor: nx.redFill }]} accessibilityRole="button" accessibilityLabel="Save my current location">
              {busy === 'here' ? <ActivityIndicator size="small" color={nx.red} /> : <NxIcon name="locate" size={18} color={nx.red} />}
            </Pressable>
          </View>
          {looking || found.length ? (
            <View style={styles.results}>
              {looking && !found.length ? (
                <View style={styles.resultsNote}>
                  <ActivityIndicator size="small" color={nx.red} />
                  <Text style={nxText.small}>Searching…</Text>
                </View>
              ) : (
                found.map((p, i) => (
                  <Pressable key={p.id} onPress={() => choose(p)} style={({ pressed }) => [styles.result, i > 0 && styles.resultLine, pressed && { backgroundColor: nx.redSoft }]} accessibilityRole="button" accessibilityLabel={placeLine(p)}>
                    <NxIcon name="pin" size={15} color={nx.muted} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.resultName} numberOfLines={1}>{p.name}</Text>
                      <Text style={nxText.small} numberOfLines={1}>{p.address}</Text>
                    </View>
                  </Pressable>
                ))
              )}
            </View>
          ) : (
            <View style={styles.hints}>
              <Text style={styles.hint}>Map</Text>
              <Text style={styles.hint}>My spot</Text>
            </View>
          )}
        </>
      )}

      <NxFormError message={error} />
      {/* One main button in one place, so its cab keeps running while a new place turns into the saved one. */}
      {canHead && only && only.id === headingId && !launched && busy !== 'start' ? (
        <NxButton title="Stop Go-To" variant="secondary" accessibilityLabel={`Stop Go-To ${only.name}`} onPress={() => head(only)} />
      ) : canHead && (only || !full || launched) ? (
        <GoToStartButton label="Start Go-To" icon="navigate" accessibilityLabel={only ? `Start Go-To ${only.name}` : 'Start Go-To to this place'} busy={busy === 'start'} disabled={!!busy} launched={launched} onPress={() => void start()} />
      ) : !canHead && !full ? (
        <GoToStartButton label="Save address" icon="check" accessibilityLabel="Save this address" busy={busy === 'typed'} disabled={!!busy} launched={false} onPress={() => void run('typed')} />
      ) : null}
      {canHead && !full ? (
        <Pressable onPress={() => void run('typed')} disabled={!!busy} hitSlop={6} style={({ pressed }) => [styles.only, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel="Save this address">
          {busy === 'typed' ? <ActivityIndicator size="small" color={nx.red} /> : <Text style={styles.onlyText}>Save only</Text>}
        </Pressable>
      ) : null}
    </NxDialog>
  );
}

/** A saved place is named after its location: the first part of the address, numbered when another place has it. */
function nameFor(address: string, others: GoPlace[]): string {
  const first = address.split(',')[0]!.trim();
  // A position with no town known is saved as its coordinates, which are no name.
  const base = /^-?[\d.]*$/.test(first) ? 'My location' : first.slice(0, 30);
  let name = base;
  for (let n = 2; others.some((p) => p.name.toLowerCase() === name.toLowerCase()); n++) name = `${base} ${n}`;
  return name;
}
/** The browser's focus ring, which react-native styles cannot switch off ('none' is a web-only value). */
const NO_RING = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 50, paddingHorizontal: 9, marginBottom: 8, borderRadius: 14, borderWidth: 1, borderColor: nx.line },
  rowOn: { borderColor: nx.red, backgroundColor: '#FFF8F9' },
  icon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.redSoft },
  iconOn: { backgroundColor: nx.red },
  name: { fontSize: 13, fontWeight: '700', color: nx.ink },
  go: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 32, paddingHorizontal: 12, borderRadius: 17, backgroundColor: nx.red },
  goText: { fontSize: 12, fontWeight: '700', color: nx.white },
  stop: { backgroundColor: nx.redSoft },
  directions: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.redSoft },
  bin: { minWidth: 30, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  binAsk: { paddingHorizontal: 10, backgroundColor: nx.redSoft },
  binText: { fontSize: 11.5, fontWeight: '700', color: nx.red },
  // The "Where to?" box: the map and my-position buttons sit inside it.
  where: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, marginTop: 2, paddingLeft: 15, paddingRight: 6, borderRadius: 28, borderWidth: 2, borderColor: nx.red, backgroundColor: nx.white },
  input: { flex: 1, minWidth: 0, padding: 0, minHeight: 34, fontSize: 13.5, color: nx.ink },
  round: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.redSoft },
  // Each name sits under its button.
  hints: { flexDirection: 'row', justifyContent: 'flex-end', paddingRight: 4, marginTop: 3, marginBottom: 6 },
  hint: { width: 40, textAlign: 'center', fontSize: 10, color: nx.muted },
  results: { marginTop: 6, borderWidth: 1, borderColor: nx.line, borderRadius: 12, overflow: 'hidden', backgroundColor: nx.white },
  resultsNote: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, minHeight: 44 },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 9, minHeight: 48 },
  resultLine: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: nx.line },
  resultName: { fontSize: 13, fontWeight: '700', color: nx.ink },
  rule: { textAlign: 'center', fontSize: 11, color: nx.muted, marginBottom: 8 },
  only: { alignSelf: 'center', minHeight: 30, marginTop: 4, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  onlyText: { fontSize: 12, fontWeight: '700', color: nx.red },
  mapBox: { position: 'relative' },
  // The pin's point sits on the map's centre, which is the point that is saved.
  pin: { position: 'absolute', left: '50%', top: 160, marginLeft: -19, marginTop: -36 },
});
