// One step of a fleet form: its own card, with a round numbered mark sitting on the top edge and the heading down the middle.
// The mark turns into a green tick once everything the step asks for is in.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../kit/Text';
import { colors } from '../../theme';

export function Section({ number, title, done, children }: { number: number; title: string; done?: boolean; children: React.ReactNode }) {
  return (
    <View style={styles.card}>
      <View style={styles.markRow} pointerEvents="none">
        <View style={[styles.ring, done && { borderColor: colors.successBorder }]}>
          <View style={[styles.mark, done && { backgroundColor: colors.success }]}>
            {done ? <Ionicons name="checkmark" size={15} color={colors.white} /> : <Text style={styles.number}>{number}</Text>}
          </View>
        </View>
      </View>
      <Text style={styles.title} accessibilityRole="header" accessibilityLabel={done ? `${title}, done` : title}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  // The space above holds the half of the mark that stands out of the card.
  card: { marginTop: 17, marginBottom: 4, paddingTop: 21, paddingHorizontal: 12, paddingBottom: 1, borderRadius: 16, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.white },
  markRow: { position: 'absolute', top: -17, left: 0, right: 0, alignItems: 'center' },
  ring: { width: 34, height: 34, borderRadius: 17, borderWidth: 1.5, borderColor: colors.primaryBorder, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  number: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.white },
  title: { fontSize: 14, lineHeight: 19, fontWeight: '700', color: colors.ink, letterSpacing: -0.2, textAlign: 'center', marginBottom: 10 },
});
