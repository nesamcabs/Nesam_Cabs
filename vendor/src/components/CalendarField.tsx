// A date field with its own calendar, the same on Android and the web. It opens inside the page (a popup's Modal would not let
// a second window take focus): tap a year, step through the months, tap a day. Made for expiry dates, which are often a year
// or more ahead, so the year is one tap away.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './kit/Text';
import { displayDate } from './fields';
import { colors, space, type } from '../theme';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
/** How many years, from the earliest allowed one, get their own button. The arrows reach any later year. */
const YEAR_BUTTONS = 5;

const pad = (n: number) => String(n).padStart(2, '0');
const isoOf = (year: number, month: number, day: number) => `${year}-${pad(month + 1)}-${pad(day)}`;
/** A month as one number, so two months can be compared and stepped through. */
const monthNo = (year: number, month: number) => year * 12 + month;

export function CalendarField({ label, value, onChange, minimumDate, required, error, centeredLabel, inline, boxed, style, onOpenChange, yearButtons = YEAR_BUTTONS, maximumDate, part, open: openProp, onToggle }: {
  /** Split mode: "tile" draws only the box, "panel" only the calendar (mount it while open). The page owns the open state (open, onToggle), so the two can sit apart. */
  part?: "tile" | "panel";
  open?: boolean;
  onToggle?: () => void;
  /** Replaces the space under the field, so it can sit in a row beside others. */
  style?: StyleProp<ViewStyle>;
  /** Told when the calendar opens or closes, so a row can give it the full width while it is open. */
  onOpenChange?: (open: boolean) => void;
  /** The label sits inside the box, above the date, like a boxed text field. */
  boxed?: boolean;
  /** For papers that run many years ahead, such as a licence: more years with their own button. */
  yearButtons?: number;
  /** The label and a small date button on one line, for a date that sits inside a document row. */
  inline?: boolean;
  label: string;
  error?: string;
  /** For short centred popups; in forms the label stays at the left like the other fields. */
  centeredLabel?: boolean;
  /** yyyy-mm-dd, or empty. */
  value: string;
  onChange: (iso: string) => void;
  /** The earliest day that can be chosen. */
  minimumDate: Date;
  /** The latest day that can be chosen (none when left out). */
  maximumDate?: Date;
  required?: boolean;
}) {
  const minIso = isoOf(minimumDate.getFullYear(), minimumDate.getMonth(), minimumDate.getDate());
  const maxIso = maximumDate ? isoOf(maximumDate.getFullYear(), maximumDate.getMonth(), maximumDate.getDate()) : '';
  const last = maximumDate ? monthNo(maximumDate.getFullYear(), maximumDate.getMonth()) : Infinity;
  const first = monthNo(minimumDate.getFullYear(), minimumDate.getMonth());
  const split = part !== undefined;
  const [innerOpen, setInnerOpen] = useState(false);
  const open = split ? !!openProp : innerOpen;
  const setOpen = (next: boolean | ((o: boolean) => boolean)) => {
    if (!split) return setInnerOpen(next);
    const v = typeof next === "function" ? next(open) : next;
    if (v !== open) onToggle?.();
    return undefined;
  };
  const [view, setView] = useState(() => (split && value ? Math.max(first, monthNo(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1)) : first));
  useEffect(() => { if (!split) onOpenChange?.(open); }, [open, onOpenChange, split]);
  const year = Math.floor(view / 12);
  const month = view % 12;

  // Opening starts on the chosen date's month, or the first month that can be chosen.
  const toggle = () => {
    if (!open) setView(value ? Math.max(first, monthNo(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1)) : first);
    setOpen((o) => !o);
  };

  const blanks = new Date(year, month, 1).getDay();
  const length = new Date(year, month + 1, 0).getDate();
  const cells = [...Array<number>(blanks).fill(0), ...Array.from({ length }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(0);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));

  return (
    <View style={style ?? { marginBottom: space.md }}>
      {part === "panel" ? null : boxed ? (
        <Pressable onPress={toggle} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${label}: ${value ? displayDate(value) : 'not chosen'}`}
          style={({ pressed }) => [styles.boxed, (open || !!error) && styles.fieldOpen, pressed && { opacity: 0.85 }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.boxedLabel} numberOfLines={1}>
              {label}
              {required ? <Text style={{ color: colors.primary }}> *</Text> : null}
            </Text>
            <Text style={[styles.boxedValue, !value && styles.boxedEmpty]}>{value ? displayDate(value) : 'Select date'}</Text>
          </View>
          <Ionicons name="calendar-outline" size={18} color={colors.primary} />
        </Pressable>
      ) : (
      <View style={inline ? styles.inlineRow : undefined}>
        <Text style={[type.label, styles.label, centeredLabel && styles.centred, inline && styles.inlineLabel]}>
          {label}
          {required ? <Text style={{ color: colors.primary }}> *</Text> : null}
        </Text>
        <Pressable onPress={toggle} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${label}: ${value ? displayDate(value) : 'not chosen'}`}
          style={({ pressed }) => [styles.field, inline && styles.inlineField, (open || !!error) && styles.fieldOpen, pressed && { opacity: 0.85 }]}>
          <Ionicons name="calendar-outline" size={inline ? 15 : 18} color={colors.primary} />
          <Text style={[styles.fieldText, inline && styles.inlineText, !value && styles.fieldEmpty]}>{value ? displayDate(value) : 'Select date'}</Text>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={inline ? 13 : 15} color={colors.muted} />
        </Pressable>
      </View>
      )}
      {error && part !== "panel" ? <Text style={[styles.error, centeredLabel && styles.centred, inline && styles.inlineError]}>{error}</Text> : null}

      {open && part !== "tile" ? (
        <View style={styles.panel}>
          {/* Five to a row. */}
          {Array.from({ length: Math.ceil(yearButtons / YEAR_BUTTONS) }, (_, r) => (
            <View key={r} style={[styles.years, r > 0 && { marginTop: 6 }]}>
              {Array.from({ length: YEAR_BUTTONS }, (_, i) => minimumDate.getFullYear() + r * YEAR_BUTTONS + i).map((y) => {
                const on = y === year;
                return (
                  <Pressable key={y} onPress={() => setView(Math.min(last, Math.max(first, monthNo(y, month))))} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Year ${y}`} style={[styles.year, on && styles.yearOn]}>
                    <Text style={[styles.yearText, on && styles.onText]}>{y}</Text>
                  </Pressable>
                );
              })}
            </View>
          ))}

          <View style={styles.monthRow}>
            <Pressable onPress={() => setView(view - 1)} disabled={view <= first} hitSlop={8} accessibilityRole="button" accessibilityLabel="Previous month" style={[styles.arrow, view <= first && { opacity: 0.35 }]}>
              <Ionicons name="chevron-back" size={16} color={colors.primary} />
            </Pressable>
            <Text style={styles.monthName} accessibilityLiveRegion="polite">{MONTHS[month]} {year}</Text>
            <Pressable onPress={() => setView(view + 1)} disabled={view >= last} hitSlop={8} accessibilityRole="button" accessibilityLabel="Next month" style={[styles.arrow, view >= last && { opacity: 0.35 }]}>
              <Ionicons name="chevron-forward" size={16} color={colors.primary} />
            </Pressable>
          </View>

          <View style={styles.week}>
            {WEEKDAYS.map((w) => <Text key={w} style={styles.weekday}>{w}</Text>)}
          </View>
          {weeks.map((week, r) => (
            <View key={r} style={styles.week}>
              {week.map((day, c) => {
                if (!day) return <View key={c} style={styles.cell} />;
                const iso = isoOf(year, month, day);
                const off = iso < minIso || (!!maxIso && iso > maxIso);
                const on = iso === value;
                return (
                  <Pressable key={c} onPress={() => { onChange(iso); setOpen(false); }} disabled={off} accessibilityRole="button" accessibilityState={{ selected: on, disabled: off }} accessibilityLabel={displayDate(iso)} style={styles.cell}>
                    {({ pressed }) => (
                      <View style={[styles.day, pressed && !on && styles.dayPressed, on && styles.dayOn]}>
                        <Text style={[styles.dayText, off && styles.dayOff, on && styles.onText]}>{day}</Text>
                      </View>
                    )}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { marginBottom: 6 },
  centred: { textAlign: 'center' },
  error: { color: colors.primaryDark, fontSize: 12, marginTop: 4 },
  field: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  fieldOpen: { borderColor: colors.primary },
  fieldText: { fontSize: 14, fontWeight: '700', color: colors.ink },
  fieldEmpty: { fontWeight: '500', color: colors.muted },
  boxed: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, paddingHorizontal: space.md, paddingVertical: 5, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  boxedLabel: { fontSize: 10.5, lineHeight: 15, fontWeight: '600', color: colors.ink },
  boxedValue: { fontSize: 14, lineHeight: 21, color: colors.text },
  boxedEmpty: { color: colors.faint },
  // Starts under the row's title, past its icon.
  inlineRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingLeft: 43 },
  inlineLabel: { flexShrink: 1, marginBottom: 0 },
  inlineField: { minHeight: 36, minWidth: 156, gap: 7, paddingHorizontal: 11, borderRadius: 10 },
  inlineText: { fontSize: 12.5 },
  inlineError: { textAlign: 'right' },
  panel: { marginTop: 8, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.white },
  years: { flexDirection: 'row', gap: 6 },
  year: { flex: 1, height: 30, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  yearOn: { backgroundColor: colors.primary },
  yearText: { fontSize: 12, fontWeight: '700', color: colors.primary },
  onText: { color: colors.white, fontWeight: '700' },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, marginBottom: 6 },
  arrow: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  monthName: { fontSize: 13.5, fontWeight: '700', color: colors.ink },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', fontSize: 10.5, fontWeight: '600', color: colors.muted, paddingVertical: 4 },
  cell: { flex: 1, height: 36, alignItems: 'center', justifyContent: 'center' },
  day: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  dayPressed: { backgroundColor: colors.primarySoft },
  dayOn: { backgroundColor: colors.primary },
  dayText: { fontSize: 12.5, fontWeight: '500', color: colors.ink },
  dayOff: { color: '#C3C8D0' },
});
