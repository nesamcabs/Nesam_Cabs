// The phone bottom bar: a white bar whose top line rises round a red Drive button in the middle, with 3D pictures.
// The pictures are exported from assets/tabbar/source (240 px, transparent). The sidebar on wider screens is in AppFrame.
import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, View, useWindowDimensions, type ImageSourcePropType, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { Text } from './Text';
import { useDriverData } from '../../context/DriverData';
import { goTab, navItemsFor, navOwner, type NavItem } from '../../navigation/navItems';
import type { TabName } from '../../navigation/types';
import { nx } from '../../theme/nx';

const PICTURES: Partial<Record<TabName, ImageSourcePropType>> = {
  Marketplace: require('../../../assets/tabbar/bookings.png'),
  Trip: require('../../../assets/tabbar/trips.png'),
  Local: require('../../../assets/tabbar/drive.png'),
  Earnings: require('../../../assets/tabbar/earnings.png'),
  Profile: require('../../../assets/tabbar/profile.png'),
};

const HUMP = 22; // how far the middle rises above the bar
const BAR = 66;
const HEIGHT = HUMP + BAR + 4; // 4: room for the shadow
const CORNER = 28;
const SIDE = 8;
const INK = '#222B45';

/** Drive sits in the middle of the phone bar (just left of it when the tabs are even); the sidebar keeps its own order. */
function driveInMiddle(items: NavItem[]) {
  const drive = items.find((i) => i.id === 'Local');
  if (!drive) return items;
  const others = items.filter((i) => i !== drive);
  const at = Math.floor(others.length / 2);
  return [...others.slice(0, at), drive, ...others.slice(at)];
}

/** A rounded bar whose top edge rises in one smooth hill centred on `cx`. */
function barPath(w: number, cx: number) {
  const top = HUMP;
  const bottom = HUMP + BAR;
  return (
    `M${CORNER} ${top}H${cx - 58}C${cx - 38} ${top} ${cx - 34} 1 ${cx} 1C${cx + 34} 1 ${cx + 38} ${top} ${cx + 58} ${top}` +
    `H${w - CORNER}A${CORNER} ${CORNER} 0 0 1 ${w} ${top + CORNER}V${bottom - CORNER}A${CORNER} ${CORNER} 0 0 1 ${w - CORNER} ${bottom}` +
    `H${CORNER}A${CORNER} ${CORNER} 0 0 1 0 ${bottom - CORNER}V${top + CORNER}A${CORNER} ${CORNER} 0 0 1 ${CORNER} ${top}Z`
  );
}

export function PhoneTabBar({ route }: { route: string }) {
  const { account, upcomingTrips, unreadCount, autoOrBike } = useDriverData();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const [measured, setMeasured] = useState(0);
  // Overview has no slot on phones. The wallet and the notifications are on the Profile page, which shows their unread count.
  const items = driveInMiddle(navItemsFor(!!account.driver.vendorId, autoOrBike).filter((i) => i.phone));
  const owner = navOwner(route);
  const width = measured || screen.width - SIDE * 2 - insets.left - insets.right;
  const driveAt = Math.max(0, items.findIndex((i) => i.id === 'Local'));
  const shape = barPath(width, (width / items.length) * (driveAt + 0.5));
  return (
    <View style={[styles.wrap, { paddingBottom: 6 + insets.bottom, paddingLeft: SIDE + insets.left, paddingRight: SIDE + insets.right }]}>
      <View style={styles.bar} onLayout={(e: LayoutChangeEvent) => setMeasured(e.nativeEvent.layout.width)}>
        <Svg width={width} height={HEIGHT} style={StyleSheet.absoluteFill} pointerEvents="none">
          <Path d={shape} fill="#1B2238" fillOpacity={0.035} transform="translate(0, 4)" />
          <Path d={shape} fill="#1B2238" fillOpacity={0.05} transform="translate(0, 2)" />
          <Path d={shape} fill={nx.white} stroke="#E6E8F2" strokeWidth={1} />
        </Svg>
        <View style={styles.row} accessibilityRole="tablist" accessibilityLabel="Mobile pages">
          {items.map((item, index) => {
            const active = owner === item.id;
            const drive = item.id === 'Local';
            const count = item.id === 'Trip' ? upcomingTrips.length : item.id === 'Profile' ? unreadCount : 0;
            // A thin line between two ordinary neighbours; none beside the Drive button.
            const divided = index > 0 && !drive && items[index - 1].id !== 'Local';
            return (
              <Pressable
                key={item.id}
                onPress={() => goTab(item.id)}
                style={({ pressed }) => [styles.item, pressed && { opacity: 0.7 }]}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={count ? `${item.label}, ${count}` : item.label}
              >
                {divided ? <View style={styles.divider} /> : null}
                {active && !drive ? <View style={styles.selected} /> : null}
                <Image source={PICTURES[item.id]!} style={drive ? styles.drivePicture : styles.picture} resizeMode="contain" fadeDuration={0} accessibilityIgnoresInvertColors />
                {count ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{count > 9 ? '9+' : count}</Text>
                  </View>
                ) : null}
                <Text style={[styles.label, drive && styles.driveLabel, { color: active ? nx.red : INK }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: nx.page, paddingTop: 2 },
  bar: { height: HEIGHT },
  row: { flexDirection: 'row', height: HEIGHT },
  item: { flex: 1, minWidth: 0, height: HEIGHT },
  divider: { position: 'absolute', left: 0, top: HUMP + 17, width: 1, height: 32, backgroundColor: '#E3E5EF' },
  selected: { position: 'absolute', left: 3, right: 3, top: HUMP + 4, height: BAR - 8, borderRadius: 24, backgroundColor: '#FDE7EC' },
  picture: { position: 'absolute', alignSelf: 'center', top: HUMP + 6, width: 36, height: 36 },
  drivePicture: { position: 'absolute', alignSelf: 'center', top: 4, width: 58, height: 58 },
  label: { position: 'absolute', left: 0, right: 0, top: HUMP + 43, textAlign: 'center', fontSize: 11.5, lineHeight: 17, fontWeight: '700' },
  driveLabel: { top: HUMP + 45 },
  badge: { position: 'absolute', top: HUMP + 3, left: '50%', marginLeft: 8, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, backgroundColor: nx.muted, borderWidth: 1.5, borderColor: nx.white, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 9.5, fontWeight: '800', color: nx.white },
});
