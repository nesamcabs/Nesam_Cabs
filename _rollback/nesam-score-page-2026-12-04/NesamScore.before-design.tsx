// NESAM Score: the driver's one performance figure as a percentage. A strip at the top of My Profile opens its own page with
// the four parts behind it and the shortest way up. The server works it out out of 5 (functions/src/domain/nesamStar.ts),
// so the percentage here is that figure × 20. Until it answers, and on an older server, the strip is simply not there.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { isHovered } from './primitives';
import { callFunction } from '../../services/callables';
import { nx } from '../../theme/nx';

interface Measure { key: 'customer' | 'onTime' | 'completion' | 'activity'; percent: number | null; good: number; total: number; average?: number | null }
interface Score {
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

const percentOf = (stars: number) => Math.round(stars * 20);

const detailOf = (m: Measure) => {
  if (m.key === 'customer') return m.average == null ? 'No ratings yet' : `Average ${m.average.toFixed(1)} ★ · ${m.total} ${m.total === 1 ? 'rating' : 'ratings'}`;
  if (m.key === 'activity') return `${m.good} of ${m.total} duties`;
  if (m.percent === null) return 'Not enough duties yet';
  return m.key === 'onTime' ? `${m.good} of ${m.total} by reporting time` : `${m.good} of ${m.total} without cancelling`;
};

/** `undefined` while asking, `null` when there is no score to show. */
function useNesamScore(): Score | null | undefined {
  const [score, setScore] = useState<Score | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    callFunction<Record<string, never>, Score>('getNesamStar', {})
      .then((r) => { if (alive) setScore(Array.isArray(r?.measures) ? r : null); })
      .catch(() => { if (alive) setScore(null); });
    return () => { alive = false; };
  }, []);
  return score;
}

