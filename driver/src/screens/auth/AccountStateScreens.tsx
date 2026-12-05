// Verification status (Pending / Rejected / Suspended), "no account" and load-error screens, in the NESAM Driver design.
// The status screen updates by itself: App.tsx listens to drivers/{uid} and opens the workspace once an admin approves.
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '../../components/nx/Text';
import { NxIcon, type NxIconName } from '../../components/nx/Icon';
import { AuthCard, AuthFrame } from '../../components/AuthFrame';
import { NxBadge, NxButton, NxInfo } from '../../components/nx/primitives';
import type { DriverAccount } from '../../types/driver';
import { SUPPORT_PHONE, SUPPORT_PHONE_DISPLAY } from '../../config/constants';
import { nx } from '../../theme/nx';

function Actions({ onSignOut, children }: { onSignOut: () => void; children?: React.ReactNode }) {
  return (
    <View style={styles.actions}>
      {children}
      <NxButton title={`Call support · ${SUPPORT_PHONE_DISPLAY}`} icon="phone" variant="secondary" onPress={() => void Linking.openURL(`tel:${SUPPORT_PHONE}`)} />
      <NxButton title="Sign out" icon="logout" variant="ghost" onPress={onSignOut} />
    </View>
  );
}

function Hero({ icon, tone, badge }: { icon: NxIconName; tone: 'red' | 'amber' | 'neutral' | 'green'; badge: string }) {
  const bg = tone === 'red' ? nx.redSoft : tone === 'amber' ? nx.amberSoft : tone === 'green' ? nx.greenSoft : nx.page;
  const fg = tone === 'red' ? nx.red : tone === 'amber' ? nx.amber : tone === 'green' ? nx.green : nx.muted;
  return (
    <View style={styles.hero}>
      <View style={[styles.heroIcon, { backgroundColor: bg }]}>
        <NxIcon name={icon} size={28} color={fg} strokeWidth={1.7} />
      </View>
      <NxBadge label={badge} tone={tone} />
    </View>
  );
}

export function VerificationStatusScreen({ account, onSignOut, onResubmit }: { account: DriverAccount; onSignOut: () => void; onResubmit: () => void }) {
  const { driver } = account;
  const first = driver.name.split(' ')[0] || 'there';

  if (driver.approvalStatus === 'Rejected') {
    return (
      <AuthFrame>
        <AuthCard>
          <Hero icon="alert" tone="red" badge="Not approved" />
          <Text style={styles.title}>Application not approved</Text>
          <Text style={styles.body}>Hi {first}, our team could not verify your application. Correct the details below and resubmit — it goes straight back to review.</Text>
          <NxInfo tone="red">Reason: {driver.rejectionReason || 'One or more documents were unclear or invalid. Please re-upload clear photos.'}</NxInfo>
          <Actions onSignOut={onSignOut}>
            <NxButton title="Correct details & resubmit" trailingIcon="arrow" onPress={onResubmit} />
          </Actions>
        </AuthCard>
      </AuthFrame>
    );
  }

  if (driver.approvalStatus === 'Suspended') {
    return <HeldView driver={driver} onSignOut={onSignOut} />;
  }

  // Selfie, licence and — for an owner-driver — the vehicle documents. A bike has no permit.
  const car = account.vehicle;
  const bike = car.vehicleType === 'Bike';
  const checklist = [
    { label: 'Live selfie', done: !!account.profile.photoUrl },
    { label: `Driving licence${account.license.number ? ` · ${account.license.number}` : ''}`, done: !!account.license.frontPhotoUrl && !!account.license.backPhotoUrl },
    ...(driver.vendorId ? [] : [{ label: `Vehicle papers${car.vehicleNumber ? ` · ${car.vehicleNumber}` : ''}`, done: !!car.rcDocUrl && !!car.insuranceDocUrl && (bike || (!!car.statePermitDocUrl && !!car.fitnessDocUrl)) }]),
  ];
  return (
    <AuthFrame>
      <AuthCard>
        <Hero icon="clock" tone="amber" badge="Under review" />
        <Text style={styles.title}>Waiting for approval</Text>
        <Text style={styles.body}>Thanks {first}! The NESAM team is verifying your documents — usually within 24–48 hours. This screen opens your workspace automatically once you are approved.</Text>
        <View style={styles.list}>
          {checklist.map((c, i) => (
            <View key={c.label} style={[styles.item, i === checklist.length - 1 && { borderBottomWidth: 0 }]}>
              <NxIcon name={c.done ? 'check' : 'alert'} size={17} color={c.done ? nx.green : nx.amber} />
              <Text style={styles.itemLabel} numberOfLines={1}>
                {c.label}
              </Text>
              <NxBadge label={c.done ? 'Submitted' : 'Missing'} tone={c.done ? 'green' : 'amber'} />
            </View>
          ))}
        </View>
        <Actions onSignOut={onSignOut} />
      </AuthCard>
    </AuthFrame>
  );
}

