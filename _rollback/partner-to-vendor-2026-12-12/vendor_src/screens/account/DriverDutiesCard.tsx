// Profile → Driver duties: the partner's own switch for whether their drivers are shown NESAM duties at all. It looks like
// the Driver bidding switch under it; nothing to accept, so one tap changes it.
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { flash } from '../../components/kit/flash';
import { callFunction } from '../../services/callables';
import { colors } from '../../theme';
import { styles } from './DriverBiddingCard';

export function DriverDutiesCard({ enabled }: { enabled: boolean }) {
  const [busy, setBusy] = useState(false);

  const save = async (on: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await callFunction('setFleetDuties', { enabled: on });
      flash(on ? 'Driver duties are on. Your drivers can see duties.' : 'Driver duties are off.');
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Could not change it. Please try again.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={[styles.card, enabled && styles.cardOn]}>
      <Pressable
        style={styles.row}
        disabled={busy}
        onPress={() => void save(!enabled)}
        accessibilityRole="switch"
        accessibilityState={{ checked: enabled, busy }}
        accessibilityLabel="Driver duties"
      >
        <View style={[styles.icon, enabled && styles.iconOn]}>
          <Ionicons name="car-sport" size={15} color={enabled ? colors.white : colors.primary} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.title}>Driver duties</Text>
          <Text style={styles.sub}>{enabled ? 'On · your drivers see duties' : 'Off · your drivers see no duties'}</Text>
        </View>
        <View style={[styles.track, enabled && styles.trackOn]}>
          <View style={[styles.thumb, enabled && styles.thumbOn]} />
        </View>
      </Pressable>
    </View>
  );
}