function Bar({ percent }: { percent: number }) {
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${Math.min(100, Math.max(0, percent))}%` }]} />
    </View>
  );
}

function Level({ level }: { level: Score['level'] }) {
  if (!level) return null;
  return <View style={styles.level}><Text style={styles.levelText} maxFontSizeMultiplier={1.15}>{LEVEL[level]}</Text></View>;
}

/** The percentage inside the identity card at the top of My Profile. */
export function NesamScoreStrip({ onPress }: { onPress: () => void }) {
  const score = useNesamScore();
  if (!score) return null;
  const percent = score.stars === null ? null : percentOf(score.stars);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={percent === null ? 'NESAM Score: new. Open details' : `NESAM Score ${percent} percent. Open details`}
      style={(s) => [styles.strip, (s.pressed || isHovered(s)) && styles.stripOn]}
    >
      <Text style={styles.stripValue} maxFontSizeMultiplier={1.15}>{percent === null ? 'New' : `${percent}%`}</Text>
      <View style={styles.stripBody}>
        <View style={styles.stripLine}>
          <Text style={styles.stripTitle} numberOfLines={1}>NESAM Score</Text>
          <Level level={score.level} />
        </View>
        <Bar percent={percent ?? 0} />
      </View>
      <NxIcon name="chevron" size={13} color={nx.red} />
    </Pressable>
  );
}

const RING = 132;
const STROKE = 11;
const RADIUS = (RING - STROKE) / 2;
const AROUND = 2 * Math.PI * RADIUS;

/** The body of the NESAM Score page. */
export function NesamScorePage() {
  const score = useNesamScore();
  if (!score) {
    return (
      <View style={styles.card}>
        <Text style={styles.empty}>{score === undefined ? 'Loading your score…' : 'Your score is not available right now.'}</Text>
      </View>
    );
  }
  const percent = score.stars === null ? null : percentOf(score.stars);
  const left = Math.max(0, score.needed - score.outcomes);

  return (
    <View style={{ gap: 12 }}>
      <View style={[styles.card, styles.hero]}>
        <View style={styles.ring} accessible accessibilityLabel={percent === null ? 'NESAM Score: new' : `NESAM Score ${percent} percent`}>
          <Svg width={RING} height={RING}>
            <Circle cx={RING / 2} cy={RING / 2} r={RADIUS} stroke={nx.redSoft} strokeWidth={STROKE} fill="none" />
            {percent ? (
              <Circle cx={RING / 2} cy={RING / 2} r={RADIUS} stroke={nx.red} strokeWidth={STROKE} fill="none" strokeLinecap="round" strokeDasharray={`${(AROUND * percent) / 100} ${AROUND}`} transform={`rotate(-90 ${RING / 2} ${RING / 2})`} />
            ) : null}
          </Svg>
          <View style={styles.ringCentre} pointerEvents="none">
            <Text style={styles.ringValue} maxFontSizeMultiplier={1}>{percent === null ? 'New' : `${percent}%`}</Text>
          </View>
        </View>
        <Level level={score.level} />
        <Text style={styles.sub}>Last 30 days</Text>
      </View>

      <View style={styles.card}>
        {score.measures.map((m, i) => (
          <View key={m.key} style={[styles.row, i === score.measures.length - 1 && styles.rowLast]}>
            <View style={styles.rowHead}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.label}>{LABEL[m.key]}</Text>
                <Text style={styles.sub}>{detailOf(m)}</Text>
              </View>
              <Text style={styles.value} maxFontSizeMultiplier={1.15}>{m.percent === null ? '—' : `${m.percent}%`}</Text>
            </View>
            <Bar percent={m.percent ?? 0} />
          </View>
        ))}
      </View>

      {score.extraMoney ? <Text style={styles.complaint}>Extra money complaints: {score.extraMoney}</Text> : null}

      {score.isNew || score.next ? (
        <View style={[styles.card, styles.next]}>
          <NxIcon name="chevron" size={13} color={nx.red} />
          <Text style={styles.nextText}>
            {score.isNew
              ? `Your score starts after ${left} more ${left === 1 ? 'duty' : 'duties'}.`
              : `${score.next!.duties} more ${score.next!.duties === 1 ? 'duty' : 'duties'} on time, without cancelling: ${percentOf(score.next!.stars)}%`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 13, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 13, borderWidth: 1, borderColor: '#F2DCE0', backgroundColor: '#FFF9FA' },
  stripOn: { backgroundColor: nx.redSoft, borderColor: '#F7CDD3' },
  stripValue: { fontSize: 22, lineHeight: 28, fontWeight: '700', letterSpacing: -0.5, color: nx.redDark },
  stripBody: { flex: 1, minWidth: 0, gap: 6 },
  stripLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  stripTitle: { flexShrink: 1, fontSize: 12, lineHeight: 16, fontWeight: '700', color: nx.ink },
  level: { paddingHorizontal: 9, paddingVertical: 2, borderRadius: 999, borderWidth: 1, borderColor: '#F7CDD3', backgroundColor: nx.white },
  levelText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: nx.redDark },
  track: { height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: '#F1E4E7' },
  fill: { height: 6, borderRadius: 3, backgroundColor: nx.red },
  card: { backgroundColor: nx.white, borderRadius: 16, borderWidth: 1, borderColor: '#E4E7EC', padding: 16 },
  hero: { alignItems: 'center', gap: 8, paddingVertical: 20 },
  ring: { width: RING, height: RING },
  ringCentre: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  ringValue: { fontSize: 30, lineHeight: 38, fontWeight: '700', letterSpacing: -0.8, color: nx.ink },
  row: { gap: 8, paddingBottom: 12, marginBottom: 12, borderBottomWidth: 1, borderColor: nx.lineSoft },
  rowLast: { paddingBottom: 0, marginBottom: 0, borderBottomWidth: 0 },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { fontSize: 13.5, lineHeight: 18, fontWeight: '600', color: nx.ink },
  sub: { fontSize: 11.5, lineHeight: 16, color: nx.muted },
  value: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: nx.ink },
  empty: { fontSize: 12.5, lineHeight: 18, color: nx.muted, textAlign: 'center' },
  complaint: { fontSize: 12, lineHeight: 17, fontWeight: '700', color: nx.redDark, backgroundColor: nx.redSoft, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  next: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12 },
  nextText: { flex: 1, fontSize: 12, lineHeight: 17, fontWeight: '600', color: nx.ink },
});
