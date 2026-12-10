// "Alert NESAM office" in Help & support: sends the driver's trip and location to the office. Shown only while the office
// has the Driver SOS switched on (admin sidebar Updates → SOS). Two presses, so it is not sent by accident.
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../../config/firebase';
import { EMERGENCY_NUMBER } from '../../config/constants';
import { callFunction } from '../../services/callables';
import { getCurrentPosition } from '../../services/locationService';
import { Text } from './Text';
import { NxButton } from './primitives';
import { nx } from '../../theme/nx';

type Step = 'ready' | 'confirm' | 'sending' | 'sent' | 'failed';
type Reach = { officeInbox: boolean; officeContacts: number; vendor: boolean };

/** An older server answers without 'reached': it is read as before. */
const reachedSomeone = (r: Reach | null) => !r || r.officeContacts > 0 || r.vendor;
const sentText = (r: Reach | null) => {
  if (!r) return 'Alert sent to the NESAM office.';
  if (!reachedSomeone(r)) return `Alert saved for the NESAM office, but no phone or e-mail contact was reached. Call ${EMERGENCY_NUMBER} or the office now.`;
  return r.vendor ? 'Alert sent to the NESAM office and your Nesam partner.' : 'Alert sent to the NESAM office.';
};

export function SosChoice({ tripCode }: { tripCode?: string }) {
  const [on, setOn] = useState(true);
  // DVF-14: what the server says it reached, so the message never claims more than happened.
  const [reach, setReach] = useState<Reach | null>(null);
  const [step, setStep] = useState<Step>('ready');
  const [error, setError] = useState('');
  useEffect(
    () => onSnapshot(
      doc(db, 'settings', 'updates'),
      (snap) => setOn((snap.data() as { sos?: { driverSos?: boolean } } | undefined)?.sos?.driverSos !== false),
      // DVF-14: when the settings cannot be read the button still shows; the server decides.
      () => setOn(true),
    ),
    [],
  );
  if (!on) return null;

  const press = async () => {
    if (step === 'ready' || step === 'sent') return setStep('confirm');
    setStep('sending');
    try {
      const here = await getCurrentPosition(6000).catch(() => null);
      const res = await callFunction<{ tripCode: string; lat: number | null; lng: number | null }, { sent: boolean; reached?: Reach }>('raiseDriverSos', {
        tripCode: tripCode ?? '', lat: here?.lat ?? null, lng: here?.lng ?? null,
      });
      setReach(res.reached ?? null);
      setStep('sent');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The alert could not be sent.');
      setStep('failed');
    }
  };

  const title = step === 'confirm' ? 'Press again to send SOS' : step === 'sending' ? 'Sending…' : step === 'failed' ? 'Try again' : step === 'sent' ? 'Send again' : 'SOS · Alert NESAM office';
  return (
    <View style={styles.box}>
      <NxButton title={title} icon="alert" loading={step === 'sending'} onPress={() => void press()} />
      {step === 'sent' ? <Text style={reachedSomeone(reach) ? styles.ok : styles.bad} accessibilityRole="alert">{sentText(reach)}</Text> : null}
      {step === 'failed' ? <Text style={styles.bad} accessibilityRole="alert">{`${error} Call ${EMERGENCY_NUMBER} now.`}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 6, paddingBottom: 10 },
  ok: { fontSize: 11.5, fontWeight: '600', color: nx.green, textAlign: 'center' },
  bad: { fontSize: 11.5, fontWeight: '600', color: nx.red, textAlign: 'center' },
});
