// The phones a partner's own account, or one of its fleet drivers, is signed in on. The partner may log one or all of
// them out (functions/src/deviceControl.ts); NESAM can switch that off. Limits and blocking are the office's.
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './kit/Text';
import { Sheet } from './ui';
import { Btn, Notice, Small } from './kit/core';
import { flash } from './kit/flash';
import { callFunction } from '../services/callables';
import { colors, fontFamily } from '../theme';

interface Phone { id: string; name: string; appVersion: string; lastAt: number; current: boolean }

const when = (ms: number) => new Date(ms).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const message = (e: unknown) => (e instanceof Error ? e.message : 'Not done. Please try again.');

export function LoginDevicesSheet({ role, accountId, name, onClose }: { role: 'driver' | 'vendor'; accountId: string; name?: string; onClose: () => void }) {
  const [phones, setPhones] = useState<Phone[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () => callFunction<unknown, { devices: Phone[] }>('listDevices', { role, accountId })
      .then((r) => { setPhones(r.devices); setError(''); })
      .catch((e: unknown) => setError(message(e))),
    [role, accountId],
  );
  useEffect(() => { void load(); }, [load]);

  const logOut = (what: { deviceId: string } | { all: true }, question: string) => Alert.alert('Log out?', question, [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Log out', style: 'destructive', onPress: () => {
        setBusy(true);
        callFunction('logoutDevices', { role, accountId, ...what })
          .then(() => { flash('Phone logged out.'); return load(); })
          .catch((e: unknown) => setError(message(e)))
          .finally(() => setBusy(false));
      },
    },
  ]);

  // On the partner's own list, "all" keeps the phone in hand.
  const others = (phones ?? []).filter((p) => !p.current);

  return (
    <Sheet visible onClose={onClose} title="Login devices" centeredTitle>
      <View style={s.body}>
        {name ? <Small style={s.centre}>{name}</Small> : null}
        {error ? <Notice tone="amber" title="Login devices" text={error} /> : null}
        {!phones && !error ? <Small style={s.centre}>Loading…</Small> : null}
        {phones && !phones.length ? <Small style={s.centre}>No phone has reported yet. It appears after the app is updated and opened.</Small> : null}
        {(phones ?? []).map((p) => (
          <View key={p.id} style={s.row}>
            <Ionicons name="phone-portrait-outline" size={18} color={colors.primary} />
            <View style={s.text}>
              <Text style={s.name} numberOfLines={1}>{p.name}</Text>
              <Small>{p.current ? 'This phone' : `Last used ${when(p.lastAt)}`}</Small>
            </View>
            {p.current ? null : <Btn small kind="danger" title="Log out" disabled={busy} onPress={() => logOut({ deviceId: p.id }, `${p.name} will have to sign in again with OTP.`)} />}
          </View>
        ))}
        {others.length > 1 ? (
          <Btn full icon="log-out-outline" title={role === 'vendor' ? 'Log out all other phones' : 'Log out all phones'} busy={busy}
            onPress={() => logOut({ all: true }, 'Each of these phones will have to sign in again with OTP.')} />
        ) : null}
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  body: { gap: 10 },
  centre: { textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: '#EEF0F3', borderRadius: 12, padding: 12 },
  text: { flex: 1, minWidth: 0 },
  name: { fontFamily, fontSize: 13.5, lineHeight: 20, fontWeight: '600', color: colors.ink },
});
