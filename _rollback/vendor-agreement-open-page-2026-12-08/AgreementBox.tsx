// The partner agreement on the last sign-up step. `onRead` fires once the text has been scrolled to its end.
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { callPublic } from '../../services/backend';
import { PARTNER_AGREEMENT } from '../../config/partnerAgreement';
import { PARTNER_AGREEMENT_TA } from '../../config/partnerAgreement.ta';
import { colors, space } from '../../theme';

const plain = (text: string) => text.replace(/\r/g, '').trim();

/** Section titles are written in capitals ("1. OUR RELATIONSHIP", "IN SHORT"). */
const isTitle = (line: string) => line.length > 3 && /[A-Z]/.test(line) && line === line.toUpperCase();

export function AgreementBox({ read, onRead, onVersion }: {
  read: boolean;
  onRead: () => void;
  /** The version of the published text being shown; not called for the built-in copy. */
  onVersion: (version: number) => void;
}) {
  // The box takes the room the screen has left, so a tall screen shows more of the text.
  const { height } = useWindowDimensions();
  const tall = { height: Math.max(280, Math.min(560, height - 430)) };
  const [body, setBody] = useState<string | null>(null);
  const box = useRef(0);
  const content = useRef(0);
  // Tamil is offered only for the text it was translated from: a different published text is shown in English alone.
  const [lang, setLang] = useState<'en' | 'ta'>('en');
  const translated = body !== null && plain(body) === plain(PARTNER_AGREEMENT);
  const ta = translated && lang === 'ta';
  const english = body === null ? [] : plain(body).split('\n');
  const lines = ta ? plain(PARTNER_AGREEMENT_TA).split('\n') : english;
  const pickLang = (next: 'en' | 'ta') => {
    if (next === lang) return;
    // The other text is measured afresh, from its top.
    box.current = 0;
    content.current = 0;
    setLang(next);
  };

  useEffect(() => {
    let alive = true;
    callPublic<{ body: string; version: number }>('getPublicLegalDocument', { role: 'vendor', type: 'terms' }, 8000)
      .then((d) => {
        if (!alive) return;
        if (d.body) onVersion(d.version);
        setBody(d.body || PARTNER_AGREEMENT);
      })
      .catch(() => { if (alive) setBody(PARTNER_AGREEMENT); });
    return () => { alive = false; };
  }, [onVersion]);

  /** A text short enough to show whole has been seen without scrolling. */
  const fits = () => { if (box.current && content.current && content.current <= box.current + 24) onRead(); };
  const scrolled = ({ nativeEvent: e }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (e.contentOffset.y + e.layoutMeasurement.height >= e.contentSize.height - 24) onRead();
  };

  return (
    <View style={styles.card}>
      <View style={[styles.head, translated && styles.headOpen]}>
        <Ionicons name="document-text-outline" size={17} color={colors.primary} />
        <Text style={styles.title} accessibilityRole="header">{ta ? 'Partner ஒப்பந்தம்' : 'Partner Agreement'}</Text>
      </View>
      {translated ? (
        <View style={styles.langs}>
          {(['en', 'ta'] as const).map((l) => (
            <Pressable key={l} onPress={() => pickLang(l)} hitSlop={6} accessibilityRole="button" accessibilityState={{ selected: lang === l }} style={[styles.lang, lang === l && styles.langOn]}>
              <Text style={[styles.langText, lang === l && styles.langTextOn]}>{l === 'en' ? 'English' : 'தமிழ்'}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {body === null ? (
        <View style={[tall, styles.loading]}><ActivityIndicator color={colors.primary} /></View>
      ) : (
        <ScrollView
          key={lang}
          style={tall}
          contentContainerStyle={styles.text}
          nestedScrollEnabled
          persistentScrollbar
          scrollEventThrottle={32}
          onScroll={scrolled}
          onLayout={(e) => { box.current = e.nativeEvent.layout.height; fits(); }}
          onContentSizeChange={(_, height) => { content.current = height; fits(); }}
        >
          {ta ? <Text style={styles.note}>இது புரிந்துகொள்வதற்கான மொழிபெயர்ப்பு. வேறுபாடு இருந்தால் ஆங்கிலப் பதிப்பே செல்லும்.</Text> : null}
          {lines.map((line, i) => <Text key={i} style={[isTitle(english[i] ?? '') ? styles.heading : styles.line, ta && styles.tamil]}>{line || ' '}</Text>)}
        </ScrollView>
      )}
      <View style={[styles.foot, read && styles.footDone]} accessibilityLiveRegion="polite">
        <Ionicons name={read ? 'checkmark-circle' : 'arrow-down-circle-outline'} size={16} color={read ? colors.success : colors.primary} />
        <Text style={[styles.footText, read && { color: colors.success }]}>{read ? (ta ? 'ஒப்பந்தத்தைப் படித்துவிட்டீர்கள்' : 'Agreement read') : ta ? 'Submit செய்ய கடைசி வரை scroll செய்யவும்' : 'Scroll to the end to submit'}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: colors.white, marginBottom: space.md, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { fontSize: 16, fontWeight: '700', color: colors.ink },
  headOpen: { borderBottomWidth: 0, paddingBottom: 8 },
  langs: { flexDirection: 'row', justifyContent: 'center', gap: 8, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  lang: { minWidth: 84, height: 30, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1.5, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  langOn: { backgroundColor: colors.primary },
  langText: { fontSize: 12, fontWeight: '700', color: colors.primary },
  langTextOn: { color: colors.white },
  note: { fontSize: 12, lineHeight: 20, color: colors.primary, textAlign: 'center', marginBottom: 8 },
  // Tamil letters are tall, so its lines are given more height.
  tamil: { lineHeight: 24 },
  loading: { alignItems: 'center', justifyContent: 'center' },
  text: { paddingHorizontal: 14, paddingVertical: 10 },
  heading: { fontSize: 13.5, lineHeight: 21, fontWeight: '700', color: colors.ink },
  line: { fontSize: 13.5, lineHeight: 21, color: colors.muted },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.primarySoft },
  footDone: { backgroundColor: colors.white },
  footText: { fontSize: 12, fontWeight: '700', color: colors.primary },
});
