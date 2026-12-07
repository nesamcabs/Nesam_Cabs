// Pages that hold other pages as tabs (7 Dec), the way Fare Settings holds its tabs: one ordinary row in the menu,
// and the pages that used to be separate rows are the tabs inside. The old page ids still work: they open the hub on that tab.
import type { IconName } from "../components/ui/Icon";

export interface HubTab { id: string; label: string; /** Shown beside the tab name. */ icon?: IconName; /** Pages shown together on this one tab, one under another. */ parts?: HubTab[] }
export interface HubDef { id: string; label: string; /** Written on the drop-down button of a hub with many tabs, in place of the label. */ barTitle?: string; icon: IconName; /** The menu section the row sits in. */ section: string; tabs: HubTab[] }

export const HUBS: HubDef[] = [
  {
    id: "hub-nesam-cabs", label: "Nesam Cabs", barTitle: "NESAM TOURS & TRAVELS PVT LTD", icon: "building-2", section: "Administration",
    // 7 Dec: App Update, Staff & Access and Security & Audit moved in from their own menu rows; each tab has its own icon.
    // Ledger in Apps, Commission, Bulk Wallet and Weekly Incentive moved in from Money Switches.
    tabs: [
      { id: "settings", label: "Company", icon: "building-2" },
      // 7 Dec: Fare Settings (with all its own tabs) moved in from its own menu row.
      { id: "pricing", label: "Fare Settings", icon: "sliders-horizontal" },
      // 7 Dec: Security Deposit moved in from the Finance menu.
      { id: "security-deposit", label: "Security Deposit", icon: "shield-check" },
      // 7 Dec: Inbox Settings moved in from its own menu row.
      { id: "updates-inbox", label: "Inbox Settings", icon: "inbox" },
      // 7 Dec: Connections, and the tabs of Operation Switches and Partner Switches (those two menu rows are gone), moved in.
      { id: "connections", label: "Connections", icon: "link" },
      // 7 Dec: Offers and Packages (was Catalogue) and TDS, Deposit Rule, No-show Share, Pay to Confirm (was Money Switches) moved in.
      { id: "offers", label: "Offers", icon: "ticket-percent" },
      { id: "packages", label: "Packages", icon: "luggage" },
      // 7 Dec: the small switch pages are one tab, all open on one page. Pay to Confirm is last: its payments list grows.
      {
        id: "switches", label: "Switches", icon: "list-checks",
        parts: [
          { id: "updates-tds", label: "TDS" },
          { id: "updates-deposit", label: "Deposit Rule" },
          { id: "updates-share", label: "No-show Share" },
          { id: "updates-ledger", label: "Ledger in Apps" },
          { id: "updates-pause", label: "Pause New Work" },
          { id: "updates-sos", label: "SOS" },
          { id: "updates-rating", label: "Low Rating Action" },
          { id: "updates-expiry", label: "Expired Papers" },
          { id: "updates-phones", label: "Shared Phones" },
          { id: "updates-photos", label: "Old Photos" },
          { id: "updates-pay", label: "Pay to Confirm" },
        ],
      },
      { id: "updates-agent", label: "Agent Booking", icon: "user-round-check" },
      { id: "staff-letters", label: "Letters", icon: "file-text" },
      // 7 Dec: the look of the Quick Fare quotation is chosen here.
      { id: "quotation-design", label: "Quotation", icon: "file-check" },
      { id: "staff", label: "Access", icon: "shield-user" },
      { id: "security", label: "Audit", icon: "history" },
      { id: "locations", label: "Places", icon: "map-pin" },
      { id: "updates-area", label: "Area", icon: "map-pinned" },
      { id: "updates-app", label: "App", icon: "smartphone" },
      { id: "updates-commission", label: "Commission", icon: "percent" },
      { id: "updates-bulk", label: "Bulk Wallet", icon: "wallet-cards" },
      { id: "updates-incentive", label: "Weekly Incentive", icon: "gift" },
      { id: "legal", label: "Legal", icon: "lock-keyhole" },
    ],
  },
  {
    id: "hub-own-fleet", label: "NESAM Own Fleet", icon: "building-2", section: "Partners & Drivers",
    tabs: [{ id: "updates-ownfleet", label: "Own Fleet" }, { id: "updates-ownpay", label: "Own Payroll" }, { id: "updates-ownatt", label: "Own Attendance" }, { id: "updates-owncash", label: "Cash Handover" }, { id: "updates-owncost", label: "Vehicle Cost" }],
  },
];

export const hubById = (id: string): HubDef | undefined => HUBS.find((h) => h.id === id);
/** The pages a tab holds: itself, or every page shown together on it. */
export const pagesOfTab = (t: HubTab): string[] => (t.parts ? t.parts.map((p) => p.id) : [t.id]);
/** The hub a page now lives in, when it is on one of its tabs. */
export const hubOfPage = (id: string): HubDef | undefined => HUBS.find((h) => h.tabs.some((t) => pagesOfTab(t).includes(id)));
