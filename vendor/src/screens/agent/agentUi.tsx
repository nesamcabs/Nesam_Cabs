// The few pieces the agent screens share.
import React from 'react';
import { Pressable, StyleSheet, View, type KeyboardTypeOptions, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput } from '../../components/kit/Text';
import { colors } from '../../theme';

export const money = (n: number): string => `${n < 0 ? '-' : ''}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export function Field({ label, value, onChange, placeholder, keyboard, style, centered, compact, prefix, icon }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; keyboard?: KeyboardTypeOptions; style?: StyleProp<ViewStyle>; /** Label and typed text in the middle of the box. */ centered?: boolean; /** A smaller box (also centred). */ compact?: boolean; /** Shown before the typed value, e.g. +91 or a country-code picker (not part of the value). */ prefix?: string | React.ReactNode; /** A small icon on the left edge of the box. */ icon?: React.ComponentProps<typeof Ionicons>['name'] }) {
  const middle = centered || compact;
  const input = <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor="#A9AEB8" keyboardType={keyboard} accessibilityLabel={label} style={[ui.input, compact && ui.inputCompact, middle && { textAlign: 'center' }, prefix ? { flexShrink: 1, minWidth: 90, textAlign: 'left' } : null]} />;
  return (
    <View style={[ui.field, compact && ui.fieldCompact, style]}>
      {icon ? <View pointerEvents="none" style={ui.fieldIcon}><View style={ui.fieldIconTile}><Ionicons name={icon} size={17} color={colors.primary} /></View></View> : null}
      <Text style={[ui.label, compact && ui.labelCompact, middle && { textAlign: 'center' }]}>{label}</Text>
      {prefix ? (
        <View style={ui.prefixRow}>
          {typeof prefix === 'string'
            ? <Text numberOfLines={1} style={[ui.input, compact && ui.inputCompact, { color: colors.muted, marginRight: 6, flexShrink: 0, lineHeight: 26, textAlignVertical: 'center' }]}>{prefix}</Text>
            : <View style={{ marginRight: 4, flexShrink: 0 }}>{prefix}</View>}
          {input}
        </View>
      ) : input}
    </View>
  );
}

/** `columns` lays the choices out as an even grid (every choice the same width) instead of a ragged wrapping row. */
export function Chips<T extends string>({ options, value, onChange, columns }: { options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void; columns?: number }) {
  const cell = columns ? { width: `${100 / columns}%` as const, paddingHorizontal: 4, paddingVertical: 4 } : null;
  return (
    <View style={columns ? ui.grid : ui.chips}>
      {options.map(([key, text]) => (
        <View key={key} style={cell ?? undefined}>
          <Pressable onPress={() => onChange(key)} accessibilityRole="radio" accessibilityState={{ checked: value === key }} style={[ui.chip, columns ? ui.chipFill : null, value === key && ui.chipOn]}>
            <Text style={[ui.chipText, value === key && { color: colors.white }]} numberOfLines={1}>{text}</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

export function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <View style={ui.line}>
      <Text style={[ui.lineLabel, bold && { color: colors.ink, fontWeight: '700' }]}>{label}</Text>
      <Text style={[ui.value, bold && { fontWeight: '700' }]}>{value}</Text>
    </View>
  );
}

export const ui = StyleSheet.create({
  field: { borderWidth: 1, borderColor: colors.field, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8, marginBottom: 10, backgroundColor: colors.white },
  label: { fontSize: 11, fontWeight: '600', color: colors.muted },
  // A fixed one-line height, so an empty field is as tall as a filled one and every box in the form matches.
  input: { fontSize: 15, fontWeight: '600', color: colors.ink, height: 26, paddingVertical: 0, paddingHorizontal: 0, minWidth: 0 },
  fieldCompact: { borderRadius: 12, paddingHorizontal: 10, paddingVertical: 9, alignItems: 'stretch', minHeight: 62, justifyContent: 'center' },
  // A soft red round tile, centred on the box (the box's 10px bottom margin is left out of the centring).
  fieldIcon: { position: 'absolute', left: 10, top: 0, bottom: 10, justifyContent: 'center' },
  fieldIconTile: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  prefixRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  labelCompact: { fontSize: 11.5, textAlign: 'center', marginBottom: 2 },
  inputCompact: { fontSize: 15, height: 26, textAlign: 'center' },
  value: { fontSize: 14, fontWeight: '600', color: colors.ink },
  small: { fontSize: 12, lineHeight: 18, color: colors.muted },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4, marginVertical: 4 },
  chipFill: { alignItems: 'center', paddingHorizontal: 6 },
  chip: { minHeight: 36, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 999, borderWidth: 1.5, borderColor: colors.primaryBorder, backgroundColor: colors.white },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12.5, fontWeight: '700', color: colors.primary },
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 14, marginBottom: 10, gap: 6, backgroundColor: colors.white },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  lineLabel: { flexShrink: 1, fontSize: 13, color: colors.text },
});
