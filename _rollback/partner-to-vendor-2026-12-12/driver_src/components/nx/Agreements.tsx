// Profile → Agreements: the terms this driver accepted, with the version and time, and the accepted copy.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxDialog } from './Dialog';
import { NxIcon } from './Icon';
import { isHovered, NxEmpty, NxInfo, NxSheet } from './primitives';
import { currentTextOf, subscribeToMyAcceptances, type Acceptance } from '../../services/agreements';
import { auth } from '../../config/firebase';
import { formatDate, formatTime12 } from '../../utils/time';
import { nx } from '../../theme/nx';

const when = (d: Date | null) => (d ? `${formatDate(d.getTime())}, ${formatTime12(d)}` : '—');

export function AgreementsPanel({ driverId }: { driverId: string }) {
  const uid = auth.currentUser?.uid ?? driverId;
  const [list, setList] = useState<Acceptance[] | null>(null);
  const [view, setView] = useState<{ a: Acceptance; body: string; current: boolean } | null>(null);
  const [loading, setLoading] = useState('');
  useEffect(() => subscribeToMyAcceptances(uid, setList, () => setList([])), [uid]);

  const open = async (a: Acceptance) => {
    setLoading(a.id);
    try {
      setView({ a, ...(await currentTextOf(a)) });
    } catch {
      setView({ a, body: '', current: false });
    } finally {
      setLoading('');
    }
  };

  if (list === null) return <ActivityIndicator color={nx.red} style={{ marginTop: 24 }} />;
  if (!list.length) return <NxEmpty icon="document" title="No agreements recorded yet" message="The terms you accept are listed here with the version and time." />;

  return (
    <>
      <NxSheet>
        {list.map((a, i) => (
          <Pressable
            key={a.id}
            onPress={() => void open(a)}
            accessibilityRole="button"
            accessibilityLabel={`Read ${a.title}, version ${a.version}`}
            style={(s) => [styles.row, i > 0 && styles.line, (s.pressed || isHovered(s)) && styles.rowOn]}
          >
            <View style={styles.words}>
              <Text style={styles.title}>{a.title}</Text>
              <Text style={styles.sub}>Version {a.version} · Accepted {when(a.acceptedAt)}</Text>
            </View>
            {loading === a.id ? <ActivityIndicator size="small" color={nx.red} /> : <NxIcon name="chevron" size={13} color={nx.muted} />}
          </Pressable>
        ))}
      </NxSheet>
      <NxDialog visible={!!view} onClose={() => setView(null)} title={view?.a.title ?? 'Agreement'} compact>
        {view ? (
          <>
            <Text style={styles.accepted}>Accepted copy · v{view.a.version} · {when(view.a.acceptedAt)}</Text>
            {view.current && view.body ? <Text style={styles.body}>{view.body}</Text>
              : <NxInfo tone="amber">This version’s text is not shown here. The NESAM office can send you the exact copy you accepted.</NxInfo>}
          </>
        ) : null}
      </NxDialog>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 14 },
  line: { borderTopWidth: 1, borderTopColor: nx.lineSoft },
  rowOn: { backgroundColor: '#FFF9FA' },
  words: { flex: 1, minWidth: 0 },
  title: { fontSize: 13.5, lineHeight: 18, fontWeight: '600', color: nx.ink },
  sub: { fontSize: 11.5, lineHeight: 16, color: nx.muted, marginTop: 2 },
  accepted: { fontSize: 11.5, lineHeight: 17, fontWeight: '700', color: nx.green, marginBottom: 10 },
  body: { fontSize: 13, lineHeight: 21, color: nx.text },
});
