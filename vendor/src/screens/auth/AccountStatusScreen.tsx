// Pending / rejected / suspended (native port of vendor/web AccountStatusScreen.tsx matching NESAM_Complete_UX).
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import type { VendorRecord } from '../../types/vendor';
import { SECTION_LABELS } from '../../config/onboarding';
import { Button, Card, Notice, Screen } from '../../components/ui';
import { SUPPORT } from '../../config/constants';
import { PartnerLockup } from '../../components/shell/PartnerLockup';
import { displayPlate } from '../../utils/fleet';
import { colors, space, type } from '../../theme';

export function AccountStatusScreen({
  record,
  onSignOut,
  onReapply,
}: {
  record: VendorRecord;
  onSignOut: () => void;
  onReapply?: () => void;
}) {
  const [lang, setLang] = useState<'ta' | 'en'>('ta');
  const ta = lang === 'ta';
  const businessName = record.business?.businessName || record.fleet?.plates?.[0] || 'your fleet';

  if (record.status === 'SUSPENDED') return <SuspendedView ta={ta} onLang={setLang} />;

  if (record.status === 'REJECTED') {
    return (
      <Screen>
        <Card style={styles.card}>
          <View style={{ alignItems: 'center' }}>
            <View style={[styles.icon, { backgroundColor: colors.primarySoft }]}>
              <Ionicons name="close-circle" size={32} color={colors.primary} />
            </View>
            <Text style={[type.h1, { textAlign: 'center' }]}>
              {ta ? 'விண்ணப்பம் ஏற்கப்படவில்லை' : 'Application not approved'}
            </Text>
            <Text style={[type.small, { textAlign: 'center', marginTop: space.sm }]}>
              {ta
                ? 'சமர்ப்பிக்கப்பட்ட விவரங்களில் சில திருத்தங்கள் தேவைப்படுகின்றன.'
                : `We couldn’t approve ${businessName} with the information provided.`}
            </Text>
          </View>
          {record.review?.note ? (
            <Notice message={`Reason: ${record.review.note}`} style={{ marginTop: space.lg }} />
          ) : null}
          {record.review?.flaggedSections.length ? (
            <Text style={[type.small, { marginTop: space.sm }]}>
              Sections to fix: {record.review.flaggedSections.map((s) => SECTION_LABELS[s]).join(', ')}
            </Text>
          ) : null}
          {onReapply ? (
            <Button
              title={ta ? 'விவரங்களை திருத்தி மீண்டும் விண்ணப்பிக்கவும்' : 'Correct details & reapply'}
              onPress={onReapply}
              style={{ marginTop: space.lg }}
            />
          ) : null}
          <Footer onSignOut={onSignOut} />
        </Card>
      </Screen>
    );
  }

  // Waiting for the office: who applied, how far it has got, and how to reach NESAM. All in the middle.
  const owner = record.business?.vendorName ?? '';
  const plate = record.fleet?.plates?.[0] ? displayPlate(record.fleet.plates[0]) : '';
  const name = record.business?.businessName || owner || plate;
  const about = [owner !== name ? owner : '', plate !== name ? plate : ''].filter(Boolean).join(' · ');
  const steps = [
    { done: true, text: ta ? 'ஒப்பந்தம் ஏற்கப்பட்டது' : 'Agreement accepted' },
    { done: true, text: ta ? 'ஆவணங்கள் அனுப்பப்பட்டன' : 'Documents submitted' },
    { done: false, text: ta ? 'அலுவலகச் சரிபார்ப்பு நடக்கிறது' : 'Office verification in progress' },
  ];

  return (
    <SafeAreaView style={wait.screen} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={wait.content}>
        <View style={wait.logo}><PartnerLockup maxWidth={250} /></View>
        <View style={wait.lang}><LangPicker red ta={ta} onLang={setLang} /></View>

        {/* A ticket: who applied above the tear line, how far it has got below it. */}
        <View style={wait.ticket}>
          <View style={wait.head}>
            <Text style={wait.title} accessibilityRole="header">{ta ? 'விண்ணப்பம் பெறப்பட்டது' : 'Application received'}</Text>
            {name ? <Text style={wait.name}>{name}</Text> : null}
            {about ? <Text style={wait.about}>{about}</Text> : null}
          </View>
          <View style={wait.tear}>
            <View style={[wait.notch, wait.notchLeft]} />
            <View style={wait.dashes} />
            <View style={[wait.notch, wait.notchRight]} />
          </View>
          <View style={wait.list}>
            {steps.map((s, i) => (
              <View key={s.text} style={[wait.step, i > 0 && wait.stepNext]} accessible accessibilityLabel={`${s.text}: ${s.done ? 'done' : 'pending'}`}>
                <Text style={wait.stepText}>{s.text}</Text>
                <Ionicons name={s.done ? 'checkmark-circle' : 'time'} size={20} color={s.done ? colors.success : colors.warning} />
              </View>
            ))}
          </View>
        </View>
        <Text style={wait.note}>{ta ? 'பொதுவாக 24–48 வேலை நேரங்களில் முடியும். அனுமதி கிடைத்ததும் app தானாகத் திறக்கும்.' : 'Usually done within 24–48 business hours. The app opens by itself once approved.'}</Text>

        <Pressable onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} accessibilityRole="button" accessibilityLabel={`Call NESAM support ${SUPPORT.display}`}
          style={({ pressed }) => [wait.call, pressed && { opacity: 0.85 }]}>
          <Ionicons name="call" size={16} color={colors.white} />
          <Text style={wait.callText}>{SUPPORT.display}</Text>
        </Pressable>
        <Pressable onPress={onSignOut} accessibilityRole="button" hitSlop={8} style={wait.out}>
          <Ionicons name="log-out-outline" size={15} color={colors.muted} />
          <Text style={wait.outText}>Sign out</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

/** The Tamil / English switch. */
function LangPicker({ ta, onLang, red }: { ta: boolean; onLang: (lang: 'ta' | 'en') => void; /** The chosen one filled red, in a round pill. */ red?: boolean }) {
  return (
    <View style={[styles.langPicker, red && wait.langPill]}>
      <Pressable onPress={() => onLang('ta')} hitSlop={6} accessibilityRole="button" accessibilityState={{ selected: ta }}
        style={[styles.langBtn, red && wait.langBtn, ta && styles.langBtnActive, red && ta && wait.langOn]}>
        <Text style={[styles.langText, ta && styles.langTextActive, red && ta && wait.langOnText]}>தமிழ்</Text>
      </Pressable>
      <Pressable onPress={() => onLang('en')} hitSlop={6} accessibilityRole="button" accessibilityState={{ selected: !ta }}
        style={[styles.langBtn, red && wait.langBtn, !ta && styles.langBtnActive, red && !ta && wait.langOn]}>
        <Text style={[styles.langText, !ta && styles.langTextActive, red && !ta && wait.langOnText]}>EN</Text>
      </Pressable>
    </View>
  );
}

/** Runs 0 to 1 over and over to drive the call screen. It is null for people who have turned off animations. */
function useCallPulse() {
  const [beat] = useState(() => new Animated.Value(0));
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => { if (alive) setMoving(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!moving) return undefined;
    const loop = Animated.loop(Animated.timing(beat, { toValue: 1, duration: 2200, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }));
    loop.start();
    return () => { loop.stop(); beat.setValue(0); };
  }, [moving, beat]);

  return moving ? beat : null;
}

