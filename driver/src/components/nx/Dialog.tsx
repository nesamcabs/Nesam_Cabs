import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { nx, nxRadius } from '../../theme/nx';
import { NxIcon } from './Icon';
import { KeyboardAvoid } from '../KeyboardAvoid';

interface Props {
  visible: boolean;
  onClose: () => void;
  eyebrow?: string;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Blocks back-button / backdrop / ✕ dismissal while something is saving. */
  locked?: boolean;
  /** No heading or ✕: the title only names the dialog to screen readers, so the footer must have its own way to close. */
  hideHeader?: boolean;
  /** A smaller card with tighter spacing, for a short form. */
  compact?: boolean;
  /** A narrower or wider card than the usual one. */
  maxWidth?: number;
  /** The eyebrow and title sit in the middle of the header, the ✕ still on the right. */
  centred?: boolean;
}

/** The reference's modal: eyebrow + title + round ✕ over a scrollable body and a footer, on a dimmed backdrop. */
export function NxDialog({ visible, onClose, eyebrow, title, children, footer, locked = false, hideHeader = false, compact = false, maxWidth, centred = false }: Props) {
  const close = () => {
    if (!locked) onClose();
  };
  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible={visible} transparent animationType="fade" onRequestClose={close} statusBarTranslucent>
      <View style={styles.backdrop} />
      {/* The app is edge-to-edge, so Android does not resize the window for the keyboard: KeyboardAvoid lifts the card above it
          (and above the navigation bar); the body scrolls inside whatever height is left, keeping the footer on screen. */}
      <KeyboardAvoid>
        <View style={styles.fill}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close dialog" accessibilityRole="button" />
        <View style={[styles.card, compact && styles.cardCompact, maxWidth ? { maxWidth } : null]} accessibilityViewIsModal accessibilityLabel={hideHeader ? title : undefined}>
          {hideHeader ? null : (
            <View style={[styles.header, compact && styles.headerCompact]}>
              {centred ? <View style={styles.closeSpace} /> : null}
              <View style={{ flex: 1 }}>
                {eyebrow ? <Text style={[styles.eyebrow, centred && styles.centred]}>{eyebrow}</Text> : null}
                <Text style={[styles.title, compact && styles.titleCompact, centred && styles.centred]} accessibilityRole="header">
                  {title}
                </Text>
              </View>
              <Pressable style={[styles.close, locked && { opacity: 0.4 }]} onPress={close} accessibilityRole="button" accessibilityLabel="Close dialog" hitSlop={6}>
                <NxIcon name="close" size={17} color={nx.ink} />
              </Pressable>
            </View>
          )}
          <ScrollView style={styles.body} contentContainerStyle={compact ? styles.contentCompact : styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {children}
          </ScrollView>
          {footer ? <View style={[styles.footer, compact && styles.footerCompact]}>{footer}</View> : null}
        </View>
        </View>
      </KeyboardAvoid>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 15, paddingVertical: 12 },
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: nx.backdrop },
  card: { width: '100%', maxWidth: 460, maxHeight: '88%', backgroundColor: nx.white, borderRadius: nxRadius.dialog, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: 15, paddingHorizontal: 22, paddingTop: 21, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: nx.line },
  eyebrow: { fontSize: 10, letterSpacing: 1.35, fontWeight: '700', color: nx.muted, marginBottom: 4, textTransform: 'uppercase' },
  title: { fontSize: 19, fontWeight: '700', letterSpacing: -0.5, color: nx.ink },
  close: { width: 33, height: 33, borderRadius: 17, backgroundColor: nx.page, alignItems: 'center', justifyContent: 'center' },
  centred: { textAlign: 'center' },
  closeSpace: { width: 33 },
  // flexShrink lets the body give up height (and scroll) when the card hits maxHeight, so the footer is never clipped.
  body: { flexGrow: 0, flexShrink: 1 },
  content: { paddingHorizontal: 22, paddingVertical: 20 },
  cardCompact: { maxWidth: 340, borderRadius: 18 },
  headerCompact: { alignItems: 'center', paddingHorizontal: 16, paddingTop: 11, paddingBottom: 10 },
  titleCompact: { fontSize: 15, letterSpacing: -0.2 },
  contentCompact: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 14 },
  footer: { paddingHorizontal: 22, paddingTop: 16, paddingBottom: 20, borderTopWidth: 1, borderTopColor: nx.line, gap: 10 },
  footerCompact: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12 },
});
