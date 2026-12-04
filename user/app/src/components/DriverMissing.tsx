// "Driver is not here", from the pickup time until the trip starts (every service except Local and Rental). It tells the
// office and the driver; the trip is then not closed against the customer until NESAM has called. Same as the website.
import React, { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import type { TripRecord } from '../types';
import { canReportDriverMissing, reportDriverMissing } from '../services/rideService';
import { SUPPORT_PHONE } from '../config/constants';
import { describeError } from '../utils/retry';
import { Button, Notice, Sheet } from './ui';
import { space, type } from '../theme';

export function DriverMissing({ trip }: { trip: TripRecord }) {
  const [now, setNow] = useState(() => Date.now());
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  // The button appears at the pickup time while the screen is open.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);

  const reported = sent || !!trip.driverMissingReported;
  const open = trip.status === 'Assigned' || trip.status === 'Confirmed';
  if (reported ? !open : !canReportDriverMissing(trip, now)) return null;

  const report = async () => {
    setBusy(true);
    setError('');
    try {
      await reportDriverMissing(trip.id);
      setSent(true);
      setAsking(false);
    } catch (e) {
      setError(describeError(e, 'We couldn’t send this. Please call support.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.wrap}>
      {reported ? (
        <>
          <Notice tone="info" message="Reported. We’ll call you now." />
          <Button title="Call support" icon="phone" variant="secondary" onPress={() => void Linking.openURL(`tel:${SUPPORT_PHONE}`)} style={{ marginTop: space.sm }} />
        </>
      ) : (
        <Button title="Driver is not here" variant="secondary" onPress={() => setAsking(true)} />
      )}
      {asking ? (
        <Sheet visible onClose={() => setAsking(false)} title="Is the driver not at your pickup?" dismissible={!busy}>
          <Text style={[type.body, { marginBottom: space.md }]}>We’ll alert the driver and call you. Your trip will not be closed as a no-show until we check.</Text>
          {error ? <Notice message={error} /> : null}
          <Button title={busy ? 'Sending…' : 'Yes, report'} disabled={busy} onPress={() => void report()} />
          <Button title="Close" variant="secondary" disabled={busy} onPress={() => setAsking(false)} style={{ marginTop: space.sm }} />
        </Sheet>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 14 },
});
