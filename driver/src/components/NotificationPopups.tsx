import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './nx/Text';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { DriverNotification } from '../types/driver';
import { CATEGORY_LABEL, TONE_COLORS, toneOf } from '../utils/notificationModel';
import { playTone } from '../services/notificationService';
import { formatDateTime12 } from '../utils/time';
import { NxIcon, type NxIconName } from './nx/Icon';
import { NxStrip } from './nx/NxStrip';
import { nx } from '../theme/nx';

/** A notification older than this is history, not news — it never pops up. */
const FRESH_MS = 5 * 60 * 1000;
const MAX_VISIBLE = 3;
const ICONS: Record<DriverNotification['category'], NxIconName> = { bookings: 'car', approvals: 'check', trips: 'navigate', payments: 'wallet', penalties: 'alert', general: 'bell' };
/** A duty that was on the ride request this recently is not announced again by its late notice. */
const ASKED_MS = 60 * 1000;

/** What the ride request (components/IncomingRequest) is asking: the duties that ring there, and whether one is on screen. */
export interface RideRequests {
  open: boolean;
  duties: string[];
}
export const NO_REQUESTS: RideRequests = { open: false, duties: [] };

/** "New trip available" for an open duty (a duty already given to this driver leads to their trip instead). */
const isNewDuty = (n: DriverNotification) => n.category === 'bookings' && n.ctaPage === 'marketplace' && !!n.bookingId;

/**
 * Colour-coded popups for important new events, with a tone per type: new trip,
 * approval/confirmation, general. Quiet inbox entries and everything that was
 * already there when the app opened never pop up. Critical alerts stay until dismissed.
 * A duty that rings on the ride request has no popup or tone of its own, and the other popups wait until the request closes.
 */
export function NotificationPopups({ notifications, requests = NO_REQUESTS, onOpen, onRead }: { notifications: DriverNotification[]; requests?: RideRequests; onOpen: (n: DriverNotification) => void; onRead: (n: DriverNotification) => void }) {
  const seen = useRef<Set<string> | null>(null);
  const askedAt = useRef(new Map<string, number>());
  const [popups, setPopups] = useState<{ key: string; n: DriverNotification }[]>([]);

  useEffect(() => {
    const { duties } = requests;
    if (!duties.length) return undefined;
    const mark = () => duties.forEach((id) => askedAt.current.set(id, Date.now()));
    mark();
    return mark;
  }, [requests]);

  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(notifications.map((n) => n.id));
      return;
    }
    const fresh = notifications.filter((n) => !seen.current!.has(n.id));
    fresh.forEach((n) => seen.current!.add(n.id));
    const now = Date.now();
    const asked = (n: DriverNotification) => isNewDuty(n) && (requests.duties.includes(n.bookingId) || now - (askedAt.current.get(n.bookingId) ?? 0) < ASKED_MS);
    const show = fresh.filter((n) => !n.read && n.popup && now - (n.createdAtMs || now) < FRESH_MS && !asked(n));
    if (!show.length) return;
    setPopups((cur) => [...cur, ...show.map((n) => ({ key: `${n.id}-${now}`, n }))].slice(-8));
    const lead = show.find((n) => n.severity === 'critical') ?? show[0]!;
    playTone(lead.sound, lead.severity === 'critical' ? 2 : 1);
  }, [notifications, requests]);

  // A popup that came just before its duty rang is dropped for good.
  const repeats = (p: { n: DriverNotification }) => isNewDuty(p.n) && requests.duties.includes(p.n.bookingId);
  if (popups.some(repeats)) setPopups(popups.filter((p) => !repeats(p)));
  const visible = requests.open ? [] : popups.filter((p) => !repeats(p)).slice(-MAX_VISIBLE);
  const close = (key: string) => setPopups((cur) => cur.filter((p) => p.key !== key));
  if (!visible.length) return null;

  return (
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
  );
}

function PopupCard({ n, onClose, onAct }: { n: DriverNotification; onClose: () => void; onAct: () => void }) {
  const tone = TONE_COLORS[toneOf(n)];
  const critical = n.severity === 'critical';
  useEffect(() => {
    if (n.severity === 'critical') return undefined;
    const t = setTimeout(onClose, n.severity === 'warning' ? 12000 : 8000);
    return () => clearTimeout(t);
  }, [n.severity, onClose]);
  return (
    <View style={[styles.card, critical && { borderColor: tone.border, borderWidth: 1.5 }]} accessibilityRole={critical ? 'alert' : undefined}>
      <NxStrip />
      <View style={styles.content}>
        <View style={styles.top}>
          <View style={[styles.icon, { backgroundColor: tone.bg, borderColor: tone.border }]}>
            <NxIcon name={critical ? 'alert' : ICONS[n.category]} size={15} color={tone.bar} />
          </View>
          <View style={styles.heading}>
            <Text style={styles.title} numberOfLines={1}>{n.title}</Text>
            <Text style={styles.meta} numberOfLines={1}>
              <Text style={[styles.kind, { color: tone.bar }]}>{critical ? 'CRITICAL' : CATEGORY_LABEL[n.category].toUpperCase()}</Text>
              {`  •  ${n.createdAtMs ? formatDateTime12(new Date(n.createdAtMs)) : 'Just now'}`}
            </Text>
          </View>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Dismiss notification" hitSlop={10} style={styles.close}>
            <NxIcon name="close" size={12} color="#6F7785" strokeWidth={2.2} />
          </Pressable>
        </View>
        <Text style={styles.message}>{n.message}</Text>
        <View style={styles.foot}>
          <View style={styles.refBox}>
            {n.bookingCode || n.bookingId ? <Text style={styles.ref} numberOfLines={1}>Ref {n.bookingCode || n.bookingId}</Text> : null}
          </View>
          <Pressable onPress={onAct} hitSlop={5} style={({ pressed }) => [styles.cta, { backgroundColor: tone.bar }, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.ctaText} numberOfLines={1}>{n.ctaLabel}</Text>
            <NxIcon name="arrow" size={12} color={nx.white} strokeWidth={2.2} />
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
  card: { width: '100%', maxWidth: 340, borderRadius: 13, borderWidth: 1, borderColor: '#E4E7EC', backgroundColor: nx.white, overflow: 'hidden', ...shadow },
  content: { paddingHorizontal: 9, paddingTop: 7, paddingBottom: 7, gap: 6 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  icon: { width: 27, height: 27, borderRadius: 9, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  heading: { flex: 1, minWidth: 0 },
  title: { fontSize: 12.5, fontWeight: '700', color: '#0F172A', letterSpacing: -0.2, lineHeight: 16 },
  meta: { fontSize: 9.5, lineHeight: 13, color: '#7A8494' },
  kind: { fontSize: 8.5, fontWeight: '700', letterSpacing: 0.7 },
  close: { width: 22, height: 22, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F4F5F7', alignSelf: 'flex-start' },
  message: { fontSize: 11.5, lineHeight: 16, color: '#334155' },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  refBox: { flex: 1, minWidth: 0 },
  ref: { fontSize: 9.5, lineHeight: 13, fontWeight: '600', color: '#7A8494' },
  cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 27, paddingHorizontal: 11, borderRadius: 8 },
  ctaText: { color: nx.white, fontWeight: '700', fontSize: 11 },
  pressed: { opacity: 0.88, transform: [{ scale: 0.98 }] },
});
