// The full ledger statement as a file (functions/src/ledgerReport.ts). Shown only while the office has switched it on
// (admin Updates → Ledger in Apps); the server checks the same switch. The file opens in the phone's browser to save.
import React, { useEffect, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';
import { Text } from './kit/Text';
import { Btn, Feedback, Panel, Tabs } from './kit/core';
import { ledgerFile, watchLedgerAccess } from '../services/partnerOps';
import { colors } from '../theme';

type Period = 'month' | 'last' | 'quarter' | 'all';
const PERIODS: { id: Period; label: string }[] = [{ id: 'month', label: 'This month' }, { id: 'last', label: 'Last month' }, { id: 'quarter', label: '3 months' }, { id: 'all', label: 'All' }];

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
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>({ ok: true, text: '' });
  useEffect(() => watchLedgerAccess(setOpen), []);
  if (!open) return null;

  const download = async () => {
    setBusy(true);
    setMsg({ ok: true, text: '' });
    try {
      const { from, to } = daysOf(period);
      const url = await ledgerFile(from, to);
      // The file is sent as a download, so in a browser the page stays where it is.
      if (Platform.OS === 'web') window.location.assign(url);
      else await Linking.openURL(url);
      setMsg({ ok: true, text: 'Your statement is downloading. Open it with Excel or Sheets.' });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel style={styles.card}>
      <Text style={styles.title} accessibilityRole="header">Ledger statement</Text>
      <View style={{ alignSelf: 'stretch' }}>
        <Tabs value={period} onChange={(p: Period) => { setPeriod(p); setMsg({ ok: true, text: '' }); }} items={PERIODS} />
      </View>
      <Feedback tone={msg.ok ? 'ok' : 'error'} message={msg.text} />
      <Btn title="Download" icon="download-outline" kind="secondary" busy={busy} full onPress={() => void download()} />
    </Panel>
  );
}

const styles = StyleSheet.create({
  card: { padding: 14, gap: 10, marginBottom: 14, alignItems: 'stretch' },
  title: { fontSize: 14, lineHeight: 19, fontWeight: '700', color: colors.ink, textAlign: 'center' },
});
