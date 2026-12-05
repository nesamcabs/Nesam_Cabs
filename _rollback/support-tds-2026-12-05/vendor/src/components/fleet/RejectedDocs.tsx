// The office's rejection, one line for each document with what is wrong, and the button to upload them again.
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../kit/Text';
import { Btn } from '../kit/core';
import { colors, fontFamily } from '../../theme';

/**
 * The saved reason has one "Document: what is wrong" line per document, then an optional "Office note: …" line.
 * The office note is never shown to the partner, so it and everything after it is dropped.
 * Earlier records ran the lines together with "; " and ". ", so those separate lines too. Anything else is shown as a note.
 */
export function rejectionLines(reason: string): { docs: { name: string; why: string }[]; note: string } {
  const docs: { name: string; why: string }[] = [];
  const notes: string[] = [];
  const shown = reason.split(/(?:^|\n|;\s+|\.\s+)\s*Office note:/)[0]!;
  for (const part of shown.split(/\n|;\s+|\.\s+/)) {
    const line = part.trim().replace(/\.$/, '');
    if (!line) continue;
    const found = /^([^:]{2,60}):\s*(.+)$/.exec(line);
    if (found) docs.push({ name: found[1]!, why: found[2]! });
    else notes.push(line);
  }
  return { docs, note: notes.join('. ') };
}

/** The same reason as one piece of text, for cards: without the office note. */
export function partnerReason(reason: string): string {
  const { docs, note } = rejectionLines(reason);
  return docs.length ? docs.map((d) => `${d.name}: ${d.why}`).join('\n') : note;
}

export function RejectedDocs({ reason, onUpdate, style }: { reason: string; onUpdate: () => void; style?: StyleProp<ViewStyle> }) {
  const { docs, note } = rejectionLines(reason);
  return (
    <View style={[styles.box, style]} accessibilityRole="alert">
      <View style={styles.head}>
        <Ionicons name="alert-circle" size={16} color={colors.primary} />
        <Text style={styles.title}>Documents rejected</Text>
      </View>
      <View style={styles.body}>
        {docs.map((d, i) => (
          <View key={`${d.name}-${i}`} style={[styles.row, i > 0 && styles.line]}>
            <Text style={styles.name}>{d.name}</Text>
            <Text style={styles.why}>{d.why}</Text>
          </View>
        ))}
        {/* With no document named, the written reason is all the partner has to go on. */}
        {!docs.length ? <Text style={[styles.why, styles.row]}>{note || 'Upload corrected documents for office review.'}</Text> : null}
        <Btn small full icon="cloud-upload-outline" title="Update documents" onPress={onUpdate} style={styles.button} />
      </View>
    </View>
  );
}

// A red title band over a plain white list with thin lines, like the rest of the Vehicle page: no boxes inside the box.
const styles = StyleSheet.create({
  box: { borderRadius: 12, borderWidth: 1, borderColor: colors.primaryBorder, backgroundColor: colors.white, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: colors.primarySoft },
  title: { fontFamily, fontSize: 13, lineHeight: 19, fontWeight: '700', color: colors.primary },
  body: { paddingHorizontal: 12, paddingBottom: 12 },
  row: { paddingVertical: 9 },
  line: { borderTopWidth: 1, borderTopColor: colors.divider },
  name: { fontFamily, fontSize: 13, lineHeight: 19, fontWeight: '600', color: colors.ink },
  why: { fontFamily, fontSize: 12, lineHeight: 18, color: colors.muted },
  button: { marginTop: 3 },
});
