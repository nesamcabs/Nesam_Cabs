// What came of a scan, one line for each field: done, still to do, or a problem, with the next step in plain words.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../kit/Text';
import { colors } from '../../theme';

export type ScanState = 'done' | 'todo' | 'problem';
export interface ScanLine {
  label: string;
  state: ScanState;
  /** What stands for this field now, in a few words. */
  text: string;
  /** What to do about it, when something is needed. */
  help?: string;
}

const LOOK = {
  done: { icon: 'checkmark-circle', color: colors.success, bg: colors.successSoft, line: colors.successBorder },
  todo: { icon: 'create', color: colors.warning, bg: colors.warningSoft, line: colors.warningBorder },
  problem: { icon: 'close-circle', color: colors.primaryDark, bg: colors.primarySoft, line: colors.primaryBorder },
} as const;

export function ScanResult({ lines }: { lines: ScanLine[] }) {
  return (
    <View style={styles.list} accessibilityLiveRegion="polite">
      {lines.map(({ label, state, text, help }) => {
        const look = LOOK[state];
        return (
          <View key={label} style={[styles.row, { backgroundColor: look.bg, borderColor: look.line }]}>
            <Ionicons name={look.icon} size={18} color={look.color} style={styles.icon} />
            <View style={styles.words}>
              <Text style={styles.label}>{label}</Text>
              <Text style={[styles.text, { color: look.color }]}>{text}</Text>
              {help ? <Text style={styles.help}>{help}</Text> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** The note under a scan: what was filled as one tidy line, with the rest below it. Any other message stays as plain words. */
export function ScanNote({ note }: { note: string }) {
  const [, list, rest] = /^Filled: ([^.]+)\.\s*(.*)$/.exec(note) ?? [];
  if (!list) return <Text style={styles.plain} accessibilityLiveRegion="polite">{note}</Text>;
  const fromRegDate = list.includes(' (from the registration date)');
  const names = list.replace(' (from the registration date)', '').split(', ');
  const joined = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return (
    <View style={styles.note}>
      <ScanResult lines={[{
        label: 'Filled from the scan',
        state: rest.includes('not found') ? 'todo' : 'done',
        text: joined.charAt(0).toUpperCase() + joined.slice(1),
        help: [fromRegDate ? 'Year is taken from the registration date.' : '', rest].filter(Boolean).join(' '),
      }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  // ScanResult leaves room below for an upload row, which a note does not need.
  note: { marginTop: 8, marginBottom: -12 },
  plain: { marginTop: 7, fontSize: 11.5, lineHeight: 16, fontWeight: '600', color: colors.ink, textAlign: 'center' },
  // The bottom margin makes up for the pull the upload row puts on whatever sits under it.
  list: { gap: 6, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1 },
  icon: { marginTop: 1 },
  words: { flex: 1, minWidth: 0 },
  label: { fontSize: 10.5, fontWeight: '600', color: colors.muted },
  text: { fontSize: 12.5, lineHeight: 18, fontWeight: '700' },
  help: { fontSize: 11.5, lineHeight: 17, fontWeight: '500', color: colors.ink, marginTop: 2 },
});
