import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  serverTimestamp,
  writeBatch,
  Timestamp,
} from "firebase/firestore";
import { db } from "./firebase";
import { COLLECTIONS } from "./adminFirestoreService";
import { NotificationRecord } from "../types";

/**
 * Notifications live in one inbox per panel (functions/src/notify.ts). The office reads its own shared inbox; the
 * outbox view reads the three others. Nothing is filtered on the client to decide whose a record is.
 */
export const ADMIN_INBOX = "admin_notifications";
export const AUDIENCE_INBOX = {
  customer: "customer_notifications",
  driver: "driver_notifications",
  vendor: "vendor_notifications",
} as const;
export type Audience = keyof typeof AUDIENCE_INBOX;
/** The newest office notifications kept live in the console. */
const ADMIN_INBOX_LIMIT = 300;
/** The newest records shown per audience in the outbox. */
const OUTBOX_LIMIT = 150;
import { callFunction } from "./callables";
import { CATEGORIES, categoryOf } from "./notificationModel";
import { formatShortDateTime12, formatTime12 } from "../utils/time";

const LOCAL_READ_KEY = "nesam_admin_read_operational_notifs";
const LOCAL_DISMISSED_KEY = "nesam_admin_dismissed_operational_notifs";

function getLocalSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveLocalSet(key: string, set: Set<string>) {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch (err) {
    console.warn("Error saving to localStorage:", err);
  }
}

/**
 * Parses timestamps from Firestore Timestamp, Date, string, or number
 * into a human-readable relative time string.
 */
export function formatTimeAgo(input: any): string {
  if (!input) return "Recently";
  let date: Date | null = null;

  if (input instanceof Timestamp) {
    date = input.toDate();
  } else if (input?.seconds && typeof input.seconds === "number") {
    date = new Date(input.seconds * 1000);
  } else if (input instanceof Date) {
    date = input;
  } else if (typeof input === "string" || typeof input === "number") {
    const parsed = new Date(input);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }

  if (!date) return "Recently";

  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  if (diffMs < 0) return "Just now";

  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSec < 45) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays === 1) {
    return `Yesterday at ${formatTime12(date)}`;
  }
  if (diffDays < 7) return `${diffDays}d ago`;

  return formatShortDateTime12(date);
}

/**
 * Checks whether a notification document is specifically for the Super Admin / Admin console.
 * Strictly excludes notifications meant for drivers, customers, or vendors.
 */
export function isAdminNotification(data: any): boolean {
  if (!data) return false;

  // Explicitly exclude driver/customer/vendor targeted messages
  if (
    data.recipientType === "driver" ||
    data.recipientType === "customer" ||
    data.recipientType === "vendor"
  ) {
    return false;
  }

  // Explicitly for admin
  if (
    data.recipientType === "admin" ||
    data.recipientRole === "admin" ||
    data.recipientId === "admin" ||
    data.target === "admin" ||
    data.targetRole === "admin"
  ) {
    return true;
  }

  // System or broadcast alerts that are not targeted to a specific driver or customer
  if (!data.recipientType && !data.recipientId) {
    return true;
  }

  return false;
}

/**
 * Subscribes to Admin notifications by combining:
 * 1. Admin-targeted notifications stored in Firestore `notifications`
 * 2. Real-time operational system alerts (Driver KYC pending, Vendor approvals, Pending Bookings, SOS alerts)
 */