/** The two soft circles spreading from the lock. The second runs half a turn behind the first. */
function Halos({ beat }: { beat: Animated.Value | null }) {
  const first = beat && {
    opacity: beat.interpolate({ inputRange: [0, 1], outputRange: [0.22, 0] }),
    transform: [{ scale: beat.interpolate({ inputRange: [0, 1], outputRange: [1, 2.1] }) }],
  };
  const second = beat && {
    opacity: beat.interpolate({ inputRange: [0, 0.499, 0.5, 1], outputRange: [0.11, 0, 0.22, 0.11] }),
    transform: [{ scale: beat.interpolate({ inputRange: [0, 0.499, 0.5, 1], outputRange: [1.55, 2.1, 1, 1.55] }) }],
  };
  return (
    <>
      <Animated.View style={[held.halo, held.haloNear, first]} />
      <Animated.View style={[held.halo, held.haloFar, second]} />
    </>
  );
}

/**
 * The suspended screen, laid out like a phone's call screen: what has happened at the top, the lock in the middle,
 * and one large button to ring NESAM. The office's reason is deliberately not shown here.
 */
function SuspendedView({ ta, onLang }: { ta: boolean; onLang: (lang: 'ta' | 'en') => void }) {
  const beat = useCallPulse();
  // The phone icon shakes like a ringing phone, then rests until the next turn.
  const shake = beat && {
    transform: [{ rotate: beat.interpolate({ inputRange: [0, 0.08, 0.16, 0.24, 0.32, 0.4, 0.5, 1], outputRange: ['0deg', '-18deg', '16deg', '-12deg', '9deg', '-4deg', '0deg', '0deg'] }) }],
  };
  return (
    <SafeAreaView style={held.screen} edges={['top', 'bottom']}>
      {/* Scrolls only on a screen too short to hold it all. */}
      <ScrollView contentContainerStyle={held.content}>
        <View style={held.lang}><LangPicker ta={ta} onLang={onLang} /></View>
        <Text style={held.title} accessibilityRole="header">{ta ? 'கணக்கு தற்காலிகமாக\nமுடக்கப்பட்டுள்ளது' : 'Account temporarily\nsuspended'}</Text>
        <Text style={held.sub}>{ta ? 'சேவையைத் தொடர, NESAM உதவி மையத்தைத்\nதொடர்புகொள்ளவும்.' : 'To continue, please contact\nNESAM Support.'}</Text>
        <View style={held.who} accessible accessibilityRole="image" accessibilityLabel="Account locked">
          <Halos beat={beat} />
          <View style={held.avatar}>
            <View style={held.lock}>
              <View style={held.shackle} />
              <View style={held.keyhole} />
            </View>
          </View>
        </View>
        <Pressable onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} accessibilityRole="button" accessibilityLabel={`Call NESAM support ${SUPPORT.display}`}
          style={({ pressed }) => [held.round, pressed && { opacity: 0.85 }]}>
          <Animated.View style={shake}><Ionicons name="call" size={26} color={colors.white} /></Animated.View>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

function Footer({ onSignOut }: { onSignOut: () => void }) {
  return (
    <View style={styles.footer}>
      <Button
        title={`Call NESAM support (${SUPPORT.display})`}
        variant="primary"
        onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)}
      />
      <Button title="Sign out" variant="ghost" onPress={onSignOut} style={{ marginTop: space.sm }} />
    </View>
  );
}

