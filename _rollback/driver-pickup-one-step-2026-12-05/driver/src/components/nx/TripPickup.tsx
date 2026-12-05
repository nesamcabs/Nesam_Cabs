// The pickup stage of the trip page: "I have arrived", the customer's 4-digit boarding OTP and the
// button that starts the journey. It only presents the steps; TripFlowScreen makes the server calls.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './Text';
import { NxIcon } from './Icon';
import { NxButton, NxFormError, NxSheet } from './primitives';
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
  onArrive: () => void;
  onVerify: () => void;
  onStart: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const open = arrived && !verified;
  return (
    <NxSheet>
      {/* The pickup place and its map are on the customer card above. */}
      <View>
        {arrived ? (
          <View style={styles.arrived}>
            <NxIcon name="check" size={14} color={nx.green} strokeWidth={2.4} />
            <Text style={styles.arrivedText}>{verified ? 'Customer on board · OTP verified' : 'Arrived at pickup point'}</Text>
            {verified ? null : <Text style={styles.waiting} numberOfLines={1}>{`Waiting for ${customerName || 'the customer'}`}</Text>}
          </View>
        ) : (
          <NxButton title="I Have Arrived at Pickup" icon="pin" loading={busy} disabled={!canArrive} onPress={onArrive} />
        )}
        {!arrived && arrivalNote ? <Text style={styles.note}>{arrivalNote}</Text> : null}
      </View>

      {verified ? null : (
        <View style={[styles.otpCard, !open && { opacity: 0.55 }]}>
          <Text style={styles.otpTitle}>Enter Customer Boarding OTP</Text>
          <Text style={styles.otpText}>{`Ask ${customerName || 'the customer'} for the 4-digit OTP after they board`}</Text>
          <View style={styles.boxes}>
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={[styles.box, open && focused && i === Math.min(otp.length, 3) && styles.boxOn]}>
                <Text style={[styles.digit, !otp[i] && { color: '#B4BAC4' }]}>{otp[i] ?? '•'}</Text>
              </View>
            ))}
            {/* One real field over the four boxes, so SMS autofill, paste and backspace work as usual. */}
            <TextInput
              value={otp}
              onChangeText={(t) => onOtp(t.replace(/\D/g, '').slice(0, 4))}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              editable={open}
              keyboardType="number-pad"
              maxLength={4}
              caretHidden
              style={styles.hidden}
              accessibilityLabel="Boarding OTP"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
            />
          </View>
          {open ? <Text style={styles.otpHint}>5 wrong tries lock the check for 10 minutes.</Text> : null}
        </View>
      )}

      <View style={styles.foot}>
        {verified && stillNeeded ? <Text style={[styles.note, { marginTop: 0, marginBottom: 8 }]}>{`Still needed: ${stillNeeded}.`}</Text> : null}
        <NxFormError message={error} />
        {verified ? (
          <NxButton title={busy ? 'Starting…' : 'Start Journey'} trailingIcon="arrow" loading={busy} disabled={!canStart} onPress={onStart} />
        ) : (
          <NxButton title={busy && open ? 'Verifying…' : verifyLabel} trailingIcon="chevron" loading={busy && open} disabled={!open || otp.length !== 4} onPress={onVerify} />
        )}
      </View>
    </NxSheet>
  );
}

const styles = StyleSheet.create({
  arrived: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 9, paddingHorizontal: 11, borderRadius: 10, borderWidth: 1, borderColor: nx.greenLine, backgroundColor: nx.greenSoft },
  arrivedText: { flex: 1, minWidth: 0, fontSize: 11.5, fontWeight: '700', color: nx.green },
  waiting: { flexShrink: 1, fontSize: 10, color: nx.green },
  note: { marginTop: 8, fontSize: 10.5, lineHeight: 15, color: nx.tripMuted, textAlign: 'center' },
  otpCard: { marginTop: 12, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: '#F7CDD3', backgroundColor: nx.white },
  otpTitle: { fontSize: 12.5, fontWeight: '700', color: nx.tripInk, textAlign: 'center' },
  otpText: { marginTop: 2, fontSize: 11, lineHeight: 15, color: nx.tripMuted, textAlign: 'center' },
  boxes: { flexDirection: 'row', gap: 10, marginTop: 10, paddingHorizontal: 6 },
  box: { flex: 1, height: 48, borderRadius: 11, borderWidth: 2, borderColor: nx.line, backgroundColor: nx.page, alignItems: 'center', justifyContent: 'center' },
  boxOn: { borderColor: nx.red, backgroundColor: nx.white },
  digit: { fontSize: 20, fontWeight: '700', color: nx.tripInk },
  hidden: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, opacity: 0.02, color: 'transparent', textAlign: 'center' },
  otpHint: { marginTop: 8, fontSize: 10.5, lineHeight: 15, color: nx.tripMuted, textAlign: 'center' },
  foot: { marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: nx.line },
});
