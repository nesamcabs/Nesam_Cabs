// The NESAM Partner workspace frame: a labelled sidebar on desktop (brand, workspace navigation, support card, profile),
// an icon rail on tablets and bottom navigation on phones. There is no header: notifications, the office call and the
// profile are on the Profile page. The page that is open sits beside / above the navigation, which never moves.
import React, { useEffect, useRef } from 'react';
import { Image, Linking, Platform, Pressable, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useVendorData } from '../../context/VendorData';
import { useInbox } from '../../context/Inbox';
import { goSection, HOME, sectionOf, SECTIONS, useCurrentRoute } from '../../navigation/navigationRef';
import type { Section } from '../../navigation/types';
import { colors } from '../../theme';
import { useLayout } from '../../theme/responsive';
import { FlashHost } from '../kit/flash';
import { initials } from '../kit/format';
import { Text } from '../kit/Text';
import { PartnerBanner } from './PartnerBanner';
import type { IconName } from '../kit/core';
import { SUPPORT } from '../../config/constants';

/** Each section's name and its line icon (black artwork in assets/nav, tinted where it is drawn). */
const NAV: Record<Section, { icon: ImageSourcePropType; label: string }> = {
  Bookings: { icon: require('../../../assets/nav/my-trips.png'), label: 'My Trips' },
  Fleet: { icon: require('../../../assets/nav/fleet.png'), label: 'Fleet' },
  Trips: { icon: require('../../../assets/nav/bookings.png'), label: 'Bookings' },
  Earnings: { icon: require('../../../assets/nav/earnings.png'), label: 'Earnings' },
  Account: { icon: require('../../../assets/nav/account.png'), label: 'Account' },
};

type Hover = { pressed: boolean; hovered?: boolean };

function useBadges(): Partial<Record<Section, number>> {
  const { awaitingDispatch, actionLinks } = useVendorData();
  const { unreadCount, unacknowledged } = useInbox();
  // Profile carries what the bell used to: unread notifications, or penalty notices still to acknowledge.
  return { Bookings: awaitingDispatch.length, Fleet: actionLinks.length, Account: Math.max(unreadCount, unacknowledged.length) };
}

/**
 * `lock` (verification pending): the whole panel stays visible but cannot be used — touches, clicks, keyboard focus and
 * screen readers are all blocked — and only the lock card on top can be used.
 */
export function AppShell({ children, lock = null }: { children: React.ReactNode; lock?: React.ReactNode }) {
  const layout = useLayout();
  const insets = useSafeAreaInsets();
  const route = useCurrentRoute() ?? HOME;
  const current = sectionOf(route);
  const frame = useRef<View>(null);
  const locked = !!lock;
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = frame.current as unknown as HTMLElement | null;
    if (!el) return;
    if (locked) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  }, [locked]);
  return (
    <View style={styles.root}>
      <View ref={frame} style={styles.frame} pointerEvents={locked ? 'none' : 'auto'}
        accessibilityElementsHidden={locked} importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}>
        {layout.wide ? <Sidebar current={current} width={layout.sidebarWidth} rail={layout.rail} /> : null}
        {/* Profile is pure white from the status bar down. */}
        <View style={[styles.workspace, { paddingTop: insets.top }, route === 'Account' && { backgroundColor: colors.white }]}>
          <View style={styles.main}>
            {children}
            <FlashHost />
          </View>
          {!layout.wide ? <BottomBar current={current} /> : null}
        </View>
      </View>
      {locked ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <View style={[StyleSheet.absoluteFill, styles.veil]} pointerEvents="auto" />
          {lock}
        </View>
      ) : null}
    </View>
  );
}

function IconButton({ icon, label, onPress, color, size = 40 }: { icon: IconName; label: string; onPress: () => void; color?: string; size?: number }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ hovered }: Hover) => [styles.iconBtn, { width: size, height: size }, hovered && { backgroundColor: colors.bg }]}>
      <Ionicons name={icon} size={19} color={color ?? colors.ink} />
    </Pressable>
  );
}

function NavIcon({ section, size, color }: { section: Section; size: number; color: string }) {
  return <Image source={NAV[section].icon} style={{ width: size, height: size }} tintColor={color} resizeMode="contain" accessibilityIgnoresInvertColors />;
}

// ── Sidebar / rail ──────────────────────────────────────────────────────────

function Avatar({ name, size = 35 }: { name: string; size?: number }) {
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]} accessibilityElementsHidden>
      <Text style={[styles.avatarText, { fontSize: Math.round(size * 0.34) }]}>{initials(name)}</Text>
    </View>
  );
}

