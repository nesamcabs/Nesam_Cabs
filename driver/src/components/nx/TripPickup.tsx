// The pickup stage of the trip page: "I have arrived", the customer's 4-digit boarding OTP and the
// button that starts the journey. It only presents the steps; TripFlowScreen makes the server calls.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput } from './Text';
import { NxIcon } from './Icon';
import { NxButton, NxFormError, NxSheet } from './primitives';
import { NxSwipe } from './Swipe';
import { nx } from '../../theme/nx';

export function TripPickup({
  customerName,
  arrived,
  verified,
  otp,
  onOtp,
  busy,
  error,
  canArrive,
  arrivalNote,
  canStart,
  stillNeeded,
  verifyLabel,
  onArrive,
  onVerify,
  onStart,
}: {
  customerName: string;
  arrived: boolean;
  verified: boolean;
  otp: string;
  onOtp: (value: string) => void;
  busy: boolean;
  error: string;
  canArrive: boolean;
  arrivalNote: string;
  canStart: boolean;
  stillNeeded: string;
  verifyLabel: string;
  onArrive: () => Promise<boolean | void>;
  onVerify: () => void;
  onStart: () => void;
}) {
  const [focused, setFocused] = useState(false);
  // One thing at a time: first "I have arrived", then the OTP, then (if anything is still needed) the start button.
  const open = arrived && !verified;
  return (
    <NxSheet>
      {/* The pickup place and its map are on the customer card above. */}
      {arrived ? (
        <View style={styles.arrived}>
          <NxIcon name="check" size={15} color={nx.green} strokeWidth={2.4} />
          <Text style={styles.arrivedText}>{verified ? 'Customer on board · OTP verified' : 'Arrived at pickup point'}</Text>
        </View>
      ) : (
        <>
          <NxSwipe label="I Have Arrived at Pickup" tone="green" pill flush hint disabled={!canArrive} busy={busy} onCommit={onArrive} />
          {arrivalNote ? <Text style={styles.note}>{arrivalNote}</Text> : null}
          <View style={styles.locked}>
            <Ionicons name="lock-closed-outline" size={13} color={nx.tripMuted} />
            <Text style={styles.lockedText}>OTP opens after you arrive</Text>
          </View>
          <NxFormError message={error} />
        </>
      )}

      {open ? (
        <>
          <Text style={styles.otpTitle}>{`Enter ${customerName || 'the customer'}’s OTP`}</Text>
          <View style={styles.boxes}>
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={[styles.box, focused && i === Math.min(otp.length, 3) && styles.boxOn]}>
                <Text style={styles.digit}>{otp[i] ?? ''}</Text>
              </View>
            ))}
            {/* One real field over the four boxes, so SMS autofill, paste and backspace work as usual. */}
            <TextInput
              value={otp}
              onChangeText={(t) => onOtp(t.replace(/D/g, '').slice(0, 4))}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              keyboardType="number-pad"
              maxLength={4}
              caretHidden
              style={styles.hidden}
              accessibilityLabel="Boarding OTP"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
            />
          </View>
          <NxFormError message={error} />
          <NxButton title={busy ? 'Verifying…' : verifyLabel} trailingIcon="chevron" loading={busy} disabled={otp.length !== 4} onPress={onVerify} style={styles.action} />
        </>
      ) : null}

      {verified ? (
        <>
          {stillNeeded ? <Text style={styles.note}>{`Still needed: ${stillNeeded}.`}</Text> : null}
          <NxFormError message={error} />
          <NxButton title={busy ? 'Starting…' : 'Start Journey'} trailingIcon="arrow" loading={busy} disabled={!canStart} onPress={onStart} style={styles.action} />
        </>
      ) : null}
    </NxSheet>
  );
}

const styles = StyleSheet.create({
  arrived: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: nx.greenLine, backgroundColor: nx.greenSoft },
  arrivedText: { flexShrink: 1, fontSize: 12, fontWeight: '700', color: nx.green, textAlign: 'center' },
  note: { marginTop: 8, fontSize: 10.5, lineHeight: 15, color: nx.tripMuted, textAlign: 'center' },
  locked: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 9, paddingVertical: 9, borderRadius: 10, borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#D9DDE4' },
  lockedText: { fontSize: 11.5, fontWeight: '700', color: nx.tripMuted },
  otpTitle: { marginTop: 11, fontSize: 13, fontWeight: '700', color: nx.tripInk, textAlign: 'center' },
  boxes: { flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 9 },
  box: { width: 48, height: 44, borderRadius: 10, borderWidth: 2, borderColor: nx.line, backgroundColor: nx.page, alignItems: 'center', justifyContent: 'center' },
  boxOn: { borderColor: nx.red, backgroundColor: nx.white },
  digit: { fontSize: 20, fontWeight: '700', color: nx.tripInk },
  hidden: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, opacity: 0.02, color: 'transparent', textAlign: 'center' },
  action: { marginTop: 11 },
});
