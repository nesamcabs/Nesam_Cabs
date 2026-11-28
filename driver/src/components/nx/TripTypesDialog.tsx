// The car button on the Drive page: every trip type with its own on / off switch. A type that is off is not offered to this
// driver on this phone (context/DriverData filters the open duties). A warning shows only when every type is off.
import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';
import { NxDialog } from './Dialog';
import { NxIcon, type NxIconName } from './Icon';
import { NxButton, NxInfo, nxText } from './primitives';
import { updateDrivePrefs, useDrivePrefs } from '../../services/drivePrefs';
import { TRIP_NAMES } from '../../utils/tripName';
import { nx } from '../../theme/nx';

const ABOUT: Record<string, { icon: NxIconName; note: string }> = {
  Local: { icon: 'pin', note: 'Pickup and drop in one city' },
  Rental: { icon: 'clock', note: 'Hourly packages' },
  'One Way': { icon: 'arrow', note: 'Outstation drop' },
  'Round Trip': { icon: 'refresh', note: 'Outstation, there and back' },
  Multicity: { icon: 'map', note: 'A tour through several cities' },
  Airport: { icon: 'navigate', note: 'Airport pickup and drop' },
};

interface Props {
  driverId: string;
  onClose: () => void;
}

export function TripTypesDialog({ driverId, onClose }: Props) {
  const saved = useDrivePrefs(driverId).off;
  /** The switches as changed here and not yet saved; null until one is touched. */
  const [draft, setDraft] = useState<string[] | null>(null);
  const off = draft ?? saved;
  const changed = TRIP_NAMES.some((name) => off.includes(name) !== saved.includes(name));
  const flip = (name: string) => setDraft(off.includes(name) ? off.filter((x) => x !== name) : [...off, name]);
  // Nothing changes until Save; closing the dialog any other way leaves the switches as they were.
  const done = () => {
    if (changed) void updateDrivePrefs(driverId, (p) => ({ ...p, off }));
    onClose();
  };
  return (
    <NxDialog visible onClose={onClose} hideHeader title="Trip types" footer={<NxButton title={changed ? 'Save' : 'Done'} icon={changed ? 'check' : undefined} onPress={done} />}>
      {TRIP_NAMES.map((name, i) => {
        const on = !off.includes(name);
        return (
          <Pressable
            key={name}
            onPress={() => flip(name)}
            style={({ pressed }) => [styles.row, i === 0 && { borderTopWidth: 0 }, pressed && { opacity: 0.8 }]}
            accessibilityRole="switch"
            accessibilityState={{ checked: on }}
            accessibilityLabel={`${name} trips`}
          >
            <View style={[styles.icon, on && styles.iconOn]}>
              <NxIcon name={ABOUT[name]!.icon} size={17} color={on ? nx.green : nx.muted} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.name}>{name}</Text>
              <Text style={nxText.small}>{ABOUT[name]!.note}</Text>
            </View>
            <View style={[styles.track, on && styles.trackOn]}>
              <View style={[styles.thumb, on && styles.thumbOn]} />
            </View>
          </Pressable>
        );
      })}
      {off.length >= TRIP_NAMES.length ? <NxInfo tone="amber" style={{ marginTop: 12 }}>Every trip type is off, so no new duties will show.</NxInfo> : null}
    </NxDialog>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderTopWidth: StyleSheet.hairlineWidth, borderColor: nx.line },
  icon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.page },
  iconOn: { backgroundColor: nx.greenSoft },
  name: { fontSize: 14, fontWeight: '700', color: nx.ink },
  track: { width: 48, height: 28, borderRadius: 14, padding: 3, backgroundColor: '#CBD2DC', justifyContent: 'center' },
  trackOn: { backgroundColor: nx.green },
  thumb: { width: 22, height: 22, borderRadius: 11, backgroundColor: nx.white },
  thumbOn: { alignSelf: 'flex-end' },
});
