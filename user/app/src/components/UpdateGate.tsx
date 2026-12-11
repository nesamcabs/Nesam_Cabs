// Holds an app older than the office allows until it is updated (admin sidebar Updates → App Update). A ride in progress is not blocked.
import React, { useEffect, useState } from 'react';
import { Linking, Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Application from 'expo-application';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useCustomerData } from '../context/CustomerData';
import { updateLink } from '../utils/appUpdate';
import { Button } from './ui';
import { colors } from '../theme';

export function UpdateGate() {
  const { liveRide, tripsLoading, tripsError } = useCustomerData();
  const [settings, setSettings] = useState<unknown>(null);
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    return onSnapshot(doc(db, 'settings', 'updates'), (snap) => setSettings(snap.data()), () => setSettings(null));
  }, []);
  const url = Platform.OS === 'web' ? '' : updateLink(settings, 'customer', Application.nativeApplicationVersion);
  if (!url || tripsLoading || !!tripsError || !!liveRide) return null;
  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible transparent animationType="fade" onRequestClose={() => undefined}>
      <SafeAreaView style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title} accessibilityRole="header">Update the app</Text>
          <Text style={styles.body}>This version of NESAM Cabs is too old. Update it to continue.</Text>
          <View style={styles.button}>
            <Button title="Update now" onPress={() => void Linking.openURL(url)} />
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 340, backgroundColor: colors.card, borderRadius: 18, padding: 20, alignItems: 'center', gap: 10 },
  title: { color: colors.ink, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  body: { color: colors.muted, fontSize: 13.5, lineHeight: 20, textAlign: 'center' },
  button: { alignSelf: 'stretch' },
});
