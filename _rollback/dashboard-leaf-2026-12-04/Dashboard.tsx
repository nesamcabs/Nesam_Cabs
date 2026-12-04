import { BookingLink, DriverLink, VehicleLink } from "../components/peek/BookingLink";
import { serviceLabel } from "../domain/serviceNames";
import { useState, useEffect, useMemo, useCallback } from "react";
import Icon from "../components/ui/Icon";
import "../styles/dashboardFonts";
import "../styles/dashboardLook.css";
import {
  AreaChart,
  Area,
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
} from "../services/adminFirestoreService";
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
  scheduleSplit,
  periodWindow,
  revenueSummary,
  changeOf,
  changeLabel,
  pipelineValue,
  assigneeOf,
  buildDutySlip,
  serviceKeyOf,
  SERVICE_KEYS,
  SERVICE_NAME,
  SOURCE_NAME,
  SOURCE_ORDER,
  type DeskStage,
  type TripRow,
  type Period,
  type ServicePill,
} from "../domain/commandDesk";
import { getBookingSourceDisplay } from "../domain/bookingSource";
import { fareOf } from "../domain/officeStage";
import { approvalOutcome } from "../domain/publishing";
import ReportingTime, { reportingText } from "../components/booking/ReportingTime";
import { money as rupee } from "../utils/displayFormat";
import { displayName } from "../utils/displayFormat";
import { namesShown } from "../utils/displayFormat";
import { bookingRef } from "../utils/recordCode";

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

type DashboardView = "command" | "dispatch";

