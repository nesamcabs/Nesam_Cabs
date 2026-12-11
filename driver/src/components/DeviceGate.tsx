// Holds the app while the phone breaks an office check (utils/deviceGate.ts): location off, or Developer options on.
// The checks run on the phone, so a modified app could skip them; trip actions are still judged by the server.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, Modal, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import JailMonkey from 'jail-monkey';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useDriverData } from '../context/DriverData';
import { setDriverPresence } from '../services/driverService';
import { switchDutyOff } from '../services/dutySwitch';
import { dutyQueue, setAskedOffDuty, setDutyState } from '../services/dutyState';
import { ensureLocationPermission } from '../services/locationService';
import { gateDecision, gateRules, rideRunning, type GateBlock, type GateRules, type PhoneState } from '../utils/deviceGate';
import { Text } from './nx/Text';
import { NxButton } from './nx/primitives';
import { NxIcon } from './nx/Icon';
import { nx } from '../theme/nx';

/** Location can be switched off from the notification shade without the app leaving the screen. */
const CHECK_EVERY_MS = 4000;
const CLEAR: PhoneState = { developerOn: false, permitted: true, locationOn: true };

const COPY: Record<GateBlock, { title: string; body: string; action: string }> = {
  developer: {
    title: 'Turn off Developer options',
    body: 'NESAM Driver cannot be used while Developer options are on. Switch them off in your phone settings, then come back.',
    action: 'Open settings',
  },
  permission: {
    title: 'Allow location access',
    body: 'NESAM Driver needs your location. Allow it to continue.',
    action: 'Allow location',
  },
  location: {
    title: 'Turn on location (GPS)',
    body: 'Your phone’s location is off. Turn it on to continue.',
    action: 'Turn on location',
  },
};

/** A check the phone cannot answer never locks a driver out. */
async function readPhone(rules: GateRules): Promise<PhoneState> {
  const developerOn =
    rules.blockDeveloper && Platform.OS === 'android' && !__DEV__
      ? await Promise.resolve(JailMonkey.isDevelopmentSettingsMode()).then(Boolean).catch(() => false)
      : false;
  if (!rules.requireLocation) return { ...CLEAR, developerOn };
  const permitted = await Location.getForegroundPermissionsAsync().then((p) => p.granted).catch(() => true);
  const locationOn = await Location.hasServicesEnabledAsync().catch(() => true);
  return { developerOn, permitted, locationOn };
}

const openDeveloperSettings = () =>
  void Linking.sendIntent('android.settings.APPLICATION_DEVELOPMENT_SETTINGS')
    .catch(() => Linking.sendIntent('android.settings.SETTINGS'))
    .catch(() => Linking.openSettings());

/** Android's own "Turn on location" dialog; one tap there switches GPS on without leaving the app. */
const askAndroidForLocation = () => Location.enableNetworkProviderAsync();

export function DeviceGate({ onSignOut }: { onSignOut: () => void }) {
  const { account, bookings, bookingsLoaded, bookingsError, shifts } = useDriverData();
  const [rules, setRules] = useState<GateRules>(() => gateRules(null));
  const [phone, setPhone] = useState<PhoneState>(CLEAR);
  const watching = Platform.OS !== 'web' && (rules.requireLocation || rules.blockDeveloper);

  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    return onSnapshot(
      doc(db, 'settings', 'security'),
      (snap) => setRules(gateRules(snap.data())),
      () => setRules(gateRules(null)),
    );
  }, []);

  const check = useCallback(async () => {
    const next = await readPhone(rules);
    setPhone((old) => (old.developerOn === next.developerOn && old.permitted === next.permitted && old.locationOn === next.locationOn ? old : next));
  }, [rules]);

  useEffect(() => {
    if (!watching) return undefined;
    const first = setTimeout(() => void check(), 0);
    const timer = setInterval(() => {
      if (AppState.currentState !== 'background') void check();
    }, CHECK_EVERY_MS);
    const back = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      back.remove();
    };
  }, [watching, check]);

  const presence = account.driver.presenceStatus;
  // Until the rides have loaded, the driver may be in the middle of one: nothing is blocked.
  const running = !bookingsLoaded || !!bookingsError || rideRunning(bookings);
  const { block, logout, askLocation } = gateDecision(rules, watching ? phone : CLEAR, { running, onDuty: presence !== 'Offline' });

  const goOffline = useCallback(async () => {
    setAskedOffDuty(true);
    await dutyQueue(async () => {
      setDutyState({ phase: 'idle' });
      await setDriverPresence(account.driver.id, 'Offline');
      await switchDutyOff(shifts).catch(() => undefined);
    });
  }, [account.driver.id, shifts]);

  // Android's dialog opens by itself once each time location is found off.
  const asked = useRef(false);
  useEffect(() => {
    if (phone.locationOn) asked.current = false;
    if (!askLocation || asked.current || Platform.OS !== 'android') return;
    asked.current = true;
    void askAndroidForLocation().then(check).catch(() => undefined);
  }, [askLocation, phone.locationOn, check]);

  // A blocked driver takes no new orders. The "only on duty" location check offers Go offline as a button instead.
  const offDutyNow = presence === 'Online' && (block === 'developer' || (!!block && rules.locationWhen === 'always'));
  useEffect(() => {
    if (offDutyNow) void goOffline().catch(() => undefined);
  }, [offDutyNow, goOffline]);

  const leaving = useRef(false);
  useEffect(() => {
    if (!logout || leaving.current) return;
    leaving.current = true;
    Alert.alert('Logged out', 'Developer options are on. Turn them off, then sign in again.');
    const offline = presence === 'Online' ? goOffline().catch(() => undefined) : Promise.resolve();
    // Signing out does not wait long for a weak network.
    void Promise.race([offline, new Promise((done) => setTimeout(done, 4000))]).then(onSignOut);
  }, [logout, presence, goOffline, onSignOut]);

  if (!block) return null;

  const fix = () => {
    if (block === 'developer') return openDeveloperSettings();
    if (block === 'permission') {
      return void ensureLocationPermission().then((p) => (p === 'blocked' ? Linking.openSettings() : check()));
    }
    if (Platform.OS !== 'android') return void Linking.openSettings();
    return void askAndroidForLocation()
      .then(check)
      .catch(() => Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS'));
  };
  const copy = COPY[block];

  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible transparent animationType="fade" onRequestClose={() => undefined}>
      <SafeAreaView style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.icon}>
            <NxIcon name="alert" size={22} color={nx.red} />
          </View>
          <Text style={styles.title} accessibilityRole="header">{copy.title}</Text>
          <Text style={styles.body}>{copy.body}</Text>
          <NxButton title={copy.action} onPress={fix} style={styles.button} />
          {block !== 'developer' && rules.locationWhen === 'duty' && presence === 'Online' ? (
            <NxButton title="Go offline" variant="secondary" onPress={() => void goOffline().catch(() => undefined)} style={styles.button} />
          ) : null}
          <NxButton title="Check again" variant="ghost" onPress={() => void check()} style={styles.button} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: nx.page, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 340, backgroundColor: nx.white, borderRadius: 18, borderWidth: 1, borderColor: nx.line, padding: 20, alignItems: 'center', gap: 10 },
  icon: { width: 48, height: 48, borderRadius: 24, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center' },
  title: { color: nx.ink, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  body: { color: nx.text, fontSize: 13.5, lineHeight: 20, textAlign: 'center' },
  button: { alignSelf: 'stretch' },
});