function Sidebar({ current, width, rail }: { current: string; width: number; rail: boolean }) {
  const insets = useSafeAreaInsets();
  const { profile } = useVendorData();
  const badges = useBadges();
  const compact = width < 200;
  const name = profile.companyName || 'Fleet partner';
  return (
    <View style={[styles.sidebar, { width, paddingTop: 30 + insets.top, paddingBottom: 22 + insets.bottom, paddingHorizontal: rail ? 12 : compact ? 14 : 20 }]} accessibilityRole="menu" accessibilityLabel="Main navigation">
      <Pressable onPress={() => goSection(HOME)} accessibilityRole="button" accessibilityLabel="NESAM Partner — Bookings" style={rail ? styles.brandRail : [styles.brand, compact && { marginLeft: 4 }]}>
        {rail ? <Image source={require('../../../assets/icon.png')} style={styles.brandIcon} accessibilityIgnoresInvertColors /> : <PartnerBanner height={compact ? 22 : 26} />}
      </Pressable>
      {rail ? null : <Text style={styles.caption}>YOUR WORKSPACE</Text>}
      <View style={styles.nav}>
        {SECTIONS.map((sec) => {
          const on = current === sec;
          const n = badges[sec] ?? 0;
          const tint = on ? colors.primary : colors.muted;
          return (
            <Pressable key={sec} onPress={() => goSection(sec)} accessibilityRole="menuitem" accessibilityState={{ selected: on }}
              accessibilityLabel={n ? `${NAV[sec].label}, ${n}` : NAV[sec].label}
              style={({ hovered }: Hover) => [styles.navBtn, rail && styles.navBtnRail, on ? styles.navBtnOn : hovered && { backgroundColor: colors.bg }]}>
              <NavIcon section={sec} size={21} color={tint} />
              {rail ? null : <Text style={[styles.navLabel, { color: tint }]} numberOfLines={1}>{NAV[sec].label}</Text>}
              {!rail && n ? <View style={[styles.count, on && { backgroundColor: colors.white }]}><Text style={[styles.countText, on && { color: colors.primary }]}>{n > 99 ? '99+' : n}</Text></View> : null}
              {rail && n ? <View style={styles.railDot} /> : null}
            </Pressable>
          );
        })}
      </View>
      <View style={{ flex: 1, minHeight: 24 }} />
      {rail ? (
        <View style={{ alignItems: 'center' }}>
          <IconButton icon="call-outline" label="Call Nesam support" onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} color={colors.primary} size={44} />
        </View>
      ) : (
        <View style={styles.supportBox}>
          <Ionicons name="call-outline" size={20} color={colors.primary} />
          <Text style={styles.supportTitle}>We’re here for you.</Text>
          <Text style={styles.supportText}>Get help with your duties or payments.</Text>
          <Pressable onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} accessibilityRole="button" accessibilityLabel="Call Nesam support" style={({ hovered }: Hover) => [styles.supportLink, hovered && { opacity: 0.75 }]}>
            <Text style={styles.supportLinkText}>Call Nesam</Text>
            <Ionicons name="arrow-forward" size={14} color={colors.primary} />
          </Pressable>
        </View>
      )}
      <Pressable onPress={() => goSection('Account')} accessibilityRole="button" accessibilityLabel={`${name}, open profile`}
        style={({ hovered }: Hover) => [styles.profile, rail && { justifyContent: 'center', paddingHorizontal: 0 }, hovered && { opacity: 0.85 }]}>
        <Avatar name={name} />
        {rail ? null : (
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.profileName} numberOfLines={1}>{name}</Text>
            <View style={styles.verified}>
              <Ionicons name="shield-checkmark" size={11} color={colors.success} />
              <Text style={styles.verifiedText} numberOfLines={1}>Verified partner</Text>
            </View>
          </View>
        )}
      </Pressable>
    </View>
  );
}

// ── Phone bottom bar ────────────────────────────────────────────────────────

/** [not selected, selected] — the same outline / filled pairs as the NESAM Driver bottom bar. */
const BOTTOM_ICONS: Record<Section, [IconName, IconName]> = {
  Bookings: ['map-outline', 'map'],
  Fleet: ['car-sport-outline', 'car-sport'],
  Trips: ['calendar-outline', 'calendar'],
  Earnings: ['wallet-outline', 'wallet'],
  Account: ['person-outline', 'person'],
};