function MasterDashboard({
  onNavigate,
  onSelectBooking,
  onQuickFare,
}: DashboardProps) {
  // The desk and booking source are chosen in the app header (on every page) and kept while navigating.
  // Each desk is one view; lists, trips and reports open the real pages from the sidebar, never a copy here.
  const { desk, source: sourceScope } = useDesk();
  const activeView: DashboardView = desk === "dispatch" ? "dispatch" : "command";
  const [cmdPeriod, setCmdPeriod] = useState<Period>("Today");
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

  // Actions
  const codeOfBooking = (id: string) => bookingRef(liveBookings.find((b) => b.id === id) ?? { id });

  const handleApproveDuty = useCallback(async (bookingId: string) => {
    if (approvingId) return;
    setApprovingId(bookingId);
    try {
      const outcome = approvalOutcome(await approveBooking(bookingId));
      showToast(`${codeOfBooking(bookingId)}: ${outcome.text}`);
    } catch (err: any) {
      showToast(err.message || `Failed to approve ${codeOfBooking(bookingId)}`, "error");
    } finally {
      setApprovingId(null);
    }
  }, [approvingId, showToast, liveBookings]);

  const handleCopyDutySlip = useCallback(async (r: TripRow) => {
    const pickupText = r.b.date ? `${r.b.date} ${r.b.time || ""}` : "Scheduled";
    const payout = r.market?.offeredPayout != null ? Number(r.market.offeredPayout) || null : null;
    const text = buildDutySlip(r.b, { pickupText, reportingText: reportingText(r.b, ops.rules), payout });
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        showToast(`Duty Slip copied for ${bookingRef(r.b)}!`);
      } else {
        showToast("Clipboard not available in this browser", "error");
      }
    } catch {
      showToast("Could not copy duty slip to clipboard", "error");
    }
  }, [showToast, ops.rules]);

  // A stage opens the same sidebar page and tab the Dispatch Desk cards open (Bookings, or Trips for duties on the road).
  const handleStageCardClick = (stage: DeskStage) => {
    const [page, tab]: [string, string] =
      stage === "new" ? ["bookings", "New bookings"]
      : stage === "publish" ? ["bookings", "To publish"]
      : stage === "published" ? ["bookings", "Published"]
      : stage === "attention" ? ["bookings", "Needs attention"]
      : stage === "assign" ? ["trips", "Unassigned"]
      : ["trips", "On trip"];
    onNavigate(page, tab);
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
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700">New bookings</span>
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
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-700">To publish</span>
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
                <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-700">Published</span>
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
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#D6162A]">Assign pending</span>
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
                <span className="text-[11px] font-bold uppercase tracking-wider text-orange-700">Needs attention</span>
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
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">On Trip</span>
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
                    New bookings (review &amp; approve)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => handleStageCardClick("new")}
                  className="text-[11px] font-semibold text-[#D6162A] hover:underline"
                >
                  View all ({shown(stageC.new)})
                </button>
              </div>
              <div className="p-4 space-y-2.5 flex-1">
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
                          <span className="text-[11px] font-bold text-[#D6162A]">{bookingRef(r.b)}</span>
                          <BookingSourceBadge booking={r.b} size="sm" />
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700">
                            {serviceLabel(r.b.service || r.b.serviceType || "Taxi")}
                          </span>
                        </div>
                        <p className="text-xs font-bold text-slate-900 mt-1 truncate">
                          {displayName(r.b.pickup)} → {displayName(r.b.drop)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {displayName(r.b.customer) || displayName(r.b.customerName)} • {r.b.date} ({r.b.time}) • {rupee(fareOf(r.b))}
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
                          {approvingId === r.b.id ? "Approving..." : "Approve duty"}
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
                    Assignment priority (own cab / Nesam Partner)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => handleStageCardClick("assign")}
                  className="text-[11px] font-semibold text-[#D6162A] hover:underline"
                >
                  Open queue ({shown(stageC.assign)})
                </button>
              </div>
              <div className="p-4 space-y-2.5 flex-1">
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
                          <span className="text-[11px] font-bold text-[#D6162A]">{bookingRef(r.b)}</span>
                          <BookingSourceBadge booking={r.b} size="sm" />
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800">
                            Needs allocation
                          </span>
                        </div>
                        <p className="text-xs font-bold text-slate-900 mt-1 truncate">
                          {displayName(r.b.pickup)} → {displayName(r.b.drop)}
                        </p>
                        <p className="text-[11px] text-slate-600">
                          Pickup: <strong>{r.b.date} {r.b.time}</strong> • Fare: {rupee(fareOf(r.b))}
                          <ReportingTime b={r.b} />
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onSelectBooking(r.b.id)}
                          className="px-3.5 py-1.5 rounded-lg text-[11px] font-bold bg-[#D6162A] hover:bg-[#B30F20] text-white shadow-2xs transition-colors"
                        >
                          Assign driver / cab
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
              onClick={() => onNavigate("reports", "Business analytics")}
              className="text-xs font-bold text-[#D6162A] hover:underline flex items-center gap-1 cursor-pointer"
            >
              <span>GST &amp; revenue report →</span>
            </button>
          </section>

          {/* E · Latest Revenue Overview & Brand Source Performance */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="dsh-card lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 p-5 shadow-2xs flex flex-col justify-between space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-slate-900">Latest revenue overview</h3>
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
                      Pipeline gross: {money(pipelineGross)}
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
                  <h3 className="text-sm font-bold text-slate-900">Revenue by booking source</h3>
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
                <span className="text-slate-600">Total bookings in window:</span>
                <span className="font-bold text-slate-900">{bookingsReady ? `${cmdSummary.count} bookings` : pendingText}</span>
              </div>
            </div>
          </section>

          {/* Active & Recent Bookings Table */}
          <section className="dsh-card dsh-tablecard bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Active &amp; recent bookings</h3>
                <p className="text-[11px] text-slate-500">Live operational duties across all three brands</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate("bookings")}
                className="text-xs font-bold text-[#D6162A] hover:underline cursor-pointer"
              >
                Full explorer →
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="dsh-table w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/70 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-5">Booking ID &amp; source</th>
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
                    const as = assigneeOf(namesShown(r));
                    return (
                      <tr key={r.b.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-[#D6162A]"><BookingLink id={r.b.id}>{r.b.bookingId || r.b.id}</BookingLink></span>
                            <BookingSourceBadge booking={r.b} size="sm" />
                          </div>
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900">
                          {displayName(r.b.customer) || displayName(r.b.customerName) || "Customer"}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {serviceLabel(r.b.service || r.b.serviceType || "Taxi")}
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{displayName(r.b.pickup)}</p>
                          <p className="text-[11px] text-slate-500">→ {displayName(r.b.drop)}</p>
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-medium text-slate-900">{r.b.date}</p>
                          <p className="text-[11px] text-slate-500">{r.b.time}</p>
                          <ReportingTime b={r.b} />
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-semibold text-slate-800">{r.b.assignedDriverId && as.primary === displayName(r.b.assignedDriverName || r.b.driver) ? <DriverLink id={r.b.assignedDriverId}>{as.primary}</DriverLink> : as.primary}</p>
                          {as.secondary && <p className="text-[11px] text-slate-500">{r.b.assignedVehicleNumber && as.secondary.endsWith(r.b.assignedVehicleNumber)
                            ? <>{as.secondary.slice(0, -r.b.assignedVehicleNumber.length)}<VehicleLink id={r.b.assignedVehicleId || r.b.assignedVehicleNumber}>{r.b.assignedVehicleNumber}</VehicleLink></>
                            : as.secondary}</p>}
                        </td>
                        <td className="py-3 px-4 font-bold text-slate-900">
                          {rupee(fareOf(r.b))}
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
                              title="Copy WhatsApp duty slip"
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
