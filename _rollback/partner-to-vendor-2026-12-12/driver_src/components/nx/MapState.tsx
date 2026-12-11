// What covers the live map while it is loading, and when it could not load (with a way to try again).
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { nx } from '../../theme/nx';

export function MapState({ state, onRetry }: { state: 'loading' | 'ready' | 'failed'; onRetry: () => void }) {
  if (state === 'ready') return null;
  const failed = state === 'failed';
  return (
    <View style={styles.cover} pointerEvents={failed ? 'auto' : 'none'} accessibilityLiveRegion="polite">
      {failed ? (
        <>
          <Text style={styles.title}>The map could not load</Text>
          <Text style={styles.text}>Check your internet connection. Everything else on this page still works.</Text>
          <Pressable onPress={onRetry} accessibilityRole="button" accessibilityLabel="Load the map again" style={({ pressed }) => [styles.button, pressed && { opacity: 0.85 }]}>
            <Text style={styles.buttonText}>Try again</Text>
          </Pressable>
        </>
      ) : (
        <>
          <ActivityIndicator color={nx.red} />
          <Text style={styles.text}>Loading map…</Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24, backgroundColor: '#EEF0F3' },
  title: { fontSize: 14, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  text: { fontSize: 12.5, lineHeight: 18, color: nx.muted, textAlign: 'center', maxWidth: 280 },
  // Nesam red with white text (red + white theme: no black fills).
  button: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 22, marginTop: 4, borderRadius: 12, backgroundColor: nx.red },
  buttonText: { fontSize: 13, fontWeight: '700', color: nx.white },
});
