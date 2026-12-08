// Side views of the three things a driver can register. Ionicons has no motorbike or auto-rickshaw, so they are drawn here.
import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';

const ART = {
  bike: { path: 'M9 22l8-8M17 14c4-4 9-3 12 0l-4 7h-8l-2-4zM7 11h9l3 3M39 22L32 7h-5M33 10h5v3M25 21h6l4-8', wheels: [[9, 22, 7], [39, 22, 7]] },
  auto: { path: 'M6.5 25H4V13c0-6 4-9 10-9h12c5 0 7 2 9 5l9 13v3h-1M15 25h21M17 4v21M28 4v13h12.5M4 17h13', wheels: [[10.7, 25, 4.2], [40, 25.5, 3.4]] },
  cab: { path: 'M9 24H4v-5c0-3 2-4 5-4.5L14 9c1-1 2-1.5 3-1.5h13c1.5 0 2.5.5 3.5 1.5l5 5.5c4 .5 5.5 2 5.5 5V24h-5M17 24h14M12 15h27M24 8v7M20 7V3.5h8V7', wheels: [[13, 24, 4], [35, 24, 4]] },
} as const;

export function KindIcon({ kind, color, width = 40 }: { kind: keyof typeof ART; color: string; width?: number }) {
  const art = ART[kind];
  return (
    <Svg width={width} height={(width * 32) / 48} viewBox="0 0 48 32" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d={art.path} />
      {art.wheels.map(([cx, cy, r]) => <Circle key={cx} cx={cx} cy={cy} r={r} />)}
    </Svg>
  );
}
