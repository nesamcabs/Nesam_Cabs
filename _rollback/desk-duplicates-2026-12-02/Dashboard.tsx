import { serviceLabel } from "../domain/serviceNames";
import { useState, useEffect, useMemo, useCallback } from "react";
import Icon from "../components/ui/Icon";
import "../styles/dashboardFonts";
import "../styles/dashboardLook.css";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import type { Booking, Driver, Vehicle, Customer, PenaltyRecord, MarketplaceTrip } from "../types";
import { StatusBadge, PaymentBadge, BookingSourceBadge, bookingSourceRowCls } from "../components/booking/BookingBadges";
import { BrandLogo } from "../components/booking/BrandLogo";
import { BRAND_LOOK } from "../domain/brandLook";
import OperationsSection from "../components/dashboard/OperationsSection";
import ScheduleCards from "../components/dashboard/ScheduleCards";
import OfficeDashboard from "../components/dashboard/OfficeDashboard";
import StaffDashboard from "../components/dashboard/StaffDashboard";
import { useAccess } from "../components/AccessContext";
import { hasCommandDesk, useDesk } from "../components/shell/DeskContext";
import type { NavBadges } from "../hooks/useNavBadges";
import { useNow } from "../hooks/useNow";
import { useOperationsSettings } from "../hooks/useOperationsSettings";
import { paymentOf } from "../domain/bookingFlow";
import { ErrorBanner, Toast, useToast } from "../components/Feedback";
import {
  subscribeBookings,
  subscribeDrivers,
  subscribeVehicles,
  subscribeCustomers,
  subscribePenalties,
  subscribeMarketplace,
  subscribeInvoices,
} from "../services/adminFirestoreService";
import { documentCounts, gstTotals } from "../domain/gstLedger";
import type { Invoice } from "../types";
import { approveBooking } from "../services/bookingOpsService";
import {
  formatINR,
  parseAmount,
  bookingDate,
  isPaid,
  bookingTaxable,
} from "../utils/analytics";
import { formatDateTime12, formatShortDateTime12, formatHourLabel } from "../utils/time";
import {
  buildRows,
  stageCounts,
  sourceCounts,
  deskStageOf,
  inScope,
  filterRows,
  scheduleSplit,
  periodWindow,
  revenueSummary,
  changeOf,
  changeLabel,
  pipelineValue,
  assigneeOf,
  buildDutySlip,
  serviceKeyOf,
  SERVICE_PILLS,
  SERVICE_KEYS,
  SERVICE_NAME,
  SOURCE_NAME,
  SOURCE_ORDER,
  type DeskStage,
  type TripRow,
  type Period,
  type StageFilter,
  type ServicePill,
  type TripFilters,
  NO_TRIP_FILTERS,
} from "../domain/commandDesk";
import { getBookingSourceDisplay } from "../domain/bookingSource";
import { fareOf, rupee } from "../domain/officeStage";
import { approvalOutcome } from "../domain/publishing";
import ReportingTime, { reportingText } from "../components/booking/ReportingTime";

const categoryColors: Record<string, string> = {
  "Airport Taxi": "#d6162a",
  "Outstation Cab": "#B30F20",
  "One Way Taxi": "#E8606C",
  "Local Rental": "#F4A3AB",
  "Tour Package": "#7F0B18",
};

interface DashboardProps {
  onNavigate: (page: string, tab?: string) => void;
  onSelectBooking: (id: string) => void;
  onQuickFare: () => void;
  badges?: NavBadges;
}

/**
 * One dashboard for every admin. The Master account keeps the full overview and command center.
 * Staff get sections composed from their effective access; the full business overview needs every
 * area it reads (bookings, people, fleet and finance), the booking / dispatch board needs bookings.
 */
export default function Dashboard(props: DashboardProps) {
  const access = useAccess();
  if (access.isSuper) return <MasterDashboard {...props} />;
  // The same rule decides whether the header shows the Command / Dispatch desk switch.
  const workspace = hasCommandDesk(access) ? (
    <MasterDashboard {...props} />
  ) : access.permissions.includes("operations") ? (
    <OfficeDashboard onNavigate={props.onNavigate} onSelectBooking={props.onSelectBooking} onQuickFare={props.onQuickFare} />
  ) : null;
  return <StaffDashboard access={access} badges={props.badges} onNavigate={props.onNavigate} onQuickFare={props.onQuickFare} workspace={workspace} />;
}

type DashboardView = "command" | "trips" | "analytics" | "dispatch";
/** Command Desk drill-downs ("All Trips" and "Revenue & GST" open from its cards and links). */
type CommandView = "command" | "trips" | "analytics";

