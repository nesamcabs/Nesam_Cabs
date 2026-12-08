// NESAM Score: the partner's one performance figure as a percentage, the same look as in the NESAM Driver app. A strip
// (dial, bar, level badge) inside the card at the top of Profile opens its own page with the four parts behind it and the
// shortest way up. The server works it out out of 5 (functions/src/domain/nesamStar.ts), so the percentage here is that
// figure × 20. Until it answers, and on an older server, the strip is simply not there.
import React, { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { RingFace } from '../../components/kit/RingFace';
import { Page } from '../../components/shell/Page';
import { useVendorData } from '../../context/VendorData';
import { goBack } from '../../navigation/navigationRef';
import { callFunction } from '../../services/callables';
import { colors, fontFamily } from '../../theme';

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

const LABEL: Record<Measure['key'], string> = { customer: 'Customers', onTime: 'Assigned on time', completion: 'Completed', activity: 'Duties' };
const ICON: Record<Measure['key'], React.ComponentProps<typeof Ionicons>['name']> = { customer: 'people-outline', onTime: 'time-outline', completion: 'checkbox-outline', activity: 'calendar-outline' };
const LEVEL = { diamond: 'Diamond', gold: 'Gold', silver: 'Silver', watch: 'Watch' } as const;
/** Body and edge of the badge's metal for each level. */
const METAL: Record<NonNullable<Score['level']>, [string, string]> = {
  diamond: ['#7FCDE6', '#3F8FB3'],
  gold: ['#E0A92C', '#A8741A'],
  silver: ['#A9ADB8', '#7D828F'],
  watch: ['#C58A63', '#945C3A'],
};

const SLOGAN = 'Every on-time trip takes you higher.';

const percentOf = (stars: number) => Math.round(stars * 20);

const detailOf = (m: Measure) => {
  if (m.key === 'customer') return m.average == null ? 'No ratings yet' : `Average ${m.average.toFixed(1)} ★ · ${m.total} ${m.total === 1 ? 'rating' : 'ratings'}`;
  if (m.key === 'activity') return `${m.good} of ${m.total} duties`;
  if (m.percent === null) return 'Not enough duties yet';
  return m.key === 'onTime' ? `${m.good} of ${m.total} assigned in time` : `${m.good} of ${m.total} without cancelling`;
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

/** A still ring showing the percentage in its middle. */
function Dial({ percent, size, line, textStyle }: { percent: number | null; size: number; line: number; textStyle: object }) {
  const [drawn] = useState(() => new Animated.Value(0));
  useEffect(() => { drawn.setValue(Math.min(1, Math.max(0, (percent ?? 0) / 100))); }, [drawn, percent]);
  return (
    <View style={{ width: size, height: size }}>
      <RingFace size={size} line={line} color={colors.primary} track="#FBD9E0" drawn={drawn} />
      <View style={styles.centre} pointerEvents="none">
        <Text style={textStyle} maxFontSizeMultiplier={1}>{percent === null ? 'New' : `${percent}%`}</Text>
      </View>
    </View>
  );
}

/** Small leaves either side of a shield; `scale` is the badge's size. */
const LEAVES: [number, number, number][] = [[9, 29, -55], [5.5, 23, -30], [4.5, 17, -5], [6, 11, 22], [10, 6.5, 45]];

/** The level as a shield inside a wreath, with its name on a red ribbon. */
function LevelBadge({ level }: { level: NonNullable<Score['level']> }) {
  const [body, edge] = METAL[level];
  return (
    <View style={styles.badge}>
      {LEAVES.map(([x, y, turn]) => (
        <React.Fragment key={y}>
          <View style={[styles.leaf, { backgroundColor: body, left: x - 1.6, top: y - 3.6, transform: [{ rotate: `${turn}deg` }] }]} />
          <View style={[styles.leaf, { backgroundColor: body, left: 48 - x - 1.6, top: y - 3.6, transform: [{ rotate: `${-turn}deg` }] }]} />
        </React.Fragment>
      ))}
      <View style={styles.shield}>
        <Ionicons name="shield" size={34} color={edge} />
        <View style={styles.centre}><Ionicons name="shield" size={29} color={body} /></View>
        <View style={styles.shieldStar}><Ionicons name="star" size={13} color={colors.white} /></View>
      </View>
      <View style={styles.ribbon}>
        <Text style={styles.ribbonText} numberOfLines={1} maxFontSizeMultiplier={1}>{LEVEL[level]}</Text>
      </View>
    </View>
  );
}

/** The percentage inside the identity card at the top of Profile: dial, bar and level badge. */
export function NesamScoreStrip({ onPress }: { onPress: () => void }) {
  const score = useNesamScore();
  if (!score) return null;
  const percent = score.stars === null ? null : percentOf(score.stars);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={percent === null ? 'NESAM Score: new. Open details' : `NESAM Score ${percent} percent${score.level ? `, ${LEVEL[score.level]}` : ''}. Open details`}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.strip, (pressed || hovered) && styles.stripOn]}
    >
      <Dial percent={percent} size={42} line={5} textStyle={styles.dialValue} />
      <View style={styles.stripDivider} />
      <View style={styles.stripTrack}>
        <View style={[styles.stripFill, { width: `${Math.min(100, Math.max(0, percent ?? 0))}%` }]} />
      </View>
      {score.level ? <LevelBadge level={score.level} /> : null}
      <Ionicons name="chevron-forward" size={14} color={colors.primary} />
    </Pressable>
  );
}

