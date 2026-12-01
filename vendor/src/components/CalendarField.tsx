// A date field with its own calendar, the same on Android and the web. It opens inside the page (a popup's Modal would not let
// a second window take focus): tap a year, step through the months, tap a day. Made for expiry dates, which are often a year
// or more ahead, so the year is one tap away.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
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

export function CalendarField({ label, value, onChange, minimumDate, required, error, centeredLabel }: {
  label: string;
  error?: string;
  /** For short centred popups; in forms the label stays at the left like the other fields. */
  centeredLabel?: boolean;
  /** yyyy-mm-dd, or empty. */
  value: string;
  onChange: (iso: string) => void;
  /** The earliest day that can be chosen. */
  minimumDate: Date;
  required?: boolean;
}) {
  const minIso = isoOf(minimumDate.getFullYear(), minimumDate.getMonth(), minimumDate.getDate());
  const first = monthNo(minimumDate.getFullYear(), minimumDate.getMonth());
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(first);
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
    <View style={{ marginBottom: space.md }}>
      <Text style={[type.label, styles.label, centeredLabel && styles.centred]}>
        {label}
        {required ? <Text style={{ color: colors.primary }}> *</Text> : null}
      </Text>
      <Pressable onPress={toggle} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${label}: ${value ? displayDate(value) : 'not chosen'}`}
        style={({ pressed }) => [styles.field, (open || !!error) && styles.fieldOpen, pressed && { opacity: 0.85 }]}>
        <Ionicons name="calendar-outline" size={18} color={colors.primary} />
        <Text style={[styles.fieldText, !value && styles.fieldEmpty]}>{value ? displayDate(value) : 'Select date'}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={colors.muted} />
      </Pressable>
      {error ? <Text style={[styles.error, centeredLabel && styles.centred]}>{error}</Text> : null}

      {open ? (
        <View style={styles.panel}>
          <View style={styles.years}>
            {Array.from({ length: YEAR_BUTTONS }, (_, i) => minimumDate.getFullYear() + i).map((y) => {
              const on = y === year;
              return (
                <Pressable key={y} onPress={() => setView(Math.max(first, monthNo(y, month)))} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Year ${y}`} style={[styles.year, on && styles.yearOn]}>
                  <Text style={[styles.yearText, on && styles.onText]}>{y}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.monthRow}>
            <Pressable onPress={() => setView(view - 1)} disabled={view <= first} hitSlop={8} accessibilityRole="button" accessibilityLabel="Previous month" style={[styles.arrow, view <= first && { opacity: 0.35 }]}>
              <Ionicons name="chevron-back" size={16} color={colors.primary} />
            </Pressable>
            <Text style={styles.monthName} accessibilityLiveRegion="polite">{MONTHS[month]} {year}</Text>
            <Pressable onPress={() => setView(view + 1)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Next month" style={styles.arrow}>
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
                const off = iso < minIso;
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
