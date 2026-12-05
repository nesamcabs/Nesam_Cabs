// The Drive page's duty in hand ("Time Notch"): the pickup day and time hang from the panel's top edge in a green
// notch, and under it the route is stacked, pickup over drop, joined by a short line.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { Text } from './Text';
import { nx } from '../../theme/nx';

const EAR = 14;

/** The curve that joins the notch to the panel's edge. */
function Ear({ right }: { right?: boolean }) {
  return (
    <Svg width={EAR} height={EAR}>
      <Path d={right ? 'M14 0 H0 V14 C0 6.27 6.27 0 14 0 Z' : 'M0 0 H14 V14 C14 6.27 7.73 0 0 0 Z'} fill={nx.green} />
    </Svg>
  );
}

export function TimeNotch({ day, time }: { day: string; time: string }) {
  return (
    <View style={styles.hang}>
      <Ear />
      <View style={styles.notch} accessible accessibilityLabel={`Pickup ${day} ${time}`}>
        <Text style={styles.day}>{day}</Text>
        <Text style={styles.time}>{time}</Text>
      </View>
      <Ear right />
    </View>
  );
}

/** A rental has no drop: `to` is empty and only the pickup shows. */
export function DutyRoute({ label, running, from, to }: { label: string; running: boolean; from: string; to: string }) {
  return (
    <View style={styles.route}>
      <Text style={[styles.label, running && { color: nx.green }]}>{label}</Text>
      <Text style={styles.place} numberOfLines={2}>{from}</Text>
      {to ? (
        <>
          <View style={styles.join}>
            <Svg width={2} height={20}>
              <Defs>
                <LinearGradient id="dutyJoin" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={nx.green} stopOpacity="0" />
                  <Stop offset="1" stopColor={nx.green} stopOpacity="1" />
                </LinearGradient>
              </Defs>
              <Rect width={2} height={20} rx={1} fill="url(#dutyJoin)" />
            </Svg>
          </View>
          <Text style={styles.place} numberOfLines={2}>{to}</Text>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  hang: { flexDirection: 'row', alignSelf: 'center', alignItems: 'flex-start' },
  notch: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: nx.green, paddingHorizontal: 18, paddingTop: 6, paddingBottom: 8, borderBottomLeftRadius: 18, borderBottomRightRadius: 18 },
  day: { fontSize: 11.5, lineHeight: 18, fontWeight: '600', color: nx.white },
  time: { fontSize: 13.5, lineHeight: 18, fontWeight: '800', color: nx.white },
  route: { alignItems: 'center', marginTop: 12 },
  label: { fontSize: 11, fontWeight: '600', color: nx.muted, marginBottom: 6 },
  place: { fontSize: 23, lineHeight: 30, fontWeight: '700', color: nx.ink, letterSpacing: -0.6, textAlign: 'center' },
  join: { height: 28, alignItems: 'center', justifyContent: 'center' },
});
