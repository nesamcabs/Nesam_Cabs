import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { NotificationRecord } from "../types";
import { subscribeAdminNotifications, markAdminNotificationRead, markAllAdminNotificationsRead, dismissAdminNotification } from "../services/adminNotificationService";
import { CATEGORIES, CATEGORY_LABEL, TONE_CLASSES, categoryOf, createdMs, ctaLabelOf, severityOf, soundOf, targetOf, toneOf, type NotificationCategory } from "../services/notificationModel";
import { playAlert, playTone, setSharedSoundConfig, setSoundEnabled, soundEnabled, soundState, unlockSound } from "../utils/notificationSound";
import { subscribeNotificationSounds } from "../services/notificationSoundSettings";
import { formatDateTime12 } from "../utils/time";
import Button from "./ui/Button";
import Icon from "./ui/Icon";
import { shortCode } from "../utils/recordCode";

interface Ctx {
  notifications: NotificationRecord[];
  loading: boolean;
  unread: number;
  unreadByCategory: Record<NotificationCategory, number>;
  markRead: (n: NotificationRecord) => void;
  markAllRead: (list?: NotificationRecord[]) => void;
  dismiss: (n: NotificationRecord) => void;
  open: (n: NotificationRecord) => void;
  soundOn: boolean;
  setSoundOn: (on: boolean) => void;
  /** "locked" until the user has clicked somewhere on the page once. */
  audio: "ready" | "locked" | "unsupported";
}

const NotificationsContext = createContext<Ctx | null>(null);

export function useNotifications(): Ctx {
  const c = useContext(NotificationsContext);
  if (!c) throw new Error("useNotifications must be used inside NotificationProvider");
  return c;
}

interface Popup {
  key: string;
  n: NotificationRecord;
}

/** Cards shown at once; older ones fold into a "+N more" chip. */
const MAX_VISIBLE = 3;
/** A notification older than this is history, not news — it never pops up. */
const FRESH_MS = 5 * 60 * 1000;

