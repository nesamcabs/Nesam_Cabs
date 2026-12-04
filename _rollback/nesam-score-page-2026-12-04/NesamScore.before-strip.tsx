// NESAM Score: the driver's one performance figure as a percentage. A strip at the top of My Profile opens its own page with
// the four parts behind it and the shortest way up. The server works it out out of 5 (functions/src/domain/nesamStar.ts),
// so the percentage here is that figure × 20. Until it answers, and on an older server, the strip is simply not there.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { isHovered } from './primitives';
import { useDriverData } from '../../context/DriverData';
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

const SLOGAN = 'Every on-time trip takes you higher.';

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

const RING = 138;
const STROKE = 11;
const RADIUS = (RING - STROKE) / 2;
const AROUND = 2 * Math.PI * RADIUS;

const line = { stroke: nx.red, strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' } as const;

function MeasureIcon({ kind }: { kind: Measure['key'] }) {
  return (
    <View style={styles.tile}>
      <Svg width={19} height={19} viewBox="0 0 24 24">
        {kind === 'customer' ? (
          <>
            <Circle cx={9} cy={8} r={3.2} {...line} />
            <Path d="M3 19c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 6.3a2.8 2.8 0 0 1 0 5.4M17.5 14c2.2.5 3.6 2.3 3.6 5" {...line} />
          </>
        ) : kind === 'onTime' ? (
          <>
            <Circle cx={12} cy={12} r={8.6} {...line} />
            <Path d="M12 7.2V12l3.3 2" {...line} />
          </>
        ) : kind === 'completion' ? (
          <>
            <Rect x={4} y={4} width={16} height={16} rx={3.5} {...line} />
            <Path d="M8.3 12.2l2.6 2.6 4.9-5.2" {...line} />
          </>
        ) : (
          <>
            <Rect x={4} y={5.5} width={16} height={14.5} rx={3} {...line} />
            <Path d="M4 10.2h16M8.2 3.5v3.6M15.8 3.5v3.6M8 13.6h.1M12 13.6h.1M16 13.6h.1M8 16.8h.1M12 16.8h.1" {...line} />
          </>
        )}
      </Svg>
    </View>
  );
}

/** One side of the wreath around the level; the other side is the same drawing mirrored. */
function Laurel({ mirrored }: { mirrored?: boolean }) {
  const leaves: [number, number, number][] = [[15, 33, 55], [8, 28, 20], [11, 24, 70], [5, 19, 0], [10, 16, 50], [6, 9, -18], [11, 8, 36]];
  return (
    <View style={mirrored ? styles.mirrored : undefined}>
      <Svg width={22} height={40} viewBox="0 0 22 40">
        <Path d="M18 38C8 31 5 19 11 4" stroke="#C9CBD3" strokeWidth={1.2} fill="none" />
        {leaves.map(([x, y, turn]) => <Ellipse key={x + '-' + y} cx={x} cy={y} rx={2} ry={4.2} fill="#C9CBD3" transform={'rotate(' + turn + ' ' + x + ' ' + y + ')'} />)}
      </Svg>
    </View>
  );
}

/** The page's own heading: back, then the driver's name with a line to cheer them on. */
function ScoreHeader() {
  const navigation = useNavigation();
  const name = useDriverData().account.driver.name;
  return (
    <View style={styles.header}>
      <Pressable onPress={() => navigation.goBack()} accessibilityRole="button" accessibilityLabel="Back" hitSlop={6} style={(s) => [styles.back, (s.pressed || isHovered(s)) && styles.backOn]}>
        <NxIcon name="back" size={16} color={nx.ink} />
      </Pressable>
      <View style={styles.headerText}>
        <View style={styles.nameLine}>
          <Svg width={17} height={17} viewBox="0 0 24 24">
            <Circle cx={12} cy={12} r={9} {...line} strokeWidth={2.1} />
            <Circle cx={12} cy={12} r={2.4} {...line} strokeWidth={2.1} />
            <Path d="M3.2 11h6.4M14.4 11h6.4M12 14.4V21" {...line} strokeWidth={2.1} />
          </Svg>
          <Text style={styles.headerTitle} accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={1.15}>{name || 'Your score'}</Text>
        </View>
        <Text style={styles.slogan} maxFontSizeMultiplier={1.15}>{SLOGAN}</Text>
      </View>
    </View>
  );
}

/** The NESAM Score page. */
export function NesamScorePage() {
  const score = useNesamScore();
  if (!score) {
    return (
      <View style={styles.page}>
        <ScoreHeader />
        <View style={styles.card}>
          <Text style={styles.empty}>{score === undefined ? 'Loading your score…' : 'Your score is not available right now.'}</Text>
        </View>
      </View>
    );
  }
  const percent = score.stars === null ? null : percentOf(score.stars);
  const left = Math.max(0, score.needed - score.outcomes);

  return (
    <View style={styles.page}>
      <ScoreHeader />

      <View style={[styles.card, styles.hero]}>
        <View style={styles.swoosh} pointerEvents="none">
          <Svg width="100%" height="100%" viewBox="0 0 320 90" preserveAspectRatio="none">
            <Path d="M110 90C200 82 260 52 320 12V90Z" fill={nx.red} fillOpacity={0.05} />
            <Path d="M180 90C245 80 285 62 320 40V90Z" fill={nx.red} fillOpacity={0.07} />
          </Svg>
        </View>
        <View style={styles.ring} accessible accessibilityLabel={percent === null ? 'NESAM Score: new' : 'NESAM Score ' + percent + ' percent'}>
          <Svg width={RING} height={RING}>
            <Circle cx={RING / 2} cy={RING / 2} r={RADIUS} stroke={nx.redSoft} strokeWidth={STROKE} fill="none" />
            {percent ? (
              <Circle cx={RING / 2} cy={RING / 2} r={RADIUS} stroke={nx.red} strokeWidth={STROKE} fill="none" strokeLinecap="round" strokeDasharray={[(AROUND * percent) / 100, AROUND]} transform={'rotate(-90 ' + RING / 2 + ' ' + RING / 2 + ')'} />
            ) : null}
          </Svg>
          <View style={styles.ringCentre} pointerEvents="none">
            <Text style={styles.ringValue} maxFontSizeMultiplier={1}>{percent === null ? 'New' : percent + '%'}</Text>
          </View>
        </View>
        {score.level ? (
          <View style={styles.wreath}>
            <Laurel />
            <View style={styles.award}><Text style={styles.awardText} maxFontSizeMultiplier={1.15}>{LEVEL[score.level]}</Text></View>
            <Laurel mirrored />
          </View>
        ) : null}
        <Text style={styles.period}>Last 30 days</Text>
      </View>

      <View style={[styles.card, styles.list]}>
        {score.measures.map((m, i) => (
          <View key={m.key} style={[styles.row, i === score.measures.length - 1 && styles.rowLast]}>
            <MeasureIcon kind={m.key} />
            <View style={styles.rowBody}>
              <View style={styles.rowHead}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.label}>{LABEL[m.key]}</Text>
                  {m.key === 'customer' && m.average != null ? (
                    <Text style={styles.sub}>Average {m.average.toFixed(1)} <Text style={styles.star}>★</Text> · {m.total} {m.total === 1 ? 'rating' : 'ratings'}</Text>
                  ) : <Text style={styles.sub}>{detailOf(m)}</Text>}
                </View>
                <Text style={styles.value} maxFontSizeMultiplier={1.15}>{m.percent === null ? '—' : m.percent + '%'}</Text>
              </View>
              <Bar percent={m.percent ?? 0} />
            </View>
          </View>
        ))}
      </View>

      {score.extraMoney ? <Text style={styles.complaint}>Extra money complaints: {score.extraMoney}</Text> : null}

      {score.isNew || score.next ? (
        <View style={styles.next}>
          <NxIcon name="chevron" size={14} color={nx.red} />
          {score.isNew ? (
            <Text style={styles.nextText}>Your score starts after {left} more {left === 1 ? 'duty' : 'duties'}.</Text>
          ) : (
            <Text style={styles.nextText}>
              {score.next!.duties} more {score.next!.duties === 1 ? 'duty' : 'duties'} on time, without cancelling: <Text style={styles.nextValue}>{percentOf(score.next!.stars) + '%'}</Text>
            </Text>
          )}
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
  page: { gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 2 },
  back: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFF1F3' },
  backOn: { backgroundColor: '#FFE4E8' },
  headerText: { flex: 1, minWidth: 0, gap: 3 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  headerTitle: { flexShrink: 1, fontSize: 17, lineHeight: 22, fontWeight: '700', letterSpacing: -0.3, color: nx.ink, textTransform: 'capitalize' },
  slogan: { fontSize: 12, lineHeight: 17, fontWeight: '500', color: nx.redDark },
  card: { backgroundColor: nx.white, borderRadius: 18, borderWidth: 1, borderColor: '#ECEDF1', padding: 16, shadowColor: '#162033', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  hero: { alignItems: 'center', gap: 6, paddingTop: 20, paddingBottom: 16, overflow: 'hidden' },
  swoosh: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 90 },
  ring: { width: RING, height: RING },
  ringCentre: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  ringValue: { fontSize: 31, lineHeight: 40, fontWeight: '700', letterSpacing: -0.8, color: nx.ink },
  wreath: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  mirrored: { transform: [{ scaleX: -1 }] },
  award: { minWidth: 74, alignItems: 'center', paddingHorizontal: 16, paddingVertical: 4, borderRadius: 999, backgroundColor: nx.redSoft },
  awardText: { fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: nx.redDark },
  period: { fontSize: 12, lineHeight: 16, color: nx.ink },
  list: { paddingVertical: 4, paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderColor: nx.lineSoft },
  rowLast: { borderBottomWidth: 0 },
  tile: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFF1F3' },
  rowBody: { flex: 1, minWidth: 0, gap: 7 },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { fontSize: 13.5, lineHeight: 18, fontWeight: '600', color: nx.ink },
  sub: { fontSize: 11.5, lineHeight: 16, color: nx.muted },
  star: { fontSize: 11.5, color: nx.red },
  value: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: nx.ink },
  empty: { fontSize: 12.5, lineHeight: 18, color: nx.muted, textAlign: 'center' },
  complaint: { fontSize: 12, lineHeight: 17, fontWeight: '700', color: nx.redDark, backgroundColor: nx.redSoft, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  next: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14, backgroundColor: nx.redSoft },
  nextText: { flex: 1, fontSize: 12.5, lineHeight: 18, fontWeight: '500', color: nx.ink },
  nextValue: { fontSize: 12.5, fontWeight: '700', color: nx.red },
});
