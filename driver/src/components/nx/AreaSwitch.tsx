// The Local | Outstation switch over a trip page; each side shows how many it holds.
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxIcon } from './Icon';
import { DUTY_AREAS, type DutyArea } from '../../utils/dutyArea';
import { nx } from '../../theme/nx';

export function AreaSwitch({ value, counts, onChange }: { value: DutyArea; counts: Record<DutyArea, number>; onChange: (a: DutyArea) => void }) {
  return (
    <View style={styles.areas} accessibilityRole="tablist" accessibilityLabel="Local or Outstation">
      {DUTY_AREAS.map((id) => {
        const on = id === value;
        return (
          <Pressable key={id} onPress={() => onChange(id)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${id}, ${counts[id]}`}
            style={(s) => [styles.area, on && styles.areaOn, s.pressed && { opacity: 0.85 }]}>
            <NxIcon name={id === 'Local' ? 'pin' : 'map'} size={15} color={on ? nx.white : nx.red} strokeWidth={2} />
            <Text style={[styles.text, on && { color: nx.white }]} numberOfLines={1}>{id}</Text>
            <View style={[styles.count, on && { backgroundColor: nx.white }]}>
              <Text style={styles.countText}>{counts[id] > 99 ? '99+' : counts[id]}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  areas: { flexDirection: 'row', gap: 4, padding: 4, marginBottom: 10, backgroundColor: nx.white, borderWidth: 1, borderColor: '#F7CDD3', borderRadius: 13 },
  area: { flex: 1, minWidth: 0, minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 10 },
  areaOn: { backgroundColor: nx.red },
  text: { flexShrink: 1, fontSize: 12.5, fontWeight: '700', color: nx.ink },
  count: { minWidth: 20, alignItems: 'center', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 10, backgroundColor: nx.redSoft },
  countText: { fontSize: 10, lineHeight: 14, fontWeight: '700', color: nx.red },
});
