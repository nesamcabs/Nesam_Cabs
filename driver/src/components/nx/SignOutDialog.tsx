// "Sign out?" from My Profile: a small centred popup in the same shape as "Delete your account?". The same as in NESAM Partner.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxDialog } from './Dialog';
import { NxIcon } from './Icon';
import { NxButton } from './primitives';
import { nx } from '../../theme/nx';

export function SignOutDialog({ visible, onClose, onSignOut }: { visible: boolean; onClose: () => void; onSignOut: () => void }) {
  return (
    <NxDialog
      visible={visible}
      onClose={onClose}
      title="Sign out?"
      hideHeader
      compact
      footer={
        <View style={styles.buttons}>
          <NxButton title="Stay" variant="secondary" compact onPress={onClose} style={styles.button} />
          <NxButton title="Sign out" compact onPress={onSignOut} style={styles.button} />
        </View>
      }
    >
      <View style={styles.head}>
        <View style={styles.mark}>
          <NxIcon name="logout" size={22} color={nx.red} />
        </View>
        <Text style={styles.title} accessibilityRole="header">Sign out?</Text>
        <Text style={styles.sub}>You will need an OTP to sign in again.</Text>
      </View>
    </NxDialog>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', paddingTop: 10, paddingBottom: 2 },
  mark: { width: 48, height: 48, borderRadius: 24, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  title: { fontSize: 15.5, lineHeight: 22, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  sub: { fontSize: 11.5, lineHeight: 17, color: nx.muted, textAlign: 'center', marginTop: 3 },
  buttons: { flexDirection: 'row', gap: 9 },
  button: { flex: 1 },
});