/** One side of the wreath around the level on the score page. */
function Laurel({ mirrored }: { mirrored?: boolean }) {
  const leaves: [number, number, number][] = [[15, 33, 55], [8, 28, 20], [11, 24, 70], [5, 19, 0], [10, 16, 50], [6, 9, -18], [11, 8, 36]];
  return (
    <View style={[styles.laurel, mirrored && styles.mirrored]}>
      {leaves.map(([x, y, turn]) => <View key={`${x}-${y}`} style={[styles.laurelLeaf, { left: x - 2, top: y - 4.2, transform: [{ rotate: `${turn}deg` }] }]} />)}
    </View>
  );
}

/** The page's own heading: back, then the partner's name with a line to cheer them on. */
function ScoreHeader() {
  const name = useVendorData().profile.companyName;
  return (
    <View style={styles.header}>
      <Pressable onPress={goBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={6} style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.back, (pressed || hovered) && styles.backOn]}>
        <Ionicons name="arrow-back" size={17} color={colors.ink} />
      </Pressable>
      <View style={styles.headerText}>
        <View style={styles.nameLine}>
          <Ionicons name="car-sport-outline" size={18} color={colors.primary} />
          <Text style={styles.headerTitle} accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={1.15}>{name || 'Your score'}</Text>
        </View>
        <Text style={styles.slogan} maxFontSizeMultiplier={1.15}>{SLOGAN}</Text>
      </View>
    </View>
  );
}