/** Runs 0 to 1 over and over to drive the call screen. It is null for people who have turned off animations. */
function useCallPulse() {
  const [beat] = useState(() => new Animated.Value(0));
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()?.then((reduce) => { if (alive) setMoving(!reduce); }).catch(() => undefined);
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

/** A suspended or held account, laid out like a phone's call screen: what has happened at the top, the lock in the
 *  middle, and one large button to ring NESAM. */
function HeldView({ driver, onSignOut }: { driver: DriverAccount['driver']; onSignOut: () => void }) {
  const beat = useCallPulse();
  // The phone icon shakes like a ringing phone, then rests until the next turn.
  const shake = beat && {
    transform: [{ rotate: beat.interpolate({ inputRange: [0, 0.08, 0.16, 0.24, 0.32, 0.4, 0.5, 1], outputRange: ['0deg', '-18deg', '16deg', '-12deg', '9deg', '-4deg', '0deg', '0deg'] }) }],
  };
  const reasonText = driver.holdReason || driver.rejectionReason;
  return (
    <SafeAreaView style={held.screen} edges={['top', 'bottom']}>
      {/* Scrolls only on a screen too short to hold it all. */}
      <ScrollView contentContainerStyle={held.content}>
        <Text style={held.title} accessibilityRole="header">{driver.holdLabel === 'Permanent block' ? 'Account blocked' : driver.holdLabel === 'Inactive' ? 'Account inactive' : driver.holdLabel === 'Dispute hold' ? 'Account on hold' : 'Account suspended'}</Text>
        <Text style={held.sub}>
          {driver.holdLabel === 'Permanent block'
            ? 'Your driver account has been blocked by NESAM. Contact the NESAM office if you think this is a mistake.'
            : `Your driver account is on hold${driver.holdUntil ? ` until ${driver.holdUntil.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}` : ''}. You will not receive duties meanwhile. Please contact the NESAM office to resolve this.`}
        </Text>
        {reasonText ? <NxInfo tone="amber">Reason: {reasonText}</NxInfo> : null}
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
          <Animated.View style={shake}><NxIcon name="phone" size={26} color={nx.white} strokeWidth={2} /></Animated.View>
        </Pressable>
        <Text style={held.number}>Call support · {SUPPORT_PHONE_DISPLAY}</Text>
        <NxButton title="Sign out" icon="logout" variant="ghost" onPress={onSignOut} style={held.signOut} />
      </ScrollView>
    </SafeAreaView>
  );
}

export function NoAccountScreen({ phone, onRegister, onSignOut }: { phone: string; onRegister: () => void; onSignOut: () => void }) {
  return (
    <AuthFrame>
      <AuthCard>
        <Hero icon="user" tone="neutral" badge="Not registered" />
        <Text style={styles.title}>No driver account found</Text>
        <Text style={styles.body}>{phone} is not registered as a NESAM driver partner yet. Register in a few minutes with your licence and vehicle papers.</Text>
        <Actions onSignOut={onSignOut}>
          <NxButton title="Register as a new driver" trailingIcon="arrow" onPress={onRegister} />
        </Actions>
      </AuthCard>
    </AuthFrame>
  );
}

export function LoadErrorScreen({ message, onRetry, onSignOut }: { message: string; onRetry: () => void; onSignOut: () => void }) {
  return (
    <AuthFrame>
      <AuthCard>
        <Hero icon="refresh" tone="red" badge="Connection problem" />
        <Text style={styles.title}>Couldn’t load your driver profile</Text>
        <NxInfo tone="red">{message}</NxInfo>
        <View style={styles.actions}>
          <NxButton title="Try again" icon="refresh" onPress={onRetry} />
          <NxButton title="Sign out" icon="logout" variant="ghost" onPress={onSignOut} />
        </View>
      </AuthCard>
    </AuthFrame>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 },
  heroIcon: { width: 58, height: 58, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 22, fontWeight: '700', letterSpacing: -0.6, color: nx.ink },
  body: { fontSize: 13, lineHeight: 21, color: nx.muted, marginTop: 8 },
  list: { marginTop: 18, borderWidth: 1, borderColor: nx.line, borderRadius: 12, paddingHorizontal: 14 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: nx.line },
  itemLabel: { flex: 1, fontSize: 12.5, color: nx.ink },
  actions: { gap: 10, marginTop: 22 },
});

