// NESAM Star on My Profile: the driver's one rating out of 5, its four parts and the shortest way up. The server works it
// out (functions/src/domain/nesamStar.ts). Until it answers, and on an older server, the card is simply not there.
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { callFunction } from '../../services/callables';
import { nx } from '../../theme/nx';

interface Measure { key: 'customer' | 'onTime' | 'completion' | 'activity'; percent: number | null; good: number; total: number; average?: number | null }
interface Star {
  isNew: boolean;
  outcomes: number;
  needed: number;
  stars: number | null;
  level: 'diamond' | 'gold' | 'silver' | 'watch' | null;
  measures: Measure[];
  next: { duties: number; stars: number } | null;
  /** Customers' "asked for extra money" complaints in 90 days that the office has not dismissed. */
  extraMoney?: number;
}

const LABEL: Record<Measure['key'], string> = { customer: 'Customers', onTime: 'On time', completion: 'Completed', activity: 'Duties' };
const LEVEL = { diamond: 'Diamond', gold: 'Gold', silver: 'Silver', watch: 'Watch' } as const;

const valueOf = (m: Measure) =>
  m.percent === null ? '—' : m.key === 'customer' ? `${(m.average ?? 0).toFixed(1)} ★` : m.key === 'activity' ? `${m.good}/${m.total}` : `${m.percent}%`;

export function NesamStarCard() {
  const [star, setStar] = useState<Star | null>(null);
  useEffect(() => {
    let alive = true;
    callFunction<Record<string, never>, Star>('getNesamStar', {})
      .then((r) => { if (alive && Array.isArray(r?.measures)) setStar(r); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  if (!star) return null;
  const left = Math.max(0, star.needed - star.outcomes);

  return (
    <View style={styles.card} accessible accessibilityLabel={star.stars === null ? 'NESAM Star: new' : `NESAM Star ${star.stars.toFixed(1)} out of 5`}>
      <View style={styles.head}>
        <View style={styles.score}>
          <Text style={styles.scoreStar} maxFontSizeMultiplier={1}>★</Text>
          <Text style={styles.scoreValue} maxFontSizeMultiplier={1.15}>{star.stars === null ? 'New' : star.stars.toFixed(1)}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.title}>NESAM Star</Text>
          <Text style={styles.sub}>Last 30 days</Text>
        </View>
        {star.level ? <View style={styles.level}><Text style={styles.levelText} maxFontSizeMultiplier={1.15}>{LEVEL[star.level]}</Text></View> : null}
      </View>

      {star.measures.map((m) => {
        const filled = m.percent === null ? 0 : Math.round(m.percent / 20);
        return (
          <View key={m.key} style={styles.row}>
            <Text style={styles.label} numberOfLines={1}>{LABEL[m.key]}</Text>
            <View style={styles.dots}>
              {[0, 1, 2, 3, 4].map((i) => <View key={i} style={[styles.dot, i < filled && styles.dotOn]} />)}
            </View>
            <Text style={styles.value} numberOfLines={1} maxFontSizeMultiplier={1.15}>{valueOf(m)}</Text>
          </View>
        );
      })}

      {star.extraMoney ? <Text style={styles.complaint}>Extra money complaints: {star.extraMoney}</Text> : null}

      {star.isNew || star.next ? (
        <View style={styles.next}>
          <NxIcon name="chevron" size={13} color={nx.red} />
          <Text style={styles.nextText}>
            {star.isNew
              ? `Your star starts after ${left} more ${left === 1 ? 'duty' : 'duties'}.`
              : `${star.next!.duties} more ${star.next!.duties === 1 ? 'duty' : 'duties'} on time, without cancelling: ★ ${star.next!.stars.toFixed(1)}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: nx.white, borderRadius: 16, borderWidth: 1, borderColor: '#E4E7EC', padding: 14, gap: 9, marginBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 11, paddingBottom: 4 },
  score: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 12, backgroundColor: nx.redSoft },
  scoreStar: { fontSize: 15, lineHeight: 20, color: nx.red },
  scoreValue: { fontSize: 19, lineHeight: 24, fontWeight: '700', color: nx.redDark },
  title: { fontSize: 13.5, lineHeight: 18, fontWeight: '700', color: nx.ink },
  sub: { fontSize: 11, lineHeight: 15, color: nx.muted },
  level: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: '#F7CDD3' },
  levelText: { fontSize: 11, lineHeight: 14, fontWeight: '700', color: nx.redDark },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: nx.ink },
  dots: { flexDirection: 'row', gap: 4 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#E4E7EC' },
  dotOn: { backgroundColor: nx.red },
  value: { width: 52, textAlign: 'right', fontSize: 12, lineHeight: 16, fontWeight: '700', color: nx.ink },
  complaint: { fontSize: 11.5, lineHeight: 16, fontWeight: '700', color: nx.redDark, backgroundColor: nx.redSoft, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 6 },
  next: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 3, paddingTop: 10, borderTopWidth: 1, borderColor: nx.lineSoft },
  nextText: { flex: 1, fontSize: 11.5, lineHeight: 16, fontWeight: '600', color: nx.ink },
});
