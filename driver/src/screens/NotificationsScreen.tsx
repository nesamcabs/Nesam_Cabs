// Notifications inbox: approvals, payments and penalties from NESAM, with category filters, grouped by day. Booking and
// trip notices are not listed: they have their own pages (Bookings, My Trips). Each notice is a small ticket: a stub in its
// colour with the time, then the message. Opening one marks it read and goes to the page it is about.
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Text } from '../components/nx/Text';
import { useDriverData } from '../context/DriverData';
import { NxScreen } from '../components/nx/Shell';
import { NxIcon } from '../components/nx/Icon';
import { NxEmpty, isHovered } from '../components/nx/primitives';
import { useNow } from '../hooks/useNow';
import { markNotificationRead, markNotificationsRead } from '../services/driverService';
import { goTab } from '../navigation/navItems';
import { openNotificationTarget } from '../navigation/openNotification';
import { CATEGORY_LABEL, INBOX_CATEGORIES, TONE_COLORS, inInbox, toneOf } from '../utils/notificationModel';
import { formatTime12 } from '../utils/time';
import type { DriverNotification, NotificationCategory } from '../types/driver';
import { nx } from '../theme/nx';

type Period = 'Today' | 'Yesterday' | 'Earlier';
const PERIODS: Period[] = ['Today', 'Yesterday', 'Earlier'];
const dayKey = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

function periodOf(ms: number, now: number): Period {
  if (!ms) return 'Earlier';
  if (dayKey(ms) === dayKey(now)) return 'Today';
  return dayKey(ms) === dayKey(now - 24 * 3600000) ? 'Yesterday' : 'Earlier';
}

