// "Customer not here", on the trip page after "Reached pickup": the wait runs down, the driver calls the customer once, then
// confirms. The server checks the time again and closes the trip.
import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNow } from '../../hooks/useNow';
import { noShowOpensAt, waitText } from '../../utils/noShow';
import { nx } from '../../theme/nx';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { NxDialog } from './Dialog';
import { NxButton, NxSheet } from './primitives';

interface Props {
  reachedAt: Date | null | undefined;
  pickupAt: Date | null | undefined;
  waitMinutes: number | null;
  called: boolean;
  canCall: boolean;
  calling: boolean;
  onCall: () => void;
  busy: boolean;
  onConfirm: () => Promise<boolean>;
}

export function CustomerNotHere({ reachedAt, pickupAt, waitMinutes, called, canCall, calling, onCall, busy, onConfirm }: Props) {
  const [asking, setAsking] = useState(false);
  const now = useNow(1000);
  const opensAt = noShowOpensAt(reachedAt, pickupAt, waitMinutes);
  // Switched off by the office, or the arrival is not on the trip yet: no button.
  if (opensAt === null) return null;
  const left = opensAt - now;
  const open = left <= 0;
  return (
    <NxSheet style={styles.card}>
      <Text style={styles.title}>Customer not here?</Text>
      {open ? (
        <>
          {!called && canCall ? (
            <>
              <Text style={styles.note}>Call the customer once first.</Text>
              <NxButton compact variant="secondary" icon="phone" title={calling ? 'Opening…' : 'Call customer'} disabled={calling} onPress={onCall} style={styles.button} />
            </>
          ) : null}
          <NxButton compact variant="soft" title="Customer not here" disabled={busy || (!called && canCall)} onPress={() => setAsking(true)} style={styles.button} />
        </>
      ) : (
        <View style={styles.wait} accessibilityRole="text">
          <NxIcon name="clock" size={14} color={GREEN} />
          <Text style={styles.waitText}>{`Wait ${waitText(left)}`}</Text>
        </View>
      )}
      <NxDialog
        visible={asking}
        onClose={() => setAsking(false)}
        title="Close this trip?"
        centred
        compact
        locked={busy}
        footer={
          <>
            <NxButton compact title={busy ? 'Closing…' : 'Yes, customer did not come'} loading={busy} onPress={() => void onConfirm().then(() => setAsking(false))} />
            <NxButton compact variant="ghost" title="No, keep waiting" disabled={busy} onPress={() => setAsking(false)} style={styles.button} />
          </>
        }
      >
        <Text style={styles.note}>The trip is cancelled as customer no-show. NESAM checks your location and call.</Text>
      </NxDialog>
    </NxSheet>
  );
}

const GREEN = '#0E8540';

const styles = StyleSheet.create({
  card: { paddingVertical: 11 },
  title: { fontSize: 12, lineHeight: 17, fontWeight: '700', color: nx.tripInk, textAlign: 'center' },
  note: { fontSize: 11.5, lineHeight: 16, color: nx.tripMuted, textAlign: 'center', marginTop: 4 },
  button: { marginTop: 8 },
  wait: { marginTop: 8, minHeight: 40, borderRadius: 12, backgroundColor: '#EAF6EF', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  waitText: { fontSize: 13, lineHeight: 18, fontWeight: '800', color: GREEN },
});
