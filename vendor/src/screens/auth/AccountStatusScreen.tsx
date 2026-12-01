// Pending / rejected / suspended (native port of vendor/web AccountStatusScreen.tsx matching NESAM_Complete_UX).
import React, { useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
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

  if (record.status === 'SUSPENDED') return <SuspendedView ta={ta} onSignOut={onSignOut} />;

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
          <View style={styles.langPicker}>
            <Pressable
              onPress={() => setLang('ta')}
              style={[styles.langBtn, ta && styles.langBtnActive]}
            >
              <Text style={[styles.langText, ta && styles.langTextActive]}>தமிழ்</Text>
            </Pressable>
            <Pressable
              onPress={() => setLang('en')}
              style={[styles.langBtn, !ta && styles.langBtnActive]}
            >
              <Text style={[styles.langText, !ta && styles.langTextActive]}>EN</Text>
            </Pressable>
          </View>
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

/** A car key with a red hold tag hanging from its ring, drawn with plain views so it needs no picture file. */
const HeldKey = () => (
  <View style={held.keys} accessible accessibilityRole="image" accessibilityLabel="Car key on hold">
    <View style={held.loop} />
    <View style={held.fob}>
      <View style={[held.fobButton, { top: 18 }]} />
      <View style={[held.fobButton, { top: 52 }]} />
    </View>
    <View style={held.cord} />
    <View style={held.tag}>
      <View style={held.stitch} />
      <View style={held.hole} />
      <View style={held.lock}>
        <View style={held.shackle} />
        <View style={held.keyhole} />
      </View>
      <Text style={held.tagText}>{'ON\nHOLD'}</Text>
    </View>
  </View>
);

/**
 * The suspended screen: one white page with the held key, what has happened, and the way to reach NESAM at the foot.
 * The office's reason is deliberately not shown here.
 */
function SuspendedView({ ta, onSignOut }: { ta: boolean; onSignOut: () => void }) {
  return (
    <SafeAreaView style={held.screen} edges={['top', 'bottom']}>
      {/* Scrolls only on a screen too short to hold it all. */}
      <ScrollView contentContainerStyle={held.content}>
        <View style={held.hero}><HeldKey /></View>
        <Text style={held.title} accessibilityRole="header">{ta ? 'கணக்கு தற்காலிகமாக\nநிறுத்தப்பட்டுள்ளது' : 'Account suspended'}</Text>
        <Text style={held.sub}>{ta ? 'தொடர NESAM ஆதரவை அணுகவும்.' : 'Contact NESAM support to continue.'}</Text>
        {/* The number has its own line, so it is never cut off. */}
        <Pressable onPress={() => void Linking.openURL(`tel:${SUPPORT_PHONE}`)} accessibilityRole="button" accessibilityLabel={`Call NESAM support ${SUPPORT_PHONE_DISPLAY}`}
          style={({ pressed }) => [held.call, pressed && { opacity: 0.9 }]}>
          <Ionicons name="call-outline" size={22} color={colors.white} />
          <View>
            <Text style={held.callText}>{ta ? 'NESAM உதவிக்கு அழைக்க' : 'Call NESAM support'}</Text>
            <Text style={held.callNumber}>{SUPPORT_PHONE_DISPLAY}</Text>
          </View>
        </Pressable>
        <Pressable onPress={onSignOut} accessibilityRole="button" hitSlop={6} style={({ pressed }) => [held.out, pressed && { opacity: 0.7 }]}>
          <Text style={held.outText}>{ta ? 'வெளியேறு' : 'Sign out'}</Text>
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

/** A soft drop shadow under the pieces of the held key. */
const lift = (color: string, opacity: number) => Platform.select({
  web: { boxShadow: `0 12px 26px ${color}${Math.round(opacity * 255).toString(16).padStart(2, '0')}` } as object,
  default: { shadowColor: color, shadowOpacity: opacity, shadowRadius: 13, shadowOffset: { width: 0, height: 10 }, elevation: 7 },
});

const held = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.white },
  content: { flexGrow: 1, width: '100%', maxWidth: 440, alignSelf: 'center', paddingHorizontal: 24, paddingBottom: 16 },
  hero: { flexGrow: 1, minHeight: 310, alignItems: 'center', justifyContent: 'center' },
  // The key: ring, remote, cord and tag, each placed inside one fixed box.
  keys: { width: 220, height: 300 },
  loop: { position: 'absolute', left: 74, top: 6, width: 72, height: 72, borderRadius: 36, borderWidth: 8, borderColor: '#C9CED8' },
  fob: { position: 'absolute', left: 24, top: 62, width: 66, height: 96, borderRadius: 26, borderWidth: 3, borderColor: colors.primaryBorder, backgroundColor: colors.white, transform: [{ rotate: '26deg' }], ...lift('#162033', 0.12) },
  fobButton: { position: 'absolute', left: 18, width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft },
  cord: { position: 'absolute', left: 130, top: 66, width: 4, height: 44, backgroundColor: colors.primaryDark, transform: [{ rotate: '-20deg' }] },
  tag: { position: 'absolute', left: 86, top: 100, width: 116, height: 168, borderRadius: 22, alignItems: 'center', backgroundColor: colors.primary, transform: [{ rotate: '-11deg' }], ...lift(colors.primary, 0.3) },
  stitch: { position: 'absolute', top: 7, left: 7, right: 7, bottom: 7, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,0.6)' },
  hole: { width: 18, height: 18, borderRadius: 9, marginTop: 12, backgroundColor: colors.white },
  lock: { width: 38, height: 30, borderRadius: 7, marginTop: 34, backgroundColor: colors.white },
  shackle: { position: 'absolute', left: 7, top: -18, width: 24, height: 20, borderWidth: 5, borderBottomWidth: 0, borderTopLeftRadius: 12, borderTopRightRadius: 12, borderColor: colors.white },
  keyhole: { position: 'absolute', left: 16, top: 9, width: 6, height: 12, borderRadius: 3, backgroundColor: colors.primary },
  tagText: { fontSize: 17, lineHeight: 21, fontWeight: '800', letterSpacing: 2.5, marginTop: 16, textAlign: 'center', color: colors.white },
  // Tamil letters are tall, so these lines are given more height.
  title: { fontSize: 19, lineHeight: 31, fontWeight: '700', textAlign: 'center', color: colors.ink },
  sub: { fontSize: 12.5, lineHeight: 22, textAlign: 'center', color: colors.muted, marginTop: 6, marginBottom: 22 },
  call: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, minHeight: 58, paddingVertical: 8, paddingHorizontal: 16, borderRadius: 999, backgroundColor: colors.primary },
  callText: { fontSize: 12.5, lineHeight: 19, fontWeight: '600', color: colors.white },
  callNumber: { fontSize: 14, lineHeight: 20, fontWeight: '700', letterSpacing: 0.5, color: colors.white },
  out: { alignSelf: 'center', paddingVertical: 12, paddingHorizontal: 20 },
  outText: { fontSize: 13, lineHeight: 21, fontWeight: '600', color: colors.muted },
});
