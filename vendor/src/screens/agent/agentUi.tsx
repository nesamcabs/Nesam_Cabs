// The few pieces the agent screens share.
import React from 'react';
import { Pressable, StyleSheet, View, type KeyboardTypeOptions } from 'react-native';
import { Text, TextInput } from '../../components/kit/Text';
import { colors } from '../../theme';

export const money = (n: number): string => `${n < 0 ? '-' : ''}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export function Field({ label, value, onChange, placeholder, keyboard }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; keyboard?: KeyboardTypeOptions }) {
  return (
    <View style={ui.field}>
      <Text style={ui.label}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor="#A9AEB8" keyboardType={keyboard} accessibilityLabel={label} style={ui.input} />
    </View>
  );
}

export function Chips<T extends string>({ options, value, onChange }: { options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <View style={ui.chips}>
      {options.map(([key, text]) => (
        <Pressable key={key} onPress={() => onChange(key)} accessibilityRole="radio" accessibilityState={{ checked: value === key }} style={[ui.chip, value === key && ui.chipOn]}>
          <Text style={[ui.chipText, value === key && { color: colors.white }]}>{text}</Text>
        </Pressable>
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
  input: { fontSize: 15, fontWeight: '600', color: colors.ink, paddingVertical: 4, minWidth: 0 },
  value: { fontSize: 14, fontWeight: '600', color: colors.ink },
  small: { fontSize: 12, lineHeight: 18, color: colors.muted },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 },
  chip: { minHeight: 36, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 999, borderWidth: 1.5, borderColor: colors.primaryBorder, backgroundColor: colors.white },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12.5, fontWeight: '700', color: colors.primary },
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 14, marginBottom: 10, gap: 6, backgroundColor: colors.white },
  line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  lineLabel: { flexShrink: 1, fontSize: 13, color: colors.text },
});
