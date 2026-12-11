// Busy areas: where Local and Rental bookings have been coming from in the last few minutes, on a map. A small button appears on
// the Drive page only while some area is busy; it opens the map, where red is very busy and orange is busy. "Take me there"
// opens directions. The server sends areas and counts only (functions/src/areaDemand.ts busyAreas).
import React, { useEffect, useMemo, useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { LiveMap, type MapData } from './LiveMap';
import { NxButton } from './primitives';
import { callFunction } from '../../services/callables';
import { haversineKm, mapsDirections, ROAD_FACTOR, type LatLng } from '../../utils/geo';
import { nx } from '../../theme/nx';

interface BusyArea extends LatLng {
  pin: string;
  name: string;
  bookings: number;
  level: 'very' | 'busy';
}
interface BusyResult {
  windowMins: number;
  areas: BusyArea[];
}

const REFRESH_MS = 120000;
const ORANGE = '#F79009';

/** Asked again every two minutes while wanted. A failed ask keeps the last answer: the map is a help, never a warning. */
function useBusyAreas(active: boolean): BusyResult | null {
  const [result, setResult] = useState<BusyResult | null>(null);
  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    const load = () =>
      void callFunction<Record<string, never>, BusyResult>('busyAreas', {}, 20000)
        .then((r) => {
          if (alive && Array.isArray(r?.areas)) setResult(r);
        })
        .catch(() => undefined);
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [active]);
  return active ? result : null;
}

export function BusyAreas({ active, here }: { active: boolean; here: LatLng | null }) {
  const result = useBusyAreas(active);
  const areas = result?.areas ?? [];
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState('');
  const chosen = areas.find((a) => a.pin === picked) ?? areas[0];

  const data = useMemo<MapData>(
    () => ({
      me: here ? { lat: here.lat, lng: here.lng } : null,
      markers: [],
      lines: here && chosen ? [{ from: here, to: chosen, tone: 'red' }] : [],
      heat: (result?.areas ?? []).map((a) => ({ id: a.pin, lat: a.lat, lng: a.lng, very: a.level === 'very', selected: a.pin === chosen?.pin, label: `${a.name} · ${a.bookings}` })),
      area: null,
      // Framed again only when the set of areas changes, so the driver's own zoom is kept.
      fitKey: `busy|${(result?.areas ?? []).map((a) => a.pin).sort().join()}`,
    }),
    [here, chosen, result],
  );

  if (!chosen) return null;
  const km = here ? Math.max(0.1, haversineKm(here, chosen) * ROAD_FACTOR) : null;

  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={({ pressed }) => [styles.button, pressed && { opacity: 0.88 }]} accessibilityRole="button" accessibilityLabel={`Busy areas, ${areas.length} now`}>
        <View style={styles.dot} />
        <Text style={styles.buttonText}>Busy areas · {areas.length}</Text>
        <Text style={styles.buttonView}>View ›</Text>
      </Pressable>
      <Modal supportedOrientations={['portrait', 'landscape']} visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <SafeAreaProvider>
          <SafeAreaView style={styles.page}>
            <View style={styles.header}>
              <View style={styles.headerSide} />
              <View style={{ flex: 1 }}>
                <Text style={styles.title} accessibilityRole="header">Busy areas</Text>
                <Text style={styles.sub}>Last {result?.windowMins} minutes</Text>
              </View>
              <Pressable onPress={() => setOpen(false)} style={[styles.headerSide, styles.close]} accessibilityRole="button" accessibilityLabel="Close busy areas" hitSlop={6}>
                <NxIcon name="close" size={17} color={nx.ink} />
              </Pressable>
            </View>
            <View style={styles.legend}>
              <View style={[styles.dot, { backgroundColor: nx.red }]} />
              <Text style={styles.legendText}>Very busy</Text>
              <View style={[styles.dot, { backgroundColor: ORANGE, marginLeft: 12 }]} />
              <Text style={styles.legendText}>Busy</Text>
            </View>
            <View style={{ flex: 1 }}>
              <LiveMap data={data} onSelect={setPicked} fill label="Busy areas map" />
            </View>
            <View style={styles.sheet}>
              <Text style={styles.name}>{chosen.name}</Text>
              <Text style={styles.detail}>
                {chosen.bookings} bookings in {result?.windowMins} min{km === null ? '' : ` · ${km.toFixed(1)} km from you`}
              </Text>
              <NxButton title="Take me there" trailingIcon="arrow" onPress={() => void Linking.openURL(mapsDirections({ address: chosen.name, lat: chosen.lat, lng: chosen.lng }))} style={{ marginTop: 12 }} />
            </View>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  button: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: nx.white, borderWidth: 1.5, borderColor: nx.red, shadowColor: '#162033', shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 5 },
  buttonText: { fontSize: 13, fontWeight: '800', color: nx.ink },
  buttonView: { fontSize: 12, fontWeight: '700', color: nx.red },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: nx.red },
  page: { flex: 1, backgroundColor: nx.white },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10 },
  headerSide: { width: 33, height: 33 },
  close: { borderRadius: 17, backgroundColor: nx.page, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  sub: { fontSize: 11.5, color: nx.muted, textAlign: 'center', marginTop: 1 },
  legend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingBottom: 8 },
  legendText: { fontSize: 11.5, fontWeight: '700', color: nx.ink },
  sheet: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 16, borderTopWidth: 1, borderTopColor: nx.line },
  name: { fontSize: 16, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  detail: { fontSize: 12.5, color: nx.muted, textAlign: 'center', marginTop: 3 },
});
