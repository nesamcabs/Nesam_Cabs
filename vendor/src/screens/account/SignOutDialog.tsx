// "Log out?" from Profile: a small centred popup in the same shape as "Delete your account?". The same popup as in the
// driver app.
import React from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { colors, fontFamily } from '../../theme';

export function SignOutDialog({ visible, onClose, onSignOut }: { visible: boolean; onClose: () => void; onSignOut: () => void }) {
  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.fill}>
        <Pressable style={[StyleSheet.absoluteFill, styles.backdrop]} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close dialog" />
        <View style={styles.card} accessibilityViewIsModal>
          <View style={styles.mark}>
            <Ionicons name="log-out-outline" size={23} color={colors.primary} />
          </View>
          <Text style={styles.title} accessibilityRole="header">Log out?</Text>
          <Text style={styles.sub}>You will need an OTP to log in again.</Text>
          <View style={styles.buttons}>
            <Pressable onPress={onClose} accessibilityRole="button" style={({ pressed }) => [styles.button, styles.stay, pressed && styles.pressed]}>
              <Text style={[styles.buttonText, { color: colors.ink }]}>Stay</Text>
            </Pressable>
            <Pressable onPress={onSignOut} accessibilityRole="button" style={({ pressed }) => [styles.button, styles.out, pressed && styles.pressed]}>
              <Text style={[styles.buttonText, { color: colors.white }]}>Log out</Text>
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
  card: { width: '100%', maxWidth: 320, alignItems: 'center', backgroundColor: colors.white, borderRadius: 18, padding: 16, paddingTop: 20 },
  mark: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  title: { fontFamily, fontSize: 15.5, lineHeight: 22, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  sub: { fontFamily, fontSize: 11.5, lineHeight: 17, color: colors.muted, textAlign: 'center', marginTop: 3 },
  buttons: { alignSelf: 'stretch', flexDirection: 'row', gap: 9, marginTop: 16 },
  button: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1 },
  stay: { backgroundColor: colors.white, borderColor: '#E4E7EC' },
  out: { backgroundColor: colors.primary, borderColor: colors.primary },
  buttonText: { fontFamily, fontSize: 12.5, fontWeight: '700' },
  pressed: { opacity: 0.85 },
});
