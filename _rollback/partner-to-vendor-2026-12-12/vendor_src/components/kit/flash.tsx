// Confirmation shown at the top of the workspace after an action (the reference's v-feedback), wherever the user lands next.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontFamily } from '../../theme';

type FlashMsg = { id: number; text: string; tone: 'ok' | 'error'; title?: string };
let seq = 0;
const listeners = new Set<(m: FlashMsg | null) => void>();

/** Show a short confirmation (or error) above the current page. A title, when given, sits in bold above the text. */
export function flash(text: string, tone: 'ok' | 'error' = 'ok', title?: string): void {
  if (!text) return;
  const msg = { id: ++seq, text, tone, title };
  listeners.forEach((l) => l(msg));
}

export function FlashHost() {
  const [msg, setMsg] = useState<FlashMsg | null>(null);
  useEffect(() => {
    const l = (m: FlashMsg | null) => setMsg(m);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  useEffect(() => {
    if (!msg) return undefined;
    const t = setTimeout(() => setMsg((m) => (m?.id === msg.id ? null : m)), msg.tone === 'ok' ? 6000 : 9000);
    return () => clearTimeout(t);
  }, [msg]);
  if (!msg) return null;
  const ok = msg.tone === 'ok';
  return (
    <View pointerEvents="box-none" style={styles.host}>
      <View style={[styles.toast, ok ? styles.ok : styles.err]} accessibilityRole={ok ? undefined : 'alert'} accessibilityLiveRegion="polite">
        <View style={[styles.badge, ok ? styles.badgeOk : styles.badgeErr]}>
          <Ionicons name={ok ? 'checkmark' : 'alert'} size={17} color={ok ? colors.success : colors.danger} />
        </View>
        <View style={styles.body}>
          {msg.title ? <Text style={styles.title}>{msg.title}</Text> : null}
          <Text style={[styles.text, msg.title ? styles.detail : null]}>{msg.text}</Text>
        </View>
        <Pressable onPress={() => setMsg(null)} accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={10}>
          <Ionicons name="close" size={17} color={colors.faint} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 0, right: 0, top: 12, alignItems: 'center', paddingHorizontal: 14, zIndex: 50 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: 12, maxWidth: 440, width: '100%', backgroundColor: colors.card, borderWidth: 1, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14, shadowColor: '#424B5A', shadowOpacity: 0.14, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  ok: { borderColor: '#CFE7D8' },
  err: { borderColor: colors.primaryBorder },
  badge: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  badgeOk: { backgroundColor: colors.successSoft },
  badgeErr: { backgroundColor: colors.primarySoft },
  body: { flex: 1, gap: 1 },
  title: { color: colors.ink, fontSize: 13.5, fontWeight: '600', lineHeight: 19, fontFamily },
  text: { color: colors.text, fontSize: 13, fontWeight: '500', lineHeight: 19, fontFamily },
  detail: { color: colors.muted, fontSize: 12, fontWeight: '400', lineHeight: 18 },
});
