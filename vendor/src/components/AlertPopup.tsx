// The one warning popup (design C "Seal on top", chosen 8 Dec 2026): a round red seal icon half above a white card, the
// title, the amount in red, one line of detail and one red button; × closes it. Used for the outstanding balance, a cash
// duty to pay for, and a penalty notice, instead of cards at the top of a page.
import React from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './kit/Text';
import { Btn, type IconName } from './kit/core';
import { colors } from '../theme';

export function AlertPopup({ icon, title, amount, text, button, onPress, onClose, busy, children }: {
  icon: IconName;
  title: string;
  amount?: string;
  text?: string;
  button?: string;
  onPress?: () => void;
  onClose: () => void;
  busy?: boolean;
  /** Extra lines under the detail, such as the timer or the result of a payment. */
  children?: React.ReactNode;
}) {
  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.card} accessibilityRole="alert" accessibilityViewIsModal>
          <View style={styles.seal}>
            <Ionicons name={icon} size={28} color={colors.primary} />
          </View>
          <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={({ pressed }) => [styles.close, pressed && { opacity: 0.6 }]}>
            <Ionicons name="close" size={20} color="#98A2B3" />
          </Pressable>
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          {amount ? <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>{amount}</Text> : null}
          {text ? <Text style={styles.text}>{text}</Text> : null}
          {children}
          {button && onPress ? <Btn title={button} busy={busy} full onPress={onPress} style={styles.button} /> : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(29, 36, 51, 0.5)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 22, paddingTop: 50, paddingBottom: 22 },
  card: { width: '100%', maxWidth: 360, backgroundColor: colors.white, borderRadius: 20, borderTopWidth: 4, borderTopColor: colors.primary, alignItems: 'center', paddingTop: 44, paddingHorizontal: 18, paddingBottom: 18 },
  seal: {
    position: 'absolute',
    top: -34,
    alignSelf: 'center',
    width: 66,
    height: 66,
    borderRadius: 33,
    backgroundColor: colors.white,
    borderWidth: 3,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  close: { position: 'absolute', top: 8, right: 10, width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, lineHeight: 21, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  amount: { fontSize: 30, lineHeight: 38, fontWeight: '800', color: colors.primary, textAlign: 'center', marginTop: 4 },
  text: { fontSize: 12, lineHeight: 18, color: colors.muted, textAlign: 'center', marginTop: 6 },
  button: { marginTop: 14, alignSelf: 'stretch' },
});
