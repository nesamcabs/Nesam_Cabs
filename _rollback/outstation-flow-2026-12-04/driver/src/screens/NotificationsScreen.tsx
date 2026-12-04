// Notifications inbox: approvals, payments and penalties from NESAM. Booking and trip notices are not listed: they have
// their own pages (Bookings, My Trips). One white sheet per day; every row is two lines: what happened and when, then the
// key facts with the amount or how urgent it is on the right. A row with more to read opens out with its arrow (or a tap,
// when it leads to no other page). Unread rows have a red icon, a bolder title and a red dot.
import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../components/nx/Text';
import { useDriverData } from '../context/DriverData';
import { NxScreen } from '../components/nx/Shell';
import { useLayout } from '../components/nx/layout';
import { NxIcon, type NxIconName } from '../components/nx/Icon';
import { NxEmpty, isHovered } from '../components/nx/primitives';
import { useNow } from '../hooks/useNow';
import { markNotificationRead, markNotificationsRead } from '../services/driverService';
import { goTab } from '../navigation/navItems';
import { openNotificationTarget } from '../navigation/openNotification';
import { noticeRow } from '../utils/noticeRow';
import { CATEGORY_LABEL, INBOX_CATEGORIES, inInbox } from '../utils/notificationModel';
import { formatDate, formatTime12 } from '../utils/time';
import type { DriverNotification, NotificationCategory } from '../types/driver';
import { nx } from '../theme/nx';

type Filter = NotificationCategory | 'all';

const ICONS: Record<NotificationCategory, NxIconName> = {
  bookings: 'car',
  approvals: 'shield',
  trips: 'routePins',
  payments: 'wallet',
  penalties: 'alert',
  general: 'bell',
};

