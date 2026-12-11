/**
 * Notices to one driver or vendor about a staff decision (approved, rejected, changes requested, suspended…).
 * The console files a request and asks the server to deliver it (sendPartnerNotice; the server's periodic job catches any
 * left over). The server (functions/src/notificationTriggers.ts) stores it in that partner's own
 * inbox — driver_notifications or vendor_notifications, never a rider's or the office's — pushes it to that partner's
 * app and logs the delivery. firestore.rules accepts a request only from active staff, signed with their own uid.
 */
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { auth, db } from "./firebase";
import { callFunction } from "./callables";

export type PartnerAudience = "driver" | "vendor";

export interface PartnerNotice {
  title: string;
  message: string;
  category?: "approvals" | "general";
  severity?: "info" | "success" | "warning" | "critical";
}

/** Files the notice; resolves false (never throws) when it could not be filed, so the decision itself is never undone. */
export async function notifyPartner(audience: PartnerAudience, recipientId: string, notice: PartnerNotice): Promise<boolean> {
  const uid = auth.currentUser?.uid;
  const title = notice.title.trim().slice(0, 140);
  if (!uid || !recipientId || !title) return false;
  try {
    const filed = await addDoc(collection(db, "partner_notice_requests"), {
      audience,
      recipientId,
      title,
      message: notice.message.trim().slice(0, 500),
      category: notice.category ?? "approvals",
      severity: notice.severity ?? "info",
      sentBy: uid,
      createdAt: serverTimestamp(),
    });
    // The API has no Firestore trigger: ask it to deliver now. If this call fails, the server's 10-minute job delivers it.
    void callFunction("sendPartnerNotice", { requestId: filed.id }, 20000).catch(() => undefined);
    return true;
  } catch (err) {
    console.warn(`Partner notice to ${audience} ${recipientId} was not filed:`, err);
    return false;
  }
}
