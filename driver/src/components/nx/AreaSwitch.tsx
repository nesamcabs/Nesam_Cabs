// The Local | Outstation tabs along the top of the Earnings sheet; each side shows how many it holds.
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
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
            <Text style={[styles.text, on && { color: nx.ink }]} numberOfLines={1}>{id}</Text>
            <View style={styles.count}>
              <Text style={styles.countText}>{counts[id] > 99 ? '99+' : counts[id]}</Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  areas: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#E8EBF0' },
  area: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  areaOn: { borderBottomColor: nx.red },
  text: { flexShrink: 1, fontSize: 12.5, fontWeight: '700', color: nx.muted },
  count: { minWidth: 20, alignItems: 'center', paddingHorizontal: 5, paddingVertical: 1, borderRadius: 10, backgroundColor: nx.redSoft },
  countText: { fontSize: 10, lineHeight: 14, fontWeight: '700', color: nx.red },
});
