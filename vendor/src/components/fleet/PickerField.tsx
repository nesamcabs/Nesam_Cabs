// A select box whose list opens right under it, on the same page (no second sheet): a short, scrollable panel. In a searchable
// one the box itself is typed in ("toyota"), so nobody has to scroll a long list. Used where a list is long or depends on
// another choice (models of the make).
import React, { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput } from '../kit/Text';
import { colors, radius, space } from '../../theme';

export interface PickerOption { value: string; label: string; hint?: string }

/** Compared without spaces, hyphens or capitals, so "wagonr" finds "Wagon R". */
const searchKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9+]/g, '');

/** The options holding what was typed; those that begin with it come first, so Enter takes the likeliest one. */
export function matchOptions(options: PickerOption[], typed: string): PickerOption[] {
  const q = searchKey(typed);
  if (!q) return options;
  const found = options.filter((o) => searchKey(o.label).includes(q));
  const first = (o: PickerOption) => (searchKey(o.label).startsWith(q) ? 0 : 1);
  return found.sort((a, b) => first(a) - first(b));
}

export function PickerField({
  label,
  value,
  options,
  onChange,
  placeholder = 'Select',
  disabled,
  disabledText,
  locked,
  error,
  hint,
  required,
  searchable = true,
  suffix = '',
  style,
  centeredLabel,
  boxed,
}: {
  /** The heading in the middle. */
  centeredLabel?: boolean;
  /** The label sits inside the box, above the value, both in the middle. */
  boxed?: boolean;
  label: string;
  value: string;
  options: PickerOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  /** Not choosable yet (e.g. the model before a make is picked); `disabledText` says why. */
  disabled?: boolean;
  disabledText?: string;
  /** Filled automatically and not changeable: shown with a lock. Use together with `disabled`. */
  locked?: boolean;
  error?: string;
  hint?: string;
  required?: boolean;
  /** The box can be typed in to find an option (on by default). */
  searchable?: boolean;
  /** Appended to the shown value, e.g. " passengers". */
  suffix?: string;
  style?: object;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const input = useRef<TextInput>(null);
  const current = options.find((o) => o.value === value);
  const matches = useMemo(() => matchOptions(options, query), [options, query]);
  // With nothing matching, "Other" stays on offer for a make or model that is not in the list.
  const shown = matches.length ? matches : options.filter((o) => o.label.startsWith('Other'));
  const typing = searchable && !disabled;
  const close = () => { setOpen(false); setQuery(''); input.current?.blur(); };
  const pick = (v: string) => { onChange(v); close(); };
  const name = <>{label}{required ? <Text style={{ color: colors.primary }}> *</Text> : null}</>;
  // In a boxed field the label is laid over the top of the value and lets taps through. The empty slot balances the icon on
  // the right, so both lines stay in the true middle.
  const inBox = (control: React.ReactNode) => !boxed ? control : (
    <>
      <View style={styles.boxBalance} />
      <View style={styles.boxBody}>
        {control}
        <View style={styles.boxLabelSlot} pointerEvents="none">
          <Text style={styles.boxLabel} numberOfLines={1}>{name}</Text>
        </View>
      </View>
    </>
  );

  return (
    <View style={[{ marginBottom: space.md }, style]}>
      {boxed ? null : <Text style={[styles.label, centeredLabel && { textAlign: 'center' }]}>{name}</Text>}
      {typing ? (
        // The box itself is typed in, and the matches show below it. Tapping into it shows the whole list.
        <View style={[styles.field, boxed && styles.fieldBoxed, open && styles.fieldOpen, !!error && styles.fieldError]}>
          {inBox(<TextInput
            ref={input}
            value={open ? query : current ? `${current.label}${suffix}` : ''}
            onFocus={() => { setQuery(''); setOpen(true); }}
            onPressIn={() => setOpen(true)}
            onChangeText={(t) => { setQuery(t); setOpen(true); }}
            onSubmitEditing={() => { const best = query.trim() ? shown[0] : undefined; if (best) pick(best.value); }}
            returnKeyType="done"
            placeholder={current ? current.label : placeholder}
            placeholderTextColor={colors.faint}
            style={[styles.searchInput, boxed && styles.inputBoxed]}
            autoCorrect={false}
            accessibilityLabel={`${label}: type to search`}
          />)}
          <Pressable onPress={() => (open ? close() : input.current?.focus())} hitSlop={10} accessibilityRole="button" accessibilityLabel={`${open ? 'Close' : 'Open'} ${label} list`}>
            <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={17} color={colors.muted} />
          </Pressable>
        </View>
      ) : (
        <Pressable
          onPress={() => !disabled && (open ? close() : setOpen(true))}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${current ? current.label : disabled ? disabledText ?? '' : placeholder}`}
          accessibilityState={{ disabled: !!disabled, expanded: open }}
          style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.field, boxed && styles.fieldBoxed, !!error && styles.fieldError, disabled && styles.fieldOff, hovered && !disabled && { borderColor: '#C3C8D0' }, open && styles.fieldOpen]}
        >
          {inBox(<Text style={[styles.value, boxed && styles.valueBoxed, !current && styles.placeholder]} numberOfLines={1}>
            {current ? `${current.label}${suffix}` : disabled ? disabledText ?? placeholder : placeholder}
          </Text>)}
          <Ionicons name={locked ? 'lock-closed-outline' : open ? 'chevron-up' : 'chevron-down'} size={locked ? 15 : 17} color={locked ? colors.muted : disabled ? '#C3C8D0' : colors.muted} />
        </Pressable>
      )}
      {open ? (
        <View style={styles.panel}>
          <ScrollView style={styles.list} nestedScrollEnabled keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator>
            {matches.length === 0 ? <Text style={[styles.none, shown.length > 0 && { paddingVertical: 10 }]}>Nothing matches “{query}”.</Text> : null}
            {shown.map((o) => {
              const on = o.value === value;
              return (
                <Pressable
                  key={o.value}
                  onPress={() => pick(o.value)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.option, on && styles.optionOn, hovered && !on && { backgroundColor: colors.bg }]}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.optionText, on && { color: colors.primary, fontWeight: '700' }]} numberOfLines={1}>{o.label}{suffix}</Text>
                    {o.hint ? <Text style={styles.optionHint} numberOfLines={1}>{o.hint}</Text> : null}
                  </View>
                  {on ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** A read-only field that shows a value NESAM filled in (with a lock), e.g. the category. */
export function LockedField({ label, value, placeholder, hint }: { label: string; value: string; placeholder: string; hint?: string }) {
  return (
    <View style={{ marginBottom: space.md }}>
      <View style={styles.lockedLabel}>
        <Text style={styles.label}>{label}</Text>
        <Ionicons name="lock-closed-outline" size={12} color={colors.faint} />
      </View>
      <View style={[styles.field, styles.fieldOff]} accessibilityLabel={`${label}: ${value || placeholder}`}>
        <Text style={[styles.value, !value && styles.placeholder]} numberOfLines={1}>{value || placeholder}</Text>
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 12, fontWeight: '600', color: colors.ink, marginBottom: 7 },
  lockedLabel: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  field: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: colors.field, borderRadius: radius.md, paddingHorizontal: 13, backgroundColor: colors.white },
  fieldBoxed: { minHeight: 54 },
  boxBalance: { width: 17 },
  boxBody: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'stretch' },
  // Reaches over both side slots to the box's edges, so a long label still fits a half-width box.
  boxLabelSlot: { position: 'absolute', top: 6, left: -34, right: -34 },
  boxLabel: { fontSize: 10.5, lineHeight: 15, fontWeight: '600', color: colors.ink, textAlign: 'center' },
  inputBoxed: { width: '100%', textAlign: 'center', paddingHorizontal: 0, paddingTop: 21, paddingBottom: 5 },
  valueBoxed: { textAlign: 'center', paddingTop: 23, paddingBottom: 7 },
  fieldError: { borderColor: colors.primary },
  fieldOpen: { borderColor: colors.primary },
  fieldOff: { backgroundColor: colors.bg, borderColor: colors.border },
  value: { flex: 1, fontSize: 14, color: colors.ink },
  placeholder: { color: colors.faint },
  error: { fontSize: 12, color: colors.primary, marginTop: 5 },
  hint: { fontSize: 11, color: colors.muted, marginTop: 5 },
  panel: { marginTop: 6, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.white, padding: 6, shadowColor: '#0F172A', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  list: { maxHeight: 248 },
  searchInput: { flex: 1, minWidth: 0, fontSize: 14, color: colors.ink, paddingVertical: 10 },
  none: { fontSize: 13, color: colors.muted, textAlign: 'center', paddingVertical: 24 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.md, marginBottom: 3 },
  optionOn: { backgroundColor: colors.primarySoft },
  optionText: { fontSize: 14, color: colors.ink },
  optionHint: { fontSize: 11, color: colors.muted, marginTop: 2 },
});
