// A numbered section heading with a one-line description, for the steps of a fleet form.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '../kit/Text';
import { colors } from '../../theme';

export function Section({ number, title, text, first }: { number: number; title: string; text: string; first?: boolean }) {
  return (
    <View style={[styles.section, !first && styles.sectionRule]}>
      <View style={styles.badge}><Text style={styles.number}>{number}</Text></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.sectionTitle} accessibilityRole="header">{title}</Text>
        <Text style={styles.sectionText}>{text}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 14 },
  sectionRule: { marginTop: 8, paddingTop: 16, borderTopWidth: 1, borderTopColor: colors.border },
  badge: { width: 24, height: 24, borderRadius: 8, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
  number: { fontSize: 11.5, fontWeight: '700', color: colors.white },
  sectionTitle: { fontSize: 14.5, fontWeight: '700', color: colors.ink, letterSpacing: -0.2 },
  sectionText: { fontSize: 11.5, color: colors.muted, lineHeight: 17, marginTop: 2 },
});
