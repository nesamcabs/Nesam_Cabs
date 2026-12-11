// "Delete your account?" from My Profile: what happens, in three short lines, before the request is sent.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxDialog } from './Dialog';
import { NxIcon, type NxIconName } from './Icon';
import { NxButton } from './primitives';
import { nx } from '../../theme/nx';

const STEPS: { icon: NxIconName; text: string }[] = [
  { icon: 'wallet', text: 'Open duties, dues, wallet and deposit are settled first' },
  { icon: 'trash', text: 'Then your account and personal data are deleted' },
  { icon: 'document', text: 'Trip and settlement records are kept, as the law requires' },
];

export function DeleteAccountDialog({ visible, onClose, onRequest }: { visible: boolean; onClose: () => void; onRequest: () => void }) {
  return (
    <NxDialog
      visible={visible}
      onClose={onClose}
      title="Delete your account?"
      hideHeader
      compact
      footer={
        <View style={styles.buttons}>
          <NxButton title="Keep account" compact onPress={onClose} style={styles.button} />
          <NxButton title="Request deletion" variant="soft" compact onPress={onRequest} style={styles.button} />
        </View>
      }
    >
      <View style={styles.head}>
        <View style={styles.mark}>
          <NxIcon name="trash" size={20} color={nx.red} />
        </View>
        <Text style={styles.title} accessibilityRole="header">Delete your account?</Text>
        <Text style={styles.sub}>NESAM checks your request before deleting.</Text>
      </View>
      <View style={styles.steps}>
        {STEPS.map((s) => (
          <View key={s.text} style={styles.step}>
            <NxIcon name={s.icon} size={15} color={nx.muted} />
            <Text style={styles.stepText}>{s.text}</Text>
          </View>
        ))}
      </View>
    </NxDialog>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', paddingTop: 10 },
  mark: { width: 44, height: 44, borderRadius: 22, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 9 },
  title: { fontSize: 15.5, lineHeight: 22, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  sub: { fontSize: 11.5, lineHeight: 17, color: nx.muted, textAlign: 'center', marginTop: 2 },
  steps: { marginTop: 12, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, backgroundColor: nx.page },
  step: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 },
  stepText: { flex: 1, fontSize: 11.5, lineHeight: 17, color: nx.text },
  buttons: { flexDirection: 'row', gap: 9 },
  button: { flex: 1 },
});