function MasterDashboard({
  onNavigate,
  onSelectBooking,
  onQuickFare,
}: DashboardProps) {
  // The desk and booking source are chosen in the app header (on every page) and kept while navigating.
  const { desk, request: deskRequest, source: sourceScope } = useDesk();
  const [commandView, setCommandView] = useState<CommandView>("command");
  // Choosing a desk in the header (again) returns to that desk's main view, also from a drill-down.
  useEffect(() => setCommandView("command"), [deskRequest]);
  const activeView: DashboardView = desk === "dispatch" ? "dispatch" : commandView;
  const [cmdPeriod, setCmdPeriod] = useState<Period>("Today");
  const [analyticsPeriod, setAnalyticsPeriod] = useState<Period>("Month");
  const [filters, setFilters] = useState<TripFilters>(NO_TRIP_FILTERS);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [approvingId, setApprovingId] = useState<string | null>(null);

  const now = useNow(30000);
  const ops = useOperationsSettings();
  const { toast, show: showToast } = useToast(9000);

  const [liveBookings, setLiveBookings] = useState<Booking[]>([]);
  const [liveDrivers, setLiveDrivers] = useState<Driver[]>([]);
  const [liveVehicles, setLiveVehicles] = useState<Vehicle[]>([]);
  const [liveCustomers, setLiveCustomers] = useState<Customer[]>([]);
  const [livePenalties, setLivePenalties] = useState<PenaltyRecord[]>([]);
  const [liveMarketplace, setLiveMarketplace] = useState<MarketplaceTrip[]>([]);

  // The GST card reads the issued documents themselves; staff without finance access simply cannot read them.
  const [gstDocuments, setGstDocuments] = useState<Invoice[] | null>(null);
  const [gstDenied, setGstDenied] = useState(false);
  useEffect(() => subscribeInvoices((d) => { setGstDocuments(d); setGstDenied(false); }, () => setGstDenied(true)), [retryKey]);

  useEffect(() => {
    setLoadError(null);
    setLoaded(false);
    const u1 = subscribeBookings((d) => { setLiveBookings(d); setLoaded(true); }, setLoadError);
    const u2 = subscribeDrivers(setLiveDrivers, setLoadError);
    const u3 = subscribeVehicles(setLiveVehicles, setLoadError);
    const u4 = subscribeCustomers(setLiveCustomers, setLoadError);
    const u5 = subscribePenalties(setLivePenalties, setLoadError);
    const u6 = subscribeMarketplace(setLiveMarketplace, () => {});
    return () => { u1(); u2(); u3(); u4(); u5(); u6(); };
  }, [retryKey]);

  // Until the bookings arrive, booking-derived figures read "…" (or "—" when they could not be loaded), never a fake 0.
  const bookingsReady = loaded;
  const pendingText = loadError ? "—" : "…";
  const shown = <T,>(v: T): T | string => (bookingsReady ? v : pendingText);
  const money = (v: number) => (bookingsReady ? formatINR(v) : pendingText);
  /** Loading / error text for a list that has no rows yet; null once the bookings are loaded. */
  const listNotice = bookingsReady ? null : loadError ? "Bookings could not be loaded. Use Retry above." : "Loading bookings…";

  // Index marketplace trips by bookingId
  const marketById = useMemo(() => {
    const m = new Map<string, MarketplaceTrip>();
    for (const t of liveMarketplace) if (t.bookingId) m.set(t.bookingId, t);
    return m;
  }, [liveMarketplace]);

  // Pure domain calculations from commandDesk
  // The booking rules and the clock decide Needs attention, exactly as on Bookings.
  const stageCtx = useMemo(() => ({ rules: ops.rules, nowMs: now.getTime() }), [ops.rules, now]);
  const allRows = useMemo(() => buildRows(liveBookings, marketById, stageCtx), [liveBookings, marketById, stageCtx]);
  const scopedRows = useMemo(() => allRows.filter((r) => inScope(r.b, sourceScope)), [allRows, sourceScope]);
  const scopedBookings = useMemo(() => liveBookings.filter((b) => inScope(b, sourceScope)), [liveBookings, sourceScope]);
  const stageC = useMemo(() => stageCounts(scopedRows), [scopedRows]);
  const srcC = useMemo(() => sourceCounts(liveBookings), [liveBookings]);

  // Pipeline Gross Value
  const pipelineGross = useMemo(() => pipelineValue(scopedRows), [scopedRows]);

  // Schedules (Today & Tomorrow)
  const { today: todayTrips, tomorrow: tomorrowTrips } = useMemo(() => scheduleSplit(scopedRows, now), [scopedRows, now]);

  // Command Desk Revenue Window & Summary
  const cmdWin = useMemo(() => periodWindow(cmdPeriod, now), [cmdPeriod, now]);
  const cmdSummary = useMemo(() => revenueSummary(scopedBookings, cmdWin.start, cmdWin.end, cmdWin.buckets), [scopedBookings, cmdWin]);
  const cmdPrevSummary = useMemo(() => revenueSummary(scopedBookings, cmdWin.prevStart, cmdWin.prevEnd), [scopedBookings, cmdWin]);
  const cmdChange = useMemo(() => changeOf(cmdSummary.booked, cmdPrevSummary.booked), [cmdSummary.booked, cmdPrevSummary.booked]);

  // Analytics Revenue Window & Summary
  const anWin = useMemo(() => periodWindow(analyticsPeriod, now), [analyticsPeriod, now]);
  const anSummary = useMemo(() => revenueSummary(scopedBookings, anWin.start, anWin.end, anWin.buckets), [scopedBookings, anWin]);

  // All Trips Explorer Rows
  const tripsFiltered = useMemo(() => filterRows(allRows, sourceScope, filters), [allRows, sourceScope, filters]);

  // Actions
  const handleApproveDuty = useCallback(async (bookingId: string) => {
    if (approvingId) return;
    setApprovingId(bookingId);
    try {
      const outcome = approvalOutcome(await approveBooking(bookingId));
      showToast(`${bookingId}: ${outcome.text}`);
    } catch (err: any) {
      showToast(err.message || `Failed to approve ${bookingId}`, "error");
    } finally {
      setApprovingId(null);
    }
  }, [approvingId, showToast]);

  const handleCopyDutySlip = useCallback(async (r: TripRow) => {
    const pickupText = r.b.date ? `${r.b.date} ${r.b.time || ""}` : "Scheduled";
    const payout = r.market?.offeredPayout != null ? Number(r.market.offeredPayout) || null : null;
    const text = buildDutySlip(r.b, { pickupText, reportingText: reportingText(r.b, ops.rules), payout });
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        showToast(`Duty Slip copied for ${r.b.bookingId || r.b.id}!`);
      } else {
        showToast("Clipboard not available in this browser", "error");
      }
    } catch {
      showToast("Could not copy duty slip to clipboard", "error");
    }
  }, [showToast, ops.rules]);

  const handleStageCardClick = (stage: DeskStage) => {
    setFilters((f) => ({ ...f, stage }));
    setCommandView("trips");
  };

  return (
    <div className="dsh space-y-5">
      <Toast toast={toast} />
      {loadError && <ErrorBanner message={loadError} onRetry={() => setRetryKey((k) => k + 1)} />}

      {/* ========================================================= */}
      {/* VIEW 1: COMMAND DESK                                      */}
      {/* ========================================================= */}
      {activeView === "command" && (
        <div className="space-y-5 fade-in">
          {/* A · 5-Stage Dispatch Pipeline */}
          <section className="dsh-pipeline grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <button
              type="button"
              onClick={() => handleStageCardClick("new")}
              className="p-3.5 rounded-2xl bg-white border border-slate-200/90 dsh-stage dsh-stage--new hover:border-amber-400 text-left shadow-2xs transition-all hover:shadow-xs group cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700">1. New Bookings</span>
                <span className="dsh-stage__icon" aria-hidden="true"><Icon name="bell-ring" size={17} /></span>
              </div>
              <p className="text-2xl font-extrabold text-slate-900 mt-1.5">{shown(stageC.new)}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Awaiting office review</p>
            </button>

            <button
              type="button"
              onClick={() => handleStageCardClick("publish")}
              className="p-3.5 rounded-2xl bg-white border border-slate-200/90 dsh-stage dsh-stage--publish hover:border-blue-400 text-left shadow-2xs transition-all hover:shadow-xs group cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-700">2. To Publish</span>
                <span className="dsh-stage__icon" aria-hidden="true"><Icon name="send" size={17} /></span>
              </div>
              <p className="text-2xl font-extrabold text-slate-900 mt-1.5">{shown(stageC.publish)}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Ready for partner pool</p>
            </button>

            <button
              type="button"
              onClick={() => handleStageCardClick("published")}
              className="p-3.5 rounded-2xl bg-white border border-indigo-200/90 dsh-stage dsh-stage--published hover:border-indigo-400 text-left shadow-2xs transition-all hover:shadow-xs group cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">3. Published</span>
                <span className="dsh-stage__icon" aria-hidden="true"><Icon name="radio-tower" size={17} /></span>
              </div>
              <p className="text-2xl font-extrabold text-slate-900 mt-1.5">{shown(stageC.published)}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Open Nesam partner bidding</p>
            </button>

            <button
              type="button"
              onClick={() => handleStageCardClick("assign")}
              className="p-3.5 rounded-2xl bg-white border border-crimson-200 dsh-stage dsh-stage--assign hover:border-[#D6162A] text-left shadow-2xs transition-all hover:shadow-xs group cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#D6162A]">4. Assign Pending</span>
                <span className="dsh-stage__icon" aria-hidden="true"><Icon name="user-round-check" size={17} /></span>
              </div>
              <p className="text-2xl font-extrabold text-[#D6162A] mt-1.5">{shown(stageC.assign)}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Needs driver &amp; cab</p>
            </button>

            <button
              type="button"
              onClick={() => handleStageCardClick("attention")}
              className="p-3.5 rounded-2xl bg-white border border-orange-200 dsh-stage dsh-stage--attention hover:border-orange-500 text-left shadow-2xs transition-all hover:shadow-xs group cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-orange-700">Needs Attention</span>
                <span className="dsh-stage__icon" aria-hidden="true"><Icon name="triangle-alert" size={17} /></span>
              </div>
              <p className="text-2xl font-extrabold text-orange-700 mt-1.5">{shown(stageC.attention)}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Past cutoff or deadline</p>
            </button>

            <button
              type="button"
              onClick={() => handleStageCardClick("ontrip")}
              className="p-3.5 rounded-2xl bg-white border border-slate-200/90 dsh-stage dsh-stage--ontrip hover:border-emerald-400 text-left shadow-2xs transition-all hover:shadow-xs group cursor-pointer col-span-2 sm:col-span-1"
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">5. On Trip</span>
                <span className="dsh-stage__icon" aria-hidden="true"><Icon name="car-front" size={17} /></span>
              </div>
              <p className="text-2xl font-extrabold text-emerald-700 mt-1.5">{shown(stageC.ontrip)}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">Active duties on road</p>
            </button>
          </section>

          {/* B · Action-First 2-Column Workbench */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Left: New Bookings Queue */}
            <div className="dsh-card dsh-queue bg-white rounded-2xl border border-slate-200/90 shadow-2xs flex flex-col">
              <div className="dsh-head px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    New Bookings (Review &amp; Approve)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => handleStageCardClick("new")}
                  className="text-[11px] font-semibold text-[#D6162A] hover:underline"
                >
                  View All ({shown(stageC.new)})
                </button>
              </div>
              <div className="p-4 space-y-2.5 flex-1 max-h-[360px] overflow-y-auto">
                {scopedRows.filter((r) => r.stage === "new").length === 0 ? (
                  <div className="h-full min-h-[140px] flex flex-col items-center justify-center text-center p-4 text-slate-400" role={listNotice ? "status" : undefined}>
                    <p className="text-xs font-bold text-slate-700">{listNotice ?? "No new bookings awaiting review"}</p>
                    {!listNotice && <p className="text-[11px] mt-0.5">New bookings appear here immediately for office review.</p>}
                  </div>
                ) : (
                  scopedRows.filter((r) => r.stage === "new").slice(0, 5).map((r) => (
                    <div
                      key={r.b.id}
                      className="dsh-row dsh-row--new p-3 rounded-xl border border-slate-200/90 hover:bg-slate-50/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[11px] font-bold text-[#D6162A]">{r.b.bookingId || r.b.id}</span>
                          <BookingSourceBadge booking={r.b} size="sm" />
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700">
                            {serviceLabel(r.b.service || r.b.serviceType || "Taxi")}
                          </span>
                        </div>
                        <p className="text-xs font-bold text-slate-900 mt-1 truncate">
                          {r.b.pickup} → {r.b.drop}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {r.b.customer || r.b.customerName} • {r.b.date} ({r.b.time}) • {formatINR(fareOf(r.b))}
                          <ReportingTime b={r.b} />
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={approvingId === r.b.id}
                          onClick={() => handleApproveDuty(r.b.id)}
                          className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-[#D6162A] hover:bg-[#B30F20] text-white shadow-2xs transition-colors disabled:opacity-50"
                        >
                          {approvingId === r.b.id ? "Approving..." : "Approve Duty"}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectBooking(r.b.id)}
                          className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-slate-200 hover:bg-slate-100 text-slate-700 transition-colors"
                        >
                          View
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Right: Assignment Priority Queue */}
            <div className="dsh-card dsh-queue bg-white rounded-2xl border border-slate-200/90 shadow-2xs flex flex-col">
              <div className="dsh-head px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#D6162A] animate-pulse" />
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Assignment Priority (Own Cab / Nesam Partner)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => handleStageCardClick("assign")}
                  className="text-[11px] font-semibold text-[#D6162A] hover:underline"
                >
                  Open Queue ({shown(stageC.assign)})
                </button>
              </div>
              <div className="p-4 space-y-2.5 flex-1 max-h-[360px] overflow-y-auto">
                {scopedRows.filter((r) => r.stage === "assign").length === 0 ? (
                  <div className="h-full min-h-[140px] flex flex-col items-center justify-center text-center p-4 text-slate-400" role={listNotice ? "status" : undefined}>
                    <p className="text-xs font-bold text-slate-700">{listNotice ?? "All accepted duties are allocated"}</p>
                    {!listNotice && <p className="text-[11px] mt-0.5">Duties needing cab &amp; driver assignment appear here.</p>}
                  </div>
                ) : (
                  scopedRows.filter((r) => r.stage === "assign").slice(0, 5).map((r) => (
                    <div
                      key={r.b.id}
                      className="dsh-row dsh-row--assign p-3 rounded-xl border border-crimson-100 bg-crimson-50/20 hover:bg-crimson-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[11px] font-bold text-[#D6162A]">{r.b.bookingId || r.b.id}</span>
                          <BookingSourceBadge booking={r.b} size="sm" />
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800">
                            Needs Allocation
                          </span>
                        </div>
                        <p className="text-xs font-bold text-slate-900 mt-1 truncate">
                          {r.b.pickup} → {r.b.drop}
                        </p>
                        <p className="text-[11px] text-slate-600">
                          Pickup: <strong>{r.b.date} {r.b.time}</strong> • Fare: {formatINR(fareOf(r.b))}
                          <ReportingTime b={r.b} />
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onSelectBooking(r.b.id)}
                          className="px-3.5 py-1.5 rounded-lg text-[11px] font-bold bg-[#D6162A] hover:bg-[#B30F20] text-white shadow-2xs transition-colors"
                        >
                          Assign Driver / Cab
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          {/* C · Today's & Tomorrow's pickups, right under the two operational cards */}
          <ScheduleCards
            today={todayTrips}
            tomorrow={tomorrowTrips}
            now={now}
            loading={!loaded && !loadError}
            error={loaded ? null : loadError}
            onRetry={() => setRetryKey((k) => k + 1)}
            onManage={onSelectBooking}
          />

          {/* D · Quick Operational Strip (booking sources) */}
          <section className="dsh-sources flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-white border border-slate-200/90 text-xs shadow-2xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-slate-600 font-medium">
                Sources: <strong className="dsh-src dsh-src--nesam text-[#D6162A]"><BrandLogo brand={BRAND_LOOK.nesam} size={18} />{BRAND_LOOK.nesam.name} ({shown(srcC.nesam)})</strong> •{" "}
                <strong className="dsh-src dsh-src--people text-emerald-700"><BrandLogo brand={BRAND_LOOK.people_taxi} size={18} />{BRAND_LOOK.people_taxi.name} ({shown(srcC.people_taxi)})</strong> •{" "}
                <strong className="dsh-src dsh-src--oneway text-blue-700"><BrandLogo brand={BRAND_LOOK.onewaycarrentals} size={18} />{BRAND_LOOK.onewaycarrentals.name} ({shown(srcC.onewaycarrentals)})</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => setCommandView("analytics")}
              className="text-xs font-bold text-[#D6162A] hover:underline flex items-center gap-1 cursor-pointer"
            >
              <span>GST &amp; Revenue Report →</span>
            </button>
          </section>

          {/* E · Latest Revenue Overview & Brand Source Performance */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="dsh-card lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs flex flex-col justify-between space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-slate-900">Latest Revenue Overview</h3>
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                      cmdChange.kind === "up" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : cmdChange.kind === "down" ? "bg-red-50 text-red-700 border-red-200" : "bg-slate-50 text-slate-700 border-slate-200"
                    }`}>
                      {bookingsReady ? changeLabel(cmdChange) : pendingText}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      Live
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2.5 mt-1">
                    <p className="text-xl font-extrabold tracking-tight text-slate-900">
                      {money(cmdSummary.booked)}
                    </p>
                    <p className="text-[11px] font-medium text-slate-500">
                      Pipeline Gross: {money(pipelineGross)}
                    </p>
                  </div>
                </div>

                <div className="dsh-toggle flex items-center gap-1 bg-slate-100 p-1 rounded-xl shrink-0">
                  {(["Today", "Week", "Month"] as Period[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setCmdPeriod(p)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                        cmdPeriod === p
                          ? "bg-[#D6162A] text-white shadow-2xs"
                          : "text-slate-600 hover:text-slate-900 font-medium"
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              {/* Area Trend Chart */}
              <div className="h-36 w-full">
                {!bookingsReady ? (
                  <div className="h-full flex items-center justify-center text-[11px] text-slate-400" role="status">{listNotice}</div>
                ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={cmdWin.buckets.map((b, i) => ({ label: b.label, amount: cmdSummary.buckets[i] ?? 0 }))}
                    margin={{ top: 5, right: 5, left: -20, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="cmdRedGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#D6162A" stopOpacity={0.2} />
                        <stop offset="95%" stopColor="#D6162A" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#94A3B8" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: "#94A3B8" }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${v >= 1000 ? (v / 1000).toFixed(0) + "k" : v}`} />
                    <Tooltip formatter={(val: any) => [formatINR(Number(val) || 0), "Revenue"]} />
                    <Area type="monotone" dataKey="amount" stroke="#D6162A" strokeWidth={2} fill="url(#cmdRedGrad)" />
                  </AreaChart>
                </ResponsiveContainer>
                )}
              </div>

              {/* Service-Wise Market Ticker Strip (NSE/BSE style) */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-2 border-t border-slate-100">
                {SERVICE_KEYS.map((k) => (
                  <div key={k} className="dsh-ticker p-2 rounded-xl bg-slate-50 border border-slate-200/70 text-center">
                    <p className="text-[10px] font-bold text-slate-500 uppercase">{SERVICE_NAME[k]}</p>
                    <p className="text-xs font-extrabold text-slate-900 mt-0.5">
                      {money(cmdSummary.byService[k])}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Revenue by Booking Source */}
            <div className="dsh-card lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs flex flex-col justify-between space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Revenue by Booking Source</h3>
                  <p className="text-[11px] text-slate-500">Nesam Cabs vs PeopleTaxi.in vs One Way Car Rentals</p>
                </div>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                  3 Channels
                </span>
              </div>

              <div className="space-y-3.5">
                {SOURCE_ORDER.map((s) => {
                  const bkg = cmdSummary.bySource[s];
                  const totalBooked = Math.max(1, cmdSummary.booked);
                  const pct = Math.round((bkg.booked / totalBooked) * 100);
                  const colorCls = s === "nesam" ? "bg-[#D6162A]" : s === "people_taxi" ? "bg-[#E8606C]" : "bg-[#B30F20]";
                  return (
                    <div key={s} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-800">{SOURCE_NAME[s]}</span>
                        <span className="font-extrabold text-slate-900">
                          {money(bkg.booked)} <span className="text-[11px] text-slate-400 font-normal">{bookingsReady ? `(${bkg.count} trips • ${pct}%)` : ""}</span>
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div className={`h-full rounded-full ${colorCls} transition-all duration-500`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 text-xs flex items-center justify-between">
                <span className="text-slate-600">Total Bookings in Window:</span>
                <span className="font-bold text-slate-900">{bookingsReady ? `${cmdSummary.count} bookings` : pendingText}</span>
              </div>
            </div>
          </section>

          {/* Active & Recent Bookings Table */}
          <section className="dsh-card dsh-tablecard bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Active &amp; Recent Bookings</h3>
                <p className="text-[11px] text-slate-500">Live operational duties across all three brands</p>
              </div>
              <button
                type="button"
                onClick={() => setCommandView("trips")}
                className="text-xs font-bold text-[#D6162A] hover:underline cursor-pointer"
              >
                Full Explorer →
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="dsh-table w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-5">Booking ID &amp; Source</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Service</th>
                    <th className="py-3 px-4">Route</th>
                    <th className="py-3 px-4">Pickup</th>
                    <th className="py-3 px-4">Driver / Nesam Partner</th>
                    <th className="py-3 px-4">Fare</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {scopedRows.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-slate-400" role={listNotice ? "status" : undefined}>
                        {listNotice ?? "No bookings yet for this source."}
                      </td>
                    </tr>
                  )}
                  {scopedRows.slice(0, 8).map((r) => {
                    const as = assigneeOf(r);
                    return (
                      <tr key={r.b.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-[#D6162A]">{r.b.bookingId || r.b.id}</span>
                            <BookingSourceBadge booking={r.b} size="sm" />
                          </div>
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900">
                          {r.b.customer || r.b.customerName || "Customer"}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {serviceLabel(r.b.service || r.b.serviceType || "Taxi")}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{r.b.pickup}</p>
                          <p className="text-[11px] text-slate-500">→ {r.b.drop}</p>
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{r.b.date}</p>
                          <p className="text-[11px] text-slate-500">{r.b.time}</p>
                          <ReportingTime b={r.b} />
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-semibold text-slate-800">{as.primary}</p>
                          {as.secondary && <p className="text-[11px] text-slate-500">{as.secondary}</p>}
                        </td>
                        <td className="py-3 px-4 font-bold text-slate-900">
                          {formatINR(fareOf(r.b))}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge status={r.b.status} />
                        </td>
                        <td className="py-3 px-5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyDutySlip(r)}
                              className="px-2 py-1 rounded text-[11px] font-semibold border border-slate-200 hover:bg-slate-100 text-slate-700 transition-colors"
                              title="Copy WhatsApp Duty Slip"
                            >
                              Slip
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectBooking(r.b.id)}
                              className="px-2.5 py-1 rounded text-[11px] font-bold bg-[#D6162A] hover:bg-[#B30F20] text-white transition-colors"
                            >
                              Manage
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ========================================================= */}
      {/* VIEW 2: ALL TRIPS EXPLORER                                */}
      {/* ========================================================= */}
      {activeView === "trips" && (
        <div className="space-y-4 fade-in">
          {/* Filter Bar & Tabs */}
          <div className="dsh-card dsh-filters bg-white rounded-2xl border border-slate-200/90 p-4 space-y-3 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  { id: "all" as StageFilter, label: "All Trips", count: scopedRows.length },
                  { id: "new" as StageFilter, label: "New bookings", count: stageC.new },
                  { id: "publish" as StageFilter, label: "To publish", count: stageC.publish },
                  { id: "published" as StageFilter, label: "Published", count: stageC.published },
                  { id: "assign" as StageFilter, label: "Assign pending", count: stageC.assign },
                  { id: "attention" as StageFilter, label: "Needs attention", count: stageC.attention },
                  { id: "ontrip" as StageFilter, label: "Ongoing", count: stageC.ontrip },
                  { id: "assigned" as StageFilter, label: "Assigned", count: stageC.assigned },
                  { id: "completed" as StageFilter, label: "Completed", count: stageC.completed },
                  { id: "cancelled" as StageFilter, label: "Cancelled", count: stageC.cancelled },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setFilters((f) => ({ ...f, stage: t.id }))}
                    className={`h-8 px-3 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                      filters.stage === t.id
                        ? "bg-[#D6162A] text-white shadow-2xs"
                        : "bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium"
                    }`}
                  >
                    <span>{t.label}</span>
                    <span className={`min-w-5 px-1.5 py-0.5 rounded-full text-[10px] leading-none text-center ${
                      filters.stage === t.id ? "bg-white/20 text-white" : "bg-white text-slate-700 font-bold"
                    }`}>
                      {shown(t.count)}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="dsh-filter-row flex flex-col sm:flex-row sm:items-center justify-center gap-3 pt-3 border-t border-slate-100">
              <div className="flex items-center gap-1.5 flex-wrap">
                {SERVICE_PILLS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setFilters((f) => ({ ...f, service: p }))}
                    className={`h-8 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      filters.service === p
                        ? "bg-[#D6162A] text-white"
                        : "bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/80"
                    }`}
                  >
                    {serviceLabel(p)}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={filters.search}
                  onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                  placeholder="Search ID, city, customer"
                  aria-label="Filter trips by booking ID, city or customer"
                  className="h-8 w-56 px-3 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-[#D6162A] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setFilters(NO_TRIP_FILTERS)}
                  className="h-8 px-3 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
                >
                  Clear
                </button>
                <span className="dsh-count h-8 inline-flex items-center px-3 rounded-full text-xs font-bold whitespace-nowrap">
                  {bookingsReady ? `${tripsFiltered.length} matching records` : pendingText}
                </span>
              </div>
            </div>
          </div>

          {/* Full Trips Table */}
          <div className="dsh-card dsh-tablecard bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-x-auto">
            <table className="dsh-table w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <th className="py-3 px-5">Booking ID &amp; Source</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Service</th>
                  <th className="py-3 px-4">Route</th>
                  <th className="py-3 px-4">Pickup</th>
                  <th className="py-3 px-4">Driver / Nesam Partner</th>
                  <th className="py-3 px-4">Fare</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tripsFiltered.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-14 text-center text-slate-400" role={listNotice ? "status" : undefined}>
                      <div className="dsh-empty flex flex-col items-center gap-2">
                        <span className="dsh-empty-icon" aria-hidden="true">
                          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="3" width="16" height="18" rx="3" /><path d="M8 8h8M8 12h8M8 16h4" /></svg>
                        </span>
                        <p className="text-sm font-semibold text-slate-600">{listNotice ?? "No bookings match the selected filters."}</p>
                        {!listNotice && (
                          <button
                            type="button"
                            onClick={() => setFilters(NO_TRIP_FILTERS)}
                            className="h-8 px-4 rounded-full text-xs font-bold bg-[#D6162A] hover:bg-[#B30F20] text-white transition-colors cursor-pointer"
                          >
                            Show all trips
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  tripsFiltered.map((r) => {
                    const as = assigneeOf(r);
                    return (
                      <tr key={r.b.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-[#D6162A]">{r.b.bookingId || r.b.id}</span>
                            <BookingSourceBadge booking={r.b} size="sm" />
                          </div>
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900">
                          {r.b.customer || r.b.customerName || "Customer"}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {serviceLabel(r.b.service || r.b.serviceType || "Taxi")}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{r.b.pickup}</p>
                          <p className="text-[11px] text-slate-500">→ {r.b.drop}</p>
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{r.b.date}</p>
                          <p className="text-[11px] text-slate-500">{r.b.time}</p>
                          <ReportingTime b={r.b} />
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-semibold text-slate-800">{as.primary}</p>
                          {as.secondary && <p className="text-[11px] text-slate-500">{as.secondary}</p>}
                        </td>
                        <td className="py-3 px-4 font-bold text-slate-900">
                          {formatINR(fareOf(r.b))}
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge status={r.b.status} />
                        </td>
                        <td className="py-3 px-5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyDutySlip(r)}
                              className="px-2 py-1 rounded text-[11px] font-semibold border border-slate-200 hover:bg-slate-100 text-slate-700 transition-colors"
                              title="Copy WhatsApp Duty Slip"
                            >
                              Slip
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectBooking(r.b.id)}
                              className="px-2.5 py-1 rounded text-[11px] font-bold bg-[#D6162A] hover:bg-[#B30F20] text-white transition-colors"
                            >
                              Manage
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* VIEW 3: REVENUE & GST ANALYTICS                           */}
      {/* ========================================================= */}
      {activeView === "analytics" && (
        <div className="space-y-5 fade-in">
          {/* Top KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="dsh-kpi bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Bookings</p>
              <p className="text-2xl font-extrabold text-slate-900 mt-1">{shown(scopedBookings.length)}</p>
            </div>
            <div className="dsh-kpi bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Active On-Road Trips</p>
              <p className="text-2xl font-extrabold text-emerald-700 mt-1">{shown(stageC.ontrip)}</p>
            </div>
            <div className="dsh-kpi bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Pipeline Gross Value</p>
              <p className="text-2xl font-extrabold text-[#D6162A] mt-1">{money(pipelineGross)}</p>
            </div>
          </div>

          {/* Revenue Chart + Booking Types Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="dsh-card lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Revenue Overview</h3>
                  <p className="text-xs font-semibold text-emerald-700">Total in Period: {money(anSummary.booked)}</p>
                </div>
                <div className="dsh-toggle flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
                  {(["Today", "Week", "Month", "Year"] as Period[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setAnalyticsPeriod(p)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                        analyticsPeriod === p
                          ? "bg-[#D6162A] text-white shadow-2xs"
                          : "text-slate-600 hover:text-slate-900 font-medium"
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-44 w-full">
                {!bookingsReady ? (
                  <div className="h-full flex items-center justify-center text-[11px] text-slate-400" role="status">{listNotice}</div>
                ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={anWin.buckets.map((b, i) => ({ label: b.label, amount: anSummary.buckets[i] ?? 0 }))}
                    margin={{ top: 5, right: 5, left: -20, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#94A3B8" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: "#94A3B8" }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${v >= 1000 ? (v / 1000).toFixed(0) + "k" : v}`} />
                    <Tooltip formatter={(val: any) => [formatINR(Number(val) || 0), "Revenue"]} />
                    <Bar dataKey="amount" fill="#D6162A" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
                )}
              </div>
            </div>

            {/* Booking Types Distribution */}
            <div className="dsh-card lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
              <h3 className="text-sm font-bold text-slate-900">Booking Types Split</h3>
              <div className="space-y-3">
                {[
                  "Local Rental",
                  "One Way Taxi",
                  "Outstation Cab",
                  "Airport Taxi",
                  "Tour Package",
                ].map((cat) => {
                  const count = scopedBookings.filter((b) => (b.service || b.serviceType || "").includes(cat)).length;
                  const total = Math.max(1, scopedBookings.length);
                  const pct = Math.round((count / total) * 100);
                  const color = categoryColors[cat] || "#D6162A";
                  return (
                    <div key={cat} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800">{serviceLabel(cat)}</span>
                        <span className="font-bold text-slate-900">{bookingsReady ? `${count} trips (${pct}%)` : pendingText}</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: color }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* GST from the issued documents of the period: stored figures only, split as each document records it. */}
          <section className="dsh-card dsh-gstcard bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">GST summary · issued documents</h3>
                <p className="text-[11px] text-slate-500">Tax invoices, bills of supply and debit notes dated in this period, less credit notes. Pro formas and voided documents are left out.</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate("reports-gst")}
                className="text-xs font-bold text-[#D6162A] hover:underline"
              >
                Detailed GST Ledger →
              </button>
            </div>

            {(() => {
              if (gstDenied) return <p className="text-xs text-slate-500">Invoices can be read only with finance, reports or compliance access.</p>;
              if (!gstDocuments) return <p className="text-xs text-slate-500">Loading invoices…</p>;
              const inPeriod = (i: Invoice) => { const at = Date.parse(`${i.invoiceDate}T12:00:00+05:30`); return at >= anWin.start && at < anWin.end; };
              const t = gstTotals(gstDocuments, inPeriod);
              const rupees = (v: number) => "₹" + v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              const cards: [string, number][] = [["Taxable value", t.taxable], ["CGST", t.cgst], ["SGST", t.sgst], ["UTGST", t.utgst], ["IGST", t.igst], ["Total GST", t.totalTax], ["Gross billed", t.gross], ["Net of GST", t.net]];
              return (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                    {cards.map(([label, value]) => (
                      <div key={label} className="dsh-gst p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                        <p className="text-[10px] font-bold text-slate-400 uppercase">{label}</p>
                        <p className="text-lg font-extrabold text-slate-900 mt-1">{rupees(value)}</p>
                      </div>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {documentCounts(gstDocuments, inPeriod).map((c) => `${c.label}: ${c.count}`).join(" · ") || "No documents in this period."}
                    {t.unsplitTax ? ` · ${rupees(t.unsplitTax)} of tax has no recorded split: check those documents.` : ""}
                  </p>
                </>
              );
            })()}
          </section>
        </div>
      )}

      {/* ========================================================= */}
      {/* VIEW 4: DISPATCH DESK (PRESERVED OPERATIONS & OFFICE)      */}
      {/* ========================================================= */}
      {activeView === "dispatch" && (
        <div className="space-y-6 fade-in">
          <OfficeDashboard
            onNavigate={onNavigate}
            onSelectBooking={onSelectBooking}
            onQuickFare={onQuickFare}
          />
          <OperationsSection
            bookings={liveBookings}
            penalties={livePenalties}
            now={now}
            thresholds={ops}
            loading={!loaded && !loadError}
            onNavigate={onNavigate}
            onSelectBooking={onSelectBooking}
          />
        </div>
      )}
    </div>
  );
}
