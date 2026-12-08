import { useEffect, useState } from "react";
import { collectionGroup, onSnapshot } from "firebase/firestore";
import { db } from "../services/firebase";
import { subscribeToCollection, subscribeAdminNotifications, COLLECTIONS } from "../services/adminFirestoreService";
import { normalizeVendorStatus } from "../utils/vendorStatus";
import { canAccessPage, type AdminAccess } from "../config/permissions";
import { partnerRequestsQuery } from "../services/partnerRequestsQuery";

export interface NavBadges {
  /** Bookings waiting for office approval (status Pending). */
  newBookings: number;
  /** Approved bookings that are not yet confirmed with a driver or vendor. */
  awaitingAssignment: number;
  trips: number;
  marketplace: number;
  /** Vendor bids waiting for NESAM to review. */
  vendorBids: number;
  vendors: number;
  drivers: number;
  notifications: number;
  support: number;
  /** Unread lead alerts, when the office kept the badge on (Customer Leads settings). */
  leads: number;
  /** Partner requests (cancellation, bank change, document renewal) waiting for a decision. */
  partnerRequests: number;
}

type BookingLike = { status?: string; assignedVendorId?: string; assignedDriverId?: string };
/** "New": bookings waiting for office approval (status Pending). The header and the sidebar count the same way. */
export const countNewBookings = (rows: readonly BookingLike[]) => rows.filter((b) => b.status === "Pending").length;
/** "Pending": accepted by a partner, driver and cab not confirmed yet (reference "assignment pending"). */
export const countAwaitingAssignment = (rows: readonly BookingLike[]) =>
  rows.filter((b) => b.assignedVendorId && !b.assignedDriverId && ["Approved", "Confirmed"].includes(b.status ?? "")).length;

const EMPTY: NavBadges = { newBookings: 0, awaitingAssignment: 0, trips: 0, marketplace: 0, vendorBids: 0, vendors: 0, drivers: 0, notifications: 0, support: 0, leads: 0, partnerRequests: 0 };

/**
 * Live counts for the sidebar badges and the live strip. Subscribes only to the areas the signed-in
 * role can open, so a restricted role never opens a listener Firestore would reject.
 */
export function useNavBadges(access: AdminAccess): NavBadges {
  const [badges, setBadges] = useState<NavBadges>(EMPTY);

  useEffect(() => {
    const allowed = (page: string) => canAccessPage(access, page);
    const set = (patch: Partial<NavBadges>) => setBadges((prev) => ({ ...prev, ...patch }));
    const unsubs: (() => void)[] = [];
    if (allowed("bookings")) {
      unsubs.push(
        subscribeToCollection(COLLECTIONS.BOOKINGS, (data: any[]) => {
          set({
            newBookings: countNewBookings(data),
            awaitingAssignment: countAwaitingAssignment(data),
            trips: data.filter((b) => ["Ongoing", "Assigned", "Trip Started"].includes(b.status)).length,
          });
        }),
      );
    }
    if (allowed("marketplace")) {
      unsubs.push(subscribeToCollection("marketplace_trips", (data: any[]) => set({ marketplace: data.filter((t) => t.status === "Open").length })));
    }
    if (allowed("vendor-bids")) {
      unsubs.push(onSnapshot(collectionGroup(db, "bids"), (snap) => set({ vendorBids: snap.docs.filter((d) => (d.data().status || "Pending Review") === "Pending Review").length }), () => undefined));
    }
    if (allowed("vendors")) {
      unsubs.push(
        subscribeToCollection(COLLECTIONS.VENDORS, (data: any[]) => {
          const pending = data.filter(
            (v) => v.status === "Pending" || v.status === "PENDING_APPROVAL" || normalizeVendorStatus(v) === "PENDING_APPROVAL",
          ).length;
          set({ vendors: pending });
        }),
      );
    }
    if (allowed("drivers")) {
      unsubs.push(
        subscribeToCollection(COLLECTIONS.DRIVERS, (data: any[]) => {
          // New applications + approved drivers with re-uploaded documents.
          set({ drivers: data.filter((d) => d.status === "Pending" || (d.status === "Approved" && d.docStatus === "Pending")).length });
        }),
      );
    }
    if (allowed("notifications")) {
      unsubs.push(subscribeAdminNotifications((data) => set({ notifications: data.filter((n) => !n.read).length })));
    }
    if (allowed("customer-leads")) {
      unsubs.push(subscribeAdminNotifications((data) => set({ leads: data.filter((n) => !n.read && (n as { leadBadge?: boolean }).leadBadge === true).length })));
    }
    if (allowed("partner-requests")) {
      // The same query the page uses, so a role the rules limit (no bank-details right) never opens a refused listener.
      unsubs.push(onSnapshot(partnerRequestsQuery(access), (snap) => set({ partnerRequests: snap.docs.filter((d) => d.data().status === "Pending").length }), () => undefined));
    }
    if (allowed("support") || allowed("inbox")) {
      unsubs.push(subscribeToCollection("support_tickets", (data: any[]) => set({ support: data.filter((t) => t.status === "Open" || !t.status).length })));
    }
    return () => unsubs.forEach((u) => u());
  }, [access]);

  return badges;
}
