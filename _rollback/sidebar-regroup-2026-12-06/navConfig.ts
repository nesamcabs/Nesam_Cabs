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
  label: string;
  items: NavItem[];
}

/**
 * Sidebar in the Master Admin order (Operations / People & Fleet / Finance / Office): the reference
 * pages come first with the reference labels and icons; pages the app has beyond the reference
 * follow inside the group they belong to, so nothing that existed before is lost.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    // The day's work: bookings coming in, trips on the road, duties out to partners, partner and customer requests.
    label: "Operations",
    items: [
      { id: "dashboard", label: "Dashboard", icon: "layout-dashboard" },
      { id: "bookings", label: "Bookings", icon: "calendar-check-2" },
      { id: "trips", label: "Trips", icon: "route" },
      { id: "trip-tracking", label: "Live Tracking", icon: "map-pin" },
      { id: "local-duties", label: "Local Duties", icon: "route" },
      // Opened from the header button (components/Header.tsx), not from the menu.
      { id: "trip-photos", label: "Snap Check", icon: "file-check-2", hidden: true },
      { id: "marketplace", label: "Open Marketplace", icon: "radio-tower" },
      { id: "vendor-bids", label: "Nesam Partner Bids", icon: "badge-indian-rupee" },
      { id: "partner-requests", label: "Partner Requests", icon: "inbox" },
      // 6 Dec: one inbox for customer messages (pages/Inbox.tsx): Chat + trip journey, Board, Focus. Same Support rights.
      { id: "inbox", label: "Inbox", icon: "inbox" },
      { id: "support", label: "Support", icon: "headset" },
      // 6 Dec: leads, booking recovery and their settings (pages/CustomerLeads.tsx). Needs its own Staff & Access right.
      { id: "customer-leads", label: "Customer Leads", icon: "contact-round" },
    ],
  },
  {
    label: "People & Fleet",
    items: [
      { id: "customers", label: "Customers", icon: "contact-round" },
      { id: "business", label: "Business Accounts", icon: "building-2" },
      { id: "drivers", label: "Nesam Drivers", icon: "user-round-check" },
      { id: "vendors", label: "Nesam Partners", icon: "building" },
      // 4 Dec: now the Fleet Drivers tab of Fleet; the menu row stays only for an admin without that page.
      { id: "vendor-drivers", label: "Fleet Drivers", icon: "users-round", unlessAccess: "vehicles" },
      { id: "vehicles", label: "Fleet", icon: "car-front" },
      { id: "verification", label: "Verification", icon: "file-check-2" },
      { id: "partner-links", label: "Partner Links", icon: "link" },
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
    label: "Customers & Content",
    items: [
      { id: "notifications", label: "Communication", icon: "megaphone" },
      { id: "reviews", label: "Reviews", icon: "star" },
      { id: "driver-ratings", label: "Driver Ratings", icon: "user-round-check" },
      { id: "legal", label: "Terms & Privacy", icon: "file-text" },
      // Hidden 2 Dec: it only reads b2b_partners and nothing in any app or server writes it. Business accounts is the working page.
      { id: "b2b", label: "B2B Integrations", icon: "globe", hidden: true },
    ],
  },
  {
    // The newer switches, each with its own page (pages/Updates.tsx). All are off until saved on.
    label: "Updates",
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
    ],
  },
  {
    label: "Administration",
    items: [
      { id: "staff", label: "Staff & Access", icon: "shield-user" },
      { id: "security", label: "Security & Audit", icon: "history" },
      // 3 Dec: now a tab of Service & Fare Settings; the menu row stays only for an admin without that page.
      { id: "partner-rules", label: "Rules & Limits", icon: "shield-check", unlessAccess: "pricing" },
      { id: "settings", label: "Settings", icon: "settings" },
    ],
  },
];

/** The sidebar group a page belongs to (used by the top bar breadcrumb so both always agree). */
export const groupOfPage = (id: string): string | undefined => NAV_GROUPS.find((g) => g.items.some((i) => i.id === id))?.label;
