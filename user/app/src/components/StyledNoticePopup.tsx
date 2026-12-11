// A screen popup the office chose for a notification, in one of 10 styles. Same file in the driver, partner and customer apps.
// It shows once: for an unread notice of the last 24 hours (also when the app is opened later); closing it marks it read.
import React, { useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from 'react-native';

export interface StyledNotice {
  id: string;
  title: string;
  message: string;
  read: boolean;
  createdAtMs: number;
  imageUrl?: string;
  popupStyle?: string;
  popupOff?: boolean;
}

const FOR_MS = 24 * 60 * 60 * 1000;
const RED = '#D6162A';

export function StyledNoticePopup<T extends StyledNotice>({ notifications, brand, hold, onRead }: { notifications: T[]; brand: string; hold?: boolean; onRead: (n: T) => void }) {
  const [closed, setClosed] = useState<string[]>([]);
  const n = notifications.find((x) => x.popupStyle && !x.popupOff && !x.read && !closed.includes(x.id) && Date.now() - x.createdAtMs < FOR_MS);
  if (!n || hold) return null;
  const close = () => {
    setClosed((c) => [...c, n.id]);
    onRead(n);
  };
  const kind = n.popupStyle as string;
  const full = kind === 'full';
  const poster = kind === 'poster';
  const wideButton = full || kind === 'sheet' || kind === 'ticket';
  const quietHead = kind === 'sheet' || kind === 'top' || kind === 'badge' || kind === 'bubble' || poster;
  const inset = kind === 'top' || kind === 'ribbon' || kind === 'bubble' || kind === 'badge';
  const toLeft = kind === 'top' || kind === 'bubble';
  const picture = n.imageUrl ? <Image source={{ uri: n.imageUrl }} style={[s.picture, inset && s.pictureInset]} resizeMode="contain" /> : null;
  return (
    <Modal supportedOrientations={['portrait', 'landscape']} visible transparent={!full} animationType={kind === 'sheet' || kind === 'corner' || kind === 'bubble' ? 'slide' : 'fade'} onRequestClose={close}>
      <View style={[s.screen, place[kind]]}>
        <View style={[s.card, card[kind]]} accessibilityViewIsModal>
          {kind === 'badge' ? <View style={s.badge}><Text style={s.badgeIcon}>🔔</Text></View> : null}
          {poster ? picture : null}
          <View style={[s.head, quietHead && s.headQuiet, head[kind]]}>
            <Text style={[s.brand, quietHead && s.brandQuiet, poster && s.brandGold]}>{brand}</Text>
          </View>
          <ScrollView style={full ? s.fill : s.shrink} contentContainerStyle={full ? s.fullText : undefined}>
            {poster ? null : picture}
            <View style={s.words}>
              <Text style={[s.title, full && s.titleBig, poster && s.titlePoster, toLeft && s.left]}>{n.title}</Text>
              <Text style={[s.message, poster && s.messagePoster, toLeft && s.left]}>{n.message}</Text>
            </View>
          </ScrollView>
          <Pressable onPress={close} accessibilityRole="button" style={({ pressed }) => [s.ok, wideButton && s.okWide, ok[kind], pressed && { opacity: 0.8 }]}>
            <Text style={[s.okText, poster && s.okTextPoster, kind === 'ticket' && s.okTextTicket]}>OK</Text>
          </Pressable>
          <Pressable onPress={close} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close" style={[s.x, full && s.xFull]}>
            <Text style={s.xText}>×</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const place: Record<string, ViewStyle> = {
  sheet: { justifyContent: 'flex-end', padding: 0 },
  top: { justifyContent: 'flex-start', paddingTop: 40, paddingHorizontal: 10 },
  full: { padding: 0, backgroundColor: '#FFFFFF' },
  corner: { justifyContent: 'flex-end', alignItems: 'flex-end', paddingBottom: 90, backgroundColor: 'rgba(35,8,14,0.2)' },
  bubble: { justifyContent: 'flex-end', paddingBottom: 80 },
};
const card: Record<string, ViewStyle> = {
  sheet: { maxWidth: 520, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  top: { borderTopWidth: 6, borderTopColor: RED, borderRadius: 16 },
  full: { flex: 1, maxWidth: 560, maxHeight: '100%', borderRadius: 0, paddingTop: 24 },
  corner: { maxWidth: 270, borderWidth: 1, borderColor: '#F3C9CE' },
  ticket: { borderRadius: 18 },
  poster: { backgroundColor: '#8F0F1E' },
  ribbon: { borderWidth: 3, borderColor: RED, borderRadius: 14, paddingTop: 14 },
  bubble: { borderBottomLeftRadius: 6 },
  badge: { overflow: 'visible', marginTop: 34, borderRadius: 26 },
};
const head: Record<string, ViewStyle> = {
  ribbon: { alignSelf: 'center', paddingHorizontal: 28, paddingVertical: 6, marginBottom: 10, borderRadius: 4 },
  bubble: { backgroundColor: '#FFF1F2', alignItems: 'flex-start', borderTopLeftRadius: 22, borderTopRightRadius: 22 },
  top: { alignItems: 'flex-start', paddingBottom: 4 },
  badge: { paddingTop: 42 },
};
const ok: Record<string, ViewStyle> = {
  top: { alignSelf: 'flex-end' },
  bubble: { alignSelf: 'flex-end' },
  poster: { backgroundColor: '#FFD666' },
  ticket: { marginHorizontal: 0, marginBottom: 0, borderRadius: 0, backgroundColor: '#FFF1F2', borderWidth: 1.5, borderColor: '#F0A8B0', borderStyle: 'dashed' },
};

const s = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 18, backgroundColor: 'rgba(35,8,14,0.55)' },
  card: { width: '100%', maxWidth: 360, maxHeight: '90%', overflow: 'hidden', borderRadius: 22, backgroundColor: '#FFFFFF', elevation: 12 },
  head: { alignItems: 'center', paddingVertical: 12, paddingHorizontal: 18, backgroundColor: RED },
  headQuiet: { backgroundColor: 'transparent' },
  brand: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  brandQuiet: { color: RED },
  brandGold: { color: '#FFD666' },
  picture: { width: '100%', aspectRatio: 2 },
  pictureInset: { width: 'auto', alignSelf: 'stretch', marginHorizontal: 14, borderRadius: 12 },
  shrink: { flexGrow: 0, flexShrink: 1 },
  fill: { flex: 1 },
  fullText: { flexGrow: 1, justifyContent: 'center' },
  words: { gap: 7, paddingHorizontal: 18, paddingTop: 13, paddingBottom: 5 },
  title: { textAlign: 'center', color: '#111827', fontSize: 16, lineHeight: 23, fontWeight: '700' },
  titleBig: { fontSize: 21, lineHeight: 30 },
  titlePoster: { color: '#FFFFFF', fontSize: 18 },
  message: { textAlign: 'center', color: '#4B5563', fontSize: 13, lineHeight: 21 },
  messagePoster: { color: '#FFE3E6' },
  left: { textAlign: 'left' },
  ok: { alignSelf: 'center', alignItems: 'center', marginHorizontal: 18, marginTop: 10, marginBottom: 16, paddingVertical: 10, paddingHorizontal: 38, borderRadius: 999, backgroundColor: RED },
  okWide: { alignSelf: 'stretch', borderRadius: 14 },
  okText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  okTextPoster: { color: '#6B0D22' },
  okTextTicket: { color: '#B30F20', letterSpacing: 2 },
  x: { position: 'absolute', top: 8, right: 9, width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFF1F2' },
  xFull: { top: 34 },
  xText: { color: '#B30F20', fontSize: 19, lineHeight: 22 },
  badge: { position: 'absolute', top: -34, alignSelf: 'center', zIndex: 2, width: 68, height: 68, borderRadius: 34, borderWidth: 5, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', backgroundColor: RED },
  badgeIcon: { fontSize: 26 },
});
