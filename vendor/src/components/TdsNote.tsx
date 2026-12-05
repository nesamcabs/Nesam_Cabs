// What the office takes as TDS from this payout (admin Updates → TDS), told before the request is sent. The server
// decides the amount; this only mirrors it (functions/src/domain/updates.ts tdsFields). Nothing while it is off.
import React, { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';
import { Text } from 'react-native';

export function TdsNote({ amount }: { amount: number }) {
  const [rule, setRule] = useState<{ on?: unknown; percent?: unknown } | null>(null);
  useEffect(
    () => onSnapshot(
      doc(db, 'settings', 'updates'),
      (snap) => setRule((snap.data() as { tds?: { vendor?: { on?: unknown; percent?: unknown } } } | undefined)?.tds?.vendor ?? null),
      () => setRule(null),
    ),
    [],
  );
  const percent = typeof rule?.percent === 'number' && rule.percent > 0 && rule.percent <= 30 ? Math.round(rule.percent * 100) / 100 : 0;
  if (rule?.on !== true || !percent || !(amount > 0)) return null;
  const tds = Math.round((amount * percent) / 100);
  return <Text style={styles.note}>{`TDS ${percent}% (₹${tds.toLocaleString('en-IN')}) is deducted. You receive ₹${(amount - tds).toLocaleString('en-IN')}.`}</Text>;
}

const styles = StyleSheet.create({
  note: { fontSize: 12, lineHeight: 18, fontWeight: '600', textAlign: 'center', marginVertical: 8 },
});
