// "Extra at actual cost" on the trip's fare card: one red strip, its heading on the red and the charges side by side in a
// white row, each an icon over a short name (and its amount, when one is fixed).
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import type { TripDetails } from '../../types/driver';
import { formatINR } from '../../utils/format';
import { nx } from '../../theme/nx';

type Line = NonNullable<TripDetails['fareLines']>[number];

const SHORT: Record<string, string> = { waiting: 'Waiting', toll: 'Toll', parking: 'Parking', stateTax: 'State tax', hill: 'Hill' };

function ChargeIcon({ kind }: { kind: string }) {
  const line = { stroke: nx.red, strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  return (
    <Svg width={16} height={16} viewBox="0 0 24 24">
      {kind === 'waiting' ? (
        <>
          <Circle cx={12} cy={13} r={8} {...line} />
          <Path d="M12 9v4l3 2M9 2h6" {...line} />
        </>
      ) : kind === 'toll' ? (
        <Path d="M4 21V6h4v15M3 21h18M8 9h13v4H8M12 9l-2 4M17 9l-2 4" {...line} />
      ) : kind === 'parking' ? (
        <>
          <Rect x={3} y={3} width={18} height={18} rx={5} {...line} />
          <Path d="M9.5 17V7H13a3 3 0 0 1 0 6H9.5" {...line} />
        </>
      ) : kind === 'stateTax' ? (
        <Path d="M6 2h9l4 4v16H6zM15 2v4h4M9 11h7M9 15h7M9 19h4" {...line} />
      ) : kind === 'hill' ? (
        <Path d="M2 20 9 7l4 7 3-4 6 10z" {...line} />
      ) : (
        <Path d="M7 5h11M7 9h11M7 5h3a4 4 0 0 1 0 8H7l8 7" {...line} />
      )}
    </Svg>
  );
}

export function ExtraChargesStrip({ lines }: { lines: Line[] }) {
  return (
    <View style={styles.strip}>
      <Text style={styles.title} accessibilityRole="header">+ Extra at actual cost</Text>
      <View style={styles.row}>
        {lines.map((l) => (
          <View key={l.key} style={styles.cell} accessible accessibilityLabel={`${l.label}${l.amount ? ` ${formatINR(l.amount)}` : ''}`}>
            <ChargeIcon kind={l.key} />
            <Text style={styles.name} numberOfLines={2}>{SHORT[l.key] ?? l.label}</Text>
            {l.amount ? <Text style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>{formatINR(l.amount)}</Text> : null}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { marginTop: 8, paddingHorizontal: 3, paddingBottom: 3, borderRadius: 12, backgroundColor: nx.red },
  title: { paddingVertical: 4, fontSize: 11, lineHeight: 15, fontWeight: '700', color: nx.white, textAlign: 'center' },
  row: { flexDirection: 'row', justifyContent: 'center', paddingVertical: 6, borderRadius: 10, backgroundColor: nx.white },
  cell: { flex: 1, minWidth: 0, alignItems: 'center', gap: 2, paddingHorizontal: 1 },
  name: { fontSize: 9.5, lineHeight: 12, fontWeight: '600', color: nx.tripInk, textAlign: 'center' },
  amount: { fontSize: 10, lineHeight: 13, fontWeight: '700', color: nx.red },
});
