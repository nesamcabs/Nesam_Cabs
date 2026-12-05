// The full ledger statement as a file (functions/src/ledgerReport.ts). Shown only while the office has switched it on
// (admin Updates → Ledger in Apps); the server checks the same switch. The file opens in the phone's browser to save.
import React, { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxButton, NxInfo } from './primitives';
import { ledgerFile, partnerPaymentError, watchLedgerAccess } from '../../services/partnerPayments';
import { nx } from '../../theme/nx';

type Period = 'month' | 'last' | 'quarter' | 'all';
const PERIODS: [Period, string][] = [['month', 'This month'], ['last', 'Last month'], ['quarter', '3 months'], ['all', 'All']];

/** The India-calendar days of a period; empty means open-ended. */
function daysOf(period: Period, now = new Date()): { from: string; to: string } {
  if (period === 'all') return { from: '', to: '' };
  const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit' }).format(now).split('-').map(Number) as [number, number];
  const day = (year: number, month: number, date: number) => new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10);
  if (period === 'month') return { from: day(y, m, 1), to: '' };
  if (period === 'last') return { from: day(y, m - 1, 1), to: day(y, m, 0) };
  return { from: day(y, m - 2, 1), to: '' };
}

export function LedgerDownload() {
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<Period>('month');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  useEffect(() => watchLedgerAccess(setOpen), []);
  if (!open) return null;

  const download = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const { from, to } = daysOf(period);
      const url = await ledgerFile(from, to);
      // The file is sent as a download, so in a browser the page stays where it is.
      if (Platform.OS === 'web') window.location.assign(url);
      else await Linking.openURL(url);
      setMsg({ tone: 'green', text: 'Your statement is downloading. Open it with Excel or Sheets.' });
    } catch (e) {
      setMsg({ tone: 'red', text: partnerPaymentError(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title} accessibilityRole="header">Ledger statement</Text>
      <View style={styles.pills} accessibilityRole="tablist" accessibilityLabel="Statement period">
        {PERIODS.map(([key, label]) => {
          const on = key === period;
          return (
            <Pressable key={key} onPress={() => { setPeriod(key); setMsg(null); }} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[styles.pill, on && styles.pillOn]}>
              <Text style={[styles.pillText, on && { color: nx.red }]} numberOfLines={1}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {msg ? <NxInfo tone={msg.tone} style={{ marginTop: 10 }}>{msg.text}</NxInfo> : null}
      <NxButton title="Download" icon="document" variant="secondary" compact loading={busy} onPress={() => void download()} style={{ marginTop: 10 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: nx.white, borderWidth: 1, borderColor: '#E4E7EC', borderRadius: 16, padding: 12, marginBottom: 12 },
  title: { fontSize: 13.5, lineHeight: 19, fontWeight: '700', color: nx.ink, textAlign: 'center', marginBottom: 9 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  pill: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: '#E4E7EC' },
  pillOn: { borderColor: nx.red, backgroundColor: nx.redSoft },
  pillText: { fontSize: 11, lineHeight: 15, fontWeight: '700', color: nx.muted },
});