export function LoadErrorScreen({
  message,
  onRetry,
  onSignOut,
}: {
  message: string;
  onRetry: () => void;
  onSignOut: () => void;
}) {
  return (
    <Screen>
      <Card style={styles.card}>
        <Text style={type.h2}>Couldn’t load your account</Text>
        <Notice message={message} style={{ marginTop: space.md }} />
        <Button title="Try again" onPress={onRetry} />
        <Button title="Sign out" variant="secondary" onPress={onSignOut} style={{ marginTop: space.sm }} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: space.md },
  langPicker: {
    flexDirection: 'row',
    borderRadius: 8,
    backgroundColor: colors.bg,
    padding: 2,
  },
  langBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  langBtnActive: {
    backgroundColor: '#fff',
  },
  langText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.muted,
  },
  langTextActive: {
    color: colors.ink,
    fontWeight: '700',
  },
  icon: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.sm,
  },
  footer: {
    marginTop: space.lg,
    paddingTop: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
});

const wait = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { flexGrow: 1, justifyContent: 'center', width: '100%', maxWidth: 440, alignSelf: 'center', paddingHorizontal: space.lg, paddingVertical: space.xl },
  logo: { alignItems: 'center' },
  lang: { alignSelf: 'center', marginVertical: 14 },
  langPill: { borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, padding: 3 },
  langBtn: { borderRadius: 999, paddingHorizontal: 16 },
  langOn: { backgroundColor: colors.primary },
  langOnText: { color: colors.white },
  ticket: { backgroundColor: colors.white, borderRadius: 20, shadowColor: '#162033', shadowOpacity: 0.1, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 3 },
  head: { alignItems: 'center', paddingHorizontal: 16, paddingTop: 20, paddingBottom: 14 },
  tear: { flexDirection: 'row', alignItems: 'center' },
  // Half circles in the page's colour, bitten out of the two edges.
  notch: { width: 11, height: 22, backgroundColor: colors.bg },
  notchLeft: { borderTopRightRadius: 11, borderBottomRightRadius: 11 },
  notchRight: { borderTopLeftRadius: 11, borderBottomLeftRadius: 11 },
  dashes: { flex: 1, height: 0, marginHorizontal: 8, borderTopWidth: 2, borderStyle: 'dashed', borderColor: colors.primaryBorder },
  list: { paddingHorizontal: 18, paddingTop: 8, paddingBottom: 12 },
  // Tamil letters are tall, so these lines are given more height.
  title: { fontSize: 17, lineHeight: 27, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  name: { fontSize: 20, lineHeight: 28, fontWeight: '700', color: colors.primary, textAlign: 'center', marginTop: 10 },
  about: { fontSize: 13, lineHeight: 20, color: colors.muted, textAlign: 'center' },
  step: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 10 },
  stepNext: { borderTopWidth: 1, borderTopColor: colors.border },
  stepText: { flexShrink: 1, fontSize: 13, lineHeight: 21, fontWeight: '600', color: colors.ink },
  note: { fontSize: 11.5, lineHeight: 19, color: colors.muted, textAlign: 'center', marginTop: 14, paddingHorizontal: 8 },
  call: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minWidth: 220, minHeight: 46, paddingHorizontal: 24, borderRadius: 23, marginTop: 18, backgroundColor: colors.primary },
  callText: { fontSize: 14.5, fontWeight: '700', color: colors.white },
  out: { flexDirection: 'row', alignSelf: 'center', alignItems: 'center', gap: 5, minHeight: 36, paddingHorizontal: 14, marginTop: 8 },
  outText: { fontSize: 13, fontWeight: '600', color: colors.muted },
});

