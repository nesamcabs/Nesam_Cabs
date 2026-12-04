// A driver who is already in this fleet, as a small pass: who it is with an "In your fleet" stamp, a tear line, and the
// two things that can be done next.
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../kit/Text';
import { Avatar } from '../kit/core';
import { NesamStrip } from '../kit/NesamStrip';
import { colors } from '../../theme';

export function DriverPass({ name, sub, onOpen, onDifferent }: { name: string; sub: string; onOpen: () => void; onDifferent?: () => void }) {
  return (
    <View style={styles.pass}>
      <NesamStrip />
      <View style={styles.who}>
        <Avatar name={name} size={36} />
        <View style={styles.words}>
          <Text style={styles.name} numberOfLines={1}>{name}</Text>
          <Text style={styles.sub} numberOfLines={1}>{sub}</Text>
        </View>
        <View style={styles.stamp} accessible accessibilityLabel="Already in your fleet">
          <Ionicons name="checkmark-circle" size={13} color={colors.success} />
          <Text style={styles.stampText}>IN YOUR{'\n'}FLEET</Text>
        </View>
      </View>
      <View style={styles.tear}>
        <View style={[styles.notch, styles.notchLeft]} />
        <View style={styles.dashes}>{Array.from({ length: 28 }, (_, i) => <View key={i} style={styles.dash} />)}</View>
        <View style={[styles.notch, styles.notchRight]} />
      </View>
      <View style={styles.actions}>
        <Pressable onPress={onOpen} style={styles.action} accessibilityRole="button">
          <Text style={styles.open}>Open driver</Text>
          <Ionicons name="arrow-forward" size={13} color={colors.primary} />
        </Pressable>
        {onDifferent ? (
          <>
            <View style={styles.rule} />
            <Pressable onPress={onDifferent} style={styles.action} accessibilityRole="button" accessibilityLabel="Use a different mobile number">
              <Ionicons name="refresh" size={13} color={colors.muted} />
              <Text style={styles.other}>Change number</Text>
            </Pressable>
          </>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pass: { backgroundColor: colors.white, borderRadius: 14, borderWidth: 1, borderColor: colors.primaryBorder, overflow: 'hidden' },
  who: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6 },
  words: { flex: 1, minWidth: 0 },
  name: { fontSize: 13.5, lineHeight: 19, fontWeight: '700', color: colors.ink },
  sub: { fontSize: 11, lineHeight: 16, color: colors.muted },
  // Tilted like a rubber stamp.
  stamp: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 7, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.success, transform: [{ rotate: '-6deg' }] },
  stampText: { fontSize: 8.5, lineHeight: 11, fontWeight: '700', letterSpacing: 0.7, color: colors.success },
  tear: { flexDirection: 'row', alignItems: 'center', height: 12 },
  // Half circles bitten out of the two edges.
  notch: { width: 12, height: 12, borderRadius: 6, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.bg },
  notchLeft: { marginLeft: -7 },
  notchRight: { marginRight: -7 },
  dashes: { flex: 1, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 5, overflow: 'hidden' },
  dash: { width: 5, height: 1, backgroundColor: colors.primaryBorder },
  actions: { flexDirection: 'row', alignItems: 'center' },
  action: { flex: 1, minHeight: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  rule: { width: 1, height: 16, backgroundColor: colors.primaryBorder },
  open: { fontSize: 12, fontWeight: '700', color: colors.primary },
  other: { fontSize: 12, fontWeight: '600', color: colors.muted },
});