/** A soft drop shadow under the call button. */
const lift = Platform.select({
  web: { boxShadow: '0 12px 26px rgba(227,30,36,0.35)' } as object,
  default: { shadowColor: nx.red, shadowOpacity: 0.35, shadowRadius: 13, shadowOffset: { width: 0, height: 10 }, elevation: 7 },
});

/** The page fades from soft red at the top into white. */
const fade = `linear-gradient(180deg, ${nx.redSoft} 0%, ${nx.white} 62%)`;
const pageFade = Platform.select({
  web: { backgroundImage: fade } as object,
  default: { experimental_backgroundImage: fade },
});

const held = StyleSheet.create({
  screen: { flex: 1, backgroundColor: nx.white, ...pageFade },
  content: { flexGrow: 1, width: '100%', maxWidth: 440, alignSelf: 'center', paddingHorizontal: 24, paddingBottom: 16 },
  title: { fontSize: 19, lineHeight: 28, fontWeight: '700', textAlign: 'center', color: nx.ink, marginTop: 48 },
  sub: { fontSize: 12.5, lineHeight: 21, textAlign: 'center', color: nx.muted, marginTop: 10 },
  // The middle takes the spare height. Its smallest size still holds the widest circle.
  who: { flexGrow: 1, minHeight: 244, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: 112, height: 112, borderRadius: 56, backgroundColor: nx.red },
  // Where the circles rest when they are not moving.
  haloNear: { opacity: 0.1, transform: [{ scale: 1.35 }] },
  haloFar: { opacity: 0.06, transform: [{ scale: 1.75 }] },
  avatar: { width: 112, height: 112, borderRadius: 56, borderWidth: 4, borderColor: nx.red, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.white },
  lock: { width: 42, height: 32, borderRadius: 8, marginTop: 18, backgroundColor: nx.red },
  shackle: { position: 'absolute', left: 7, top: -20, width: 28, height: 22, borderWidth: 6, borderBottomWidth: 0, borderTopLeftRadius: 14, borderTopRightRadius: 14, borderColor: nx.red },
  keyhole: { position: 'absolute', left: 17.5, top: 9, width: 7, height: 14, borderRadius: 3.5, backgroundColor: nx.white },
  round: { alignSelf: 'center', width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.red, ...lift },
  number: { fontSize: 12, fontWeight: '700', color: nx.ink, textAlign: 'center', marginTop: 12 },
  signOut: { alignSelf: 'center', marginTop: 18 },
});
