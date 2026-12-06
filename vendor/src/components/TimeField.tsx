// A time field that matches CalendarField's boxed tile: the label above, the time below, an icon at the end. Tapping opens a
// small panel in the page: hour, minute and AM / PM as chips, like the Nesam Cabs booking page's time sheet.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './kit/Text';
import { colors, space } from '../theme';

const HOURS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
// Every 5 minutes, like the Nesam Cabs time sheet.
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));
const HALVES = ['AM', 'PM'] as const;

export type Half = (typeof HALVES)[number];

export function TimeField({ label, hour, minute, half, onChange, style, onOpenChange, available, error, part, open: openProp, onToggle }: {
  /** Split mode: "tile" draws only the box, "panel" only the chips (mount it while open). The page owns the open state (open, onToggle), so the two can sit apart. */
  part?: "tile" | "panel";
  open?: boolean;
  onToggle?: () => void;
  label: string;
  hour: string;
  minute: string;
  half: Half;
  onChange: (next: { hour: string; minute: string; half: Half }) => void;
  style?: StyleProp<ViewStyle>;
  /** Told when the panel opens or closes, so a row can give it the full width while it is open. */
  onOpenChange?: (open: boolean) => void;
  /** Whether a time (0-23 hour, minute) can be chosen; times that cannot are greyed out. */
  available?: (hour24: number, minute: number) => boolean;
  error?: string;
}) {
  const split = part !== undefined;
  const [innerOpen, setInnerOpen] = useState(false);
  const open = split ? !!openProp : innerOpen;
  const setOpen = (next: boolean | ((o: boolean) => boolean)) => {
    if (!split) return setInnerOpen(next);
    const v = typeof next === "function" ? next(open) : next;
    if (v !== open) onToggle?.();
    return undefined;
  };
  useEffect(() => { if (!split) onOpenChange?.(open); }, [open, onOpenChange, split]);
  const h24Of = (h: string, p: Half) => (Number(h) % 12) + (p === 'PM' ? 12 : 0);
  const ok = (h: string, m: string, p: Half) => !available || available(h24Of(h, p), Number(m));
  const anyMinute = (h: string, p: Half) => MINUTES.some((m) => ok(h, m, p));
  const anyHour = (p: Half) => HOURS.some((h) => anyMinute(h, p));
  // A change keeps the minute when it can still be chosen, otherwise moves to the first minute that can.
  const set = (part: Partial<{ hour: string; minute: string; half: Half }>) => {
    const next = { hour, minute, half, ...part };
    if (!ok(next.hour, next.minute, next.half)) next.minute = MINUTES.find((m) => ok(next.hour, m, next.half)) ?? next.minute;
    onChange(next);
  };
  // Choosing AM / PM moves to the first time of that half when the hour does not fit it.
  const setHalf = (p: Half) => {
    if (anyMinute(hour, p)) return set({ half: p });
    const h = HOURS.find((x) => anyMinute(x, p));
    set({ half: p, ...(h ? { hour: h } : {}) });
  };

  return (
    <View style={style ?? { marginBottom: space.md }}>
      {part === "panel" ? null : <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${label}: ${hour}:${minute} ${half}`}
        style={({ pressed }) => [styles.boxed, (open || !!error) && styles.boxedOpen, pressed && { opacity: 0.85 }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.label} numberOfLines={1}>{label}</Text>
          <Text style={styles.value} numberOfLines={1}>{hour}:{minute} {half}</Text>
        </View>
        <Ionicons name="time-outline" size={18} color={colors.primary} />
      </Pressable>}
      {error && part !== "panel" ? <Text style={styles.error}>{error}</Text> : null}
      {open && part !== "tile" ? (
        <View style={styles.panel}>
          <Text style={styles.group}>Hour</Text>
          <View style={styles.chips}>
            {HOURS.map((h) => <Chip key={h} text={h} on={h === hour} off={!anyMinute(h, half)} onPress={() => set({ hour: h })} />)}
          </View>
          <Text style={styles.group}>Minute</Text>
          <View style={styles.chips}>
            {MINUTES.map((m) => <Chip key={m} text={m} on={m === minute} off={!ok(hour, m, half)} onPress={() => set({ minute: m })} />)}
          </View>
          <Text style={styles.group}>AM or PM</Text>
          <View style={styles.chips}>
            {HALVES.map((h) => <Chip key={h} text={h} on={h === half} off={!anyHour(h)} onPress={() => setHalf(h)} />)}
          </View>
          <Pressable onPress={() => setOpen(false)} accessibilityRole="button" style={styles.done}>
            <Text style={styles.doneText}>Done</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function Chip({ text, on, off, onPress }: { text: string; on: boolean; off?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: !!off }} style={[styles.chip, on && styles.chipOn, off && styles.chipOff]}>
      <Text style={[styles.chipText, on && { color: colors.white }, off && styles.chipTextOff]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  boxed: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, paddingHorizontal: space.md, paddingVertical: 5, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  boxedOpen: { borderColor: colors.primary },
  label: { fontSize: 10.5, lineHeight: 15, fontWeight: '600', color: colors.ink },
  value: { fontSize: 14, lineHeight: 21, color: colors.text },
  panel: { marginTop: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, gap: 8 },
  group: { fontSize: 11, fontWeight: '700', color: colors.muted, textAlign: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  chip: { minWidth: 44, height: 36, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 999, borderWidth: 1.5, borderColor: colors.primaryBorder, backgroundColor: colors.white },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipOff: { borderColor: colors.border, backgroundColor: colors.white },
  chipTextOff: { color: '#C3C8D0', fontWeight: '500' },
  error: { color: colors.primaryDark, fontSize: 12, marginTop: 4 },
  chipText: { fontSize: 13, fontWeight: '700', color: colors.primary },
  done: { alignSelf: 'center', marginTop: 2, paddingHorizontal: 22, height: 34, justifyContent: 'center', borderRadius: 10, backgroundColor: colors.primarySoft },
  doneText: { fontSize: 13, fontWeight: '700', color: colors.primary },
});
