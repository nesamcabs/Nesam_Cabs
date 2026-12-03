// The "Trip Road" top and empty list of My Trips: the trip lists as stops on one dashed road, a pickup-to-drop picture when
// a list is empty, and shortcuts to the past trips so an empty page still leads somewhere.
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon, type NxIconName } from './Icon';
import { isHovered } from './primitives';
import { useLayout } from './layout';
import { nx } from '../../theme/nx';

export type TripStage = 'upcoming' | 'active' | 'completed' | 'cancelled';

const STOPS: { id: TripStage; label: string; icon: NxIconName }[] = [
  { id: 'upcoming', label: 'Upcoming', icon: 'calendar' },
  { id: 'active', label: 'Active', icon: 'car' },
  { id: 'completed', label: 'Completed', icon: 'check' },
  { id: 'cancelled', label: 'Cancelled', icon: 'close' },
];

/** A dashed line made of small bars (a one-sided dashed border is not drawn on every phone). */
const Dashes = ({ color }: { color: string }) => (
  <View style={styles.dashes}>{Array.from({ length: 80 }, (_, i) => <View key={i} style={[styles.dash, { backgroundColor: color }]} />)}</View>
);

/** The lists as stops on a road. A stop shows its count only when it has trips. */
export function StageRoad({ value, counts, onChange }: { value: TripStage; counts: Record<TripStage, number>; onChange: (s: TripStage) => void }) {
  const { narrow } = useLayout();
  const node = narrow ? 38 : 42;
  return (
    <View style={styles.road} accessibilityRole="tablist" accessibilityLabel="Trip list">
      {/* From the middle of the first stop to the middle of the last. */}
      <View style={[styles.roadLine, { top: 14 + node / 2 - 1 }]} pointerEvents="none"><Dashes color="#F7CDD3" /></View>
      {STOPS.map(({ id, label, icon }) => {
        const on = id === value;
        const n = counts[id];
        return (
          <Pressable key={id} onPress={() => onChange(id)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${label}, ${n}`}
            style={(s) => [styles.stop, s.pressed && { opacity: 0.75 }]}>
            {(s) => (
              <>
                <View style={[styles.halo, on && styles.haloOn]}>
                  <View style={[styles.node, { width: node, height: node, borderRadius: node / 2 }, isHovered(s) && !on && styles.nodeHover, on && styles.nodeOn]}>
                    <NxIcon name={icon} size={18} color={on ? nx.white : n ? nx.red : nx.faint} strokeWidth={2} />
                  </View>
                  {n ? <View style={styles.badge}><Text style={styles.badgeText}>{n > 99 ? '99+' : n}</Text></View> : null}
                </View>
                <Text style={[styles.name, narrow && styles.nameSmall, on && styles.nameOn]} numberOfLines={1}>{label}</Text>
              </>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

/** What an empty list shows: a car on the way from pickup to drop, what belongs here, and the one thing to do about it. */
export function EmptyRoad({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyInner}>
        <View style={styles.trip}>
          <View style={[styles.dot, { backgroundColor: '#16A34A' }]} />
          <Dashes color="#D9DEE5" />
          <NxIcon name="car" size={21} color={nx.red} />
          <Dashes color="#D9DEE5" />
          <View style={[styles.dot, { backgroundColor: nx.red }]} />
        </View>
        <Text style={styles.emptyTitle}>{title}</Text>
        <Text style={styles.emptyText}>{text}</Text>
        {action ? <View style={styles.emptyAction}>{action}</View> : null}
      </View>
    </View>
  );
}

const PAST: { id: TripStage; label: string; icon: NxIconName; fg: string; bg: string }[] = [
  { id: 'completed', label: 'Completed trips', icon: 'check', fg: nx.green, bg: nx.greenSoft },
  { id: 'cancelled', label: 'Cancelled trips', icon: 'close', fg: nx.red, bg: nx.redSoft },
];

/** One-tap rows to the finished and cancelled trips; a list with none is left out. */
export function PastTrips({ counts, onChange }: { counts: Record<TripStage, number>; onChange: (s: TripStage) => void }) {
  const rows = PAST.filter((r) => counts[r.id] > 0);
  if (!rows.length) return null;
  return (
    <View style={{ marginTop: 18 }}>
      <Text style={styles.pastTitle} accessibilityRole="header">Your past trips</Text>
      <View style={styles.pastList}>
        {rows.map((r, i) => (
          <Pressable key={r.id} onPress={() => onChange(r.id)} accessibilityRole="button" accessibilityLabel={`${r.label}, ${counts[r.id]}`}
            style={(s) => [styles.pastRow, i > 0 && styles.pastSplit, (s.pressed || isHovered(s)) && { backgroundColor: nx.page }]}>
            <View style={[styles.pastTile, { backgroundColor: r.bg }]}><NxIcon name={r.icon} size={16} color={r.fg} strokeWidth={2.2} /></View>
            <Text style={styles.pastLabel} numberOfLines={1}>{r.label}</Text>
            <Text style={styles.pastCount}>{counts[r.id]}</Text>
            <NxIcon name="chevron" size={13} color={nx.faint} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const LINE = '#E7EAF0';

const styles = StyleSheet.create({
  road: { flexDirection: 'row', paddingTop: 10, paddingBottom: 9, borderRadius: 16, borderWidth: 1, borderColor: LINE, backgroundColor: nx.white, marginBottom: 14 },
  roadLine: { position: 'absolute', left: '12.5%', right: '12.5%' },
  dashes: { flex: 1, flexDirection: 'row', gap: 4, height: 2, overflow: 'hidden' },
  dash: { width: 5, height: 2, borderRadius: 1, flexShrink: 0 },
  stop: { flex: 1, minWidth: 0, alignItems: 'center', gap: 3 },
  // The ring around the open stop; the others keep the same room so nothing moves when the list changes.
  halo: { padding: 4, borderRadius: 999 },
  haloOn: { backgroundColor: '#FFE3E7' },
  node: { alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: LINE, backgroundColor: nx.white },
  nodeHover: { borderColor: '#F7CDD3', backgroundColor: nx.redSoft },
  nodeOn: { backgroundColor: nx.red, borderColor: nx.red },
  badge: { position: 'absolute', top: -2, right: -5, minWidth: 19, height: 19, paddingHorizontal: 4, borderRadius: 10, borderWidth: 1.5, borderColor: nx.red, backgroundColor: nx.white, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 10.5, fontWeight: '700', color: nx.ink, lineHeight: 14 },
  name: { fontSize: 10.5, fontWeight: '500', color: nx.text },
  nameSmall: { fontSize: 9.5, letterSpacing: -0.2 },
  nameOn: { color: nx.ink, fontWeight: '700' },
  empty: { alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1, borderColor: LINE, backgroundColor: nx.white },
  emptyInner: { width: '100%', maxWidth: 420, alignItems: 'center' },
  trip: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 7, marginHorizontal: 40, marginBottom: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  emptyTitle: { fontSize: 13, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  emptyText: { fontSize: 11.5, color: nx.muted, textAlign: 'center', lineHeight: 16, marginTop: 3 },
  // The button keeps its own width, in the middle.
  emptyAction: { alignItems: 'center', marginTop: 10 },
  pastTitle: { fontSize: 12, fontWeight: '600', color: nx.muted, marginBottom: 8 },
  pastList: { borderRadius: 14, borderWidth: 1, borderColor: LINE, backgroundColor: nx.white, overflow: 'hidden' },
  pastRow: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 54, paddingHorizontal: 12, paddingVertical: 10 },
  pastSplit: { borderTopWidth: 1, borderTopColor: '#F1F2F5' },
  pastTile: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  pastLabel: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: '600', color: nx.ink },
  pastCount: { fontSize: 15, fontWeight: '700', color: nx.ink },
});
