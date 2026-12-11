// Holds an app older than the office allows until it is updated. A ride in progress is finished first.
import React, { useEffect, useState } from 'react';
import { Linking, Modal, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Application from 'expo-application';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useDriverData } from '../context/DriverData';
import { rideRunning } from '../utils/deviceGate';
import { updateLink } from '../utils/appUpdate';
import { Text } from './nx/Text';
import { NxButton } from './nx/primitives';
import { nx } from '../theme/nx';

export function UpdateGate() {
  const { bookings, bookingsLoaded, bookingsError } = useDriverData();
  const [settings, setSettings] = useState<unknown>(null);
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    return onSnapshot(doc(db, 'settings', 'updates'), (snap) => setSettings(snap.data()), () => setSettings(null));
  }, []);
  const url = Platform.OS === 'web' ? '' : updateLink(settings, 'driver', Application.nativeApplicationVersion);
  if (!url || !bookingsLoaded || !!bookingsError || rideRunning(bookings)) return null;
  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible transparent animationType="fade" onRequestClose={() => undefined}>
      <SafeAreaView style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">Update the app</Text>
          <Text style={styles.body}>This version of NESAM Driver is too old. Update it to continue.</Text>
          <NxButton title="Update now" onPress={() => void Linking.openURL(url)} style={styles.button} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: nx.page, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 340, backgroundColor: nx.white, borderRadius: 18, borderWidth: 1, borderColor: nx.line, padding: 20, alignItems: 'center', gap: 10 },
  title: { color: nx.ink, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  body: { color: nx.text, fontSize: 13.5, lineHeight: 20, textAlign: 'center' },
  button: { alignSelf: 'stretch' },
});
