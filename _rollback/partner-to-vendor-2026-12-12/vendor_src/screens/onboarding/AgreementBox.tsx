// The partner agreement on the last sign-up step: the text on the open page, and under it the submit button, which fills
// as the text is read. `onRead` fires once the text has been scrolled to its end.
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { callPublic } from '../../services/backend';
import { PARTNER_AGREEMENT } from '../../config/partnerAgreement';
import { PARTNER_AGREEMENT_TA } from '../../config/partnerAgreement.ta';
import { colors, space } from '../../theme';

const plain = (text: string) => text.replace(/\r/g, '').trim();

/** Section titles are written in capitals ("1. OUR RELATIONSHIP", "IN SHORT"). */
const isTitle = (line: string) => line.length > 3 && /[A-Z]/.test(line) && line === line.toUpperCase();

/** The lines at the top that only name the document and date it; the page has its own title. */
function openingLines(english: string[]): number {
  if (!isTitle(english[0] ?? '')) return 0;
  let n = 1;
  while (n < english.length && /^(last updated\b.*)?$/i.test((english[n] ?? '').trim())) n += 1;
  return n;
}

export function AgreementBox({ read, onRead, onVersion, intro, children, submit }: {
  read: boolean;
  onRead: () => void;
  /** The version of the published text being shown; not called for the built-in copy. */
  onVersion: (version: number) => void;
  /** Shown above the agreement and scrolls with it. */
  intro?: React.ReactNode;
  /** Shown just over the button. */
  children?: React.ReactNode;
  /** The button under the text. It opens only after the text has been read; `blocked` keeps it shut after that too. */
  submit: { title: string; loading: boolean; blocked: boolean; onPress: () => void };
}) {
  const [body, setBody] = useState<string | null>(null);
  const [percent, setPercent] = useState(0);
  const box = useRef(0);
  const content = useRef(0);
  // Tamil is offered only for the text it was translated from: a different published text is shown in English alone.
  const [lang, setLang] = useState<'en' | 'ta'>('en');
  const translated = body !== null && plain(body) === plain(PARTNER_AGREEMENT);
  const ta = translated && lang === 'ta';
  const english = body === null ? [] : plain(body).split('\n');
  const lines = ta ? plain(PARTNER_AGREEMENT_TA).split('\n') : english;
  const from = openingLines(english);
  const pickLang = (next: 'en' | 'ta') => {
    if (next === lang) return;
    // The other text is measured afresh, from its top.
    box.current = 0;
    content.current = 0;
    setPercent(0);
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
    const room = e.contentSize.height - e.layoutMeasurement.height;
    setPercent(room > 0 ? Math.round(Math.max(0, Math.min(1, e.contentOffset.y / room)) * 100) : 100);
    if (e.contentOffset.y >= room - 24) onRead();
  };

  // 100 is kept for a text that has really been read to its end.
  const shown = read ? 100 : Math.min(99, percent);
  const shut = !read || submit.blocked || submit.loading;
  const label = read ? submit.title : `${ta ? 'கடைசி வரை படிக்கவும்' : 'Read to the end'} · ${shown}%`;

  return (
    <>
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">{ta ? 'Partner ஒப்பந்தம்' : 'Partner Agreement'}</Text>
        {translated ? (
          <View style={styles.langs}>
            {(['en', 'ta'] as const).map((l) => (
              <Pressable key={l} onPress={() => pickLang(l)} hitSlop={6} accessibilityRole="button" accessibilityState={{ selected: lang === l }} style={[styles.lang, lang === l && styles.langOn]}>
                <Text style={[styles.langText, lang === l && styles.langTextOn]}>{l === 'en' ? 'English' : 'தமிழ்'}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
      <View style={styles.bar}><View style={[styles.barFill, { width: `${shown}%` }]} /></View>

      {body === null ? (
        <View style={[styles.reader, styles.loading]}><ActivityIndicator color={colors.primary} /></View>
      ) : (
        <ScrollView
          key={lang}
          style={styles.reader}
          contentContainerStyle={styles.text}
          nestedScrollEnabled
          persistentScrollbar
          scrollEventThrottle={32}
          onScroll={scrolled}
          onLayout={(e) => { box.current = e.nativeEvent.layout.height; fits(); }}
          onContentSizeChange={(_, height) => { content.current = height; fits(); }}
        >
          {intro}
          {ta ? <Text style={styles.note}>இது புரிந்துகொள்வதற்கான மொழிபெயர்ப்பு. வேறுபாடு இருந்தால் ஆங்கிலப் பதிப்பே செல்லும்.</Text> : null}
          {lines.map((line, i) => (i < from || !line.trim() ? null : (
            <Text key={i} style={[isTitle(english[i] ?? '') ? styles.heading : styles.line, english[i - 1] === 'CONTACT US' && styles.company, ta && styles.tamil]}>{line}</Text>
          )))}
        </ScrollView>
      )}

      <View style={styles.foot}>
        {children}
        <Pressable
          style={[styles.send, read && styles.sendReady, read && shut && styles.sendShut]}
          onPress={submit.onPress}
          disabled={shut}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled: shut, busy: submit.loading }}
        >
          {read ? null : <View style={[styles.sendFill, { width: `${shown}%` }]} />}
          {submit.loading ? <ActivityIndicator size="small" color={colors.white} /> : <Ionicons name={read ? 'checkmark' : 'arrow-down'} size={16} color={read ? colors.white : colors.primary} />}
          <Text style={[styles.sendText, read && { color: colors.white }]}>{label}</Text>
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', gap: 10, paddingHorizontal: space.lg, paddingBottom: 12 },
  title: { fontSize: 18, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  langs: { flexDirection: 'row', padding: 3, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
  lang: { minWidth: 90, height: 30, paddingHorizontal: 12, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  langOn: { backgroundColor: colors.white, shadowColor: colors.ink, shadowOpacity: 0.16, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  langText: { fontSize: 12.5, fontWeight: '700', color: colors.muted },
  langTextOn: { color: colors.primary },
  bar: { height: 3, backgroundColor: colors.primaryBorder },
  barFill: { height: 3, backgroundColor: colors.primary },
  // Takes all the room left; on a very short screen the whole page scrolls instead of squeezing it away.
  reader: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 220 },
  loading: { alignItems: 'center', justifyContent: 'center' },
  text: { paddingHorizontal: 24, paddingTop: 2, paddingBottom: 20 },
  note: { fontSize: 12, lineHeight: 20, color: colors.primary, textAlign: 'center', marginTop: 12 },
  heading: { fontSize: 12.5, lineHeight: 19, fontWeight: '700', letterSpacing: 0.5, color: colors.primary, marginTop: 18, marginBottom: 5 },
  line: { fontSize: 13.5, lineHeight: 22, color: colors.text },
  // The company name heads its address.
  company: { fontWeight: '700', color: colors.ink },
  // Tamil letters are tall, so its lines are given more height.
  tamil: { lineHeight: 25 },
  foot: { paddingHorizontal: 22, paddingTop: 10 },
  // A small button in the middle, not a bar across the page.
  send: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minWidth: 200, minHeight: 42, paddingHorizontal: 26, borderRadius: 21, overflow: 'hidden', backgroundColor: colors.primarySoft },
  sendReady: { backgroundColor: colors.primary },
  sendShut: { opacity: 0.45 },
  sendFill: { position: 'absolute', top: 0, bottom: 0, left: 0, backgroundColor: colors.primaryBorder },
  sendText: { fontSize: 14,fontWeight: '700', color: colors.primary, textAlign: 'center' },
});
