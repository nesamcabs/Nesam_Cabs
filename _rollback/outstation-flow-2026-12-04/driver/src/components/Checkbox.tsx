import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './nx/Text';
import { colors, radius, space } from '../theme';

/** A labelled tick box with a large touch target. */
export function Checkbox({ checked, onChange, label, tone = colors.primary, small }: { checked: boolean; onChange: (v: boolean) => void; label: string; tone?: string; /** The slimmer box of a compact popup. */ small?: boolean }) {
  return (
    <Pressable onPress={() => onChange(!checked)} style={[styles.row, small && styles.rowSmall]} hitSlop={small ? 6 : undefined} accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={label}>
      <View style={[styles.box, small && styles.boxSmall, { borderColor: tone }, checked && { backgroundColor: tone }]}>{checked ? <Text style={[styles.tick, small && styles.tickSmall]}>✓</Text> : null}</View>
      <Text style={[styles.label, small && styles.labelSmall]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.sm },
  box: { width: 26, height: 26, borderRadius: radius.sm, borderWidth: 2, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  tick: { color: colors.white, fontWeight: '900', fontSize: 16 },
  label: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.ink },
  rowSmall: { gap: 10, paddingVertical: 0 },
  boxSmall: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5 },
  tickSmall: { fontSize: 12, lineHeight: 16 },
  labelSmall: { fontSize: 12.5, lineHeight: 18 },
});
