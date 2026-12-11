// Profile → Driver bidding: the partner's own switch for letting their drivers bid. Switching it on first states, in plain
// words, that the partner is fully responsible for those bids; nothing changes until they confirm.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { Btn } from '../../components/kit/core';
import { flash } from '../../components/kit/flash';
import { callFunction } from '../../services/callables';
import { colors } from '../../theme';

const TERMS = [
  'Your drivers can place bids with their own amount.',
  'An accepted bid is your duty and is paid to you at that amount.',
  'You are fully responsible for it, including cancellation and no-show penalties.',
];

export function DriverBiddingCard({ enabled }: { enabled: boolean }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  const save = async (on: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await callFunction('setFleetBidding', { enabled: on, ...(on ? { acceptResponsibility: true } : {}) });
      setAsking(false);
      flash(on ? 'Driver bidding is on. Your drivers can now bid.' : 'Driver bidding is off.');
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not change it. Please try again.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.card, enabled && styles.cardOn]}>
      <Pressable
        style={styles.row}
        disabled={busy}
        onPress={() => (enabled ? void save(false) : setAsking((v) => !v))}
        accessibilityRole="switch"
        accessibilityState={{ checked: enabled, busy }}
        accessibilityLabel="Driver bidding"
      >
        <View style={[styles.icon, enabled && styles.iconOn]}>
          <Ionicons name="trending-up" size={15} color={enabled ? colors.white : colors.primary} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.title}>Driver bidding</Text>
          <Text style={styles.sub}>{enabled ? 'On · your drivers can bid' : 'Off · your drivers cannot bid'}</Text>
        </View>
        <View style={[styles.track, enabled && styles.trackOn]}>
          <View style={[styles.thumb, enabled && styles.thumbOn]} />
        </View>
      </Pressable>
      {asking && !enabled ? (
        <View style={styles.terms}>
          <Text style={styles.termsTitle}>Before you switch it on</Text>
          {TERMS.map((t) => (
            <View key={t} style={styles.term}>
              <View style={styles.dot} />
              <Text style={styles.termText}>{t}</Text>
            </View>
          ))}
          <Btn title={busy ? 'Saving…' : 'I accept · Switch on'} icon="checkmark" onPress={() => void save(true)} />
          <Btn kind="secondary" small title="Not now" onPress={() => setAsking(false)} />
        </View>
      ) : null}
    </View>
  );
}

export const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 12, borderWidth: 1, borderColor: '#E4E7EC', overflow: 'hidden' },
  cardOn: { borderColor: colors.primary },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 7, paddingHorizontal: 10 },
  icon: { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white, borderWidth: 1, borderColor: '#E4E7EC' },
  iconOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  title: { fontSize: 12.5, fontWeight: '700', color: '#171C25' },
  sub: { fontSize: 10.5, color: '#64748B', marginTop: 0 },
  track: { width: 36, height: 20, borderRadius: 10, padding: 3, backgroundColor: '#CBD2DC', justifyContent: 'center' },
  trackOn: { backgroundColor: '#188557' },
  thumb: { width: 14, height: 14, borderRadius: 7, backgroundColor: colors.white },
  thumbOn: { alignSelf: 'flex-end' },
  terms: { borderTopWidth: 1, borderTopColor: '#EEF0F3', padding: 13, gap: 8 },
  termsTitle: { fontSize: 12.5, fontWeight: '700', color: colors.primary },
  term: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.primary, marginTop: 6 },
  termText: { flex: 1, fontSize: 12, lineHeight: 18, color: '#171C25' },
});
