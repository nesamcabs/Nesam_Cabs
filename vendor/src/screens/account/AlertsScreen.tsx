// Notifications: one clean white sheet per day. Every row is two lines (what happened and when; details and amount), so the
// list stays even; a longer notice opens out with its arrow. Unread rows have a red icon, a bolder title and a red dot.
// Tapping a row marks it read and opens the page it is about.
import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '../../components/kit/Text';
import { Page } from '../../components/shell/Page';
import { Empty } from '../../components/kit/core';
import { flash } from '../../components/kit/flash';
import { useInbox } from '../../context/Inbox';
import { markNotificationRead, markNotificationsRead } from '../../services/partnerNotifications';
import { CATEGORIES, CATEGORY_LABEL } from '../../utils/notificationModel';
import { byDay, noticeRow, noticeTime } from '../../utils/noticeRow';
import type { NotificationCategory, PartnerNotification } from '../../types/notifications';
import { openPage } from '../../navigation/openPage';
import { colors, fontFamily } from '../../theme';
import { useLayout } from '../../theme/responsive';

type Filter = NotificationCategory | 'all';

const ICONS: Record<NotificationCategory, React.ComponentProps<typeof Ionicons>['name']> = {
  bookings: 'car-outline',
  approvals: 'shield-checkmark-outline',
  trips: 'flag-outline',
  payments: 'wallet-outline',
  penalties: 'alert-circle-outline',
  general: 'notifications-outline',
};

export function AlertsScreen() {
  const { notifications } = useInbox();
  const [filter, setFilter] = useState<Filter>('all');
  const shown = filter === 'all' ? notifications : notifications.filter((n) => n.category === filter);
  const unread = (c: Filter) => notifications.filter((n) => !n.read && (c === 'all' || n.category === c)).length;
  const markAll = () => markNotificationsRead(notifications.filter((n) => !n.read).map((n) => n.id)).catch(() => flash('Could not mark them read. Check your connection.', 'error'));
  const tile = (id: Filter, label: string) => {
    const on = id === filter;
    const count = unread(id);
    return (
      <Pressable key={id} onPress={() => setFilter(id)} accessibilityRole="tab" accessibilityState={{ selected: on }}
        accessibilityLabel={count ? `${label}, ${count} unread` : label}
        style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.tab, id === 'all' ? styles.tabAll : styles.tabCell, hovered && !on && { backgroundColor: colors.primarySoft }, on && styles.tabOn]}>
        <Text style={[styles.tabCount, id === 'all' && styles.tabCountAll, !count && { color: colors.faint }, on && { color: colors.white }]}>{count}</Text>
        <Text style={[styles.tabText, on && { color: colors.white }]} numberOfLines={1}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <Page
      title="Notifications"
      action={unread('all') > 0 ? (
        <Pressable onPress={markAll} accessibilityRole="button" hitSlop={8} style={({ pressed }) => [styles.markAll, pressed && { opacity: 0.6 }]}>
          <Ionicons name="checkmark-done" size={16} color={colors.primary} />
          <Text style={styles.markAllText}>Mark all as read</Text>
        </Pressable>
      ) : undefined}
    >
      {/* All filters in view as one block: "All" tall on the left, the six kinds in two even rows, unread count over each name. */}
      <View style={styles.bar} accessibilityRole="tablist">
        {tile('all', 'All')}
        <View style={styles.cells}>
          {[CATEGORIES.slice(0, 3), CATEGORIES.slice(3)].map((row) => (
            <View key={row[0]} style={styles.cellRow}>{row.map((c) => tile(c, CATEGORY_LABEL[c]))}</View>
          ))}
        </View>
      </View>
      {shown.length === 0 ? <Empty icon="notifications-outline" title="No notifications" text="Updates from NESAM appear here." /> : (
        byDay(shown).map((group) => (
          <View key={group.day}>
            <Text style={styles.day} accessibilityRole="header">{group.day}</Text>
            <View style={styles.sheet}>
              {group.items.map((n, i) => <Row key={n.id} n={n} first={i === 0} />)}
            </View>
          </View>
        ))
      )}
    </Page>
  );
}

