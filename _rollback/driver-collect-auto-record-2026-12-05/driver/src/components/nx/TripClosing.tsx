// The closing steps of a One Way, Round Trip, Multicity or Airport trip: the ending odometer photo, and the bill the driver
// confirms. A Local or Rental ride closes on its own screen (LocalRideView). The driver sees totals only: how the fare is
// built up is for the customer.
import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { NxButton, NxFormError } from './primitives';
import { CaptureModal } from '../../screens/PreTripScreen';
import { ActionError } from '../../services/callables';
import { createEndOdometerSession, type CaptureSession } from '../../services/verificationService';
import { describeError } from '../../utils/retry';
import { formatINR } from '../../utils/format';
import { nx } from '../../theme/nx';

/** The row that takes the ending odometer photo. `taken` is the photo just taken, or true when the trip already holds one. */
export function EndOdometerPhoto({ tripId, taken, onTaken }: { tripId: string; taken: string | boolean; onTaken: (uri: string) => void }) {
  const [session, setSession] = useState<CaptureSession | null>(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');

  const open = async () => {
    if (opening) return;
    setError('');
    setOpening(true);
    try {
      setSession(await createEndOdometerSession(tripId));
    } catch (e) {
      setError(e instanceof ActionError ? e.message : describeError(e, 'Could not open the camera check.'));
    } finally {
      setOpening(false);
    }
  };

  return (
    <>
      <View style={styles.row}>
        {/* Shown once the photo is taken: its thumbnail, or a tick. */}
        {taken ? (
          <View style={styles.mark}>
            {typeof taken === 'string' && taken ? <Image source={{ uri: taken }} style={styles.thumb} accessibilityLabel="Ending odometer photo" /> : <NxIcon name="check" size={14} color={nx.green} />}
          </View>
        ) : null}
        <View style={{ alignItems: 'center' }}>
          <Text style={styles.title}>Ending odometer</Text>
          {taken ? <Text style={[styles.hint, { color: nx.green }]}>Captured live</Text> : null}
        </View>
        <Pressable style={styles.take} onPress={() => void open()} disabled={opening} accessibilityRole="button" accessibilityLabel={`${taken ? 'Retake' : 'Take'} ending odometer photo`} hitSlop={7}>
          <NxIcon name={taken ? 'refresh' : 'camera'} size={12} color={nx.tripRed} />
          <Text style={styles.takeText}>{opening ? 'Opening…' : taken ? 'Retake' : 'Take photo'}</Text>
        </Pressable>
      </View>
      <NxFormError message={error} />
      {session ? (
        <CaptureModal
          session={session}
          slot="odometer"
          simple={false}
          onClose={() => setSession(null)}
          onDone={(_slot, uri) => {
            setSession(null);
            onTaken(uri);
          }}
        />
      ) : null}
    </>
  );
}

/** The amount to take from the customer, and how it was received. Nothing to choose when there is nothing to collect. */
export function CollectBox({ amount, companyPays, method, onMethod }: { amount: number; companyPays: boolean; method: 'Cash' | 'UPI'; onMethod: (m: 'Cash' | 'UPI') => void }) {
  const collect = !companyPays && amount > 0;
  return (
    <View style={[styles.collect, !collect && { backgroundColor: nx.greenSoft }]}>
      <Text style={[styles.collectLabel, !collect && { color: nx.green }]}>{companyPays ? 'Company pays this trip' : collect ? `Collect from customer (${method})` : 'Already paid'}</Text>
      <Text style={[styles.collectValue, !collect && { color: nx.green }]} numberOfLines={1} adjustsFontSizeToFit>{formatINR(collect ? amount : 0)}</Text>
      {collect ? (
        <View style={styles.methods}>
          {(['Cash', 'UPI'] as const).map((m) => (
            <Pressable key={m} style={[styles.method, method === m && styles.methodOn]} onPress={() => onMethod(m)} accessibilityRole="radio" accessibilityState={{ selected: method === m }} accessibilityLabel={`Received by ${m}`}>
              <Text style={[styles.methodText, method === m && { color: nx.white }]}>{m}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** The two-button question of a popup: go back, or go on. */
export function AskButtons({ back, go, onBack, onGo }: { back: string; go: string; onBack: () => void; onGo: () => void }) {
  return (
    <View style={styles.ask}>
      <NxButton compact title={back} variant="secondary" onPress={onBack} style={{ flex: 1 }} />
      <NxButton compact title={go} onPress={onGo} style={{ flex: 1 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', gap: 7, paddingVertical: 8 },
  mark: { width: 32, height: 32, borderRadius: 16, backgroundColor: nx.redSoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  thumb: { width: '100%', height: '100%' },
  title: { fontSize: 12.5, fontWeight: '600', color: nx.tripInk, textAlign: 'center' },
  hint: { fontSize: 10.5, lineHeight: 15, color: nx.muted },
  take: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30, paddingHorizontal: 10, borderRadius: 8, backgroundColor: nx.redSoft },
  takeText: { fontSize: 11, fontWeight: '700', color: nx.tripRed },
  collect: { alignItems: 'center', gap: 4, marginTop: 12, paddingVertical: 12, paddingHorizontal: 12, borderRadius: 12, backgroundColor: nx.redSoft },
  collectLabel: { fontSize: 11.5, fontWeight: '700', color: nx.redDark },
  collectValue: { fontSize: 28, lineHeight: 34, fontWeight: '700', color: nx.redDark },
  methods: { flexDirection: 'row', gap: 8, marginTop: 4 },
  method: { minWidth: 84, alignItems: 'center', paddingVertical: 7, borderRadius: 8, borderWidth: 1, borderColor: '#F7CDD3', backgroundColor: nx.white },
  methodOn: { backgroundColor: nx.red, borderColor: nx.red },
  methodText: { fontSize: 12, fontWeight: '700', color: nx.redDark },
  ask: { flexDirection: 'row', gap: 10 },
});
