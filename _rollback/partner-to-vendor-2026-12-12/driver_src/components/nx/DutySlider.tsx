// The Drive page's duty button: one pill as tall as the buttons beside it, that says Online (green) or Offline (grey).
// A tap asks for the change; the word changes only when the duty status really changes. Green means orders can reach the
// driver; online with something still missing it is amber and says "Not ready".
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { nx } from '../../theme/nx';

/** The size every control on the Drive page's top line shares; the button and Go-To are both this wide. */
export const TOP_HEIGHT = 40;
export const TOP_PILL_WIDTH = 112;
/** Go-To's outline is drawn this far inside its box (GoToLapFace): the duty button is drawn the same, so the two look one size. */
export const PILL_INSET = 4;
const PILL_HEIGHT = TOP_HEIGHT - PILL_INSET * 2;
const OFF = '#6B7280';
const ON = '#12A150';

interface Props {
  on: boolean;
  /** A trip is running: the status follows the trip. */
  onTrip: boolean;
  busy: boolean;
  onToggle: () => void;
  /** Online, but orders cannot reach the driver yet (the Drive page says why). */
  notReady?: boolean;
}

export function DutySlider({ on, onTrip, busy, onToggle, notReady }: Props) {
  const waiting = on && !onTrip && !busy && !!notReady;
  const word = onTrip ? 'On trip' : waiting ? 'Not ready' : on ? 'Online' : 'Offline';
  return (
    <Pressable
      onPress={onToggle}
      disabled={busy}
      hitSlop={6}
      style={({ pressed }) => [styles.button, on && { backgroundColor: waiting ? nx.amber : ON }, pressed && { opacity: 0.92 }]}
      accessibilityRole="switch"
      accessibilityState={{ checked: on, disabled: busy, busy }}
      accessibilityLabel={onTrip ? 'On trip. Duty status is locked' : waiting ? 'Online, not ready for orders yet. Go offline' : on ? 'Online. Go offline' : 'Offline. Go online'}
    >
      {busy ? <ActivityIndicator size="small" color={nx.white} /> : (
        <>
          <NxIcon name="power" size={16} color={nx.white} strokeWidth={2.6} />
          <Text style={styles.word} numberOfLines={1} maxFontSizeMultiplier={1.15}>{word}</Text>
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: TOP_PILL_WIDTH - PILL_INSET * 2, height: PILL_HEIGHT, margin: PILL_INSET, borderRadius: PILL_HEIGHT / 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: OFF, shadowColor: '#162033', shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 5 },
  word: { fontSize: 13, lineHeight: 17, fontWeight: '800', color: nx.white },
});
