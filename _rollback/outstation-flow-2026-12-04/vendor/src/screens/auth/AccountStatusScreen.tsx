// Pending / rejected / suspended (native port of vendor/web AccountStatusScreen.tsx matching NESAM_Complete_UX).
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import type { VendorRecord } from '../../types/vendor';
import { SECTION_LABELS } from '../../config/onboarding';
import { Button, Card, Notice, Screen } from '../../components/ui';
import { SUPPORT_PHONE, SUPPORT_PHONE_DISPLAY } from '../../config/constants';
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

  // PENDING_REVIEW matching reference prototype
  return (
    <Screen>
      <Card style={styles.card}>
        {/* Language switch */}
        <View style={styles.langRow}>
          <Text style={styles.brandTag}>NESAM PARTNER</Text>
          <LangPicker ta={ta} onLang={setLang} />
        </View>

        {/* Review header */}
        <View style={{ alignItems: 'center', marginTop: space.md }}>
          <View style={[styles.icon, { backgroundColor: colors.bg }]}>
            <Ionicons name="time" size={32} color={colors.ink} />
          </View>
          <Text style={styles.eyebrow}>
            {ta ? 'விண்ணப்பம் பெறப்பட்டது' : 'APPLICATION RECEIVED'}
          </Text>
          <Text style={[type.h1, { textAlign: 'center', marginTop: 4 }]}>
            {ta ? 'நீங்கள் தயார்.\nநாங்கள் சரிபார்க்கிறோம்.' : 'You’re ready.\nWe’re verifying.'}
          </Text>
          <Text style={[type.small, { textAlign: 'center', marginTop: space.sm }]}>
            {ta
              ? 'உங்கள் விவரங்கள் verification-ல் உள்ளன. Admin approval முடிந்ததும் account activate ஆகும்.'
              : 'Your details are under office verification. Admin approval is required before marketplace, drivers and wallet become operational.'}
          </Text>
        </View>

        {/* Details box */}
        <View style={styles.detailsBox}>
          <Text style={styles.sectionLabel}>{ta ? 'விண்ணப்ப எண்' : 'APPLICATION ID'}</Text>
          <Text style={styles.appId}>{record.fleet?.plates?.[0] || 'NSM-VN-PENDING'}</Text>

          <View style={styles.detailRow}>
            <Ionicons name="checkmark-circle" size={18} color={colors.success} />
            <View style={{ flex: 1 }}>
              <Text style={styles.detailTitle}>
                {ta ? 'ஒப்பந்தம் ஏற்றுக்கொள்ளப்பட்டது' : 'Agreement accepted'}
              </Text>
              <Text style={styles.detailSub}>Fleet Vendor Partner Agreement · v1.0</Text>
            </View>
          </View>

          <View style={styles.detailRow}>
            <Ionicons name="checkmark-circle" size={18} color={colors.success} />
            <View style={{ flex: 1 }}>
              <Text style={styles.detailTitle}>
                {ta ? 'ஆவணங்கள் சமர்ப்பிக்கப்பட்டன' : 'Documents submitted'}
              </Text>
              <Text style={styles.detailSub}>Business, bank, vehicle and driver details</Text>
            </View>
          </View>

          <View style={styles.detailRow}>
            <Ionicons name="time" size={18} color={colors.warning} />
            <View style={{ flex: 1 }}>
              <Text style={styles.detailTitle}>
                {ta ? 'அலுவலக சரிபார்ப்பு நிலுவையில் உள்ளது' : 'Office verification in progress'}
              </Text>
              <Text style={styles.detailSub}>Usually reviewed within 24–48 business hours</Text>
            </View>
          </View>
        </View>

        <Text style={[type.tiny, { textAlign: 'center', marginTop: space.lg, color: colors.success, fontWeight: '700' }]}>
          ✓ {ta ? 'Approval முடிந்ததும் தானாகவே dashboard திறக்கும்' : 'This screen updates automatically as soon as admin approves'}
        </Text>

        <Footer onSignOut={onSignOut} />
      </Card>
    </Screen>
  );
}

/** The Tamil / English switch. */
function LangPicker({ ta, onLang }: { ta: boolean; onLang: (lang: 'ta' | 'en') => void }) {
  return (
    <View style={styles.langPicker}>
      <Pressable onPress={() => onLang('ta')} hitSlop={6} accessibilityRole="button" accessibilityState={{ selected: ta }}
        style={[styles.langBtn, ta && styles.langBtnActive]}>
        <Text style={[styles.langText, ta && styles.langTextActive]}>தமிழ்</Text>
      </Pressable>
      <Pressable onPress={() => onLang('en')} hitSlop={6} accessibilityRole="button" accessibilityState={{ selected: !ta }}
        style={[styles.langBtn, !ta && styles.langBtnActive]}>
        <Text style={[styles.langText, !ta && styles.langTextActive]}>EN</Text>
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
        <Pressable onPress={() => void Linking.openURL(`tel:${SUPPORT_PHONE}`)} accessibilityRole="button" accessibilityLabel={`Call NESAM support ${SUPPORT_PHONE_DISPLAY}`}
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
        title={`Call NESAM support (${SUPPORT_PHONE_DISPLAY})`}
        variant="primary"
        onPress={() => void Linking.openURL(`tel:${SUPPORT_PHONE}`)}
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
  langRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: space.sm,
  },
  brandTag: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.muted,
    letterSpacing: 1,
  },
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
  eyebrow: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.muted,
    letterSpacing: 1.2,
  },
  detailsBox: {
    marginTop: space.lg,
    backgroundColor: colors.bg,
    borderRadius: 14,
    padding: space.md,
    gap: space.md,
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.muted,
    letterSpacing: 0.8,
  },
  appId: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.ink,
    marginTop: -4,
  },
  detailRow: {
    flexDirection: 'row',
    gap: space.sm,
    alignItems: 'center',
  },
  detailTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  detailSub: {
    fontSize: 11,
    color: colors.muted,
    marginTop: 1,
  },
  footer: {
    marginTop: space.lg,
    paddingTop: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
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
