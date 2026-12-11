// "Delete your account?" from Profile: what happens, in three short lines, before the request is sent. The same popup
// as in the driver app.
import React from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { colors, fontFamily } from '../../theme';

const STEPS: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }[] = [
  { icon: 'wallet-outline', text: 'Open duties, dues, wallet and deposit are settled first' },
  { icon: 'trash-outline', text: 'Then your account and personal data are deleted' },
  { icon: 'document-text-outline', text: 'Trip and settlement records are kept, as the law requires' },
];

export function DeleteAccountDialog({ visible, onClose, onRequest }: { visible: boolean; onClose: () => void; onRequest: () => void }) {
  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.fill}>
        <Pressable style={[StyleSheet.absoluteFill, styles.backdrop]} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close dialog" />
        <View style={styles.card} accessibilityViewIsModal>
          <View style={styles.mark}>
            <Ionicons name="trash-outline" size={20} color={colors.primary} />
          </View>
          <Text style={styles.title} accessibilityRole="header">Delete your account?</Text>
          <Text style={styles.sub}>NESAM checks your request before deleting.</Text>
          <View style={styles.steps}>
            {STEPS.map((s) => (
              <View key={s.text} style={styles.step}>
                <Ionicons name={s.icon} size={15} color={colors.muted} />
                <Text style={styles.stepText}>{s.text}</Text>
              </View>
            ))}
          </View>
          <View style={styles.buttons}>
            <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [styles.button, styles.keep, pressed && styles.pressed]}>
              <Text style={[styles.buttonText, { color: colors.white }]}>Keep account</Text>
            </Pressable>
            <Pressable onPress={onRequest} accessibilityRole="button" style={({ pressed }) => [styles.button, styles.request, pressed && styles.pressed]}>
              <Text style={[styles.buttonText, { color: colors.primaryDark }]}>Request deletion</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  backdrop: { backgroundColor: 'rgba(15,23,42,0.45)' },
  card: { width: '100%', maxWidth: 340, alignItems: 'center', backgroundColor: colors.white, borderRadius: 18, padding: 16 },
  mark: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 9 },
  title: { fontFamily, fontSize: 15.5, lineHeight: 22, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  sub: { fontFamily, fontSize: 11.5, lineHeight: 17, color: colors.muted, textAlign: 'center', marginTop: 2 },
  steps: { alignSelf: 'stretch', marginTop: 12, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, backgroundColor: colors.bg },
  step: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 },
  stepText: { flex: 1, fontFamily, fontSize: 11.5, lineHeight: 17, color: colors.text },
  buttons: { alignSelf: 'stretch', flexDirection: 'row', gap: 9, marginTop: 14 },
  button: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1 },
  keep: { backgroundColor: colors.primary, borderColor: colors.primary },
  request: { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder },
  buttonText: { fontFamily, fontSize: 12.5, fontWeight: '700' },
  pressed: { opacity: 0.85 },
});
