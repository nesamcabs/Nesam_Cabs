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
  /** Starts folded until the admin opens it (the choice is remembered per browser). */
  startsClosed?: boolean;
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
      { id: "connections", label: "Connections", icon: "link" },
      { id: "support", label: "Support", icon: "headset" },
      { id: "reviews", label: "Reviews", icon: "star" },
    ],
  },
  {
    label: "Partners & Drivers",
    items: [
      { id: "vendors", label: "Nesam Partners", icon: "building" },
      { id: "drivers", label: "Nesam Drivers", icon: "user-round-check" },
      // 4 Dec: now the Fleet Drivers tab of Fleet; the menu row stays only for an admin without that page.
      { id: "vendor-drivers", label: "Fleet Drivers", icon: "users-round", unlessAccess: "vehicles" },
      { id: "vehicles", label: "Fleet", icon: "car-front" },
      { id: "partner-requests", label: "Partner Requests", icon: "user-plus" },
      { id: "partner-links", label: "Partner Links", icon: "link" },
      { id: "blocked-list", label: "Blocked List", icon: "shield-check" },
      { id: "verification", label: "Verification", icon: "file-check-2" },
      { id: "driver-ratings", label: "Driver Ratings", icon: "award" },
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
      { id: "security-deposit", label: "Security Deposit", icon: "shield-check" },
      { id: "reports", label: "Reports & GST", icon: "chart-no-axes-combined" },
    ],
  },
  {
    // What customers can book and what it costs.
    label: "Pricing & Catalogue",
    items: [
      { id: "pricing", label: "Service & Fare Settings", icon: "sliders-horizontal" },
      { id: "offers", label: "Offers & Coupons", icon: "ticket-percent" },
      // Hidden 3 Dec: the same switches are at the top of Service & Fare Settings → Booking rules.
      { id: "services", label: "Services", icon: "briefcase", hidden: true },
      { id: "packages", label: "Tour Packages", icon: "map" },
      { id: "locations", label: "Locations", icon: "map-pin" },
    ],
  },
  {
    // Was "Customers & Content": the customer pages moved to Customers & Support, so this keeps messages and legal text.
    label: "Communication & Legal",
    items: [
      { id: "notifications", label: "Communication", icon: "megaphone" },
      { id: "legal", label: "Terms & Privacy", icon: "file-text" },
      // Hidden 2 Dec: it only reads b2b_partners and nothing in any app or server writes it. Business accounts is the working page.
      { id: "b2b", label: "B2B Integrations", icon: "globe", hidden: true },
    ],
  },
  {
    // The newer switches, each with its own page (pages/Updates.tsx). All are off until saved on.
    label: "Updates",
    startsClosed: true,
    items: [
      { id: "updates-sos", label: "SOS", icon: "shield-alert" },
      { id: "updates-app", label: "App Update", icon: "smartphone" },
      { id: "updates-rating", label: "Low Rating Action", icon: "star" },
      { id: "updates-support", label: "Support Numbers", icon: "headset" },
      { id: "updates-tds", label: "TDS", icon: "badge-indian-rupee" },
      { id: "updates-deposit", label: "Deposit Rule", icon: "shield-check" },
      { id: "updates-share", label: "No-show Share", icon: "wallet" },
      { id: "updates-photos", label: "Old Photos", icon: "files" },
      { id: "updates-agent", label: "Agent Booking", icon: "user-round-check" },
      { id: "updates-pay", label: "Pay to Confirm", icon: "receipt-indian-rupee" },
      { id: "updates-ledger", label: "Ledger in Apps", icon: "files" },
      { id: "updates-pause", label: "Pause New Work", icon: "timer" },
      { id: "updates-expiry", label: "Expired Papers", icon: "file-text" },
      { id: "updates-area", label: "Service Area", icon: "map" },
      { id: "updates-commission", label: "Commission", icon: "wallet" },
      { id: "updates-phones", label: "Shared Phones", icon: "smartphone" },
      { id: "updates-bulk", label: "Bulk Wallet", icon: "wallet" },
      { id: "updates-incentive", label: "Weekly Incentive", icon: "award" },
      { id: "updates-inbox", label: "Inbox", icon: "inbox" },
    ],
  },
  {
    // 7 Dec: the company's own salaried drivers, moved here from Updates (same pages, same ids, same rights).
    label: "Master Control",
    items: [
      { id: "updates-ownfleet", label: "NESAM Own Fleet", icon: "building-2" },
      { id: "updates-ownpay", label: "Own Payroll", icon: "badge-indian-rupee" },
      { id: "updates-ownatt", label: "Own Attendance", icon: "calendar-check-2" },
      { id: "updates-owncash", label: "Cash Handover", icon: "wallet" },
      { id: "updates-owncost", label: "Vehicle Cost", icon: "car" },
    ],
  },
  {
    label: "Administration",
    items: [
      { id: "staff", label: "Staff & Access", icon: "shield-user" },
      { id: "staff-letters", label: "Staff Letters", icon: "file-text" },
      { id: "security", label: "Security & Audit", icon: "history" },
      // 3 Dec: now a tab of Service & Fare Settings; the menu row stays only for an admin without that page.
      { id: "partner-rules", label: "Rules & Limits", icon: "shield-check", unlessAccess: "pricing" },
      { id: "settings", label: "Settings", icon: "settings" },
    ],
  },
];

/** The sidebar group a page belongs to (used by the top bar breadcrumb so both always agree). Empty when the group has no heading. */
export const groupOfPage = (id: string): string | undefined => NAV_GROUPS.find((g) => g.items.some((i) => i.id === id))?.label;
