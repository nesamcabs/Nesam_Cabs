import { RecordPeekProvider } from "./components/peek/RecordPeek";
import { useState, useEffect, useRef, lazy, Suspense, type ReactNode } from "react";
import { mountDomTranslator } from "./i18n/domTranslator";
import Sidebar from "./components/Sidebar";
import Header from "./components/Header";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import {
  subscribeToAdminSession,
  signOutAdmin,
  type AdminSession,
} from "./services/authService";

// Pages — Existing
import Dashboard from "./pages/Dashboard";
const Bookings = lazy(() => import("./pages/Bookings"));
const BookingDetails = lazy(() => import("./pages/BookingDetails"));
const Customers = lazy(() => import("./pages/Customers"));
const Drivers = lazy(() => import("./pages/Drivers"));
const Vehicles = lazy(() => import("./pages/Vehicles"));
const Payments = lazy(() => import("./pages/Payments"));
const Invoices = lazy(() => import("./pages/Invoices"));
const Services = lazy(() => import("./pages/Services"));
const TourPackages = lazy(() => import("./pages/TourPackages"));
const Locations = lazy(() => import("./pages/Locations"));
const LocalDuties = lazy(() => import("./pages/LocalDuties"));
import Pricing, { CATEGORIES_VIEW, type PricingView } from "./pages/Pricing";
const Support = lazy(() => import("./pages/Support"));
const Inbox = lazy(() => import("./pages/Inbox"));
const Connections = lazy(() => import("./pages/Connections"));
const Offers = lazy(() => import("./pages/Offers"));
const Reviews = lazy(() => import("./pages/Reviews"));
const DriverRatings = lazy(() => import("./pages/DriverRatings"));
const Settings = lazy(() => import("./pages/Settings"));
const SettingsFinder = lazy(() => import("./pages/SettingsFinder"));
import type { SettingEntry } from "./domain/settingsIndex";

// Page — New (Enterprise Multi-Vendor)
const Vendors = lazy(() => import("./pages/Vendors"));
const PartnerLinks = lazy(() => import("./pages/PartnerLinks"));
const PartnerRequests = lazy(() => import("./pages/PartnerRequests"));
const Marketplace = lazy(() => import("./pages/Marketplace"));
const Trips = lazy(() => import("./pages/Trips"));
const Penalties = lazy(() => import("./pages/Penalties"));
const DriverEarnings = lazy(() => import("./pages/DriverEarnings"));
const VendorFinance = lazy(() => import("./pages/VendorFinance"));
const SecurityDeposit = lazy(() => import("./pages/SecurityDeposit"));
const PartnerRules = lazy(() => import("./pages/PartnerRules"));
const Updates = lazy(() => import("./pages/Updates"));
import { AreaTopic, CompanyTopic, DepositTopic, DispatchTopic, MoneyTopic, VerificationTopic } from "./pages/TopicPages";
const OwnFleetPage = lazy(() => import("./pages/OwnFleet"));
const BlockedList = lazy(() => import("./pages/BlockedList"));
import BulkWallet from "./components/BulkWallet";
const AgentBooking = lazy(() => import("./pages/AgentBooking"));
const VendorBids = lazy(() => import("./pages/VendorBids"));
const ReportsGst = lazy(() => import("./pages/ReportsGst"));
const Communication = lazy(() => import("./pages/Communication"));
const StaffRoles = lazy(() => import("./pages/StaffRoles"));
const StaffLetters = lazy(() => import("./pages/StaffLetters"));
const QuotationDesign = lazy(() => import("./pages/QuotationDesign"));
const SecurityEvents = lazy(() => import("./pages/SecurityEvents"));
const TripPhotoReview = lazy(() => import("./pages/TripPhotoReview"));
const TripTracking = lazy(() => import("./pages/TripTracking"));
const LegalDocuments = lazy(() => import("./pages/LegalDocuments"));
import LegalGate from "./components/LegalGate";
const B2BIntegrations = lazy(() => import("./pages/B2BIntegrations"));
const QuickFare = lazy(() => import("./pages/QuickFare"));
const CustomerLeads = lazy(() => import("./pages/CustomerLeads"));
const BusinessAccounts = lazy(() => import("./pages/BusinessAccounts"));
const VendorDrivers = lazy(() => import("./pages/VendorDrivers"));
const Verification = lazy(() => import("./pages/Verification"));
const Accounts = lazy(() => import("./pages/Accounts"));
const FullFinal = lazy(() => import("./pages/FullFinal"));
import { AccessProvider } from "./components/AccessContext";
import { useAutoCancelSweep } from "./hooks/useAutoCancelSweep";
import { endStaffSession, logActivity, startStaffSession } from "./services/staffSessionService";
import { NotificationProvider } from "./components/NotificationHost";
import { PagePopups, Toast, useToast } from "./components/Feedback";
import { canAccessPage, canDo, canExportFrom, landingPage, needsRedactedBookings } from "./config/permissions";
import { setRedactedBookingReads, setRedactedCustomerReads } from "./services/adminFirestoreService";
import { setExportGuard } from "./utils/exportData";
import { useNavBadges } from "./hooks/useNavBadges";
import { DeskProvider, hasCommandDesk, loadDeskPrefs, saveDeskPrefs, type DeskId, type DeskState } from "./components/shell/DeskContext";
import type { SourceScope } from "./domain/commandDesk";
import { NAV_GROUPS, groupOfPage } from "./components/shell/navConfig";
import { HUBS, hubById } from "./config/hubs";
const SettingsHub = lazy(() => import("./pages/SettingsHub"));
import { resolveAdminDestination } from "./config/adminNavigation";
import { canLeaveFareWorkspace } from "./services/fareWorkspaceGuard";
import { PermissionDenied } from "./components/ui";