export function NotificationsScreen() {
  const navigation = useNavigation();
  const { notifications: all, account } = useDriverData();
  const notifications = all.filter(inInbox);
  const fleet = !!account.driver.vendorId;
  const now = useNow(60000);
  const [filter, setFilter] = useState<NotificationCategory | 'all'>('all');
  const shown = filter === 'all' ? notifications : notifications.filter((n) => n.category === filter);
  const unread = (c: NotificationCategory | 'all') => notifications.filter((n) => !n.read && (c === 'all' || n.category === c)).length;
  const total = unread('all');
  const back = () => (navigation.canGoBack() ? navigation.goBack() : goTab('Home'));

  const open = (n: DriverNotification) => {
    if (!n.read) markNotificationRead(n.id).catch(() => undefined);
    // A notice that points nowhere else is read right here.
    if (!n.ctaPage || n.ctaPage === 'notifications') return;
    openNotificationTarget(n.ctaPage, { tripId: n.bookingId || undefined, fleet });
  };

  const markAll = () => markNotificationsRead(notifications.filter((n) => !n.read).map((n) => n.id)).catch(() => undefined);

  const groups = PERIODS.map((period) => ({ period, items: shown.filter((n) => periodOf(n.createdAtMs, now) === period) })).filter((g) => g.items.length > 0);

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
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs} contentContainerStyle={styles.tabsRow} accessibilityRole="tablist" accessibilityLabel="Notification categories">
        {(['all', ...INBOX_CATEGORIES] as const).map((c) => {
          const on = c === filter;
          const name = c === 'all' ? 'All' : CATEGORY_LABEL[c];
          const count = unread(c);
          return (
            <Pressable
              key={c}
              onPress={() => setFilter(c)}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={count ? `${name}, ${count} unread` : name}
              style={(s) => [styles.tab, on ? styles.tabOn : isHovered(s) && { backgroundColor: nx.page }]}
            >
              <View>
                <Text style={[styles.tabText, on && styles.tabTextOn]} numberOfLines={1}>{name}</Text>
                {count ? <View style={[styles.tabDot, on && { backgroundColor: nx.white }]} /> : null}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      {shown.length === 0 ? (
        <NxEmpty icon="bell" title="No notifications" message="Updates on payments, approvals and penalties from NESAM will appear here." />
      ) : (
        groups.map((g) => (
          <View key={g.period} style={styles.group}>
            <View style={styles.groupHead}>
              <Text style={styles.groupTitle} accessibilityRole="header">{g.period}</Text>
              <View style={styles.groupRule} />
              <Text style={styles.groupCount}>{g.items.length}</Text>
            </View>
            {g.items.map((n) => (
              <NoticeCard key={n.id} n={n} dated={g.period === 'Earlier'} onPress={() => open(n)} />
            ))}
          </View>
        ))
      )}
    </NxScreen>
  );
}

/** The stub's two lines: the time, or for an older notice its day with the time under it. */
function stubLines(ms: number, dated: boolean): [string, string] {
  if (!ms) return ['', ''];
  const time = formatTime12(new Date(ms));
  if (dated) return [new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' }), time];
  const [clock = '', half = ''] = time.split(' ');
  return [clock, half];
}

function NoticeCard({ n, dated, onPress }: { n: DriverNotification; dated: boolean; onPress: () => void }) {
  const name = toneOf(n);
  const tone = TONE_COLORS[name];
  const ref = n.bookingCode || n.bookingId;
  const action = n.ctaLabel && n.ctaPage !== 'notifications' ? n.ctaLabel : '';
  const urgency = n.severity === 'critical' ? 'Urgent' : n.severity === 'warning' ? 'Important' : '';
  const [first, second] = stubLines(n.createdAtMs, dated);
  return (
    <Pressable
      style={(s) => [styles.card, !n.read && styles.cardUnread, isHovered(s) && styles.cardHover, s.pressed && { opacity: 0.92 }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${n.title}. ${n.message}${n.read ? '' : '. Unread'}`}
    >
      <View style={[styles.stub, { backgroundColor: name === 'neutral' ? NEUTRAL_STUB : tone.bg }]}>
        <Text style={[styles.stubFirst, { color: tone.text }]} numberOfLines={1}>{first}</Text>
        <Text style={[styles.stubSecond, { color: tone.text }]} numberOfLines={1}>{second}</Text>
      </View>
      <View style={styles.tear} pointerEvents="none">
        <View style={styles.tearDashes}>{DASHES.map((i) => <View key={i} style={styles.tearDash} />)}</View>
        <View style={[styles.notch, { top: -8 }, !n.read && styles.notchUnread]} />
        <View style={[styles.notch, { bottom: -8 }, !n.read && styles.notchUnread]} />
      </View>
      <View style={styles.body}>
        <View style={styles.top}>
          <Text style={[styles.category, { color: tone.text }]} numberOfLines={1}>{CATEGORY_LABEL[n.category]}</Text>
          {urgency ? (
            <View style={[styles.tag, { backgroundColor: tone.bg, borderColor: tone.border }]}>
              <Text style={[styles.tagText, { color: tone.text }]}>{urgency}</Text>
            </View>
          ) : null}
          {action ? (
            <View style={styles.action}>
              <Text style={styles.actionText} numberOfLines={1}>{action}</Text>
              <NxIcon name="chevron" size={11} color={nx.red} strokeWidth={2.2} />
            </View>
          ) : null}
        </View>
        <View style={styles.titleRow}>
          {!n.read ? <View style={styles.dot} /> : null}
          <Text style={[styles.title, n.read && styles.titleRead]}>{n.title}</Text>
        </View>
        {n.message ? <Text style={styles.message}>{n.message}</Text> : null}
        {ref ? <Text style={styles.ref} numberOfLines={1}>Ref. {ref}</Text> : null}
      </View>
    </Pressable>
  );
}

const CARD_LINE = '#E4E7EC';
const NEUTRAL_STUB = '#F2F4F7';
const DASHES = [0, 1, 2, 3, 4, 5, 6];

const styles = StyleSheet.create({
  // Equal sides keep the heading in the middle.
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  headSide: { width: 64, alignItems: 'flex-end', justifyContent: 'center' },
  back: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: CARD_LINE, backgroundColor: nx.white },
  heading: { flex: 1, minWidth: 0, fontSize: 18, lineHeight: 24, fontWeight: '700', letterSpacing: -0.4, textAlign: 'center', color: nx.ink },
  readAll: { fontSize: 12, fontWeight: '700', color: nx.red },
  // All five categories fit a phone in one row; a very narrow one scrolls.
  tabs: { flexGrow: 0, marginBottom: 13, borderRadius: 14, borderWidth: 1, borderColor: CARD_LINE, backgroundColor: nx.white },
  tabsRow: { flexGrow: 1, gap: 2, padding: 4 },
  tab: { flexGrow: 1, minHeight: 36, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  tabOn: { backgroundColor: nx.red },
  tabText: { fontSize: 11.5, fontWeight: '600', textAlign: 'center', color: nx.text },
  tabTextOn: { fontWeight: '700', color: nx.white },
  tabDot: { position: 'absolute', top: -1, right: -6, width: 6, height: 6, borderRadius: 3, backgroundColor: nx.red },
  group: { marginBottom: 7 },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 7 },
  groupTitle: { fontSize: 12, fontWeight: '700', letterSpacing: -0.1, color: nx.ink },
  groupRule: { flex: 1, height: 1, backgroundColor: nx.line },
  groupCount: { minWidth: 20, paddingHorizontal: 6, fontSize: 10, lineHeight: 18, fontWeight: '700', textAlign: 'center', overflow: 'hidden', borderRadius: 10, color: nx.text, backgroundColor: '#E9ECF1' },
  card: { flexDirection: 'row', backgroundColor: nx.white, borderWidth: 1, borderColor: CARD_LINE, borderRadius: 12, overflow: 'hidden', marginBottom: 7 },
  cardUnread: { borderColor: '#F0B8C4' },
  cardHover: { borderColor: '#C9CFDA' },
  stub: { width: 54, alignItems: 'center', justifyContent: 'center', paddingVertical: 6, paddingHorizontal: 2 },
  stubFirst: { fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: -0.2, textAlign: 'center' },
  stubSecond: { fontSize: 8.5, lineHeight: 12, fontWeight: '600', textAlign: 'center' },
  tear: { width: 0, zIndex: 1 },
  tearDashes: { position: 'absolute', top: 8, bottom: 8, left: -0.75, width: 1.5, justifyContent: 'space-between' },
  tearDash: { width: 1.5, height: 3, borderRadius: 1, backgroundColor: '#CDD3DC' },
  notch: { position: 'absolute', left: -5, width: 10, height: 10, borderRadius: 5, borderWidth: 1, borderColor: CARD_LINE, backgroundColor: nx.page },
  notchUnread: { borderColor: '#F0B8C4' },
  body: { flex: 1, minWidth: 0, justifyContent: 'center', paddingVertical: 7, paddingLeft: 12, paddingRight: 10 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 15 },
  category: { flexShrink: 1, fontSize: 8.5, lineHeight: 13, fontWeight: '700', letterSpacing: 0.7, textTransform: 'uppercase' },
  tag: { paddingHorizontal: 6, borderRadius: 999, borderWidth: 1 },
  tagText: { fontSize: 8.5, lineHeight: 12, fontWeight: '700' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: nx.red },
  title: { flexShrink: 1, fontSize: 12, lineHeight: 17, fontWeight: '700', letterSpacing: -0.1, color: nx.ink },
  titleRead: { fontWeight: '600' },
  message: { fontSize: 10.5, lineHeight: 15, color: nx.text },
  ref: { fontSize: 9.5, lineHeight: 14, color: nx.muted },
  action: { marginLeft: 'auto', flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 1 },
  actionText: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: nx.red },
});
