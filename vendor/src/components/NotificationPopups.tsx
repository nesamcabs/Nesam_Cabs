import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Text } from './kit/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NotificationCategory, PartnerNotification } from '../types/notifications';
import { CATEGORY_LABEL, TONE_COLORS, toneOf } from '../utils/notificationModel';
import { parseDutyNotice, type DutyNotice } from '../utils/dutyNotice';
import { noticeRow } from '../utils/noticeRow';
import { pickupLabel, townOf } from './kit/format';
import { NesamStrip } from './kit/NesamStrip';
import { playTone } from '../services/notificationService';
import { formatDateTime12 } from '../utils/time';
import { colors } from '../theme';
import { StyledNoticePopup } from './StyledNoticePopup';

/** A notification older than this is history, not news — it never pops up. */
const FRESH_MS = 5 * 60 * 1000;
const MAX_VISIBLE = 3;

const ICONS: Record<NotificationCategory, React.ComponentProps<typeof Ionicons>['name']> = {
  bookings: 'car-sport-outline', approvals: 'checkmark-circle-outline', trips: 'navigate-outline', payments: 'wallet-outline', penalties: 'warning-outline', general: 'notifications-outline',
};

/**
 * A colour-coded popup for every new notification, with a tone per type: new trip,
 * approval/confirmation, general. Quiet inbox entries pop up too, as in the driver app;
 * what was already there when the app opened does not. Critical alerts stay until dismissed.
 */
export function NotificationPopups({ notifications, onOpen, onRead }: { notifications: PartnerNotification[]; onOpen: (n: PartnerNotification) => void; onRead: (n: PartnerNotification) => void }) {
  const seen = useRef<Set<string> | null>(null);
  const [popups, setPopups] = useState<{ key: string; n: PartnerNotification }[]>([]);

  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(notifications.map((n) => n.id));
      return;
    }
    const fresh = notifications.filter((n) => !seen.current!.has(n.id));
    fresh.forEach((n) => seen.current!.add(n.id));
    const now = Date.now();
    const show = fresh.filter((n) => !n.read && !n.popupStyle && !n.popupOff && now - (n.createdAtMs || now) < FRESH_MS);
    if (!show.length) return;
    setPopups((cur) => [...cur, ...show.map((n) => ({ key: `${n.id}-${now}`, n }))].slice(-8));
    const lead = show.find((n) => n.severity === 'critical') ?? show[0]!;
    // A new trip and a critical alert ring twice, so they are not missed.
    playTone(lead.sound, lead.severity === 'critical' || lead.sound === 'new_booking' ? 2 : 1);
  }, [notifications]);

  const visible = popups.slice(-MAX_VISIBLE);
  const close = (key: string) => setPopups((cur) => cur.filter((p) => p.key !== key));
  const styled = <StyledNoticePopup notifications={notifications} brand="NESAM PARTNER" onRead={onRead} />;
  if (!visible.length) return styled;

  return (
    <>
    {styled}
    <SafeAreaView style={styles.wrap} pointerEvents="box-none" edges={['top']}>
      {visible.map((p) => (
        <PopupCard
          key={p.key}
          n={p.n}
          onClose={() => close(p.key)}
          onAct={() => {
            close(p.key);
            onRead(p.n);
            onOpen(p.n);
          }}
        />
      ))}
    </SafeAreaView>
    </>
  );
}

/** A duty in the notification, set out as on its card: the route and payout, then the pickup time, car and fuel. */
function DutyBody({ d }: { d: DutyNotice }) {
  const from = townOf(pickupLabel(d.from));
  const to = townOf(d.to);
  const cng = d.fuel === 'CNG';
  return (
    <View style={styles.duty}>
      <View style={styles.dutyTop}>
        <View style={styles.route} accessible accessibilityLabel={`${from} to ${to}`}>
          <View style={styles.routeLine} />
          <View style={styles.stop}><View style={[styles.dot, styles.dotFrom]} /><Text style={styles.place} numberOfLines={1}>{from}</Text></View>
          <View style={styles.stop}><View style={[styles.dot, styles.dotTo]} /><Text style={styles.place} numberOfLines={1}>{to}</Text></View>
        </View>
        <View style={styles.pay} accessible accessibilityLabel={`Payout ${d.payout}`}>
          <Text style={styles.payLabel}>PAYOUT</Text>
          <Text style={styles.payValue} numberOfLines={1}>{d.payout}</Text>
        </View>
      </View>
      <View style={styles.chips}>
        {d.time ? (
          <View style={styles.chip}>
            <Ionicons name="time-outline" size={11} color="#2F5BD3" />
            {/* The year is left off: a duty just published is for the days ahead. */}
            <Text style={styles.chipText} numberOfLines={1}>{d.time} • {d.date.replace(/ \d{4}$/, '')}</Text>
          </View>
        ) : null}
        {d.vehicle ? (
          <View style={[styles.chip, styles.chipCar]}>
            <Ionicons name="car-outline" size={11} color="#334155" />
            <Text style={styles.chipText} numberOfLines={1}>{d.vehicle}</Text>
          </View>
        ) : null}
        {d.fuel ? (
          <View style={[styles.chip, cng ? styles.cng : styles.diesel]}>
            {cng ? <Ionicons name="leaf-outline" size={11} color="#047857" /> : <MaterialCommunityIcons name="gas-station-outline" size={12} color="#B45309" />}
            <Text style={[styles.chipText, { color: cng ? '#047857' : '#B45309' }]} numberOfLines={1}>{d.fuel}</Text>
          </View>
        ) : null}
      </View>
      {d.note ? <Text style={styles.note}>{d.note}</Text> : null}
    </View>
  );
}