function ScoreBody({ score }: { score: Score }) {
  const percent = score.stars === null ? null : percentOf(score.stars);
  const left = Math.max(0, score.needed - score.outcomes);
  return (
    <>
      <View style={[styles.card, styles.hero]}>
        <View style={styles.swooshWide} pointerEvents="none" />
        <View style={styles.swooshNear} pointerEvents="none" />
        <View accessible accessibilityLabel={percent === null ? 'NESAM Score: new' : `NESAM Score ${percent} percent`}>
          <Dial percent={percent} size={138} line={11} textStyle={styles.ringValue} />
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
            <View style={styles.tile}><Ionicons name={ICON[m.key]} size={19} color={colors.primary} /></View>
            <View style={styles.rowBody}>
              <View style={styles.rowHead}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.label}>{LABEL[m.key]}</Text>
                  <Text style={styles.sub}>{detailOf(m)}</Text>
                </View>
                <Text style={styles.value} maxFontSizeMultiplier={1.15}>{m.percent === null ? '—' : `${m.percent}%`}</Text>
              </View>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${Math.min(100, Math.max(0, m.percent ?? 0))}%` }]} />
              </View>
            </View>
          </View>
        ))}
      </View>

      {score.extraMoney ? <Text style={styles.complaint}>Extra money complaints: {score.extraMoney}</Text> : null}

      {score.isNew || score.next ? (
        <View style={styles.next}>
          <Ionicons name="chevron-forward" size={14} color={colors.primary} />
          {score.isNew ? (
            <Text style={styles.nextText}>Your score starts after {left} more {left === 1 ? 'duty' : 'duties'}.</Text>
          ) : (
            <Text style={styles.nextText}>
              {score.next!.duties} more {score.next!.duties === 1 ? 'duty' : 'duties'} assigned on time and completed: <Text style={styles.nextValue}>{percentOf(score.next!.stars)}%</Text>
            </Text>
          )}
        </View>
      ) : null}
    </>
  );
}

/** The NESAM Score page. */
export function ScoreScreen() {
  const score = useNesamScore();
  return (
    <Page controls={false}>
      <View style={styles.page}>
        <ScoreHeader />
        {score ? <ScoreBody score={score} /> : (
          <View style={styles.card}>
            <Text style={styles.empty}>{score === undefined ? 'Loading your score…' : 'Your score is not available right now.'}</Text>
          </View>
        )}
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  centre: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
  strip: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 54, marginTop: 11, paddingLeft: 8, paddingRight: 10, paddingVertical: 5, borderRadius: 12, borderWidth: 1, borderColor: '#E8E6EA', backgroundColor: colors.white, shadowColor: '#162033', shadowOpacity: 0.08, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 2 },
  stripOn: { backgroundColor: '#FFF9FA', borderColor: '#F7CDD3' },
  dialValue: { fontFamily, fontSize: 11, lineHeight: 15, fontWeight: '700', color: colors.primaryDark },
  stripDivider: { width: 1, height: 28, backgroundColor: '#D9D9E0' },
  stripTrack: { flex: 1, minWidth: 0, height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: '#E8E8EE' },
  stripFill: { height: 6, borderRadius: 3, backgroundColor: colors.primary },
  badge: { width: 48, height: 43.5 },
  leaf: { position: 'absolute', width: 3.2, height: 7.2, borderRadius: 3 },
  shield: { position: 'absolute', top: 0, left: 7, width: 34, height: 34 },
  shieldStar: { position: 'absolute', top: 7, left: 0, right: 0, alignItems: 'center' },
  ribbon: { position: 'absolute', left: 4, right: 4, bottom: 5, height: 10.5, borderRadius: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  ribbonText: { fontFamily, fontSize: 7.5, lineHeight: 10, fontWeight: '700', color: colors.white },
  page: { width: '100%', maxWidth: 760, alignSelf: 'center', gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 2 },
  back: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFF1F3' },
  backOn: { backgroundColor: '#FFE4E8' },
  headerText: { flex: 1, minWidth: 0, gap: 3 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  headerTitle: { flexShrink: 1, fontFamily, fontSize: 17, lineHeight: 22, fontWeight: '700', letterSpacing: -0.3, color: colors.ink, textTransform: 'capitalize' },
  slogan: { fontFamily, fontSize: 12, lineHeight: 17, fontWeight: '500', color: colors.primaryDark },
  card: { backgroundColor: colors.white, borderRadius: 18, borderWidth: 1, borderColor: '#ECEDF1', padding: 16, shadowColor: '#162033', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 1 },
  hero: { alignItems: 'center', gap: 6, paddingTop: 20, paddingBottom: 16, overflow: 'hidden' },
  // Two soft red curves rising into the bottom right corner.
  swooshWide: { position: 'absolute', right: -130, bottom: -170, width: 330, height: 240, borderRadius: 165, backgroundColor: 'rgba(227, 30, 36, 0.05)' },
  swooshNear: { position: 'absolute', right: -110, bottom: -160, width: 240, height: 210, borderRadius: 120, backgroundColor: 'rgba(227, 30, 36, 0.06)' },
  ringValue: { fontFamily, fontSize: 31, lineHeight: 40, fontWeight: '700', letterSpacing: -0.8, color: colors.ink },
  wreath: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  laurel: { width: 22, height: 40 },
  mirrored: { transform: [{ scaleX: -1 }] },
  laurelLeaf: { position: 'absolute', width: 4, height: 8.4, borderRadius: 4, backgroundColor: '#C9CBD3' },
  award: { minWidth: 74, alignItems: 'center', paddingHorizontal: 16, paddingVertical: 4, borderRadius: 999, backgroundColor: colors.primarySoft },
  awardText: { fontFamily, fontSize: 12.5, lineHeight: 17, fontWeight: '700', color: colors.primaryDark },
  period: { fontFamily, fontSize: 12, lineHeight: 16, color: colors.ink },
  list: { paddingVertical: 4, paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderColor: '#F1F2F5' },
  rowLast: { borderBottomWidth: 0 },
  tile: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFF1F3' },
  rowBody: { flex: 1, minWidth: 0, gap: 7 },
  rowHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  label: { fontFamily, fontSize: 13.5, lineHeight: 18, fontWeight: '600', color: colors.ink },
  sub: { fontFamily, fontSize: 11.5, lineHeight: 16, color: colors.muted },
  value: { fontFamily, fontSize: 15, lineHeight: 20, fontWeight: '700', color: colors.ink },
  track: { height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: '#F1E4E7' },
  fill: { height: 6, borderRadius: 3, backgroundColor: colors.primary },
  empty: { fontFamily, fontSize: 12.5, lineHeight: 18, color: colors.muted, textAlign: 'center' },
  complaint: { fontFamily, fontSize: 12, lineHeight: 17, fontWeight: '700', color: colors.primaryDark, backgroundColor: colors.primarySoft, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  next: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14, backgroundColor: colors.primarySoft },
  nextText: { fontFamily, flex: 1, fontSize: 12.5, lineHeight: 18, fontWeight: '500', color: colors.ink },
  nextValue: { fontFamily, fontSize: 12.5, fontWeight: '700', color: colors.primary },
});
