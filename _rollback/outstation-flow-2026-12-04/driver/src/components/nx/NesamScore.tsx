// NESAM Score: the driver's one performance figure as a percentage. A strip (dial, bar, level badge) at the top of My Profile opens its own page with
// the four parts behind it and the shortest way up. The server works it out out of 5 (functions/src/domain/nesamStar.ts),
// so the percentage here is that figure × 20. Until it answers, and on an older server, the strip is simply not there.
import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import Svg, { Circle, Defs, Ellipse, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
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

/** Light, body and edge of the badge's metal for each level. */
const METAL: Record<NonNullable<Score['level']>, [string, string, string]> = {
  diamond: ['#E8FBFF', '#7FCDE6', '#3F8FB3'],
  gold: ['#FFF1B8', '#E0A92C', '#A8741A'],
  silver: ['#F4F5F7', '#A9ADB8', '#7D828F'],
  watch: ['#F6E3D6', '#C58A63', '#945C3A'],
};

/** The level as a shield inside a wreath, with its name on a red ribbon. */
function LevelBadge({ level }: { level: NonNullable<Score['level']> }) {
  const [light, body, edge] = METAL[level];
  const leaves: [number, number, number][] = [[11, 38, -55], [7, 31, -30], [6, 23, -5], [8, 15, 22], [13, 9, 45]];
  return (
    <View style={styles.badge}>
      <Svg width={48} height={43.5} viewBox="0 0 64 58">
        <Defs>
          <LinearGradient id="scoreMetal" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={light} />
            <Stop offset="0.55" stopColor={body} />
            <Stop offset="1" stopColor={edge} />
          </LinearGradient>
        </Defs>
        {leaves.map(([x, y, turn]) => (
          <React.Fragment key={y}>
            <Ellipse cx={x} cy={y} rx={2.1} ry={4.8} fill={body} transform={`rotate(${turn} ${x} ${y})`} />
            <Ellipse cx={64 - x} cy={y} rx={2.1} ry={4.8} fill={body} transform={`rotate(${-turn} ${64 - x} ${y})`} />
          </React.Fragment>
        ))}
        <Path d="M32 2L48 8v16c0 11-7 18-16 22-9-4-16-11-16-22V8z" fill="url(#scoreMetal)" stroke={edge} strokeWidth={1} />
        <Path d="M32 7l12 4.5V24c0 8-5 13.5-12 17-7-3.5-12-9-12-17V11.5z" fill="none" stroke={nx.white} strokeWidth={1.2} opacity={0.8} />
        <Path d="M32 13l2.2 6.1 6.5.2-5.1 4 1.8 6.2-5.4-3.6-5.4 3.6 1.8-6.2-5.1-4 6.5-.2z" fill={nx.white} />
        <Path d="M2 41l7-1v11l-8 1 3-5zM62 41l-7-1v11l8 1-3-5z" fill={nx.redDark} />
        <Rect x={7} y={37} width={50} height={13} rx={2} fill={nx.red} />
      </Svg>
      <Text style={styles.badgeText} numberOfLines={1} maxFontSizeMultiplier={1}>{LEVEL[level]}</Text>
    </View>
  );
}

const DIAL = 42;
const DIAL_STROKE = 5;
const DIAL_RADIUS = (DIAL - DIAL_STROKE) / 2;
const DIAL_AROUND = 2 * Math.PI * DIAL_RADIUS;

/** The percentage inside the identity card at the top of My Profile: dial, bar and level badge. */
export function NesamScoreStrip({ onPress }: { onPress: () => void }) {
  const score = useNesamScore();
  if (!score) return null;
  const percent = score.stars === null ? null : percentOf(score.stars);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={percent === null ? 'NESAM Score: new. Open details' : `NESAM Score ${percent} percent${score.level ? `, ${LEVEL[score.level]}` : ''}. Open details`}
      style={(s) => [styles.strip, (s.pressed || isHovered(s)) && styles.stripOn]}
    >
      <View style={styles.dial}>
        <Svg width={DIAL} height={DIAL}>
          <Circle cx={DIAL / 2} cy={DIAL / 2} r={DIAL_RADIUS} stroke="#FBD9E0" strokeWidth={DIAL_STROKE} fill="none" />
          {percent ? (
            <Circle cx={DIAL / 2} cy={DIAL / 2} r={DIAL_RADIUS} stroke={nx.red} strokeWidth={DIAL_STROKE} fill="none" strokeLinecap="round" strokeDasharray={[(DIAL_AROUND * percent) / 100, DIAL_AROUND]} transform={`rotate(-90 ${DIAL / 2} ${DIAL / 2})`} />
          ) : null}
        </Svg>
        <View style={styles.ringCentre} pointerEvents="none">
          <Text style={styles.dialValue} maxFontSizeMultiplier={1}>{percent === null ? 'New' : `${percent}%`}</Text>
        </View>
      </View>
      <View style={styles.stripDivider} />
      <View style={styles.stripTrack}>
        <View style={[styles.stripFill, { width: `${Math.min(100, Math.max(0, percent ?? 0))}%` }]} />
      </View>
      {score.level ? <LevelBadge level={score.level} /> : null}
      <NxIcon name="chevron" size={14} color={nx.red} />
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
  strip: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 54, marginTop: 11, paddingLeft: 8, paddingRight: 10, paddingVertical: 5, borderRadius: 12, borderWidth: 1, borderColor: '#E8E6EA', backgroundColor: nx.white, shadowColor: '#162033', shadowOpacity: 0.08, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  stripOn: { backgroundColor: '#FFF9FA', borderColor: '#F7CDD3' },
  dial: { width: 42, height: 42 },
  dialValue: { fontSize: 11, lineHeight: 15, fontWeight: '700', color: nx.redDark },
  stripDivider: { width: 1, height: 28, backgroundColor: '#D9D9E0' },
  stripTrack: { flex: 1, minWidth: 0, height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: '#E8E8EE' },
  stripFill: { height: 6, borderRadius: 3, backgroundColor: nx.red },
  badge: { width: 48, height: 43.5 },
  badgeText: { position: 'absolute', top: 27.75, left: 5.25, width: 37.5, textAlign: 'center', fontSize: 7.5, lineHeight: 9.75, fontWeight: '700', color: nx.white },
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
