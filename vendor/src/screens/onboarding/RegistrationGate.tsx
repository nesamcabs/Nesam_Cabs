// Sign-up for a new fleet partner: the verified mobile number plus the vehicle's registration number.
// Submitting creates the application already submitted for NESAM's review; the vendors/{uid}
// listener in App.tsx then shows the "under review" screen.
import React, { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../components/kit/Text';
import { Ionicons } from '@expo/vector-icons';
import { AUTH, AuthCard, AuthFrame } from '../../components/shell/AuthFrame';
import { Btn, Feedback } from '../../components/kit/core';
import { registerVendorWithVehicle, RoleConflictError } from '../../services/onboardingService';
import { SUPPORT } from '../../config/constants';
import { isPlate } from '../../utils/fleet';
import { formatPhone } from '../../utils/format';
import { describeDataError } from '../../utils/retry';
import { colors, fontFamily } from '../../theme';

const STEPS = ['Vehicle', 'Application', 'Approval'];

export function RegistrationGate({ phone, onSignOut }: { phone: string; onSignOut: () => void }) {
  const [plate, setPlate] = useState('');
  const [touched, setTouched] = useState(false);
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState<RoleConflictError['role'] | ''>('');

  const invalid = !isPlate(plate);
  const fieldError = touched && invalid ? 'Enter the registration number as printed on the plate, e.g. TN 01 AB 1234.' : '';

  const register = async () => {
    setTouched(true);
    if (invalid || busy) return;
    setBusy(true);
    setError('');
    setConflict('');
    try {
      await registerVendorWithVehicle(phone, plate);
      // vendors/{uid} listener in App.tsx fires and routes to the account status screen.
    } catch (e) {
      if (e instanceof RoleConflictError) setConflict(e.role);
      else setError(e instanceof Error && (e as { code?: string }).code === 'failed-precondition' ? e.message : describeDataError(e));
      setBusy(false);
    }
  };

  const call = (
    <Pressable onPress={() => void Linking.openURL(`tel:${SUPPORT.phone}`)} accessibilityRole="button" accessibilityLabel={`Call partner support on ${SUPPORT.display}`} hitSlop={8} style={styles.link}>
      <Ionicons name="call-outline" size={15} color={colors.primary} />
      <Text style={[styles.linkText, { color: colors.primary }]}>{SUPPORT.display}</Text>
    </Pressable>
  );

  // A number that already has another NESAM account cannot continue: show only that, with the way out.
  if (conflict) {
    return (
      <AuthFrame footer={null}>
        <AuthCard>
          <View style={styles.usedIcon}><Ionicons name="person-circle-outline" size={30} color={colors.primary} /></View>
          <Text style={styles.usedTitle} accessibilityRole="header">Number already used</Text>
          <Text style={styles.usedText}><Text style={styles.strong}>{formatPhone(phone)}</Text> is a NESAM {conflict} account.</Text>
          <Text style={styles.usedText}>Use another number, or call us to convert it.</Text>
          <Btn title="Use another number" iconRight="arrow-forward" full onPress={onSignOut} style={styles.usedCta} />
          <View style={styles.links}>{call}</View>
        </AuthCard>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame footer={null}>
      <AuthCard title="Become a Partner" subtitle="Enter your vehicle number to start." centerTitle>
        <View style={styles.steps}>
          <View style={styles.stepLine} />
          {STEPS.map((title, i) => (
            <View key={title} style={styles.step}>
              <View style={[styles.stepDot, i === 0 && styles.stepDotOn]}><Text style={[styles.stepNum, i === 0 && { color: colors.white }]}>{i + 1}</Text></View>
              <Text style={[styles.stepTitle, i === 0 && { color: AUTH.ink }]}>{title}</Text>
            </View>
          ))}
        </View>

        <View style={[styles.field, focused && styles.fieldFocus, !!fieldError && { borderColor: colors.primary }]}>
          <Ionicons name="car-sport-outline" size={20} color={colors.primary} />
          <View style={styles.rule} />
          <TextInput
            value={plate}
            onChangeText={(t) => { setPlate(t.toUpperCase().slice(0, 14)); setError(''); }}
            onFocus={() => setFocused(true)}
            onBlur={() => { setFocused(false); if (plate) setTouched(true); }}
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder="TN 01 AB 1234"
            placeholderTextColor="#A9AEB8"
            returnKeyType="done"
            onSubmitEditing={() => void register()}
            style={styles.input}
            accessibilityLabel="Vehicle registration number"
          />
          {!invalid ? <Ionicons name="checkmark-circle" size={20} color={colors.success} /> : null}
        </View>
        {fieldError ? <Text style={styles.fieldError}>{fieldError}</Text> : null}

        <Feedback tone="error" message={error} />
        <Btn title={busy ? 'Creating account…' : 'Continue to application'} iconRight="arrow-forward" busy={busy} full onPress={() => void register()} style={styles.cta} />

        <Text style={styles.who}>Registering as <Text style={styles.strong}>{formatPhone(phone)}</Text></Text>

        <View style={styles.links}>
          {call}
          <Pressable onPress={onSignOut} accessibilityRole="button" hitSlop={8} style={styles.link}>
            <Ionicons name="log-out-outline" size={15} color={AUTH.muted} />
            <Text style={[styles.linkText, { color: AUTH.muted }]}>Sign out</Text>
          </Pressable>
        </View>
      </AuthCard>
    </AuthFrame>
  );
}

const styles = StyleSheet.create({
  steps: { flexDirection: 'row', marginTop: 18 },
  stepLine: { position: 'absolute', top: 13, left: '16.66%', right: '16.66%', height: 1, backgroundColor: '#E7EAF0' },
  step: { flex: 1, alignItems: 'center', gap: 6 },
  stepDot: { width: 26, height: 26, borderRadius: 13, borderWidth: 1, borderColor: '#E7EAF0', backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  stepDotOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  stepNum: { fontFamily, fontSize: 12, fontWeight: '700', color: AUTH.muted },
  stepTitle: { fontFamily, fontSize: 11.5, fontWeight: '600', color: AUTH.muted, textAlign: 'center' },
  field: { flexDirection: 'row', alignItems: 'center', minHeight: 54, marginTop: 20, borderWidth: 1, borderColor: AUTH.fieldLine, borderRadius: 12, backgroundColor: colors.white, paddingHorizontal: 14 },
  fieldFocus: { borderColor: '#C3C8D0', shadowColor: colors.primary, shadowOpacity: 0.08, shadowRadius: 8, shadowOffset: { width: 0, height: 0 } },
  rule: { width: 1, height: 24, backgroundColor: AUTH.line, marginHorizontal: 12 },
  input: { flex: 1, minWidth: 0, fontFamily, fontSize: 17, letterSpacing: 1, color: AUTH.ink, paddingVertical: 12 },
  fieldError: { fontFamily, fontSize: 12, color: colors.primaryDark, marginTop: 6, lineHeight: 18, textAlign: 'center' },
  who: { fontFamily, fontSize: 12, color: AUTH.muted, textAlign: 'center', marginTop: 12 },
  usedIcon: { alignSelf: 'center', width: 56, height: 56, borderRadius: 28, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  usedTitle: { fontFamily, fontSize: 20, fontWeight: '700', letterSpacing: -0.5, color: AUTH.ink, textAlign: 'center', marginTop: 14 },
  usedText: { fontFamily, fontSize: 13, lineHeight: 21, color: AUTH.muted, textAlign: 'center', marginTop: 6 },
  usedCta: { marginTop: 20, minHeight: 50, borderRadius: 12 },
  strong: { fontWeight: '700', color: AUTH.ink },
  cta: { marginTop: 14, minHeight: 50, borderRadius: 12 },
  links: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: AUTH.line, flexWrap: 'wrap', gap: 28 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 32 },
  linkText: { fontFamily, fontSize: 13, fontWeight: '600' },
});
