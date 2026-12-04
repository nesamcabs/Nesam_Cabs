// My Profile: everything about the driver on one page. Who they are, with Notifications and Help (there is no header on
// phones); the owner-driver's wallet; then the menu of profile pages (details, contact & payout, documents, licence & ID,
// penalties) and the account actions. The duty switch is on the Drive page only.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Alert, Animated, Easing, Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import Constants from 'expo-constants';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../components/nx/Text';
import { useDriverData } from '../context/DriverData';
import { useSignOut } from '../navigation/signOut';
import type { ProfileSection } from '../navigation/types';
import { NxScreen, useShell } from '../components/nx/Shell';
import { WalletSections } from './EarningsScreen';
import { NxTwoPane, useLayout } from '../components/nx/layout';
import { DriverBadge } from '../components/nx/DriverBadge';
import { PolicyDialog } from '../components/nx/Cancellation';
import { NxIcon, type NxIconName } from '../components/nx/Icon';
import { NxStrip } from '../components/nx/NxStrip';
import { NesamScoreStrip } from '../components/nx/NesamScore';
import { isHovered } from '../components/nx/primitives';
import { requestAccountDeletion } from '../services/partnerRequests';
import { formatINR } from '../utils/format';
import { SUPPORT_EMAIL } from '../config/constants';
import { nx } from '../theme/nx';
import { goTab } from '../navigation/navItems';

/** One line of a grouped menu card: tinted icon tile, title/sub, chevron pill, and indented hairline divider. */
function ActionRow({
  icon,
  title,
  sub,
  iconBg = '#FFF1F3',
  iconColor = nx.red,
  onPress,
  danger,
  last,
}: {
  icon: NxIconName;
  title: string;
  sub?: string;
  iconBg?: string;
  iconColor?: string;
  onPress: () => void;
  danger?: boolean;
  last?: boolean;
}) {
  return (
    <View>
      <Pressable
        style={(s) => [styles.action, (s.pressed || isHovered(s)) && (danger ? styles.actionDangerOn : styles.actionOn)]}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={title}
      >
        <View style={[styles.actionIcon, { backgroundColor: iconBg }]}>
          <NxIcon name={icon} size={16} color={iconColor} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.actionTitle, danger && { color: nx.red }]} numberOfLines={1}>{title}</Text>
          {sub ? <Text style={styles.actionSub} numberOfLines={2}>{sub}</Text> : null}
        </View>
        <View style={[styles.actionChevron, danger && styles.actionChevronDanger]}>
          <NxIcon name="chevron" size={13} color={danger ? nx.red : '#64748B'} />
        </View>
      </Pressable>
      {!last ? <View style={styles.actionDivider} /> : null}
    </View>
  );
}

/** Runs 0 to 1 over and over while `on`. It is null when off, and for people who have turned off animations. */
function useRingBeat(on?: boolean) {
  const [beat] = useState(() => new Animated.Value(0));
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let alive = true;
    if (on) AccessibilityInfo.isReduceMotionEnabled()?.then((reduce) => { if (alive) setAllowed(!reduce); }).catch(() => undefined);
    return () => { alive = false; };
  }, [on]);

  useEffect(() => {
    if (!on || !allowed) return undefined;
    const loop = Animated.loop(Animated.timing(beat, { toValue: 1, duration: 1800, easing: Easing.linear, useNativeDriver: Platform.OS !== 'web' }));
    loop.start();
    return () => { loop.stop(); beat.setValue(0); };
  }, [on, allowed, beat]);

  return on && allowed ? beat : null;
}

