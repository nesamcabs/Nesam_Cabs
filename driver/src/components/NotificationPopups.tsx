import React, { useEffect, useRef } from 'react';
import type { DriverNotification } from '../types/driver';
import { playTone } from '../services/notificationService';
import { StyledNoticePopup } from './StyledNoticePopup';

/** A notification older than this is history, not news — it makes no sound. */
const FRESH_MS = 5 * 60 * 1000;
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
 * A new notification only plays its tone (new trip, approval/confirmation, general) — no banner over the
 * screen. The driver reads it on the Notifications page. What was already there when the app opened is silent.
 * A duty that rings on the ride request has no tone of its own. The designed popups the office sends on
 * purpose (StyledNoticePopup) still show; they wait while a ride request is open.
 */
export function NotificationPopups({ notifications, requests = NO_REQUESTS, onRead }: { notifications: DriverNotification[]; requests?: RideRequests; onRead: (n: DriverNotification) => void }) {
  const seen = useRef<Set<string> | null>(null);
  const askedAt = useRef(new Map<string, number>());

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
    const sound = fresh.filter((n) => !n.read && !n.popupStyle && !n.popupOff && now - (n.createdAtMs || now) < FRESH_MS && !asked(n));
    if (!sound.length) return;
    const lead = sound.find((n) => n.severity === 'critical') ?? sound[0]!;
    playTone(lead.sound, lead.severity === 'critical' ? 2 : 1);
  }, [notifications, requests]);

  return <StyledNoticePopup notifications={notifications} brand="NESAM DRIVER" hold={requests.open} onRead={onRead} />;
}