// Flat white with a hairline on top, like the NESAM Driver bar: the open tab gets a short red line above it and a filled
// red icon; the others are grey outlines.
function BottomBar({ current }: { current: string }) {
  const insets = useSafeAreaInsets();
  const badges = useBadges();
  return (
    <View style={[styles.bottom, { paddingBottom: 6 + insets.bottom, paddingLeft: 4 + insets.left, paddingRight: 4 + insets.right }]} accessibilityRole="tablist" accessibilityLabel="Mobile navigation">
      {SECTIONS.map((sec) => {
        const on = current === sec;
        const n = badges[sec] ?? 0;
        const color = on ? colors.primary : colors.muted;
        return (
          <Pressable key={sec} onPress={() => goSection(sec)} style={({ pressed }) => [styles.bottomItem, pressed && { opacity: 0.7 }]} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={n ? `${NAV[sec].label}, ${n}` : NAV[sec].label}>
            {on ? <View style={styles.bottomLine} /> : null}
            <View>
              <Ionicons name={BOTTOM_ICONS[sec][on ? 1 : 0]} size={24} color={color} />
              {n ? <View style={styles.bottomCount}><Text style={styles.bottomCountText}>{n > 9 ? '9+' : n}</Text></View> : null}
            </View>
            <Text style={[styles.bottomText, on && { fontWeight: '600' }, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>{NAV[sec].label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  frame: { flex: 1, flexDirection: 'row', backgroundColor: colors.bg },
  veil: { backgroundColor: 'rgba(246,247,249,0.28)' },
  workspace: { flex: 1, minWidth: 0 },
  main: { flex: 1, minHeight: 0 },
  iconBtn: { borderRadius: 12, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  // sidebar
  sidebar: { backgroundColor: colors.white, borderRightWidth: 1, borderRightColor: colors.border },
  brand: { marginLeft: 2, marginBottom: 34 },
  brandRail: { alignItems: 'center', marginBottom: 34 },
  brandIcon: { width: 44, height: 44, borderRadius: 12 },
  caption: { fontSize: 10, fontWeight: '700', letterSpacing: 1.8, color: '#9599A2', paddingHorizontal: 15, marginBottom: 14 },
  nav: { gap: 7 },
  navBtn: { flexDirection: 'row', alignItems: 'center', gap: 13, minHeight: 48, paddingVertical: 13, paddingHorizontal: 15, borderRadius: 11 },
  navBtnRail: { justifyContent: 'center', paddingHorizontal: 0 },
  navBtnOn: { backgroundColor: colors.primarySoft },
  navLabel: { flex: 1, fontSize: 13, fontWeight: '600' },
  count: { minWidth: 22, height: 20, paddingHorizontal: 6, borderRadius: 6, backgroundColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  countText: { fontSize: 10.5, fontWeight: '700', color: colors.muted },
  railDot: { position: 'absolute', top: 10, right: 16, width: 7, height: 7, borderRadius: 4, backgroundColor: colors.primary },
  supportBox: { backgroundColor: colors.bg, borderRadius: 13, paddingVertical: 18, paddingHorizontal: 15, marginBottom: 22 },
  supportTitle: { fontSize: 13, fontWeight: '700', color: colors.ink, marginTop: 9, marginBottom: 4 },
  supportText: { fontSize: 11.5, lineHeight: 17, color: colors.muted, marginBottom: 10 },
  supportLink: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 30 },
  supportLinkText: { fontSize: 12, fontWeight: '700', color: colors.primary },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 10, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 20, paddingHorizontal: 6, marginTop: 14 },
  profileName: { fontSize: 12.5, fontWeight: '700', color: colors.ink },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  verifiedText: { fontSize: 11, color: colors.success, flexShrink: 1 },
  avatar: { backgroundColor: '#F6E9E6', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarText: { fontWeight: '700', color: '#824B3F' },
  // phone bottom bar
  bottom: { flexDirection: 'row', backgroundColor: colors.white, borderTopWidth: 1, borderTopColor: '#E7E9EE' },
  bottomItem: { flex: 1, minWidth: 0, minHeight: 62, alignItems: 'center', justifyContent: 'center', gap: 5, paddingTop: 4 },
  bottomLine: { position: 'absolute', top: -1, width: 34, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: colors.primary },
  bottomText: { fontSize: 11, lineHeight: 15, fontWeight: '500', textAlign: 'center' },
  bottomCountText: { fontSize: 9, lineHeight: 12, fontWeight: '700', color: colors.white },
  bottomCount: { position: 'absolute', top: -5, right: -10, minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.white },
});
