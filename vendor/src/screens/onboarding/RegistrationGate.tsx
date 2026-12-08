// A new fleet partner (no vendors/{uid} document yet) goes straight to Business details; saving it creates the
// application, and the vendors/{uid} listener in App.tsx carries the wizard on from there.
import React, { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import { AUTH, AuthCard, AuthFrame } from '../../components/shell/AuthFrame';
import { Btn } from '../../components/kit/core';
import { FullScreenLoader } from '../../components/ui';
import { OnboardingWizard } from './OnboardingWizard';
import { signupRoleConflict } from '../../services/onboardingService';
import { SUPPORT } from '../../config/constants';
import { formatPhone } from '../../utils/format';
import { colors, fontFamily } from '../../theme';

export function RegistrationGate({ phone, onSignOut }: { phone: string; onSignOut: () => void }) {
  // undefined while checking; '' when this number is free to sign up.
  const [conflict, setConflict] = useState<'customer' | 'driver' | '' | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    signupRoleConflict()
      .catch(() => null)
      .then((role) => { if (alive) setConflict(role ?? ''); });
    return () => { alive = false; };
  }, []);

  if (conflict === undefined) return <FullScreenLoader label="Loading your account…" />;
  if (!conflict) return <OnboardingWizard record={null} phone={phone} onSignOut={onSignOut} />;

  // A number that already has another NESAM account cannot continue: show only that, with the way out.
  return (
    <AuthFrame footer={null}>
      <AuthCard>
        <View style={styles.usedIcon}><Ionicons name="person-circle-outline" size={30} color={colors.primary} /></View>
        <Text style={styles.usedTitle} accessibilityRole="header">Number already used</Text>
        <Text style={styles.usedText}><Text style={styles.strong}>{formatPhone(phone)}</Text> is a NESAM {conflict} account.</Text>
        <Text style={styles.usedText}>Use another number, or call us to convert it.</Text>
        <Btn title="Use another number" iconRight="arrow-forward" full onPress={onSignOut} style={styles.usedCta} />
        <View style={styles.links}>
          <Pressable onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} accessibilityRole="button" accessibilityLabel={`Call partner support on ${SUPPORT.display}`} hitSlop={8} style={styles.link}>
            <Ionicons name="call-outline" size={15} color={colors.primary} />
            <Text style={[styles.linkText, { color: colors.primary }]}>Call support</Text>
          </Pressable>
        </View>
      </AuthCard>
    </AuthFrame>
  );
}

const styles = StyleSheet.create({
  usedIcon: { alignSelf: 'center', width: 56, height: 56, borderRadius: 28, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  usedTitle: { fontFamily, fontSize: 20, fontWeight: '700', letterSpacing: -0.5, color: AUTH.ink, textAlign: 'center', marginTop: 14 },
  usedText: { fontFamily, fontSize: 13, lineHeight: 21, color: AUTH.muted, textAlign: 'center', marginTop: 6 },
  usedCta: { marginTop: 20, minHeight: 50, borderRadius: 12 },
  strong: { fontWeight: '700', color: AUTH.ink },
  links: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 18, paddingTop: 10, borderTopWidth: 1, borderTopColor: AUTH.line, flexWrap: 'wrap', gap: 28 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 32 },
  linkText: { fontFamily, fontSize: 13, fontWeight: '600' },
});
