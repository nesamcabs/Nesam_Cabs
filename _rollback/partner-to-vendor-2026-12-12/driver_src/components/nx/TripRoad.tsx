// The top stage tabs and empty state for My Trips: full-word stacked count tabs and a NESAM-themed empty route card.
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon, type NxIconName } from './Icon';
import { NxStrip } from './NxStrip';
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

/** Style A Stacked Full-Word Stage Tabs: count on top, full stage name below inside a crisp segmented tray. */
export function StageRoad({ value, counts, onChange }: { value: TripStage; counts: Record<TripStage, number>; onChange: (s: TripStage) => void }) {
  const { narrow } = useLayout();
  return (
    <View style={styles.tray} accessibilityRole="tablist" accessibilityLabel="Trip list">
      {STOPS.map(({ id, label }) => {
        const on = id === value;
        const n = counts[id];
        return (
          <Pressable
            key={id}
            onPress={() => onChange(id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${label}, ${n}`}
            style={(s) => [styles.tab, on && styles.tabOn, !on && isHovered(s) && styles.tabHover, s.pressed && { opacity: 0.85 }]}
          >
            <Text style={[styles.count, n > 0 && styles.countHas, on && styles.countOn]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
              {n}
            </Text>
            <Text style={[styles.name, narrow && styles.nameSmall, on && styles.nameOn]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** What an empty list shows: a NESAM strip, a car between pickup and drop, what belongs here, and an optional action. */
export function EmptyRoad({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyStrip} pointerEvents="none"><NxStrip height={3} /></View>
      <View style={styles.emptyInner}>
        <View style={styles.trip}>
          <View style={[styles.dot, { backgroundColor: '#188557' }]} />
          <Dashes color="#D9DEE5" />
          <View style={styles.carBadge}>
            <NxIcon name="car" size={18} color={nx.red} />
          </View>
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

const LINE = '#E4E7EC';

const styles = StyleSheet.create({
  tray: {
    flexDirection: 'row',
    gap: 4,
    padding: 4,
    borderRadius: 13,
    backgroundColor: nx.page,
    borderWidth: 1,
    borderColor: '#E7EAF0',
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 2,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  tabHover: { backgroundColor: 'rgba(255, 255, 255, 0.65)' },
  tabOn: {
    backgroundColor: nx.white,
    borderColor: '#F7CDD3',
    shadowColor: '#162033',
    shadowOpacity: 0.05,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  count: { fontSize: 15, lineHeight: 19, fontWeight: '700', color: nx.faint },
  countHas: { color: nx.ink },
  countOn: { color: nx.red },
  name: { fontSize: 11, lineHeight: 14, fontWeight: '600', color: nx.text, marginTop: 2 },
  nameSmall: { fontSize: 10, letterSpacing: -0.2 },
  nameOn: { color: nx.red, fontWeight: '700' },
  empty: {
    overflow: 'hidden',
    alignItems: 'center',
    paddingTop: 22,
    paddingBottom: 18,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: LINE,
    backgroundColor: nx.white,
    shadowColor: '#162033',
    shadowOpacity: 0.05,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },
  emptyStrip: { position: 'absolute', top: 0, left: 0, right: 0 },
  emptyInner: { width: '100%', maxWidth: 420, alignItems: 'center' },
  trip: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 7, marginHorizontal: 32, marginBottom: 10 },
  carBadge: { width: 34, height: 26, borderRadius: 13, backgroundColor: nx.redSoft, borderWidth: 1, borderColor: '#FAD0D7', alignItems: 'center', justifyContent: 'center' },
  dashes: { flex: 1, flexDirection: 'row', gap: 4, height: 2, overflow: 'hidden' },
  dash: { width: 5, height: 2, borderRadius: 1, flexShrink: 0 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  emptyTitle: { fontSize: 14, fontWeight: '700', color: nx.ink, textAlign: 'center' },
  emptyText: { fontSize: 12, color: nx.muted, textAlign: 'center', lineHeight: 17, marginTop: 4 },
  emptyAction: { alignItems: 'center', marginTop: 12 },
});
