import React, { useEffect, useRef } from 'react';
import type { PartnerNotification } from '../types/notifications';
import { playTone } from '../services/notificationService';
import { StyledNoticePopup } from './StyledNoticePopup';

/** A notification older than this is history, not news — it makes no sound. */
const FRESH_MS = 5 * 60 * 1000;

/**
 * A new notification only plays its tone (new trip, approval/confirmation, general) — no banner over the
 * screen. The partner reads it on the Alerts page. What was already there when the app opened is silent.
 * The designed popups the office sends on purpose (StyledNoticePopup) still show.
 */
export function NotificationPopups({ notifications, onRead }: { notifications: PartnerNotification[]; onRead: (n: PartnerNotification) => void }) {
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Set(notifications.map((n) => n.id));
      return;
    }
    const fresh = notifications.filter((n) => !seen.current!.has(n.id));
    fresh.forEach((n) => seen.current!.add(n.id));
    const now = Date.now();
    const sound = fresh.filter((n) => !n.read && !n.popupStyle && !n.popupOff && now - (n.createdAtMs || now) < FRESH_MS);
    if (!sound.length) return;
    const lead = sound.find((n) => n.severity === 'critical') ?? sound[0]!;
    // A new trip and a critical alert ring twice, so they are not missed.
    playTone(lead.sound, lead.severity === 'critical' || lead.sound === 'new_booking' ? 2 : 1);
  }, [notifications]);

  return <StyledNoticePopup notifications={notifications} brand="NESAM PARTNER" onRead={onRead} />;
}
