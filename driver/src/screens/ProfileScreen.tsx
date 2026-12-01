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
import { NxEyebrow, NxSheet, isHovered } from '../components/nx/primitives';
import { requestAccountDeletion } from '../services/partnerRequests';
import { formatINR } from '../utils/format';
import { SUPPORT_EMAIL } from '../config/constants';
import { nx } from '../theme/nx';
import { goTab } from '../navigation/navItems';

/** One line of a menu: the rows are one list with a thin line between them, not a box each. */
function ActionRow({ icon, title, sub, onPress, danger, last }: { icon: NxIconName; title: string; sub?: string; onPress: () => void; danger?: boolean; last?: boolean }) {
  return (
    <Pressable style={(s) => [styles.action, last && { borderBottomWidth: 0 }, (s.pressed || isHovered(s)) && { backgroundColor: nx.redSoft }]} onPress={onPress} accessibilityRole="button" accessibilityLabel={title}>
      <View style={styles.actionIcon}><NxIcon name={icon} size={15} color={nx.red} /></View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.actionTitle, danger && { color: nx.red }]}>{title}</Text>
        {sub ? <Text style={styles.actionSub} numberOfLines={2}>{sub}</Text> : null}
      </View>
      <NxIcon name="chevron" size={13} color={danger ? nx.red : '#9AA3B2'} />
    </Pressable>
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

/** A soft box under the driver's name with a red medallion sitting on its top edge; `ringing` adds signal arcs round it. */
function HeaderButton({ icon, label, count, ringing, onPress }: { icon: NxIconName; label: string; count?: number; ringing?: boolean; onPress: () => void }) {
  const beat = useRingBeat(ringing);
  // The icon shakes like a ringing phone and then rests, while a second pair of arcs spreads out and fades.
  const shake = beat && {
    transform: [{ rotate: beat.interpolate({ inputRange: [0, 0.08, 0.16, 0.24, 0.32, 0.4, 0.5, 1], outputRange: ['0deg', '-18deg', '16deg', '-12deg', '9deg', '-4deg', '0deg', '0deg'] }) }],
  };
  const wave = beat && {
    opacity: beat.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.9, 0, 0] }),
    transform: [{ scale: beat.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 1.38, 1.38] }) }],
  };
  return (
    // The press area includes the medallion: Android ignores touches outside a parent's bounds.
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={count ? `${label}, ${count} unread` : label} style={styles.headerButton}>
      {(s) => (
        <>
          <View style={[styles.headerBox, (s.pressed || isHovered(s)) && styles.headerBoxOn]}>
            <Text style={styles.headerButtonText} numberOfLines={1} maxFontSizeMultiplier={1.15}>{label}</Text>
          </View>
          <View style={styles.medalSlot} pointerEvents="none">
            {ringing ? <View style={styles.medalArcs} /> : null}
            {wave ? <Animated.View style={[styles.medalArcs, wave]} /> : null}
            <View style={styles.medalRing}>
              <View style={styles.medal}><Animated.View style={shake}><NxIcon name={icon} size={13} color={nx.white} strokeWidth={2.2} /></Animated.View></View>
            </View>
            {count ? <View style={styles.headerCount}><Text style={styles.headerCountText} maxFontSizeMultiplier={1}>{count > 99 ? '99+' : count}</Text></View> : null}
          </View>
        </>
      )}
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

  const left = (
    <>
      <NxSheet style={styles.overview}>
        <DriverBadge driverId={driver.id} name={driver.name} photoUrl={driver.photoUrl} status={driver.approvalStatus} rating={driver.rating} ratingCount={driver.ratingCount} role={fleet ? `Fleet driver · ${driver.vendorName || 'Fleet operator'}` : 'Single vehicle owner / driver'} />
        <View style={styles.quick}>
          <HeaderButton icon="bell" label="Notifications" count={unreadCount || undefined} onPress={() => navigation.navigate('Notifications')} />
          <HeaderButton icon="phone" label="Help & SOS" ringing onPress={() => openSupport()} />
        </View>
      </NxSheet>
      <WalletSections />
    </>
  );

  const right = (
    <>
      <NxSheet style={styles.menu}>
        <View style={styles.menuHead}><NxEyebrow>MY PROFILE</NxEyebrow></View>
        {/* An auto or bike has no My Trips button in the bar: the page is opened from here. */}
        {autoOrBike ? <ActionRow icon="routePins" title="My Trips" sub={upcomingTrips.length ? `${upcomingTrips.length} upcoming · and your completed rides` : 'Your upcoming and completed rides'} onPress={() => goTab('Trip')} /> : null}
        <ActionRow icon="user" title="Personal & vehicle" sub="Mobile, vehicle, registration, rating" onPress={() => open('details')} />
        <ActionRow icon="bank" title="Contact & payout account" sub="Email, address, emergency contact, bank, UPI" onPress={() => open('contact')} />
        <ActionRow icon="document" title="Document verification" sub={docSub} onPress={() => open('documents')} />
        <ActionRow icon="shield" title="Licence & ID" sub="Licence, Aadhaar and PAN details" onPress={() => open('licence')} />
        <ActionRow icon="alert" title="Penalties" sub={owed > 0 ? `${formatINR(owed)} open` : 'You have no open penalties'} onPress={() => open('penalties')} last />
      </NxSheet>

      <NxSheet style={styles.menu}>
        <View style={styles.menuHead}><NxEyebrow>HELP & ACCOUNT</NxEyebrow></View>
        {fleet ? null : <ActionRow icon="shield" title="Cancellation policy" sub="Charges and waivers for duty cancellations" onPress={() => setPolicyOpen(true)} />}
        <ActionRow icon="document" title="Email NESAM" sub={SUPPORT_EMAIL} onPress={() => void Linking.openURL(`mailto:${SUPPORT_EMAIL}`)} />
        <ActionRow icon="trash" title={deleting ? 'Sending request…' : 'Delete my account'} sub="NESAM verifies and settles before deleting" onPress={confirmDeletion} />
        <ActionRow icon="logout" title="Sign out" onPress={confirmSignOut} danger last />
      </NxSheet>
    </>
  );

  return (
    <NxScreen footerNote={`NESAM Driver v${Constants.expoConfig?.version ?? '1.0.0'} · © ${new Date().getFullYear()}`}>
      {/* Stacked on a phone, the sheets' own margins already space the two halves. */}
      <NxTwoPane left={left} right={right} leftFlex={0.8} rightFlex={1.2} gap={wide ? 24 : 0} when={wide} />
      <PolicyDialog visible={policyOpen} onClose={() => setPolicyOpen(false)} policy={cancelPolicy} />
    </NxScreen>
  );
}

