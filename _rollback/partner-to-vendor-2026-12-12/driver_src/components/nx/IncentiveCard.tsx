// Incentives on the Earnings page: what this driver can get in the running week and month, the slabs, and how far they
// are. Everything comes from the server (getMyIncentives), which uses the same rules as the payout. Until it answers, on
// an older server, or when there is nothing for this driver, the card is simply not there.
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { callFunction } from '../../services/callables';
import { formatINR } from '../../utils/format';
import { nx } from '../../theme/nx';

interface Item {
  kind: string;
  title: string;
  tiers: { at: number; bonus: number }[];
  unit: 'trips' | 'ratings' | 'score';
  done: number;
  earned: number;
  note: string;
  services: string;
}
interface Group { startMs: number; endMs: number; stopped: '' | 'penalty' | 'complaint'; onlyBiggest: boolean; items: Item[] }
export interface MyIncentives { week: Group | null; month: Group | null }

const slabLabel = (unit: Item['unit'], at: number) => (unit === 'score' ? `${at}%` : `${at} ${unit === 'ratings' ? (at === 1 ? 'rating' : 'ratings') : at === 1 ? 'trip' : 'trips'}`);

/** "6 of 10 trips · 4 more for ₹500", or what is already reached. */
export function progressLine(i: Pick<Item, 'tiers' | 'unit' | 'done'>): string {
  const next = i.tiers.find((t) => i.done < t.at);
  if (!next) return i.unit === 'score' ? `Your score ${i.done}%` : `${slabLabel(i.unit, i.done)} done`;
  if (i.unit === 'score') return `Your score ${i.done}% · reach ${next.at}% for ${formatINR(next.bonus)}`;
  return `${i.done} of ${slabLabel(i.unit, next.at)} · ${next.at - i.done} more for ${formatINR(next.bonus)}`;
}

const day = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** Asked again when a trip is completed, so the count moves without reopening the app. */
function useMyIncentives(refresh: number): MyIncentives | null {
  const [data, setData] = useState<MyIncentives | null>(null);
  useEffect(() => {
    let alive = true;
    callFunction<Record<string, never>, MyIncentives>('getMyIncentives', {})
      .then((r) => { if (alive) setData(r && (r.week || r.month) ? r : null); })
      .catch(() => { if (alive) setData(null); });
    return () => { alive = false; };
  }, [refresh]);
  return data;
}

function Incentive({ item, stopped }: { item: Item; stopped: boolean }) {
  const next = item.tiers.find((t) => item.done < t.at) ?? item.tiers[item.tiers.length - 1];
  const percent = next ? Math.min(100, Math.round((item.done / Math.max(1, next.at)) * 100)) : 0;
  const earned = stopped ? 0 : item.earned;
  return (
    <View style={styles.item}>
      <Text style={styles.name}>{item.title}</Text>
      <View style={styles.slabs}>
        {item.tiers.map((t) => {
          const reached = !stopped && item.done >= t.at && item.earned >= t.bonus;
          return (
            <View key={t.at} style={[styles.slab, reached && styles.slabOn]} accessible accessibilityLabel={`${slabLabel(item.unit, t.at)}: ${formatINR(t.bonus)}${reached ? ', reached' : ''}`}>
              <Text style={[styles.slabAt, reached && styles.slabTextOn]}>{slabLabel(item.unit, t.at)}</Text>
              <Text style={[styles.slabBonus, reached && styles.slabTextOn]}>{formatINR(t.bonus)}</Text>
            </View>
          );
        })}
      </View>
      <View style={styles.track}><View style={[styles.fill, { width: `${percent}%` }]} /></View>
      <Text style={styles.progress}>{progressLine(item)}</Text>
      <Text style={styles.note}>{item.note}{item.services === 'All trips' ? '' : ` · ${item.services} only`}</Text>
      {earned ? <Text style={styles.earned}>{formatINR(earned)} so far</Text> : null}
    </View>
  );
}

function Period({ title, group }: { title: string; group: Group }) {
  return (
    <View style={styles.group}>
      <Text style={styles.caps}>{title}</Text>
      {group.stopped ? (
        <Text style={styles.stopped}>{group.stopped === 'penalty' ? 'A penalty' : 'A complaint'} in this time stops these incentives.</Text>
      ) : null}
      {group.items.map((i) => <Incentive key={i.kind} item={i} stopped={!!group.stopped} />)}
      {group.onlyBiggest ? <Text style={styles.note}>Only the biggest weekly bonus is paid.</Text> : null}
    </View>
  );
}

/** A section of the statement sheet, under the credited figures and chart. */
export function IncentiveCard({ refresh }: { refresh: number }) {
  const data = useMyIncentives(refresh);
  if (!data) return null;
  return (
    <View style={styles.card}>
      <Text style={styles.title} accessibilityRole="header">Incentives</Text>
      {data.week ? <Period title={`THIS WEEK · ${day(data.week.startMs)} – ${day(data.week.endMs - 1)}`} group={data.week} /> : null}
      {data.month ? <Period title={`THIS MONTH · ${new Date(data.month.startMs).toLocaleDateString('en-IN', { month: 'long' }).toUpperCase()}`} group={data.month} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderTopWidth: 1, borderTopColor: '#E8EBF0', minWidth: 0 },
  title: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: nx.ink, textAlign: 'center', paddingTop: 11, paddingBottom: 9 },
  group: { borderTopWidth: 1, borderTopColor: '#E8EBF0', paddingHorizontal: 14, paddingTop: 9, paddingBottom: 10, gap: 8 },
  caps: { fontSize: 10, lineHeight: 14, fontWeight: '700', letterSpacing: 0.9, color: nx.muted, textAlign: 'center' },
  stopped: { fontSize: 11.5, lineHeight: 16, fontWeight: '600', color: nx.amber, backgroundColor: nx.amberSoft, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, textAlign: 'center' },
  item: { gap: 6, paddingTop: 4 },
  name: { fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  slabs: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  slab: { minWidth: 74, alignItems: 'center', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, borderWidth: 1, borderColor: '#E4E7EC' },
  slabOn: { borderColor: nx.red, backgroundColor: nx.red },
  slabAt: { fontSize: 10, lineHeight: 13, color: nx.muted },
  slabBonus: { fontSize: 13.5, lineHeight: 18, fontWeight: '700', color: nx.ink },
  slabTextOn: { color: nx.white },
  track: { height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: nx.lineSoft },
  fill: { height: 6, borderRadius: 3, backgroundColor: nx.red },
  progress: { fontSize: 11.5, lineHeight: 16, fontWeight: '600', color: nx.ink, textAlign: 'center' },
  note: { fontSize: 10.5, lineHeight: 15, color: nx.muted, textAlign: 'center' },
  earned: { fontSize: 11.5, lineHeight: 16, fontWeight: '700', color: nx.green, textAlign: 'center' },
});