export function NotificationProvider({ onOpen, children }: { onOpen: (page: string, bookingId?: string) => void; children: ReactNode }) {
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [popups, setPopups] = useState<Popup[]>([]);
  const [soundOn, setSoundOnState] = useState(soundEnabled);
  const [audio, setAudio] = useState(soundState);
  const seen = useRef<Set<string> | null>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  // The office alert sounds saved for every computer. Until some are saved (or while they cannot be read) this browser keeps its own.
  useEffect(() => subscribeNotificationSounds((d) => setSharedSoundConfig(d?.office ?? null), () => undefined), []);

  // Browsers keep audio locked until the user interacts once.
  useEffect(() => {
    const unlock = () => {
      unlockSound();
      setTimeout(() => setAudio(soundState()), 150);
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    const unsub = subscribeAdminNotifications((list) => {
      setNotifications(list);
      setLoading(false);
      if (seen.current === null) {
        // First delivery is what was already there: no popups or sounds for it.
        seen.current = new Set(list.map((n) => String(n.id)));
        return;
      }
      const fresh = list.filter((n) => !seen.current!.has(String(n.id)));
      for (const n of fresh) seen.current!.add(String(n.id));
      const now = Date.now();
      const show = fresh.filter((n) => !n.read && n.push !== false && now - (createdMs(n) || now) < FRESH_MS);
      if (!show.length) return;
      setPopups((cur) => [...cur, ...show.map((n) => ({ key: `${n.id}-${now}`, n }))].slice(-8));
      // One tone per batch: the most important one.
      const lead = [...show].sort((a, b) => Number(severityOf(b) === "critical") - Number(severityOf(a) === "critical"))[0];
      // Office alert sounds: urgent first, then unassigned reminders, then new bookings / the rest.
      const kind = /trip not started/i.test(lead.title ?? "") ? "Trip not started" : severityOf(lead) === "critical" ? "Urgent booking" : /unassigned|assignment/i.test(`${lead.title} ${lead.type ?? ""}`) ? "Unassigned booking" : "New booking";
      if (soundOf(lead) === "new_booking" || kind !== "New booking") playAlert(kind);
      else playTone(soundOf(lead), 1);
    });
    return () => unsub();
  }, []);

  const markRead = useCallback((n: NotificationRecord) => void markAdminNotificationRead(n), []);
  const markAllRead = useCallback((list?: NotificationRecord[]) => void markAllAdminNotificationsRead(list ?? notifications), [notifications]);
  const dismiss = useCallback((n: NotificationRecord) => void dismissAdminNotification(n), []);
  const open = useCallback((n: NotificationRecord) => {
    markAdminNotificationRead(n);
    const t = targetOf(n);
    onOpenRef.current(t.page, t.bookingId);
  }, []);
  const setSoundOn = useCallback((on: boolean) => {
    setSoundEnabled(on);
    setSoundOnState(on);
    if (on) {
      unlockSound();
      setTimeout(() => {
        setAudio(soundState());
        playTone("general");
      }, 150);
    }
  }, []);

  const unreadByCategory = useMemo(() => {
    const c = Object.fromEntries(CATEGORIES.map((k) => [k, 0])) as Record<NotificationCategory, number>;
    for (const n of notifications) if (!n.read) c[categoryOf(n)]++;
    return c;
  }, [notifications]);
  const unread = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  const value: Ctx = { notifications, loading, unread, unreadByCategory, markRead, markAllRead, dismiss, open, soundOn, setSoundOn, audio };
  // Alerts of the same kind fold into one card ("3 alerts"); the newest few cards show, the rest become a "+N more" chip.
  const groups = useMemo(() => {
    const map = new Map<string, Popup[]>();
    for (const p of popups) {
      const k = p.n.title || categoryOf(p.n);
      map.set(k, [...(map.get(k) ?? []), p]);
    }
    return [...map.entries()].map(([key, items]) => ({ key, items }));
  }, [popups]);
  const shown = groups.slice(-MAX_VISIBLE);
  const hidden = groups.slice(0, -MAX_VISIBLE).reduce((a, g) => a + g.items.length, 0);
  const closeAll = (items: Popup[]) => setPopups((cur) => cur.filter((p) => !items.includes(p)));
  const openAll = (items: Popup[]) => {
    closeAll(items);
    if (items.length === 1) return open(items[0].n);
    for (const p of items) markAdminNotificationRead(p.n);
    const t = targetOf(items[0].n);
    onOpenRef.current(t.page === "booking-detail" ? "bookings" : t.page);
  };

  return (
    <NotificationsContext.Provider value={value}>
      {children}
      <div className="fixed top-[58px] right-3 z-[70] w-[min(17.5rem,calc(100vw-1.5rem))] space-y-2 pointer-events-none flex flex-col" aria-live="polite">
        {shown.map((g) => (
          <ToastCard key={g.key} items={g.items.map((p) => p.n)} onClose={() => closeAll(g.items)} onAct={() => openAll(g.items)} />
        ))}
        {hidden > 0 ? (
          <button type="button" onClick={() => { setPopups([]); onOpenRef.current("notifications"); }}
            className="pointer-events-auto rounded-xl border border-[#F6D5D8] bg-[#FFF1F3] px-3 py-1.5 text-center text-[11px] font-bold text-[#D6162A] shadow-md">
            + {hidden} more · View all
          </button>
        ) : null}
      </div>
    </NotificationsContext.Provider>
  );
}

/** One small corner card for one alert, or for several of the same kind folded together. Critical ones stay until tapped. */
function ToastCard({ items, onClose, onAct }: { items: NotificationRecord[]; onClose: () => void; onAct: () => void }) {
  const lead = items[items.length - 1];
  const many = items.length > 1;
  const sev = items.some((n) => severityOf(n) === "critical") ? "critical" : items.some((n) => severityOf(n) === "warning") ? "warning" : severityOf(lead);
  const tone = TONE_CLASSES[toneOf(lead)];
  const accent = sev === "critical" ? "#d6162a" : tone.dot;
  // Clears itself (a new alert joining the card starts the clock again); the bell keeps the history.
  useEffect(() => {
    if (sev === "critical") return;
    const t = setTimeout(onClose, sev === "warning" ? 10000 : 7000);
    return () => clearTimeout(t);
  }, [sev, items.length, onClose]);
  const ref = shortCode(lead.bookingCode || lead.bookingId);
  const refs = items.map((n) => shortCode(n.bookingCode || n.bookingId)).filter(Boolean);
  const title = lead.title || (sev === "critical" ? "Critical" : CATEGORY_LABEL[categoryOf(lead)]);
  return (
    <div role={sev === "critical" ? "alert" : "status"} className="pointer-events-auto relative overflow-hidden rounded-xl border border-line bg-white shadow-xl"
      style={sev === "critical" ? { borderTop: "3px solid #d6162a" } : { borderLeft: `3px solid ${accent}` }}>
      <div className="px-3 py-2.5">
        <div className="flex items-start justify-between gap-2">
          <span className="min-w-0 text-[11px] font-bold leading-tight" style={{ color: sev === "critical" ? "#b62025" : accent }}>{title}</span>
          <button type="button" onClick={onClose} aria-label="Dismiss notification" className="-mt-0.5 shrink-0 text-[13px] leading-none text-faint hover:text-ink-2">✕</button>
        </div>
        {many ? (
          <>
            <div className="mt-1 text-[13px] font-bold leading-snug text-ink-2">{items.length} alerts of this kind</div>
            {refs.length ? <p className="mt-0.5 text-[10.5px] leading-snug text-faint">{refs.join(" · ")}</p> : null}
          </>
        ) : (
          <>
            <div className="mt-1 line-clamp-2 text-[12.5px] font-semibold leading-snug text-ink-2">{lead.message}</div>
            <p className="mt-0.5 text-[10.5px] text-faint">{ref ? `${ref} · ` : ""}{formatDateTime12(lead.createdAt as never) || "Just now"}</p>
          </>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" icon="arrow-up-right" onClick={onAct}>{many ? "Open all" : ctaLabelOf(lead)}</Button>
          <Button size="sm" variant="ghost" onClick={onClose}>{many ? "Dismiss all" : "Dismiss"}</Button>
        </div>
      </div>
    </div>
  );
}