export function subscribeAdminNotifications(
  callback: (notifications: NotificationRecord[]) => void,
): () => void {
  let firestoreNotifs: NotificationRecord[] = [];
  let pendingDriverNotifs: NotificationRecord[] = [];
  let pendingVendorNotifs: NotificationRecord[] = [];
  let sosNotifs: NotificationRecord[] = [];

  const publish = () => {
    const readSet = getLocalSet(LOCAL_READ_KEY);
    const dismissedSet = getLocalSet(LOCAL_DISMISSED_KEY);

    const merged = [
      ...firestoreNotifs,
      ...pendingDriverNotifs,
      ...pendingVendorNotifs,
      ...sosNotifs,
    ].filter((n) => !dismissedSet.has(String(n.id)));

    // Apply read state and time formatting
    const formatted = merged.map((n) => {
      const isRead = n.isSystemAlert ? readSet.has(String(n.id)) : Boolean(n.read);
      return {
        ...n,
        read: isRead,
        time: n.time || formatTimeAgo(n.createdAt),
      };
    });

    // Sort newest first
    formatted.sort((a, b) => {
      const timeA = toMillis(a.createdAt);
      const timeB = toMillis(b.createdAt);
      return timeB - timeA;
    });

    callback(formatted);
  };

  // 1. The shared office inbox (newest first; older entries stay in Firestore)
  const qNotifs = query(collection(db, ADMIN_INBOX), orderBy("createdAt", "desc"), limit(ADMIN_INBOX_LIMIT));
  const unsubNotifs = onSnapshot(
    qNotifs,
    (snap) => {
      firestoreNotifs = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            ...d,
            createdAt: d.createdAt || d.updatedAt || new Date().toISOString(),
          } as NotificationRecord;
        })
        .filter(isAdminNotification);
      publish();
    },
    (err) => {
      console.warn("Admin notifications listener error:", err);
    },
  );

  // 2. Real-time Pending Drivers (KYC Verification Alert)
  const qDrivers = query(collection(db, COLLECTIONS.DRIVERS));
  const unsubDrivers = onSnapshot(
    qDrivers,
    (snap) => {
      const pendingDrivers = snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as any))
        .filter(
          (d) =>
            d.status === "Pending" ||
            (d.status === "Approved" && d.docStatus === "Pending"),
        );

      pendingDriverNotifs = pendingDrivers.map((d) => ({
        id: `sys-driver-${d.id}`,
        type: "driver",
        category: "approvals",
        severity: "info",
        cta: { label: "Review documents", page: "drivers" },
        title:
          d.status === "Approved"
            ? "Driver Document Re-upload"
            : "New Driver KYC Application",
        message: `${d.name || d.phone || "Driver"} (${d.city || "Tamil Nadu"}) submitted documents for verification.`,
        actionUrl: "drivers",
        priority: "high",
        isSystemAlert: true,
        read: false,
        createdAt: d.submittedAt || d.createdAt || d.updatedAt,
      }));
      publish();
    },
    (err) => console.warn("Driver alerts listener error:", err),
  );

  // 3. Real-time Pending Vendors (Approval Alert)
  const qVendors = query(collection(db, COLLECTIONS.VENDORS));
  const unsubVendors = onSnapshot(
    qVendors,
    (snap) => {
      const pendingVendors = snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as any))
        .filter(
          (v) =>
            v.status === "Pending" ||
            v.status === "PENDING_APPROVAL" ||
            String(v.status).toLowerCase().includes("pending"),
        );

      pendingVendorNotifs = pendingVendors.map((v) => ({
        id: `sys-vendor-${v.id}`,
        type: "vendor",
        category: "approvals",
        severity: "info",
        cta: { label: "Review Nesam partner", page: "vendors" },
        title: "Nesam Partner Onboarding Pending",
        message: `${v.companyName || v.name || "Nesam Partner"} submitted registration for fleet onboarding.`,
        actionUrl: "vendors",
        priority: "normal",
        isSystemAlert: true,
        read: false,
        createdAt: v.createdAt || v.updatedAt,
      }));
      publish();
    },
    (err) => console.warn("Nesam Partner alerts listener error:", err),
  );

  // 5. Real-time Emergency SOS Alerts
  const qSos = query(collection(db, "sos_alerts"));
  const unsubSos = onSnapshot(
    qSos,
    (snap) => {
      const activeSos = snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as any))
        .filter((s) => s.status !== "Resolved" && s.status !== "Dismissed");

      sosNotifs = activeSos.map((s) => ({
        id: `sys-sos-${s.id}`,
        type: "alert",
        category: "trips",
        severity: "critical",
        bookingId: s.bookingId || undefined,
        cta: { label: "Open trip", page: s.bookingId ? "booking-detail" : "trips", bookingId: s.bookingId || undefined },
        title: "Emergency SOS alert",
        message: `Emergency SOS triggered on trip ${s.tripId || s.bookingId || s.id}! Immediate assistance required.`,
        actionUrl: "trips",
        priority: "urgent",
        isSystemAlert: true,
        read: false,
        createdAt: s.createdAt || s.timestamp,
      }));
      publish();
    },
    () => {
      // SOS collection may be empty or not yet initialized
      sosNotifs = [];
      publish();
    },
  );

  return () => {
    unsubNotifs();
    unsubDrivers();
    unsubVendors();
    unsubSos();
  };
}

/**
 * The newest notifications sent to riders, drivers and vendors (each from its own inbox), merged newest first, for the
 * outbox audit view. Each record keeps the audience of the inbox it came from.
 */
export function subscribeOutboundNotifications(
  callback: (notifications: NotificationRecord[]) => void,
): () => void {
  const byAudience: Record<Audience, NotificationRecord[]> = { customer: [], driver: [], vendor: [] };
  const publish = () => {
    const items = [...byAudience.customer, ...byAudience.driver, ...byAudience.vendor];
    items.sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
    callback(items);
  };
  const unsubs = (Object.keys(AUDIENCE_INBOX) as Audience[]).map((audience) =>
    onSnapshot(
      query(collection(db, AUDIENCE_INBOX[audience]), orderBy("createdAt", "desc"), limit(OUTBOX_LIMIT)),
      (snap) => {
        byAudience[audience] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            ...d,
            id: docSnap.id,
            recipientType: audience,
            time: d.time || formatTimeAgo(d.createdAt),
          } as NotificationRecord;
        });
        publish();
      },
      (err) => {
        console.warn(`Outbound ${audience} notifications subscription error:`, err);
        byAudience[audience] = [];
        publish();
      },
    ),
  );
  return () => unsubs.forEach((u) => u());
}

