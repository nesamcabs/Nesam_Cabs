// The phone bottom bar: flat white with a hairline on top. The selected tab gets a short red line above it and a filled red
// icon; the others are grey outlines. Drive sits in the middle. The sidebar on wider screens is in AppFrame.
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { useDriverData } from '../../context/DriverData';
import { goTab, navItemsFor, navOwner, type NavItem } from '../../navigation/navItems';
import type { TabName } from '../../navigation/types';
import { nx } from '../../theme/nx';

type IconName = keyof typeof Ionicons.glyphMap;

/** [not selected, selected] */
const ICONS: Partial<Record<TabName, [IconName, IconName]>> = {
  Marketplace: ['calendar-outline', 'calendar'],
  Trip: ['map-outline', 'map'],
  Local: ['car-sport-outline', 'car-sport'],
  Earnings: ['wallet-outline', 'wallet'],
  Profile: ['person-outline', 'person'],
};

/** Drive sits in the middle of the phone bar (just left of it when the tabs are even); the sidebar keeps its own order. */
function driveInMiddle(items: NavItem[]) {
  const drive = items.find((i) => i.id === 'Local');
  if (!drive) return items;
  const others = items.filter((i) => i !== drive);
  const at = Math.floor(others.length / 2);
  return [...others.slice(0, at), drive, ...others.slice(at)];
}

export function PhoneTabBar({ route }: { route: string }) {
  const { account, upcomingTrips, unreadCount, autoOrBike } = useDriverData();
  const insets = useSafeAreaInsets();
  // Overview has no slot on phones. The wallet and the notifications are on the Profile page, which shows their unread count.
  const items = driveInMiddle(navItemsFor(!!account.driver.vendorId, autoOrBike).filter((i) => i.phone));
  const owner = navOwner(route);
  return (
    <View
      style={[styles.bar, { paddingBottom: 6 + insets.bottom, paddingLeft: 4 + insets.left, paddingRight: 4 + insets.right }]}
      accessibilityRole="tablist"
      accessibilityLabel="Mobile pages"
    >
      {items.map((item) => {
        const active = owner === item.id;
        const color = active ? nx.red : nx.muted;
        const count = item.id === 'Trip' ? upcomingTrips.length : item.id === 'Profile' ? unreadCount : 0;
        return (
          <Pressable
            key={item.id}
            onPress={() => goTab(item.id)}
            style={({ pressed }) => [styles.item, pressed && { opacity: 0.7 }]}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={count ? `${item.label}, ${count}` : item.label}
          >
            {active ? <View style={styles.line} /> : null}
            <View>
              <Ionicons name={ICONS[item.id]![active ? 1 : 0]} size={24} color={color} />
              {count ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{count > 9 ? '9+' : count}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.label, active && styles.labelActive, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', backgroundColor: nx.white, borderTopWidth: 1, borderTopColor: '#E7E9EE' },
  item: { flex: 1, minWidth: 0, minHeight: 62, alignItems: 'center', justifyContent: 'center', gap: 5, paddingTop: 4 },
  line: { position: 'absolute', top: -1, width: 34, height: 3, borderBottomLeftRadius: 3, borderBottomRightRadius: 3, backgroundColor: nx.red },
  label: { fontSize: 11, lineHeight: 15, fontWeight: '500' },
  labelActive: { fontWeight: '600' },
  badge: { position: 'absolute', top: -5, right: -10, minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, backgroundColor: nx.red, borderWidth: 1.5, borderColor: nx.white, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 9, lineHeight: 12, fontWeight: '700', color: nx.white },
});