/** The message without what the card already shows: the booking code is the REF below, and the button says where to dispute. */
function shortMessage(message: string, code?: string): string {
  const text = message.replace(/\s*You can read and dispute it on Penalties\.?/i, '');
  return (code ? text.split(` · ${code}`).join('') : text).trim().replace(/\.$/, '');
}

function PopupCard({ n, onClose, onAct }: { n: PartnerNotification; onClose: () => void; onAct: () => void }) {
  const tone = TONE_COLORS[toneOf(n)];
  const critical = n.severity === 'critical';
  const duty = parseDutyNotice(n.message);
  const code = n.bookingCode || n.bookingId;
  useEffect(() => {
    if (n.severity === 'critical') return undefined;
    const t = setTimeout(onClose, n.severity === 'warning' ? 12000 : 8000);
    return () => clearTimeout(t);
  }, [n.severity, onClose]);
  // Anything but a duty is one small row, as in the driver app: tap it or the button to go there.
  if (!duty) {
    const row = noticeRow(n);
    const route = row.route ? `${row.route.from} → ${row.route.to} · ` : '';
    return (
      <View style={[styles.card, styles.row, critical && { borderColor: tone.border }]} accessibilityRole={critical ? 'alert' : undefined}>
        <View style={[styles.rowIcon, { backgroundColor: tone.bg }]}>
          <Ionicons name={critical ? 'alert-circle-outline' : ICONS[n.category]} size={15} color={tone.bar} />
        </View>
        <Pressable onPress={onAct} style={styles.heading} accessible={false}>
          <Text style={styles.title} numberOfLines={1}>{row.amount ? `${row.title} · ${row.amount}` : row.title}</Text>
          <Text style={styles.rowDetail} numberOfLines={1}>{route}{shortMessage(row.detail, code)}</Text>
        </Pressable>
        <Pressable onPress={onAct} hitSlop={5} style={({ pressed }) => [styles.rowCta, { backgroundColor: tone.bar }, pressed && styles.pressed]} accessibilityRole="button">
          <Text style={styles.ctaText} numberOfLines={1}>{n.ctaLabel}</Text>
        </Pressable>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Dismiss notification" hitSlop={8} style={styles.rowClose}>
          <Ionicons name="close" size={12} color="#6F7785" />
        </Pressable>
      </View>
    );
  }
  return (
    <View style={[styles.card, critical && { borderColor: tone.border, borderWidth: 1.5 }]} accessibilityRole={critical ? 'alert' : undefined}>
      <NesamStrip />
      <View style={styles.content}>
        <View style={styles.top}>
          <View style={[styles.icon, { backgroundColor: tone.bg, borderColor: tone.border }]}>
            <Ionicons name={critical ? 'alert-circle-outline' : ICONS[n.category]} size={15} color={tone.bar} />
          </View>
          <View style={styles.heading}>
            <Text style={styles.title} numberOfLines={1}>{n.title}</Text>
            <Text style={styles.meta} numberOfLines={1}>
              <Text style={[styles.kind, { color: tone.bar }]}>{critical ? 'CRITICAL' : CATEGORY_LABEL[n.category].toUpperCase()}</Text>
              {`  •  ${n.createdAtMs ? formatDateTime12(new Date(n.createdAtMs)) : 'Just now'}`}
            </Text>
          </View>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Dismiss notification" hitSlop={10} style={styles.close}>
            <Ionicons name="close" size={14} color="#6F7785" />
          </Pressable>
        </View>

        <DutyBody d={duty} />

        <View style={styles.foot}>
          <View style={styles.refBox}>
            {code ? <Text style={styles.ref} numberOfLines={1}>{code}</Text> : null}
          </View>
          <Pressable onPress={onAct} hitSlop={5} style={({ pressed }) => [styles.cta, { backgroundColor: tone.bar }, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.ctaText} numberOfLines={1}>{n.ctaLabel}</Text>
            <Ionicons name="arrow-forward" size={12} color={colors.white} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const shadow = Platform.select({ web: { boxShadow: '0 14px 34px rgba(15,23,42,0.22)' } as object, default: { shadowColor: '#0F172A', shadowOpacity: 0.24, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 10 } });

const styles = StyleSheet.create({
  // Centred and no wider than a phone, so on a desktop it stays a popup instead of a band across the page.
  wrap: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 12, paddingTop: 6, gap: 6, alignItems: 'center', zIndex: 50 },
  card: { width: '100%', maxWidth: 340, borderRadius: 13, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: colors.white, overflow: 'hidden', ...shadow },
  content: { paddingHorizontal: 9, paddingTop: 7, paddingBottom: 7, gap: 6 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  icon: { width: 27, height: 27, borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  heading: { flex: 1, minWidth: 0 },
  title: { fontSize: 12.5, fontWeight: '700', color: '#0F172A', letterSpacing: -0.2, lineHeight: 16 },
  meta: { fontSize: 9.5, lineHeight: 13, color: '#7A8494' },
  kind: { fontSize: 9.5, fontWeight: '700', letterSpacing: 0.7 },
  close: { width: 22, height: 22, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F4F5F7', alignSelf: 'flex-start' },
  row: { maxWidth: 330, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7, paddingHorizontal: 8, borderRadius: 14 },
  rowIcon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  rowDetail: { fontSize: 10.5, lineHeight: 14, color: '#6F7785' },
  rowCta: { alignItems: 'center', justifyContent: 'center', minHeight: 26, paddingHorizontal: 10, borderRadius: 13 },
  rowClose: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F4F5F7' },
  duty: { gap: 5, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 10, borderWidth: 1, borderColor: '#E9ECF1', backgroundColor: '#FBFCFD' },
  dutyTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  route: { flex: 1, minWidth: 0, gap: 1 },
  routeLine: { position: 'absolute', left: 3, top: 11, bottom: 11, width: 2, borderRadius: 1, backgroundColor: '#F2B8C1' },
  stop: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 8, height: 8, borderRadius: 4, borderWidth: 1.5 },
  dotFrom: { backgroundColor: '#16A34A', borderColor: '#D3F5E0' },
  dotTo: { backgroundColor: colors.primary, borderColor: '#FDDDE2' },
  place: { flex: 1, minWidth: 0, fontSize: 12, fontWeight: '700', color: '#0F172A', letterSpacing: -0.2, lineHeight: 16 },
  pay: { alignItems: 'center', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, borderWidth: 1, borderColor: '#BFE9D0', backgroundColor: '#ECFBF2', flexShrink: 0 },
  payLabel: { fontSize: 9.5, fontWeight: '700', letterSpacing: 0.5, lineHeight: 13, color: '#15803D' },
  payValue: { fontSize: 13.5, fontWeight: '700', color: '#0F172A', letterSpacing: -0.3, lineHeight: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 19, paddingHorizontal: 5, borderRadius: 6, borderWidth: 1, borderColor: '#DCE4F5', backgroundColor: '#F5F8FF' },
  chipCar: { borderColor: '#E2E6EC', backgroundColor: colors.white, flexShrink: 1 },
  cng: { borderColor: '#6EE7B7', backgroundColor: '#ECFDF3' },
  diesel: { borderColor: '#FDBA74', backgroundColor: '#FFF7ED' },
  chipText: { fontSize: 9.5, lineHeight: 13, fontWeight: '700', color: '#1F2937' },
  note: { fontSize: 10.5, fontWeight: '600', color: '#92520A' },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  refBox: { flex: 1, minWidth: 0 },
  ref: { fontSize: 9.5, lineHeight: 13, fontWeight: '600', color: '#7A8494' },
  cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 27, paddingHorizontal: 11, borderRadius: 8 },
  ctaText: { color: colors.white, fontWeight: '700', fontSize: 11 },
  pressed: { opacity: 0.88, transform: [{ scale: 0.98 }] },
});