const pageMeta: Record<string, { title: string; breadcrumb: string[] }> = {
  dashboard: { title: "Dashboard", breadcrumb: ["Operations"] },
  bookings: { title: "All Bookings", breadcrumb: ["Operations", "Bookings"] },
  "quick-fare": { title: "Quick fare", breadcrumb: ["Operations", "Quick fare"] },
  "customer-leads": { title: "Customer Leads", breadcrumb: ["Operations", ""] },
  inbox: { title: "Inbox", breadcrumb: ["Operations", ""] },
  connections: { title: "Connections", breadcrumb: ["Customers & Support", "Connections"] },
  business: { title: "Business Accounts", breadcrumb: ["People & Fleet", ""] },
  "vendor-drivers": { title: "Fleet Drivers", breadcrumb: ["People & Fleet", ""] },
  verification: { title: "Verification", breadcrumb: ["People & Fleet", ""] },
  accounts: { title: "Accounts", breadcrumb: ["Finance", ""] },
  "full-final": { title: "Full & Final", breadcrumb: ["Finance", ""] },
  "booking-detail": { title: "Bookings", breadcrumb: ["Operations", "Bookings", "Details"] },
  trips: { title: "Live Trips", breadcrumb: ["Operations", "Trips"] },
  marketplace: { title: "Open Trip Marketplace", breadcrumb: ["Operations", "Open Marketplace"] },
  "vendor-bids": { title: "Nesam Partner Bids", breadcrumb: ["Operations", "Nesam Partner Bids"] },
  customers: { title: "Customers", breadcrumb: ["People & Fleet", ""] },
  vendors: { title: "Nesam Partner Management", breadcrumb: ["People & Fleet", ""] },
  drivers: { title: "Drivers", breadcrumb: ["People & Fleet", "Nesam Drivers"] },
  "blocked-list": { title: "Blocked List", breadcrumb: ["People & Fleet", ""] },
  "partner-links": { title: "Partner Links", breadcrumb: ["People & Fleet", ""] },
  "partner-requests": { title: "Partner Requests", breadcrumb: ["Operations", ""] },
  vehicles: { title: "Fleet", breadcrumb: ["People & Fleet", ""] },
  // Older entry point: opens Fare Settings → Cab types → Vehicle categories.
  categories: { title: "Vehicle Categories", breadcrumb: ["Office", "Fare Settings", "Cab types"] },
  services: { title: "Services", breadcrumb: ["Office", ""] },
  packages: { title: "Tour Packages", breadcrumb: ["Office", ""] },
  locations: { title: "Locations", breadcrumb: ["Office", ""] },
  pricing: { title: "Pricing & Fare Management", breadcrumb: ["Office", "Pricing & Fare"] },
  "local-duties": { title: "Local Duties", breadcrumb: ["Operations", "Local Duties"] },
  "trip-photos": { title: "Snap Check", breadcrumb: ["Operations", "Snap Check"] },
  "trip-tracking": { title: "Live Tracking", breadcrumb: ["Operations", "Live Tracking"] },
  "fare-rules": { title: "Fare Settings", breadcrumb: ["Office", "Fare Settings"] },
  "extra-charges": { title: "Fare Settings", breadcrumb: ["Office", "Fare Settings", "Extra charges"] },
  offers: { title: "Offers & Coupons", breadcrumb: ["Office", ""] },
  payments: { title: "Payments", breadcrumb: ["Finance", ""] },
  invoices: { title: "Invoices", breadcrumb: ["Finance", ""] },
  earnings: { title: "Driver Earnings & TDS", breadcrumb: ["Finance", ""] },
  "vendor-finance": { title: "Nesam Partner Finance & GST", breadcrumb: ["Finance", ""] },
  "security-deposit": { title: "Security Deposit", breadcrumb: ["Finance", ""] },
  "partner-rules": { title: "Rules & Limits", breadcrumb: ["Administration", ""] },
  "updates-sos": { title: "SOS", breadcrumb: ["Updates", "SOS"] },
  "updates-app": { title: "App Update", breadcrumb: ["Updates", "App Update"] },
  "updates-rating": { title: "Low Rating Action", breadcrumb: ["Updates", "Low Rating Action"] },
  "updates-support": { title: "Support Numbers", breadcrumb: ["Updates", "Support Numbers"] },
  "updates-tds": { title: "TDS", breadcrumb: ["Updates", "TDS"] },
  "updates-deposit": { title: "Deposit Rule", breadcrumb: ["Updates", "Deposit Rule"] },
  "updates-share": { title: "No-show Share", breadcrumb: ["Updates", "No-show Share"] },
  "updates-photos": { title: "Old Photos", breadcrumb: ["Updates", "Old Photos"] },
  "updates-agent": { title: "Agent Booking", breadcrumb: ["Updates", "Agent Booking"] },
  "updates-pay": { title: "Pay to Confirm", breadcrumb: ["Updates", "Pay to Confirm"] },
  "updates-ledger": { title: "Ledger in Apps", breadcrumb: ["Updates", "Ledger in Apps"] },
  "updates-pause": { title: "Pause New Work", breadcrumb: ["Updates", "Pause New Work"] },
  "updates-expiry": { title: "Expired Papers", breadcrumb: ["Updates", "Expired Papers"] },
  "updates-bulk": { title: "Bulk Wallet", breadcrumb: ["Updates", "Bulk Wallet"] },
  "updates-phones": { title: "Shared Phones", breadcrumb: ["Updates", "Shared Phones"] },
  "updates-commission": { title: "Commission", breadcrumb: ["Updates", "Commission"] },
  "updates-area": { title: "Service Area", breadcrumb: ["Updates", "Service Area"] },
  "updates-incentive": { title: "Incentives", breadcrumb: ["Updates", "Incentives"] },
  "updates-inbox": { title: "Inbox settings", breadcrumb: ["Updates", "Inbox"] },
  "updates-ownfleet": { title: "NESAM Own Fleet", breadcrumb: ["Master Control", "NESAM Own Fleet"] },
  "updates-ownpay": { title: "Own Payroll", breadcrumb: ["Master Control", "Own Payroll"] },
  "updates-ownatt": { title: "Own Attendance", breadcrumb: ["Master Control", "Own Attendance"] },
  "updates-owncash": { title: "Cash Handover", breadcrumb: ["Master Control", "Cash Handover"] },
  "updates-owncost": { title: "Vehicle Cost", breadcrumb: ["Master Control", "Vehicle Cost"] },
  penalties: { title: "Penalties & Disputes", breadcrumb: ["Finance", ""] },
  reports: { title: "Reports & Analytics", breadcrumb: ["Finance", "Reports & Analytics"] },
  b2b: { title: "Corporate & B2B Integrations", breadcrumb: ["Office", ""] },
  notifications: { title: "Notifications", breadcrumb: ["Office", "Communication"] },
  reviews: { title: "Reviews & Ratings", breadcrumb: ["Office", ""] },
  "driver-ratings": { title: "Driver Ratings", breadcrumb: ["Office", ""] },
  staff: { title: "Staff & Access", breadcrumb: ["Office", "Staff & Access"] },
  "staff-letters": { title: "Staff Letters", breadcrumb: ["Office", "Staff Letters"] },
  "quotation-design": { title: "Quotation", breadcrumb: ["Administration", "Quotation"] },
  "settings-finder": { title: "Find a Setting", breadcrumb: ["Administration", "Find a Setting"] },
  ...Object.fromEntries(HUBS.map((h) => [h.id, { title: h.label, breadcrumb: [h.section, h.label] }])),
  settings: { title: "Settings", breadcrumb: ["Office", ""] },
  security: { title: "Security & Audit", breadcrumb: ["Office", "Security & Audit"] },
  legal: { title: "Terms, Privacy & Consent", breadcrumb: ["Office", "Terms & Privacy"] },
  support: { title: "Help & support", breadcrumb: ["Office", "Support"] },
};