/** A soft drop shadow under the call button. */
const lift = (color: string, opacity: number) => Platform.select({
  web: { boxShadow: `0 12px 26px ${color}${Math.round(opacity * 255).toString(16).padStart(2, '0')}` } as object,
  default: { shadowColor: color, shadowOpacity: opacity, shadowRadius: 13, shadowOffset: { width: 0, height: 10 }, elevation: 7 },
});

/** The page fades from soft red at the top into white. */
const fade = `linear-gradient(180deg, ${colors.primarySoft} 0%, ${colors.white} 62%)`;
const pageFade = Platform.select({
  web: { backgroundImage: fade } as object,
  default: { experimental_backgroundImage: fade },
});

const held = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.white, ...pageFade },
  content: { flexGrow: 1, width: '100%', maxWidth: 440, alignSelf: 'center', paddingHorizontal: 24, paddingBottom: 16 },
  lang: { alignSelf: 'flex-end', paddingTop: 12 },
  // Tamil letters are tall, so these lines are given more height.
  title: { fontSize: 19, lineHeight: 31, fontWeight: '700', textAlign: 'center', color: colors.ink, marginTop: 64 },
  sub: { fontSize: 12.5, lineHeight: 22, textAlign: 'center', color: colors.muted, marginTop: 10 },
  // The middle takes the spare height. Its smallest size still holds the widest circle.
  who: { flexGrow: 1, minHeight: 244, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: 112, height: 112, borderRadius: 56, backgroundColor: colors.primary },
  // Where the circles rest when they are not moving.
  haloNear: { opacity: 0.1, transform: [{ scale: 1.35 }] },
  haloFar: { opacity: 0.06, transform: [{ scale: 1.75 }] },
  avatar: { width: 112, height: 112, borderRadius: 56, borderWidth: 4, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white },
  lock: { width: 42, height: 32, borderRadius: 8, marginTop: 18, backgroundColor: colors.primary },
  shackle: { position: 'absolute', left: 7, top: -20, width: 28, height: 22, borderWidth: 6, borderBottomWidth: 0, borderTopLeftRadius: 14, borderTopRightRadius: 14, borderColor: colors.primary },
  keyhole: { position: 'absolute', left: 17.5, top: 9, width: 7, height: 14, borderRadius: 3.5, backgroundColor: colors.white },
  round: { alignSelf: 'center', width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 64, backgroundColor: colors.primary, ...lift(colors.primary, 0.35) },
});
