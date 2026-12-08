// The "Trip Road" top and empty list of My Trips: the five stages as stops on one dashed road, a pickup-to-drop picture when a
// list is empty, and shortcuts to the past trips so an empty page still leads somewhere.
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { colors } from '../../theme';
import { useWindowWidth } from '../../theme/responsive';
import type { Stage } from './logic';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const STOPS: { id: Stage; icon: IconName }[] = [
  { id: 'Accepted', icon: 'person-add' },
  { id: 'Upcoming', icon: 'calendar' },
  { id: 'On Trip', icon: 'car-sport' },
  { id: 'Completed', icon: 'flag' },
  { id: 'Cancelled', icon: 'close' },
];

/** A dashed line made of small bars (a one-sided dashed border is not drawn on every phone). */
const Dashes = ({ color }: { color: string }) => (
  <View style={s.dashes}>{Array.from({ length: 80 }, (_, i) => <View key={i} style={[s.dash, { backgroundColor: color }]} />)}</View>
);

/** The five stages as stops on a road. A stop shows its count only when it has bookings. */
export function StageRoad({ value, counts, onChange }: { value: Stage; counts: Record<Stage, number>; onChange: (s: Stage) => void }) {
  const xs = useWindowWidth() < 360;
  const node = xs ? 38 : 42;
  return (
    <View style={s.road} accessibilityRole="tablist">
      {/* From the middle of the first stop to the middle of the last. */}
      <View style={[s.roadLine, { top: 14 + node / 2 - 1 }]} pointerEvents="none"><Dashes color={colors.primaryBorder} /></View>
      {STOPS.map(({ id, icon }) => {
        const on = id === value;
        const n = counts[id];
        return (
          <Pressable key={id} onPress={() => onChange(id)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${id}, ${n}`}
            style={({ pressed }) => [s.stop, pressed && { opacity: 0.75 }]}>
            {({ hovered }: { pressed: boolean; hovered?: boolean }) => (
              <>
                <View style={[s.halo, on && s.haloOn]}>
                  <View style={[s.node, { width: node, height: node, borderRadius: node / 2 }, hovered && !on && { borderColor: colors.primaryBorder, backgroundColor: colors.primarySoft }, on && s.nodeOn]}>
                    <Ionicons name={icon} size={18} color={on ? colors.white : n ? colors.primary : colors.faint} />
                  </View>
                  {n ? <View style={s.badge}><Text style={s.badgeText}>{n > 99 ? '99+' : n}</Text></View> : null}
                </View>
                <Text style={[s.name, xs && s.nameSmall, on && s.nameOn]} numberOfLines={1}>{id}</Text>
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
    <View style={s.empty}>
      <View style={s.emptyInner}>
        <View style={s.trip}>
          <View style={[s.dot, { backgroundColor: '#16A34A' }]} />
          <Dashes color="#D9DEE5" />
          <Ionicons name="car-sport" size={21} color={colors.primary} />
          <Dashes color="#D9DEE5" />
          <View style={[s.dot, { backgroundColor: colors.primary }]} />
        </View>
        <Text style={s.emptyTitle}>{title}</Text>
        <Text style={s.emptyText}>{text}</Text>
        {action ? <View style={s.emptyAction}>{action}</View> : null}
      </View>
    </View>
  );
}

const PAST: { id: Stage; label: string; icon: IconName; fg: string; bg: string }[] = [
  { id: 'Completed', label: 'Completed trips', icon: 'checkmark-done', fg: colors.success, bg: colors.successSoft },
  { id: 'Cancelled', label: 'Cancelled trips', icon: 'close', fg: colors.primary, bg: colors.primarySoft },
];

/** One-tap rows to the finished and cancelled trips; a stage with none is left out. */
export function PastTrips({ counts, onChange }: { counts: Record<Stage, number>; onChange: (s: Stage) => void }) {
  const rows = PAST.filter((r) => counts[r.id] > 0);
  if (!rows.length) return null;
  return (
    <View style={{ marginTop: 18 }}>
      <Text style={s.pastTitle} accessibilityRole="header">Your past trips</Text>
      <View style={s.pastList}>
        {rows.map((r, i) => (
          <Pressable key={r.id} onPress={() => onChange(r.id)} accessibilityRole="button" accessibilityLabel={`${r.label}, ${counts[r.id]}`}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [s.pastRow, i > 0 && s.pastSplit, (pressed || hovered) && { backgroundColor: colors.bg }]}>
            <View style={[s.pastTile, { backgroundColor: r.bg }]}><Ionicons name={r.icon} size={17} color={r.fg} /></View>
            <Text style={s.pastLabel} numberOfLines={1}>{r.label}</Text>
            <Text style={s.pastCount}>{counts[r.id]}</Text>
            <Ionicons name="chevron-forward" size={15} color={colors.faint} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  road: { flexDirection: 'row', paddingTop: 10, paddingBottom: 9, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, marginBottom: 16 },
  roadLine: { position: 'absolute', left: '10%', right: '10%' },
  dashes: { flex: 1, flexDirection: 'row', gap: 4, height: 2, overflow: 'hidden' },
  dash: { width: 5, height: 2, borderRadius: 1, flexShrink: 0 },
  stop: { flex: 1, minWidth: 0, alignItems: 'center', gap: 3 },
  // The ring around the open stop; the others keep the same room so nothing moves when the stage changes.
  halo: { padding: 4, borderRadius: 999 },
  haloOn: { backgroundColor: '#FFE3E7' },
  node: { alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: colors.border, backgroundColor: colors.white },
  nodeOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  badge: { position: 'absolute', top: -2, right: -5, minWidth: 19, height: 19, paddingHorizontal: 4, borderRadius: 10, borderWidth: 1.5, borderColor: colors.primary, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 10.5, fontWeight: '700', color: colors.ink, lineHeight: 14 },
  name: { fontSize: 10.5, fontWeight: '500', color: colors.text },
  nameSmall: { fontSize: 9.5, letterSpacing: -0.2 },
  nameOn: { color: colors.ink, fontWeight: '700' },
  empty: { alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  emptyInner: { width: '100%', maxWidth: 420, alignItems: 'center' },
  trip: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 7, marginHorizontal: 40, marginBottom: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  emptyTitle: { fontSize: 13, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  emptyText: { fontSize: 11.5, color: colors.muted, textAlign: 'center', lineHeight: 16, marginTop: 3 },
  // The button keeps its own width, in the middle.
  emptyAction: { alignItems: 'center', marginTop: 10 },
  pastTitle: { fontSize: 12, fontWeight: '600', color: colors.muted, marginBottom: 8 },
  pastList: { borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, overflow: 'hidden' },
  pastRow: { flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: 54, paddingHorizontal: 12, paddingVertical: 10 },
  pastSplit: { borderTopWidth: 1, borderTopColor: colors.divider },
  pastTile: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  pastLabel: { flex: 1, minWidth: 0, fontSize: 13, fontWeight: '600', color: colors.ink },
  pastCount: { fontSize: 15, fontWeight: '700', color: colors.ink },
});