/** Every page in sidebar order — the landing page is the first one the signed-in admin may open. */
const NAV_ORDER = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id));

/** A "profile:<id>" tab opens that record's profile on the Driver Partners / Vehicles registry. */
const profileOf = (tab?: string) => (tab?.startsWith("profile:") ? tab.slice("profile:".length) : undefined);

/**
 * The open page lives in the address (#/inbox, #/drivers?tab=…, #/booking/<id>) so a browser refresh
 * stays on the same page instead of going back to the home page.
 */
function readRoute(): { page?: string; tab?: string; bookingId?: string } {
  try {
    const raw = window.location.hash.replace(/^#\/?/, "");
    if (!raw) return {};
    const [path = "", query = ""] = raw.split("?");
    const tab = new URLSearchParams(query).get("tab") ?? undefined;
    if (path.startsWith("booking/")) return { bookingId: decodeURIComponent(path.slice("booking/".length)) || undefined };
    return { page: decodeURIComponent(path), tab };
  } catch { return {}; }
}
function writeRoute(page: string, tab: string | undefined, bookingId: string | null) {
  const next = bookingId ? `#/booking/${encodeURIComponent(bookingId)}` : `#/${page}${tab ? `?tab=${encodeURIComponent(tab)}` : ""}`;
  if (window.location.hash !== next) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${next}`);
}

function AdminShell({ session }: { session: AdminSession }) {
  const home = landingPage(session.access, NAV_ORDER) ?? "dashboard";
  // Where this refresh should land: the page in the address when it exists and this staff ID may open it.
  const [start] = useState(() => {
    const r = readRoute();
    if (r.bookingId && canAccessPage(session.access, "bookings")) return { page: "bookings", tab: undefined, bookingId: r.bookingId };
    if (r.page) {
      const d = resolveAdminDestination(r.page, r.tab);
      if (pageMeta[d.page] && canAccessPage(session.access, d.page)) return { page: d.page, tab: d.tab, bookingId: null };
    }
    return { page: home, tab: undefined, bookingId: null };
  });
  const [activePage, setActivePage] = useState(start.page);
  const [collapsed, setCollapsed] = useState(false);
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(
    start.bookingId,
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileVisit, setProfileVisit] = useState(0);
  const badges = useNavBadges(session.access);
  useAutoCancelSweep(session.access.permissions.includes("operations"));
  const [bookingsTab, setBookingsTab] = useState<string | undefined>(start.tab);
  const { toast, show: showToast } = useToast(9000);
  // Creating a booking needs the Bookings → Create right; Quick Fare hides its Book buttons without it.
  const canCreateBooking = canDo(session.access, "Bookings", "create");
  const canQuickFare = canAccessPage(session.access, "quick-fare");
  // Dashboard desk and booking source: chosen in the header on any page, kept while navigating.
  const [desk, setDesk] = useState<DeskId>(() => loadDeskPrefs().desk);
  const [deskRequest, setDeskRequest] = useState(0);
  const [source, setSource] = useState<SourceScope>(() => loadDeskPrefs().source);
  useEffect(() => saveDeskPrefs({ desk, source }), [desk, source]);

  const currentPage = selectedBookingId ? "booking-detail" : activePage;
  useEffect(() => writeRoute(activePage, bookingsTab, selectedBookingId), [activePage, bookingsTab, selectedBookingId]);
  const baseMeta = pageMeta[currentPage] || pageMeta["dashboard"];
  // The top bar names the page the way the sidebar does; detail screens keep their own title.
  const navLabel = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === currentPage)?.label;
  // The breadcrumb names the same group the sidebar shows the page in.
  const group = groupOfPage(currentPage);
  const meta = { ...baseMeta, title: navLabel ?? baseMeta.title, breadcrumb: group ? [group, ...baseMeta.breadcrumb.slice(1)] : baseMeta.breadcrumb };

  // Access reduced while signed in (the Master changed this Staff ID): leave a page that is no
  // longer allowed. Direct opens of a forbidden page still show the no-access screen below.
  const accessKey = JSON.stringify([session.access.permissions, session.access.matrix, session.access.duty, session.access.accessVersion ?? 0]);
  const lastAccessKey = useRef(accessKey);
  useEffect(() => {
    if (lastAccessKey.current === accessKey) return;
    lastAccessKey.current = accessKey;
    if (!canAccessPage(session.access, currentPage)) {
      setSelectedBookingId(null);
      setActivePage(home);
      showToast("Your access was changed by the Master account. This page is no longer available to you.", "error");
    }
  }, [accessKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Exports and prints follow the Export right of the page that is open.
  useEffect(() => {
    setExportGuard(() => (canExportFrom(session.access, currentPage) ? null : "Your Staff ID does not include Export for this page. Ask the Master account."));
  }, [session.access, currentPage]);

  // Staff activity: this tab's session (heartbeat, revocation) and a page-view log.
  useEffect(() => startStaffSession(session.access.staffCode ?? ""), [session.user.uid, session.access.staffCode]);
  useEffect(() => { logActivity("View page", meta.title, currentPage === "booking-detail" ? selectedBookingId ?? "" : meta.title); }, [currentPage, selectedBookingId]); // eslint-disable-line react-hooks/exhaustive-deps

  // What Fare Settings restores on mount (pricingView).
  const pricingView = useRef<PricingView | null>(null);

  /** Opens a page; false when the open Fare Settings workspace kept the admin on it (unsaved changes). */
  const navigate = (page: string, tab?: string): boolean => {
    if (!canLeaveFareWorkspace()) return false;
    ({ page, tab } = resolveAdminDestination(page, tab));
    setBookingsTab(tab);
    setActivePage(page);
    setSelectedBookingId(null);
    setMobileNavOpen(false);
    return true;
  };

  /** Find a Setting: the page of the setting, on the Fare Settings tab when it sits on one. */
  const openSetting = (e: SettingEntry) => {
    if (e.pricingTab) pricingView.current = { tab: e.pricingTab, sel: { state: "", city: "", area: "" }, filter: "All", scrollY: 0 } as PricingView;
    navigate(e.page);
  };

  /** Command Desk / Dispatch Desk from the header: the Dashboard on that desk, from any page; the source stays as chosen. */
  const selectDesk = (d: DeskId) => {
    if (currentPage !== "dashboard" && !navigate("dashboard")) return;
    setDesk(d);
    setDeskRequest((n) => n + 1);
  };
  const deskState: DeskState = { available: hasCommandDesk(session.access), desk, request: deskRequest, source, selectDesk, setSource };

  /** Notification / shortcut targets: a booking opens its details, anything else is a page. */
  const openTarget = (page: string, bookingId?: string) => {
    if (page === "booking-detail" && bookingId) {
      if (!canLeaveFareWorkspace()) return;
      setActivePage("bookings");
      setSelectedBookingId(bookingId);
      setMobileNavOpen(false);
      return;
    }
    // Aliases (older or server-side names) resolve before the existence check, so they never fall back to the home page.
    const dest = resolveAdminDestination(page);
    navigate(pageMeta[dest.page] ? dest.page : home, dest.tab);
  };

  /**
   * "Full details" / "Full profile" on the side panel. A booking opens its page, with Back returning to the page the
   * admin was on; a driver or car opens its profile on its own register.
   */
  const openFull = (page: string, id: string): boolean => {
    if (page !== "booking-detail") {
      if (!navigate(page, `profile:${id}`)) return false;
      // The same profile asked for again has to open again.
      setProfileVisit((n) => n + 1);
      return true;
    }
    if (!canLeaveFareWorkspace()) return false;
    setSelectedBookingId(id);
    setMobileNavOpen(false);
    return true;
  };

  const dashboard = (
    <Dashboard
      onNavigate={navigate}
      onSelectBooking={(id) => setSelectedBookingId(id)}
      onQuickFare={() => navigate("quick-fare")}
      badges={badges}
    />
  );

  const renderPage = (pageId: string = activePage): ReactNode => {
    if (pageId === activePage && !canAccessPage(session.access, currentPage)) {
      return <PermissionDenied area={meta.title} roleName={session.access.roleName} />;
    }
    if (selectedBookingId) {
      return (
        <BookingDetails
          bookingId={selectedBookingId}
          onBack={() => setSelectedBookingId(null)}
          onNavigate={navigate}
        />
      );
    }

    const hub = hubById(pageId);
    if (hub) {
      return <SettingsHub hub={hub} tab={bookingsTab} access={session.access} onTab={(t) => navigate(hub.id, t)} render={(id) => renderPage(id)} />;
    }

    switch (pageId) {
      // Overview
      case "dashboard":
        return dashboard;
      case "trips":
        return <Trips key={bookingsTab ?? "trips"} initialTab={bookingsTab} onOpenBooking={(id) => openTarget("booking-detail", id)} />;

      // Bookings
      case "bookings":
        return (
          <Bookings
            key={bookingsTab ?? "default"}
            initialTab={bookingsTab}
            onSelectBooking={(id) => setSelectedBookingId(id)}
            onQuickFare={() => navigate("quick-fare")}
          />
        );
      case "quick-fare":
        return (
          <QuickFare
            canBook={canCreateBooking}
            onNavigate={(page, tab) => navigate(page, tab)}
            onSelectBooking={(id) => {
              setActivePage("bookings");
              setSelectedBookingId(id);
            }}
            onEnquirySaved={() => showToast("Enquiry saved. The fare and terms are retained.")}
          />
        );
      case "marketplace":
        return <Marketplace onSelectBooking={(id) => setSelectedBookingId(id)} />;
      case "vendor-bids":
        return <VendorBids onOpenBooking={(id) => setSelectedBookingId(id)} />;

      // People
      case "customers":
        return (
          <Customers
            onNavigate={navigate}
            onBookCustomer={canCreateBooking ? () => navigate("quick-fare") : undefined}
          />
        );
      case "business":
        return <BusinessAccounts onQuote={() => navigate("quick-fare")} />;
      case "vendor-drivers":
        return <VendorDrivers key={bookingsTab ?? "vendor-drivers"} initialProfile={profileOf(bookingsTab)} onOpenBooking={(id) => openTarget("booking-detail", id)} onNavigate={navigate} />;
      case "verification":
        return <Verification onBack={() => navigate("dashboard")} />;
      case "accounts":
        return <Accounts key={bookingsTab ?? "accounts"} initialTab={bookingsTab} onNavigate={navigate} />;
      case "full-final":
        return <FullFinal key={bookingsTab ?? "ff"} initialTab={bookingsTab} onOpenBooking={(id) => openTarget("booking-detail", id)} />;
      case "vendors":
        return <Vendors onOpenBooking={(id) => openTarget("booking-detail", id)} onNavigate={navigate} />;
      case "drivers":
        return <Drivers key={bookingsTab ?? "drivers"} initialProfile={profileOf(bookingsTab)} onOpenBooking={(id) => openTarget("booking-detail", id)} onNavigate={navigate} />;
      case "blocked-list":
        return <BlockedList />;
      case "partner-links":
        return <PartnerLinks />;
      case "partner-requests":
        return <PartnerRequests onOpenBooking={(id) => openTarget("booking-detail", id)} />;

      // Fleet
      case "vehicles":
        return <Vehicles key={bookingsTab ?? "vehicles"} initialProfile={profileOf(bookingsTab)} onOpenBooking={(id) => openTarget("booking-detail", id)} onNavigate={navigate} />;
      case "categories":
        // Vehicle Categories now lives under Fare Settings → Cab types; this keeps older links and the sidebar shortcut working
        // (same pricing access). Re-keyed so arriving from the Pricing page itself still opens the right section.
        return (
          <Pricing
            key="categories-alias"
            onNavigate={navigate}
            restore={pricingView.current ?? CATEGORIES_VIEW}
            onRestored={() => { pricingView.current = null; }}
          />
        );

      // Finance
      case "payments":
        return <Payments onSelectBooking={(id) => setSelectedBookingId(id)} />;
      case "invoices":
        return <Invoices />;
      case "earnings":
        return <DriverEarnings />;
      case "vendor-finance":
        return <VendorFinance />;
      case "security-deposit":
        return <SecurityDeposit />;

      // Compliance
      case "penalties":
        return <Penalties onOpenBooking={(id) => openTarget("booking-detail", id)} onNavigate={navigate} />;
      case "reports":
        return <ReportsGst key={bookingsTab ?? "reports"} initialTab={bookingsTab} onNavigate={navigate} />;

      // System
      case "b2b":
        return <B2BIntegrations />;
      case "notifications":
        return <Communication onNavigate={setActivePage} initialTab={bookingsTab} />;
      case "staff":
        return <StaffRoles />;
      case "staff-letters":
        return <StaffLetters />;
      case "quotation-design":
        return <QuotationDesign />;
      case "settings-finder":
        return <SettingsFinder onOpen={openSetting} />;
      case "services":
        return <Services />;
      case "packages":
        return <TourPackages />;
      case "locations":
        return <Locations />;
      case "fare-rules":
      case "extra-charges":
      case "pricing":
        return (
          <Pricing
            onNavigate={navigate}
            restore={pricingView.current}
            onRestored={() => { pricingView.current = null; }}
          />
        );
      case "local-duties":
        return <LocalDuties />;
      case "trip-tracking":
        return <TripTracking onOpenBooking={(id) => openTarget("booking-detail", id)} />;
      case "trip-photos":
        return <TripPhotoReview onOpenBooking={(id) => openTarget("booking-detail", id)} onOpenRules={() => {
          pricingView.current = { tab: "Rules & penalties", sel: { state: "", city: "", area: "" }, filter: "All", scrollY: 0 };
          navigate("pricing");
        }} />;
      case "offers":
        return <Offers />;
      case "reviews":
        return <Reviews />;
      case "driver-ratings":
        return <DriverRatings onOpenBooking={(id) => openTarget("booking-detail", id)} />;
      case "partner-rules":
        return <PartnerRules onNavigate={navigate} />;
      case "updates-sos":
        return <Updates key="sos" section="sos" />;
      case "updates-app":
        return <Updates key="app" section="app" />;
      case "updates-rating":
        return <Updates key="rating" section="rating" />;
      case "updates-support":
        return <Updates key="support" section="support" />;
      case "updates-tds":
        return <Updates key="tds" section="tds" />;
      case "updates-deposit":
        return <Updates key="deposit" section="deposit" />;
      case "updates-share":
        return <Updates key="share" section="share" />;
      case "updates-agent":
        return <AgentBooking onOpenBooking={(id) => openTarget("booking-detail", id)} />;
      case "updates-pay":
        return <Updates key="pay" section="pay" />;
      case "updates-bulk":
        return <BulkWallet />;
      case "updates-phones":
        return <Updates key="phones" section="phones" />;
      case "updates-commission":
        return <Updates key="commission" section="commission" />;
      case "updates-area":
        return <Updates key="area" section="area" />;
      case "updates-incentive":
        return <Updates key="incentive" section="incentive" />;
      case "updates-expiry":
        return <Updates key="expiry" section="expiry" />;
      case "updates-pause":
        return <Updates key="pause" section="pause" />;
      case "topic-company":
        return <CompanyTopic />;
      case "topic-dispatch":
        return <DispatchTopic />;
      case "topic-money":
        return <MoneyTopic />;
      case "topic-deposit":
        return <DepositTopic />;
      case "topic-verify":
        return <VerificationTopic />;
      case "topic-area":
        return <AreaTopic />;
      case "updates-ledger":
        return <Updates key="ledger" section="ledger" />;
      case "updates-inbox":
        return <Updates key="inbox" section="inbox" />;
      case "updates-photos":
        return <Updates key="photos" section="photos" />;
      case "updates-ownfleet":
        return <OwnFleetPage key="roster" section="roster" />;
      case "updates-ownpay":
        return <OwnFleetPage key="payroll" section="payroll" />;
      case "updates-ownatt":
        return <OwnFleetPage key="attendance" section="attendance" />;
      case "updates-owncash":
        return <OwnFleetPage key="cash" section="cash" />;
      case "updates-owncost":
        return <OwnFleetPage key="cost" section="cost" />;
      case "settings":
        return <Settings />;
      case "security":
        return <SecurityEvents onOpenBooking={(id) => openTarget("booking-detail", id)} />;
      case "legal":
        return <LegalDocuments />;
      case "connections":
        return <Connections />;
      case "inbox":
        return <Inbox onOpenBooking={(id) => openTarget("booking-detail", id)} onNavigate={navigate} />;
      case "support":
        return <Support onOpenBooking={(id) => openTarget("booking-detail", id)} onNavigate={navigate} />;
      case "customer-leads":
        return <CustomerLeads onOpenBooking={(id) => openTarget("booking-detail", id)} onNavigate={(page, tab) => navigate(page, tab)} />;

      default:
        return canAccessPage(session.access, "dashboard") ? dashboard : <PermissionDenied area={meta.title} roleName={session.access.roleName} />;
    }
  };

  // Escape closes the mobile navigation drawer.
  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileNavOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileNavOpen]);

  return (
    <AccessProvider value={session.access}>
    <NotificationProvider onOpen={openTarget}>
    <DeskProvider value={deskState}>
    <RecordPeekProvider can={(page) => canAccessPage(session.access, page)} onFull={openFull}>
    <div className="ds-workspace" data-collapsed={collapsed} data-route={currentPage}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[200] focus:bg-white focus:px-3 focus:py-2 focus:rounded-md focus:shadow-md">
        Skip to content
      </a>
      <Sidebar
        activePage={activePage}
        onNavigate={navigate}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed(!collapsed)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        userName={session.user.displayName}
        userEmail={session.user.email}
        access={session.access}
        badges={badges}
        homePage={home}
      />

      <div className="ds-main-wrap">
        <Header
          pageId={currentPage}
          title={meta.title}
          breadcrumb={meta.breadcrumb}
          onNavigate={navigate}
          onOpen={openTarget}
          onQuickFare={canQuickFare ? () => navigate("quick-fare") : undefined}
          onOpenMenu={() => setMobileNavOpen(true)}
          userName={session.user.displayName}
          userEmail={session.user.email}
          userRole={session.access.roleName}
          onSignOut={endStaffSession}
        />

        <main id="main" tabIndex={-1} className="ds-main">
          <div className="ds-page" key={profileVisit}><PagePopups value={currentPage}>
            {/* DB-01: each page is its own file, loaded when first opened (smaller first download). */}
            <Suspense fallback={<p className="text-sm text-muted p-4" role="status">Loading…</p>}>{renderPage()}</Suspense>
          </PagePopups></div>
        </main>
        <footer className="ds-footer">
          <span>NESAM CABS · {session.access.isSuper ? "Master Admin" : session.access.roleName}</span>
          <span>Signed in as {session.user.email}</span>
        </footer>
      </div>
      <Toast toast={toast} />
    </div>
    </RecordPeekProvider>
    </DeskProvider>
    </NotificationProvider>
    </AccessProvider>
  );
}

export default function App() {
  const [session, setSession] = useState<AdminSession | null | undefined>(
    undefined,
  );
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");

  useEffect(() => {
    mountDomTranslator();
    return subscribeToAdminSession(setSession);
  }, []);

  if (session === undefined) {
    return (
      <div
        className="h-screen w-screen flex items-center justify-center"
        style={{ background: "#F5F5F5" }}
      >
        <div className="text-[13px] text-faint">Loading…</div>
      </div>
    );
  }

  if (session === null) {
    if (authMode === "signup") {
      return <Signup onBackToLogin={() => setAuthMode("signin")} />;
    }
    return <Login onSignUp={() => setAuthMode("signup")} />;
  }

  const isActiveAdmin = session.role === "admin" && session.status === "active" && (session.access.accountStatus ?? "Active") === "Active";

  if (!isActiveAdmin) {
    const [title, message] =
      session.role === "pending" && session.status === "rejected"
        ? ["Request declined", `Your request for staff access was declined${session.rejectionReason ? `: ${session.rejectionReason}` : "."}`]
        : session.role === "pending"
          ? ["Awaiting approval", "Your staff access request has been received. A super admin will assign your role from Staff & Access."]
          : session.role === "admin" && session.access.accountStatus === "Invited"
            ? ["Awaiting activation", "Your Staff ID has been created. The Master account will activate it before you can open the workspace."]
          : session.role === "admin" && session.access.accountStatus === "Suspended"
            ? ["Account suspended", "Your Staff ID is suspended. Contact the Master account (super admin) for details."]
          : session.role === "admin"
            ? ["Account deactivated", "Your staff account is deactivated. Contact a super admin if you need access again."]
            : ["Access not authorized", "This account is not a staff account. Contact the platform team if you believe this is a mistake."];
    return (
      <div
        className="h-screen w-screen flex items-center justify-center px-4"
        style={{ background: "#F5F5F5" }}
      >
        <div className="max-w-sm text-center bg-white rounded-2xl border border-line p-8 shadow-sm">
          <h1 className="text-[16px] font-bold text-ink mb-2">
            {title}
          </h1>
          <p className="text-[13px] text-muted mb-6">
            {message} ({session.user.email})
          </p>
          <button
            onClick={() => signOutAdmin()}
            className="px-4 py-2 text-[13px] font-semibold text-white rounded-lg hover:opacity-90 transition-all"
            style={{ background: "#d6162a" }}
          >
            Sign out
          </button>
        </div>
      </div>
    );
  }

  if (!landingPage(session.access, NAV_ORDER)) {
    return (
      <StatusScreen
        title="Access unavailable"
        message={session.access.kind === "none"
          ? "Your admin record has no recognised access. Ask the Master account (super admin) to set it up in Staff & Access."
          : "Your account is active but has no workspace modules yet. Ask the Master account (super admin) to grant access in Staff & Access."}
        email={session.user.email}
      />
    );
  }

  // Set before any screen subscribes; the shell remounts (fresh listeners) when the right changes.
  const redacted = needsRedactedBookings(session.access);
  setRedactedBookingReads(redacted);
  // A Staff ID reads the masked customer projection; the Master and role-based staff keep the direct read.
  const maskedCustomers = session.access.kind === "staff";
  setRedactedCustomerReads(maskedCustomers);
  return (
    <LegalGate>
      <AdminShell key={`${redacted ? "redacted" : "full"}-${maskedCustomers ? "masked" : "open"}`} session={session} />
    </LegalGate>
  );
}

function StatusScreen({ title, message, email }: { title: string; message: string; email: string | null }) {
  return (
    <div className="h-screen w-screen flex items-center justify-center px-4" style={{ background: "#F5F5F5" }}>
      <div className="max-w-sm text-center bg-white rounded-2xl border border-line p-8 shadow-sm">
        <h1 className="text-[16px] font-bold text-ink mb-2">{title}</h1>
        <p className="text-[13px] text-muted mb-6">
          {message} ({email})
        </p>
        <button
          onClick={() => void endStaffSession()}
          className="px-4 py-2 text-[13px] font-semibold text-white rounded-lg hover:opacity-90 transition-all"
          style={{ background: "#d6162a" }}
        >
          Sign out
        </button>
      </div>
    </div>
  );
}