/** The sheets of the list, newest first: "Today", "Yesterday", then the date. The input is already newest first. */
function byDay(list: DriverNotification[], now: number): { day: string; items: DriverNotification[] }[] {
  const today = formatDate(now);
  const yesterday = formatDate(now - 24 * 3600000);
  const groups: { day: string; items: DriverNotification[] }[] = [];
  for (const item of list) {
    const date = item.createdAtMs > 0 ? formatDate(item.createdAtMs) : '';
    const day = !date ? 'Earlier' : date === today ? 'Today' : date === yesterday ? 'Yesterday' : date;
    const last = groups[groups.length - 1];
    if (last?.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}

export function NotificationsScreen() {
  const navigation = useNavigation();
  const { notifications: all, account } = useDriverData();
  const notifications = all.filter(inInbox);
  const fleet = !!account.driver.vendorId;
  const now = useNow(60000);
  const [filter, setFilter] = useState<Filter>('all');
  const shown = filter === 'all' ? notifications : notifications.filter((n) => n.category === filter);
  const unread = (c: Filter) => notifications.filter((n) => !n.read && (c === 'all' || n.category === c)).length;
  const total = unread('all');
  const back = () => (navigation.canGoBack() ? navigation.goBack() : goTab('Home'));

  const open = (n: DriverNotification) => {
    if (!n.read) markNotificationRead(n.id).catch(() => undefined);
    // A notice that points nowhere else is read right here.
    if (!n.ctaPage || n.ctaPage === 'notifications') return;
    openNotificationTarget(n.ctaPage, { tripId: n.bookingId || undefined, fleet });
  };

  const markAll = () => markNotificationsRead(notifications.filter((n) => !n.read).map((n) => n.id)).catch(() => undefined);

  const tile = (id: Filter, label: string) => {
    const on = id === filter;
    const count = unread(id);
    return (
      <Pressable
        key={id}
        onPress={() => setFilter(id)}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={count ? `${label}, ${count} unread` : label}
        style={(s) => [styles.tab, id === 'all' ? styles.tabAll : styles.tabCell, isHovered(s) && !on && { backgroundColor: nx.redSoft }, on && styles.tabOn]}
      >
        <Text style={[styles.tabCount, id === 'all' && styles.tabCountAll, !count && { color: nx.faint }, on && { color: nx.white }]}>{count}</Text>
        <Text style={[styles.tabText, on && { color: nx.white }]} numberOfLines={1}>{label}</Text>
      </Pressable>
    );
  };

  // "All" stands tall on the left; the other filters fill two even rows beside it.
  const half = Math.ceil(INBOX_CATEGORIES.length / 2);
  const rows = [INBOX_CATEGORIES.slice(0, half), INBOX_CATEGORIES.slice(half)];

  return (
    <NxScreen maxWidth={860}>
      <View style={styles.header}>
        <View style={[styles.headSide, { alignItems: 'flex-start' }]}>
          <Pressable onPress={back} hitSlop={6} accessibilityRole="button" accessibilityLabel="Back" style={(s) => [styles.back, isHovered(s) && { backgroundColor: nx.page }, s.pressed && { opacity: 0.8 }]}>
            <NxIcon name="back" size={16} color={nx.red} strokeWidth={2.2} />
          </Pressable>
        </View>
        <Text style={styles.heading} accessibilityRole="header" numberOfLines={1}>Notifications</Text>
        <View style={styles.headSide}>
          {total > 0 ? (
            <Pressable onPress={markAll} hitSlop={8} accessibilityRole="button" accessibilityLabel="Mark all as read" style={(s) => (isHovered(s) || s.pressed) && { opacity: 0.7 }}>
              <Text style={styles.readAll} numberOfLines={1}>Read all</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      <View style={styles.bar} accessibilityRole="tablist" accessibilityLabel="Notification categories">
        {tile('all', 'All')}
        <View style={styles.cells}>
          {rows.map((row) => (
            <View key={row[0]} style={styles.cellRow}>{row.map((c) => tile(c, CATEGORY_LABEL[c]))}</View>
          ))}
        </View>
      </View>
      {shown.length === 0 ? (
        <View style={{ marginTop: 14 }}>
          <NxEmpty icon="bell" title="No notifications" message="Updates on payments, approvals and penalties from NESAM will appear here." />
        </View>
      ) : (
        byDay(shown, now).map((g) => (
          <View key={g.day}>
            <Text style={styles.day} accessibilityRole="header">{g.day}</Text>
            <View style={styles.sheet}>
              {g.items.map((n, i) => <Row key={n.id} n={n} first={i === 0} onPress={() => open(n)} />)}
            </View>
          </View>
        ))
      )}
    </NxScreen>
  );
}

function Row({ n, first, onPress }: { n: DriverNotification; first: boolean; onPress: () => void }) {
  const { wide } = useLayout();
  const [full, setFull] = useState(false);
  const row = noticeRow(n);
  const ref = n.bookingCode || n.bookingId;
  const action = n.ctaLabel && n.ctaPage !== 'notifications' ? n.ctaLabel : '';
  const urgency = n.severity === 'critical' ? 'Urgent' : n.severity === 'warning' ? 'Important' : '';
  const leads = !!n.ctaPage && n.ctaPage !== 'notifications';
  // The arrow is there when the row does not already say everything: a shortened notice with no page of its own, or one
  // sent as it is that two lines cannot hold (or that carries a reference).
  const long = row.shortened ? !leads : !!ref || n.message.length > (wide ? 100 : 32) || n.title.length > (wide ? 80 : 30);
  const lines = full ? undefined : 1;
  const time = n.createdAtMs ? formatTime12(n.createdAtMs) : '';
  // An amount says enough by itself; otherwise the urgency stands in its place.
  const tag = row.amount ? '' : urgency;
  const press = () => {
    if (long && !leads) setFull((v) => !v);
    onPress();
  };
  return (
    <View>
      {first ? null : <View style={styles.rule} />}
      {n.imageUrl ? <Pressable onPress={press} accessible={false}><Image source={{ uri: n.imageUrl }} style={styles.picture} resizeMode="contain" /></Pressable> : null}
      <Pressable
        onPress={press}
        accessibilityRole="button"
        accessibilityLabel={[n.read ? '' : 'Unread', urgency, n.title, n.message, time, action].filter(Boolean).join(', ')}
        style={(s) => [styles.row, (s.pressed || isHovered(s)) && { backgroundColor: '#FFF7F8' }]}
      >
        <View style={[styles.icon, n.read && styles.iconRead]}>
          <NxIcon name={ICONS[n.category]} size={17} color={n.read ? nx.faint : nx.red} />
        </View>
        <View style={styles.mid}>
          <View style={styles.line}>
            <Text style={[styles.title, styles.grow, n.read && styles.titleRead]} numberOfLines={full ? undefined : 2}>{row.title}</Text>
            <View style={styles.when}>
              {n.read ? null : <View style={styles.dot} />}
              <Text style={styles.time}>{time}</Text>
            </View>
          </View>
          <View style={[styles.line, long && { paddingRight: 22 }]}>
            <Text style={[styles.detail, styles.grow]} numberOfLines={lines}>{full ? n.message : row.detail}</Text>
            {row.amount ? <Text style={styles.amount}>{row.amount}</Text> : null}
            {tag ? <Text style={[styles.tag, tag === 'Important' && styles.tagSoft]}>{tag}</Text> : null}
          </View>
          {full && ref ? <Text style={styles.ref}>Ref. {ref}</Text> : null}
        </View>
      </Pressable>
      {long ? (
        <Pressable onPress={() => setFull((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: full }} accessibilityLabel={full ? 'Show less' : 'Show full message'} hitSlop={8} style={styles.more}>
          <View style={{ transform: [{ rotate: full ? '-90deg' : '90deg' }] }}>
            <NxIcon name="chevron" size={13} color={nx.red} strokeWidth={2.2} />
          </View>
        </Pressable>
      ) : null}
    </View>
  );
}

const CARD_LINE = '#E7EAF0';

const styles = StyleSheet.create({
  // Equal sides keep the heading in the middle.
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  headSide: { width: 64, alignItems: 'flex-end', justifyContent: 'center' },
  back: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: CARD_LINE, backgroundColor: nx.white },
  heading: { flex: 1, minWidth: 0, fontSize: 18, lineHeight: 24, fontWeight: '700', letterSpacing: -0.4, textAlign: 'center', color: nx.ink },
  readAll: { fontSize: 12, fontWeight: '700', color: nx.red },
  bar: { flexDirection: 'row', gap: 5, padding: 5, backgroundColor: nx.white, borderWidth: 1, borderColor: CARD_LINE, borderRadius: 16 },
  tab: { alignItems: 'center', justifyContent: 'center', minHeight: 46, paddingHorizontal: 2, borderRadius: 11, backgroundColor: nx.page },
  tabAll: { width: 62 },
  tabCell: { flex: 1, minWidth: 0 },
  tabOn: { backgroundColor: nx.red },
  cells: { flex: 1, minWidth: 0, gap: 5 },
  cellRow: { flexDirection: 'row', gap: 5 },
  tabText: { fontSize: 10.5, fontWeight: '600', color: nx.ink, lineHeight: 15 },
  tabCount: { fontSize: 14, fontWeight: '700', color: nx.red, lineHeight: 19 },
  tabCountAll: { fontSize: 20, lineHeight: 27 },
  day: { fontSize: 11.5, fontWeight: '600', color: nx.muted, marginTop: 14, marginBottom: 7, marginHorizontal: 2 },
  sheet: { overflow: 'hidden', backgroundColor: nx.white, borderWidth: 1, borderColor: CARD_LINE, borderRadius: 16 },
  rule: { height: 1, marginLeft: 59, backgroundColor: '#EEF0F4' },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 11, paddingVertical: 11, paddingHorizontal: 12 },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: nx.redSoft },
  iconRead: { backgroundColor: '#F3F4F6' },
  mid: { flex: 1, minWidth: 0, gap: 1 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, minHeight: 18 },
  grow: { flex: 1, minWidth: 0 },
  title: { fontSize: 12.5, fontWeight: '600', color: nx.ink, lineHeight: 18 },
  titleRead: { fontWeight: '500' },
  when: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 18 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: nx.red },
  time: { fontSize: 10, color: nx.muted },
  detail: { fontSize: 11, color: nx.muted, lineHeight: 18 },
  amount: { fontSize: 12.5, fontWeight: '700', color: nx.ink, lineHeight: 18 },
  tag: { overflow: 'hidden', paddingHorizontal: 7, borderRadius: 9, fontSize: 9.5, fontWeight: '700', lineHeight: 18, color: nx.red, backgroundColor: nx.redSoft },
  tagSoft: { color: nx.amber, backgroundColor: nx.amberSoft },
  ref: { fontSize: 10, lineHeight: 16, color: nx.faint },
  picture: { alignSelf: 'stretch', aspectRatio: 2, marginHorizontal: 12, marginTop: 12, borderRadius: 12 },
  more: { position: 'absolute', right: 8, bottom: 10, width: 22, height: 20, alignItems: 'center', justifyContent: 'center' },
});