/** A sleek NESAM-themed action pill inside the identity card; `ringing` adds subtle pulsing rings around the icon badge. */
function HeaderButton({ icon, label, count, ringing, accent, onPress }: { icon: NxIconName; label: string; count?: number; ringing?: boolean; accent?: boolean; onPress: () => void }) {
  const beat = useRingBeat(ringing);
  // The icon shakes like a ringing phone and then rests, while a soft ring spreads out and fades.
  const shake = beat && {
    transform: [{ rotate: beat.interpolate({ inputRange: [0, 0.08, 0.16, 0.24, 0.32, 0.4, 0.5, 1], outputRange: ['0deg', '-18deg', '16deg', '-12deg', '9deg', '-4deg', '0deg', '0deg'] }) }],
  };
  const wave = beat && {
    opacity: beat.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.85, 0, 0] }),
    transform: [{ scale: beat.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 1.42, 1.42] }) }],
  };
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={count ? `${label}, ${count} unread` : label}
      style={(s) => [
        styles.headerButton,
        accent && styles.headerButtonAccent,
        (s.pressed || isHovered(s)) && (accent ? styles.headerButtonAccentOn : styles.headerButtonOn),
        s.pressed && { transform: [{ scale: 0.985 }] },
      ]}
    >
      <View style={[styles.heroIconWrap, count ? styles.heroIconWrapBadged : null]} pointerEvents="none">
        {ringing ? <View style={styles.heroIconHalo} /> : null}
        {wave ? <Animated.View style={[styles.heroIconHalo, wave]} /> : null}
        <View style={[styles.heroIconBadge, accent && styles.heroIconBadgeAccent]}>
          <Animated.View style={shake}>
            <NxIcon name={icon} size={13} color={nx.white} strokeWidth={2.2} />
          </Animated.View>
        </View>
        {count ? (
          <View style={styles.headerCount}>
            <Text style={styles.headerCountText} maxFontSizeMultiplier={1}>
              {count > 99 ? '99+' : count}
            </Text>
          </View>
        ) : null}
      </View>
      <Text style={[styles.headerButtonText, accent && styles.headerButtonTextAccent]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
        {label}
      </Text>
    </Pressable>
  );
}

