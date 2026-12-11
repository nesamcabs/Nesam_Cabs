import type { IconName } from "../ui/Icon";

export interface NavItem {
  id: string;
  label: string;
  icon: IconName;
  /** Not listed in the menu; the page itself and its permission stay. */
  hidden?: boolean;
  /** Listed only for an admin who cannot open this other page (where the same thing otherwise lives). */
  unlessAccess?: string;
}

export interface NavGroup {
  /** Empty = no heading (the Dashboard stands alone at the top). */
  label: string;
  items: NavItem[];
}

/**
 * Sidebar grouped by the work it is used for (6 Dec): the Dashboard alone at the top, then daily
 * operations, the marketplace, customers + support, partners + drivers, finance, pricing, communication
 * + legal, updates and administration. Page ids, permissions and the pages themselves did not change;
 * only the group each menu row sits in and its order.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: "",
    items: [{ id: "dashboard", label: "Dashboard", icon: "layout-dashboard" }],
  },
  {
    // The day's work: bookings coming in, trips on the road, duties and live tracking.
    label: "Daily Operations",
    items: [
      { id: "bookings", label: "Bookings", icon: "calendar-check-2" },
      { id: "trips", label: "Trips", icon: "route" },
      { id: "local-duties", label: "Local Duties", icon: "timer" },
      { id: "trip-tracking", label: "Live Tracking", icon: "map-pin" },
      // Opened from the header button (components/Header.tsx), not from the menu.
      { id: "trip-photos", label: "Snap Check", icon: "file-check-2", hidden: true },
    ],
  },
  {
    // Duties given out to partners.
    label: "Marketplace",
    items: [
      { id: "marketplace", label: "Open Marketplace", icon: "radio-tower" },
      { id: "vendor-bids", label: "Nesam Partner Bids", icon: "badge-indian-rupee" },
    ],
  },
  {
    label: "Customers & Support",
    items: [
      { id: "customers", label: "Customers", icon: "contact-round" },
      { id: "business", label: "Business Accounts", icon: "building-2" },
      // 6 Dec: leads, booking recovery and their settings (pages/CustomerLeads.tsx). Needs its own Staff & Access right.
      { id: "customer-leads", label: "Customer Leads", icon: "filter" },
      // 6 Dec: one inbox for customer messages (pages/Inbox.tsx): Chat + trip journey, Board, Focus. Same Support rights.
      { id: "inbox", label: "Inbox", icon: "inbox" },
      // 6 Dec: Facebook, Instagram and Google links + switches (pages/Connections.tsx). System access.
      // 7 Dec: now a tab of Nesam Cabs (config/hubs.ts); the menu row is hidden.
      { id: "connections", label: "Connections", icon: "link", hidden: true },
      { id: "support", label: "Support", icon: "headset" },
      { id: "reviews", label: "Reviews", icon: "star" },
      // 9 Dec: now on the Company tab of Master Settings; the menu row is hidden.
      { id: "updates-support", label: "Support Numbers", icon: "headset", hidden: true },
      // 7 Dec: now a tab of Nesam Cabs (config/hubs.ts); the menu row is hidden.
      { id: "updates-inbox", label: "Inbox Settings", icon: "inbox", hidden: true },
    ],
  },
  {
    label: "Partners & Drivers",
    items: [
      { id: "vendors", label: "Nesam Partners", icon: "building" },
      // 12 Dec: Nesam Drivers, Fleet Drivers and Verification are all inside Fleet now; each row stays only for an admin without that page.
      { id: "drivers", label: "Nesam Drivers", icon: "user-round-check", unlessAccess: "vehicles" },
      // 4 Dec: now the Fleet Drivers tab of Fleet; the menu row stays only for an admin without that page.
      { id: "vendor-drivers", label: "Fleet Drivers", icon: "users-round", unlessAccess: "vehicles" },
      { id: "vehicles", label: "Fleet", icon: "car-front" },
      { id: "partner-requests", label: "Partner Requests", icon: "user-plus" },
      { id: "partner-links", label: "Partner Links", icon: "link" },
      { id: "blocked-list", label: "Blocked List", icon: "shield-check" },
      { id: "verification", label: "Verification", icon: "file-check-2", unlessAccess: "vehicles" },
      { id: "driver-ratings", label: "Driver Ratings", icon: "award" },
      { id: "hub-own-fleet", label: "NESAM Own Fleet", icon: "building-2" },
    ],
  },
  {
    // Money in (payments, invoices), money out (earnings, vendor finance), then the controls and reports.
    label: "Finance",
    items: [
      { id: "payments", label: "Payments", icon: "receipt-indian-rupee" },
      { id: "invoices", label: "Invoices", icon: "files" },
      { id: "accounts", label: "Accounts", icon: "wallet-cards" },
      { id: "earnings", label: "Driver Earnings", icon: "wallet" },
      { id: "vendor-finance", label: "Nesam Partner Finance", icon: "landmark" },
      { id: "penalties", label: "Penalties", icon: "shield-alert" },
      { id: "full-final", label: "Full & Final", icon: "clipboard-check" },
      // 7 Dec: now a tab of Nesam Cabs (config/hubs.ts); the menu row is hidden.
      { id: "security-deposit", label: "Security Deposit", icon: "shield-check", hidden: true },
      { id: "reports", label: "Reports & GST", icon: "chart-no-axes-combined" },
    ],
  },
  {
    // What customers can book and what it costs.
    label: "Pricing & Catalogue",
    items: [
      // 7 Dec: Offers & Coupons and Tour Packages are now tabs of Nesam Cabs (config/hubs.ts), so this group shows no row.
      // Hidden 3 Dec: the same switches are at the top of Fare Settings → Booking rules.
      { id: "services", label: "Services", icon: "briefcase", hidden: true },
    ],
  },
  {
    // Was "Customers & Content": the customer pages moved to Customers & Support, so this keeps messages and legal text.
    label: "Communication",
    items: [
      { id: "notifications", label: "Communication", icon: "megaphone" },
      // Hidden 2 Dec: it only reads b2b_partners and nothing in any app or server writes it. Business accounts is the working page.
      { id: "b2b", label: "B2B Integrations", icon: "globe", hidden: true },
    ],
  },
  {
    label: "Administration",
    items: [
      // 7 Dec: search every rule and switch (pages/SettingsFinder.tsx). Master only.
      { id: "settings-finder", label: "Find a Setting", icon: "search" },
      // 7 Dec: Fare Settings, with every tab inside it (fares, booking rules, GST, platform fee, payment options, penalties, driver priority, driver verification, Rules & Limits), sits here.
      // 7 Dec: now a tab of Nesam Cabs (config/hubs.ts); the menu row is hidden.
      { id: "pricing", label: "Fare Settings", icon: "sliders-horizontal", hidden: true },
      // 3 Dec: now a tab of Fare Settings; the menu row stays only for an admin without that page.
      { id: "partner-rules", label: "Rules & Limits", icon: "shield-check", unlessAccess: "pricing" },
      // 7 Dec: App Update, Staff & Access and Security & Audit are now tabs of Nesam Cabs.
      // 8 Dec: the menu name is Master Settings (was Nesam Cabs); the id stays, so saved addresses still open it.
      { id: "hub-nesam-cabs", label: "Master Settings", icon: "building-2" },
    ],
  },
];

/** The sidebar group a page belongs to (used by the top bar breadcrumb so both always agree). Empty when the group has no heading. */
export const groupOfPage = (id: string): string | undefined => NAV_GROUPS.find((g) => g.items.some((i) => i.id === id))?.label;