/**
 * Mark a single admin notification as read.
 */
export async function markAdminNotificationRead(
  notification: NotificationRecord,
): Promise<void> {
  const notifId = String(notification.id);

  if (notification.isSystemAlert || notifId.startsWith("sys-")) {
    const readSet = getLocalSet(LOCAL_READ_KEY);
    readSet.add(notifId);
    saveLocalSet(LOCAL_READ_KEY, readSet);
    return;
  }

  try {
    const docRef = doc(db, ADMIN_INBOX, notifId);
    await updateDoc(docRef, { read: true, readAt: serverTimestamp() });
  } catch (err) {
    console.warn(`Error marking notification ${notifId} read:`, err);
  }
}

/**
 * Mark all given admin notifications as read.
 */
export async function markAllAdminNotificationsRead(
  notifications: NotificationRecord[],
): Promise<void> {
  const readSet = getLocalSet(LOCAL_READ_KEY);
  const firestoreIds: string[] = [];

  notifications.forEach((n) => {
    const notifId = String(n.id);
    if (n.isSystemAlert || notifId.startsWith("sys-")) {
      readSet.add(notifId);
    } else {
      firestoreIds.push(notifId);
    }
  });

  saveLocalSet(LOCAL_READ_KEY, readSet);

  // A batch holds at most 500 writes.
  for (let i = 0; i < firestoreIds.length; i += 450) {
    try {
      const batch = writeBatch(db);
      for (const id of firestoreIds.slice(i, i + 450)) {
        batch.update(doc(db, ADMIN_INBOX, id), {
          read: true,
          readAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      console.warn("Error marking all notifications read:", err);
    }
  }
}

/**
 * Hides a notification from this staff member's inbox. The shared admin
 * inbox is not deleted for everyone; the Notifications page (engagement
 * permission) manages the records themselves.
 */
export async function dismissAdminNotification(
  notification: NotificationRecord,
): Promise<void> {
  const dismissedSet = getLocalSet(LOCAL_DISMISSED_KEY);
  dismissedSet.add(String(notification.id));
  saveLocalSet(LOCAL_DISMISSED_KEY, dismissedSet);
}

export interface ComposeNotificationInput {
  target: "admin" | "all_drivers" | "all_customers" | "all_vendors" | "single_user";
  recipientId?: string;
  recipientName?: string;
  recipientType?: "admin" | "driver" | "customer" | "vendor";
  channel: "In-App" | "SMS" | "WhatsApp" | "Email" | "Push Notification";
  type: string;
  title: string;
  message: string;
  actionUrl?: string;
  /** Customer messages only: the one site that should show it ("all" = every site). */
  brand?: "all" | "nesam" | "people_taxi" | "onewaycarrentals";
}

export interface SendResultSummary {
  success: boolean;
  count: number;
  /** Per-channel outcome so the sender sees "WhatsApp: 3 failed" instead of a single vague status. */
  channels?: Record<string, { sent: number; failed: number; notConfigured: number }>;
  error?: string;
}

const CHANNEL_KEY: Record<ComposeNotificationInput["channel"], string> = {
  "In-App": "in_app",
  "Push Notification": "push",
  WhatsApp: "whatsapp",
  SMS: "sms",
  Email: "email",
};

/**
 * Sends a staff notice through the server, which delivers it on the chosen
 * channel, records each attempt's status in the delivery log and audits it.
 */
export async function sendAdminNotification(input: ComposeNotificationInput): Promise<SendResultSummary> {
  try {
    const res = await callFunction<unknown, { recipients: number; channels: Record<string, { sent: number; failed: number; notConfigured: number }> }>("sendNotification", {
      target: input.target,
      recipientId: input.recipientId,
      recipientType: input.recipientType,
      channels: [CHANNEL_KEY[input.channel]],
      category: CATEGORIES.includes(input.type as never) ? input.type : categoryOf({ type: input.type }),
      title: input.title,
      message: input.message,
      ...(input.brand ? { brand: input.brand } : {}),
    });
    return { success: true, count: res.recipients, channels: res.channels };
  } catch (err) {
    return { success: false, count: 0, error: err instanceof Error ? err.message : "The notice could not be sent." };
  }
}

function toMillis(v: any): number {
  if (!v) return 0;
  if (v instanceof Timestamp) return v.toMillis();
  if (v?.seconds && typeof v.seconds === "number") return v.seconds * 1000;
  if (v instanceof Date) return v.getTime();
  if (typeof v === "string" || typeof v === "number") {
    const t = new Date(v).getTime();
    return Number.isNaN(t) ? 0 : t;
  }
  return 0;
}