export function ProfileScreen() {
  const navigation = useNavigation();
  const signOut = useSignOut();
  const { openSupport } = useShell();
  const { wide } = useLayout();
  const { account, cancelPolicy, penalties, unreadCount, upcomingTrips, autoOrBike } = useDriverData();
  const { driver } = account;
  const fleet = !!driver.vendorId;
  const [policyOpen, setPolicyOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const open = (section: ProfileSection) => navigation.navigate('ProfileSection', { section });

  const confirmSignOut = () =>
    Alert.alert('Sign out?', 'You’ll need to verify your phone number again to sign back in.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: signOut },
    ]);

  const confirmDeletion = () =>
    Alert.alert(
      'Delete your account?',
      'NESAM will verify the request, settle anything still open (duties, dues, wallet and deposit) and then delete your account and personal data. Records we must keep by law, such as trip and settlement records, are retained.',
      [
        { text: 'Keep my account', style: 'cancel' },
        {
          text: 'Request deletion',
          style: 'destructive',
          onPress: () => {
            if (deleting) return;
            setDeleting(true);
            requestAccountDeletion('driver')
              .then((r) => Alert.alert(r.alreadyOpen ? 'Already requested' : 'Request received', `Reference ${r.reference}. NESAM will confirm by phone or email.`))
              .catch((e: unknown) => Alert.alert('Request not sent', e instanceof Error ? e.message : 'Please try again.'))
              .finally(() => setDeleting(false));
          },
        },
      ],
    );

  const owed = penalties.filter((p) => p.status === 'Pending' || p.status === 'Acknowledged' || p.status === 'Disputed').reduce((s, p) => s + p.amount, 0);
  const docSub = driver.docStatus === 'Approved' ? 'All documents approved' : driver.docStatus === 'Rejected' ? 'Action needed: upload again' : 'Under review by NESAM';

  const docTone = driver.docStatus === 'Approved' ? { bg: nx.greenSoft, fg: nx.green } : driver.docStatus === 'Rejected' ? { bg: '#FFF1F3', fg: nx.red } : { bg: nx.amberSoft, fg: nx.amber };
  const penaltyTone = owed > 0 ? { bg: '#FFF1F3', fg: nx.red } : { bg: nx.greenSoft, fg: nx.green };

  const left = (
    <>
      <View style={styles.heroCard}>
        <NxStrip height={3} />
        <View style={styles.heroGlowRed} pointerEvents="none" />
        <View style={styles.heroGlowBlue} pointerEvents="none" />
        <View style={styles.heroInner}>
          <DriverBadge driverId={driver.id} name={driver.name} status={driver.approvalStatus} rating={driver.rating} ratingCount={driver.ratingCount} role={fleet ? `Fleet Driver · ${driver.vendorName || 'Fleet operator'}` : 'DCO'} />
          <NesamScoreStrip onPress={() => open('score')} />
          <View style={styles.quick}>
            <HeaderButton icon="bell" label="Notifications" count={unreadCount || undefined} onPress={() => navigation.navigate('Notifications')} />
            <HeaderButton icon="phone" label="Help & SOS" ringing accent onPress={() => openSupport()} />
          </View>
        </View>
      </View>
      <WalletSections />
    </>
  );

  const right = (
    <View style={{ gap: 16 }}>
      <View style={styles.menuGroup}>
        <View style={styles.sectionHeader}>
          <View style={styles.sectionMark}>
            <View style={styles.sectionMarkTop} />
            <View style={styles.sectionMarkEnd} />
          </View>
          <Text style={styles.sectionLabel}>MY PROFILE</Text>
        </View>
        <View style={styles.menuCard}>
          {/* An auto or bike has no My Trips button in the bar: the page is opened from here. */}
          {autoOrBike ? <ActionRow icon="routePins" title="My Trips" sub={upcomingTrips.length ? `${upcomingTrips.length} upcoming · and your completed rides` : 'Your upcoming and completed rides'} iconBg="#EEF3FF" iconColor="#2F5BD3" onPress={() => goTab('Trip')} /> : null}
          <ActionRow icon="user" title="Personal & vehicle" sub="Mobile, vehicle, registration, rating" iconBg="#FFF1F3" iconColor={nx.red} onPress={() => open('details')} />
          <ActionRow icon="bank" title="Contact & payout account" sub="Email, address, emergency contact, bank, UPI" iconBg="#EEF3FF" iconColor="#2F5BD3" onPress={() => open('contact')} />
          <ActionRow icon="document" title="Document verification" sub={docSub} iconBg={docTone.bg} iconColor={docTone.fg} onPress={() => open('documents')} />
          <ActionRow icon="shield" title="Licence & ID" sub="Licence, Aadhaar and PAN details" iconBg="#FFF1F3" iconColor={nx.red} onPress={() => open('licence')} />
          <ActionRow icon="alert" title="Penalties" sub={owed > 0 ? `${formatINR(owed)} open` : 'You have no open penalties'} iconBg={penaltyTone.bg} iconColor={penaltyTone.fg} onPress={() => open('penalties')} last />
        </View>
      </View>

      <View style={styles.menuGroup}>
        <View style={styles.sectionHeader}>
          <View style={styles.sectionMark}>
            <View style={styles.sectionMarkTop} />
            <View style={styles.sectionMarkEnd} />
          </View>
          <Text style={styles.sectionLabel}>HELP & ACCOUNT</Text>
        </View>
        <View style={styles.menuCard}>
          {fleet ? null : <ActionRow icon="shield" title="Cancellation policy" sub="Charges and waivers for duty cancellations" iconBg="#EEF3FF" iconColor="#2F5BD3" onPress={() => setPolicyOpen(true)} />}
          <ActionRow icon="document" title="Email NESAM" sub={SUPPORT_EMAIL} iconBg="#EEF3FF" iconColor="#2F5BD3" onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}`)} />
          <ActionRow icon="trash" title={deleting ? 'Sending request…' : 'Delete my account'} sub="NESAM verifies and settles before deleting" iconBg="#FFF1F3" iconColor={nx.redDark} onPress={confirmDeletion} />
          <ActionRow icon="logout" title="Sign out" iconBg={nx.redSoft} iconColor={nx.red} onPress={confirmSignOut} danger last />
        </View>
      </View>
    </View>
  );

  return (
    <NxScreen footerNote={`NESAM Driver v${Constants.expoConfig?.version ?? '1.0.0'} · © ${new Date().getFullYear()}`}>
      {/* Stacked on a phone, the cards' own bottom margins already space the two halves. */}
      <NxTwoPane left={left} right={right} leftFlex={0.8} rightFlex={1.2} gap={wide ? 24 : 0} when={wide} />
      <PolicyDialog visible={policyOpen} onClose={() => setPolicyOpen(false)} policy={cancelPolicy} />
    </NxScreen>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    overflow: 'hidden',
    borderRadius: 18,
    backgroundColor: nx.white,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    marginBottom: 12,
    shadowColor: '#162033',
    shadowOpacity: 0.07,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 2,
  },
  heroGlowRed: {
    position: 'absolute',
    top: -54,
    right: -38,
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(207, 0, 53, 0.055)',
  },
  heroGlowBlue: {
    position: 'absolute',
    bottom: -64,
    left: -34,
    width: 136,
    height: 136,
    borderRadius: 68,
    backgroundColor: 'rgba(47, 91, 211, 0.045)',
  },
  heroInner: { paddingTop: 15, paddingBottom: 13, paddingHorizontal: 14 },
  quick: { flexDirection: 'row', gap: 9, marginTop: 13, paddingTop: 12, borderTopWidth: 1, borderColor: nx.lineSoft },
  headerButton: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#F2DCE0',
    backgroundColor: '#FFF9FA',
  },
  headerButtonOn: { backgroundColor: nx.redSoft, borderColor: '#F7CDD3' },
  headerButtonAccent: { backgroundColor: nx.redSoft, borderColor: '#F7CDD3' },
  headerButtonAccentOn: { backgroundColor: '#FFE4E8', borderColor: '#F2B8C1' },
  heroIconWrap: { width: 26, height: 26, alignItems: 'center', justifyContent: 'center' },
  heroIconWrapBadged: { marginRight: 4 },
  heroIconHalo: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: '#EE9AA5',
  },
  heroIconBadge: {
    width: 26,
    height: 26,
    borderRadius: 9,
    backgroundColor: nx.red,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroIconBadgeAccent: { borderRadius: 13, backgroundColor: nx.red },
  headerButtonText: { flexShrink: 1, fontSize: 11.5, lineHeight: 15, fontWeight: '700', color: nx.ink },
  headerButtonTextAccent: { color: nx.redDark },
  headerCount: {
    position: 'absolute',
    top: -5,
    right: -7,
    minWidth: 17,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: nx.white,
    backgroundColor: nx.red,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCountText: { fontSize: 9, lineHeight: 11, fontWeight: '700', color: nx.white },
  menuGroup: { gap: 8 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 },
  sectionMark: { width: 4, height: 14, borderRadius: 2, overflow: 'hidden' },
  sectionMarkTop: { flex: 1, backgroundColor: nx.red },
  sectionMarkEnd: { flex: 1, backgroundColor: '#2F5BD3' },
  sectionLabel: { fontSize: 11, lineHeight: 15, fontWeight: '700', letterSpacing: 1, color: nx.muted },
  menuCard: {
    backgroundColor: nx.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E4E7EC',
    paddingVertical: 5,
    paddingHorizontal: 6,
    shadowColor: '#162033',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 54,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 12,
  },
  actionOn: { backgroundColor: '#FFF9FA' },
  actionDangerOn: { backgroundColor: nx.redSoft },
  actionIcon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  actionTitle: { fontSize: 13.5, lineHeight: 18, fontWeight: '600', color: nx.ink },
  actionSub: { fontSize: 11.5, lineHeight: 16, color: nx.muted, marginTop: 1 },
  actionChevron: { width: 26, height: 26, borderRadius: 8, backgroundColor: '#F6F7F9', alignItems: 'center', justifyContent: 'center' },
  actionChevronDanger: { backgroundColor: nx.redSoft },
  actionDivider: { height: 1, backgroundColor: nx.lineSoft, marginLeft: 56, marginRight: 8 },
});
