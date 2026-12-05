// One part of a fleet form: its own card, with a heading down the middle when it needs one.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../kit/Text';
import { colors } from '../../theme';

export function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <View style={styles.card}>
      {title ? <Text style={styles.title} accessibilityRole="header">{title}</Text> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: 10, marginBottom: 4, paddingTop: 11, paddingHorizontal: 12, paddingBottom: 1, borderRadius: 16, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.white },
  title: { fontSize: 14, lineHeight: 19, fontWeight: '700', color: colors.ink, letterSpacing: -0.2, textAlign: 'center', marginBottom: 10 },
});