const styles = StyleSheet.create({
  // Every card on this page has the same corner, side padding and gap below it.
  overview: { borderRadius: 14, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 10, marginBottom: 10 },
  quick: { flexDirection: 'row', gap: 8, marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderColor: nx.lineSoft },
  headerButton: { flex: 1, minWidth: 0, paddingTop: 14 },
  headerBox: { height: 42, justifyContent: 'flex-end', alignItems: 'center', paddingHorizontal: 6, paddingBottom: 5, borderRadius: 12, borderWidth: 1, borderColor: '#F7CDD3', backgroundColor: '#FFF8F9' },
  headerBoxOn: { backgroundColor: nx.redSoft },
  headerButtonText: { fontSize: 11.5, lineHeight: 15, fontWeight: '700', color: nx.ink },
  medalSlot: { position: 'absolute', top: 0, alignSelf: 'center', width: 30, height: 30 },
  medalArcs: { position: 'absolute', top: -5, left: -5, width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, borderLeftColor: '#EE9AA5', borderRightColor: '#EE9AA5', borderTopColor: 'transparent', borderBottomColor: 'transparent' },
  medalRing: { width: 30, height: 30, borderRadius: 15, borderWidth: 1, borderColor: '#F7CDD3', backgroundColor: nx.white, shadowColor: nx.red, shadowOpacity: 0.18, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 3 },
  medal: { flex: 1, margin: 2, borderRadius: 12, backgroundColor: nx.red, alignItems: 'center', justifyContent: 'center' },
  // The count sits over the medallion's shadow, so it carries a higher elevation to stay on top on Android.
  headerCount: { position: 'absolute', top: -5, right: -10, minWidth: 16, height: 16, paddingHorizontal: 3, borderRadius: 8, borderWidth: 1.5, borderColor: nx.red, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center', elevation: 4 },
  headerCountText: { fontSize: 8.5, lineHeight: 11, fontWeight: '700', color: nx.red },
  menu: { borderRadius: 14, paddingTop: 11, paddingBottom: 3, paddingHorizontal: 12, marginBottom: 10 },
  menuHead: { alignItems: 'center', marginBottom: 3 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: nx.lineSoft },
  actionIcon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.redSoft },
  actionTitle: { fontSize: 12.5, lineHeight: 17, fontWeight: '600', color: nx.ink },
  actionSub: { fontSize: 10.5, lineHeight: 15, color: nx.muted },
});