function Row({ n, first }: { n: PartnerNotification; first: boolean }) {
  const { wide } = useLayout();
  const [full, setFull] = useState(false);
  const row = noticeRow(n);
  const time = noticeTime(n.createdAtMs);
  // Only a notice without an amount can be too long for its two lines.
  const long = !row.amount && (row.detail.length > (wide ? 110 : 40) || row.title.length > (wide ? 80 : 30));
  const lines = full ? undefined : 1;
  const open = () => {
    if (!n.read) markNotificationRead(n.id).catch(() => undefined);
    openPage(n.ctaPage, n.bookingId || undefined);
  };
  return (
    <View>
      {first ? null : <View style={styles.rule} />}
      {n.imageUrl ? <Pressable onPress={open} accessible={false}><Image source={{ uri: n.imageUrl }} style={styles.picture} resizeMode="contain" /></Pressable> : null}
      <Pressable onPress={open} accessibilityRole="button"
        accessibilityLabel={[n.read ? '' : 'Unread', row.route ? `${n.title}, ${row.route.from} to ${row.route.to}` : row.title, row.detail, row.amount, time, n.ctaLabel].filter(Boolean).join(', ')}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.row, (pressed || hovered) && { backgroundColor: '#FFF7F8' }]}>
        <View style={[styles.icon, n.read && styles.iconRead]}>
          <Ionicons name={ICONS[n.category]} size={18} color={n.read ? colors.faint : colors.primary} />
        </View>
        <View style={styles.mid}>
          <View style={styles.line}>
            {row.route ? (
              // A long pickup is shortened first, so the destination stays readable.
              <View style={styles.route}>
                <Text style={[styles.title, styles.from, n.read && styles.titleRead]} numberOfLines={1}>{row.route.from}</Text>
                <Ionicons name="arrow-forward" size={12} color={colors.primary} />
                <Text style={[styles.title, styles.to, n.read && styles.titleRead]} numberOfLines={1}>{row.route.to}</Text>
              </View>
            ) : <Text style={[styles.title, styles.grow, n.read && styles.titleRead]} numberOfLines={lines}>{row.title}</Text>}
            <View style={styles.when}>
              {n.read ? null : <View style={styles.dot} />}
              <Text style={styles.time}>{time}</Text>
            </View>
          </View>
          <View style={styles.line}>
            <Text style={[styles.detail, styles.grow, long && { paddingRight: 28 }]} numberOfLines={lines}>{row.detail}</Text>
            {row.amount ? <Text style={styles.amount}>{row.amount}</Text> : null}
          </View>
        </View>
      </Pressable>
      {long ? (
        <Pressable onPress={() => setFull((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: full }} accessibilityLabel={full ? 'Show less' : 'Show full message'} hitSlop={8} style={styles.more}>
          <Ionicons name={full ? 'chevron-up' : 'chevron-down'} size={15} color={colors.primary} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  markAll: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 34 },
  markAllText: { fontFamily, fontSize: 12.5, fontWeight: '600', color: colors.primary },
  bar: { flexDirection: 'row', gap: 5, marginTop: 6, padding: 5, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 16 },
  tab: { alignItems: 'center', justifyContent: 'center', minHeight: 46, paddingHorizontal: 2, borderRadius: 11, backgroundColor: colors.subtle },
  tabAll: { width: 62 },
  tabCell: { flex: 1, minWidth: 0 },
  tabOn: { backgroundColor: colors.primary },
  cells: { flex: 1, minWidth: 0, gap: 5 },
  cellRow: { flexDirection: 'row', gap: 5 },
  tabText: { fontFamily, fontSize: 10.5, fontWeight: '600', color: colors.ink, lineHeight: 15 },
  tabCount: { fontFamily, fontSize: 14, fontWeight: '700', color: colors.primary, lineHeight: 19 },
  tabCountAll: { fontSize: 20, lineHeight: 27 },
  day: { fontFamily, fontSize: 11.5, fontWeight: '600', color: colors.muted, marginTop: 14, marginBottom: 7, marginHorizontal: 2 },
  sheet: { overflow: 'hidden', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 16 },
  rule: { height: 1, marginLeft: 59, backgroundColor: '#EEF0F4' },
  picture: { alignSelf: 'stretch', aspectRatio: 2, marginHorizontal: 12, marginTop: 12, borderRadius: 12 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 11, paddingVertical: 11, paddingHorizontal: 12 },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  iconRead: { backgroundColor: '#F3F4F6' },
  mid: { flex: 1, minWidth: 0, gap: 1 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, minHeight: 18 },
  grow: { flex: 1, minWidth: 0 },
  route: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  from: { flexShrink: 1, minWidth: 0 },
  to: { flexShrink: 0, maxWidth: '55%' },
  title: { fontFamily, fontSize: 12.5, fontWeight: '600', color: colors.ink, lineHeight: 18 },
  titleRead: { fontWeight: '500' },
  when: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 18 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.primary },
  time: { fontFamily, fontSize: 10, color: colors.muted },
  detail: { fontFamily, fontSize: 11, color: colors.muted, lineHeight: 18 },
  amount: { fontFamily, fontSize: 12.5, fontWeight: '700', color: colors.ink, lineHeight: 18 },
  more: { position: 'absolute', right: 10, bottom: 10, width: 22, height: 20, alignItems: 'center', justifyContent: 'center' },
});
