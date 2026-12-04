import { serviceLabel, byServiceOrder } from "../domain/serviceNames";
import { useEffect, useMemo, useState } from "react";
import {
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
  Legend,
  LineChart,
  Line,
} from "recharts";
import type { Booking, Vendor } from "../types";
import { subscribeBookings, subscribeVendors } from "../services/adminFirestoreService";
import { formatINR, formatPct, parseAmount, pctChange } from "../utils/analytics";
import { monthlyGst } from "../domain/gstLedger";
import { subscribeInvoices } from "../services/adminFirestoreService";
import type { Invoice } from "../types";
import { subscribeLedger, summarizePartner, tripDate, type LedgerEntry } from "../services/earningsService";
import { toDate } from "../services/paymentService";
import { normalizeVendorStatus, VENDOR_STATUS_META } from "../utils/vendorStatus";
import { ErrorBanner } from "../components/Feedback";
import InfoTip from "../components/ui/InfoTip";
import { Button } from "../components/ui";
import { StageBar } from "../components/ui/ListKit";
import "../styles/reports.css";

const COLORS = ["#d6162a", "#f06a78", "#8d0f1d", "#f7b0b8", "#98a2b3", "#d0d5dd", "#667085"];

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const content = [headers.join(","), ...rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8;" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const monthStart = (key: string) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1);
/** Booking date used for demand metrics (when it was booked). */
const bookedOn = (b: Booking) => toDate(b.createdAt) ?? (b.date ? toDate(b.date) : null);
const isPaid = (b: Booking) => b.payment === "Paid" || b.paymentStatus === "Paid";
const serviceOf = (b: Booking) => serviceLabel((b.service || b.serviceType || "Unspecified").trim() || "Unspecified");
const vendorName = (v: Vendor) => v.companyName || (v as Vendor & { business?: { businessName?: string } }).business?.businessName || v.name || v.id;

interface PeriodStats {
  bookings: number;
  completed: number;
  cancelled: number;
  completedRevenue: number;
  collected: number;
}

function periodStats(bookings: Booking[], key: string): PeriodStats {
  const s: PeriodStats = { bookings: 0, completed: 0, cancelled: 0, completedRevenue: 0, collected: 0 };
  for (const b of bookings) {
    const booked = bookedOn(b);
    if (booked && monthKey(booked) === key) {
      s.bookings += 1;
      if (b.status === "Cancelled") s.cancelled += 1;
    }
    if (b.status === "Completed") {
      const done = tripDate(b);
      if (done && monthKey(done) === key) {
        s.completed += 1;
        s.completedRevenue += parseAmount(b.fare);
        if (isPaid(b)) s.collected += parseAmount(b.fare) + Number(b.tollCharges || 0);
      }
    }
  }
  return s;
}

export default function ReportsAnalytics() {
  const [activeTab, setActiveTab] = useState<"bookings" | "revenue" | "vendors" | "cancellations" | "gst">("bookings");
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [period, setPeriod] = useState(() => monthKey(new Date()));

  useEffect(() => {
    setLoading(true);
    setLoadError(null);
    const fail = (m: string) => {
      setLoadError(m);
      setLoading(false);
    };
    const unsubs = [
      subscribeBookings((d) => {
        setBookings(d);
        setLoading(false);
      }, fail),
      subscribeVendors(setVendors, fail),
      subscribeLedger(setLedger, fail),
    ];
    return () => unsubs.forEach((u) => u());
  }, [retryKey]);

  const prevPeriod = useMemo(() => {
    const d = monthStart(period);
    d.setMonth(d.getMonth() - 1);
    return monthKey(d);
  }, [period]);
  const periodLabel = monthStart(period).toLocaleString("en-IN", { month: "long", year: "numeric" });
  const periodEnd = useMemo(() => {
    const d = monthStart(period);
    return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
  }, [period]);

  const cur = useMemo(() => periodStats(bookings, period), [bookings, period]);
  const prev = useMemo(() => periodStats(bookings, prevPeriod), [bookings, prevPeriod]);
  const avg = (s: PeriodStats) => (s.completed ? s.completedRevenue / s.completed : 0);
  const rate = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "—");

  const summaryCards = [
    { label: "Bookings received", value: cur.bookings.toLocaleString("en-IN"), change: pctChange(cur.bookings, prev.bookings), invert: false },
    { label: "Completed Trip Revenue", value: formatINR(cur.completedRevenue), change: pctChange(cur.completedRevenue, prev.completedRevenue), invert: false },
    { label: "Payments collected (completed trips)", value: formatINR(cur.collected), change: pctChange(cur.collected, prev.collected), invert: false },
    { label: "Cancellations", value: `${cur.cancelled} (${rate(cur.cancelled, cur.bookings)})`, change: pctChange(cur.cancelled, prev.cancelled), invert: true },
    { label: "Avg completed trip value", value: formatINR(avg(cur)), change: pctChange(avg(cur), avg(prev)), invert: false },
  ];

  const byService = useMemo(() => {
    const m = new Map<string, { name: string; thisMonth: number; lastMonth: number }>();
    for (const b of bookings) {
      const d = bookedOn(b);
      if (!d) continue;
      const k = monthKey(d);
      if (k !== period && k !== prevPeriod) continue;
      const name = serviceOf(b);
      const row = m.get(name) ?? { name, thisMonth: 0, lastMonth: 0 };
      if (k === period) row.thisMonth += 1;
      else row.lastMonth += 1;
      m.set(name, row);
    }
    return [...m.values()].sort((a, b) => byServiceOrder(a.name, b.name) || b.thisMonth - a.thisMonth || b.lastMonth - a.lastMonth);
  }, [bookings, period, prevPeriod]);

  const revenueTrend = useMemo(() => {
    const out: { month: string; completed: number; collected: number; trips: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = monthStart(period);
      d.setMonth(d.getMonth() - i);
      const s = periodStats(bookings, monthKey(d));
      out.push({ month: d.toLocaleString("en-IN", { month: "short", year: "2-digit" }), completed: s.completedRevenue, collected: s.collected, trips: s.completed });
    }
    return out;
  }, [bookings, period]);

  const vendorRows = useMemo(() => {
    const range = { from: monthStart(period), to: periodEnd };
    return vendors
      .map((v) => ({ v, status: normalizeVendorStatus(v), s: summarizePartner("vendor", v.id, bookings, ledger, undefined, range) }))
      .filter((r) => r.status === "APPROVED" || r.s.completedTrips > 0)
      .sort((a, b) => b.s.grossFares - a.s.grossFares);
  }, [vendors, bookings, ledger, period, periodEnd]);

  const cancellationReasons = useMemo(() => {
    const cancelled = bookings.filter((b) => {
      const d = bookedOn(b);
      return b.status === "Cancelled" && d && monthKey(d) === period;
    });
    const counts = new Map<string, number>();
    for (const b of cancelled) {
      const x = b as Booking & { cancelReason?: string; cancellationReason?: string; cancelledBy?: string };
      // The office reason first: cancelReason is the wording shown to the customer.
      const reason = (x.cancellation?.reason || x.cancelReason || x.cancellationReason || "Not specified").trim();
      counts.set(reason, (counts.get(reason) || 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([reason, count]) => ({ reason, count, pct: cancelled.length ? `${Math.round((count / cancelled.length) * 100)}%` : "0%" }));
  }, [bookings, period]);

  const [gstDocuments, setGstDocuments] = useState<Invoice[]>([]);
  useEffect(() => subscribeInvoices(setGstDocuments, () => setGstDocuments([])), []);
  const gstRows = useMemo(() => monthlyGst(gstDocuments), [gstDocuments]);

  const monthOptions = useMemo(() => {
    const keys = new Set<string>([monthKey(new Date())]);
    for (const b of bookings) {
      const d = bookedOn(b) ?? tripDate(b);
      if (d) keys.add(monthKey(d));
    }
    return [...keys].sort().reverse();
  }, [bookings]);

  const handleExportReport = () => {
    if (activeTab === "bookings") {
      downloadCsv(`nesam_bookings_by_service_${period}.csv`, ["Service", periodLabel, "Previous month"], byService.map((b) => [b.name, b.thisMonth, b.lastMonth]));
    } else if (activeTab === "revenue") {
      downloadCsv(`nesam_revenue_trend_${period}.csv`, ["Month", "Completed Trips", "Completed Trip Revenue", "Collected"], revenueTrend.map((r) => [r.month, r.trips, r.completed, r.collected]));
    } else if (activeTab === "vendors") {
      downloadCsv(`nesam_vendor_report_${period}.csv`, ["Nesam Partner", "Status", "Completed Trips", "Gross Fares", "Nesam Partner Earnings", "Platform Share"], vendorRows.map((r) => [vendorName(r.v), VENDOR_STATUS_META[r.status].label, r.s.completedTrips, r.s.grossFares, r.s.earnings, r.s.platformShare]));
    } else if (activeTab === "cancellations") {
      downloadCsv(`nesam_cancellations_${period}.csv`, ["Cancellation Reason", "Bookings", "Share"], cancellationReasons.map((c) => [c.reason, c.count, c.pct]));
    } else {
      downloadCsv("nesam_gst_summary.csv", ["Month", "Documents", "Taxable Value", "CGST", "SGST", "UTGST", "IGST", "Total GST", "Gross billed", "Net of GST"], gstRows.map((g) => [g.month, g.documents, g.taxable, g.cgst, g.sgst, g.utgst, g.igst, g.totalTax, g.gross, g.net]));
    }
  };

  const Empty = ({ text }: { text: string }) => <p className="rpt-empty">{text}</p>;

  return (
    <section className="rpt-sheet" aria-label="Business analytics">
      {loadError && <ErrorBanner message={loadError} onRetry={() => setRetryKey((k) => k + 1)} />}

      <div className="rpt-head">
        <select aria-label="Report month" value={period} onChange={(e) => setPeriod(e.target.value)} className="rpt-select">
          {monthOptions.map((k) => (
            <option key={k} value={k}>{monthStart(k).toLocaleString("en-IN", { month: "long", year: "numeric" })}</option>
          ))}
        </select>
        <Button size="sm" icon="download" onClick={handleExportReport}>Export active view (CSV)</Button>
        <InfoTip title="Reports & business analytics" how={<>All figures are calculated from live bookings, Nesam partners and the partner ledger.</>} />
      </div>

      <div className="rpt-figures">
        {summaryCards.map((s) => {
          const good = s.change === null ? null : s.invert ? s.change <= 0 : s.change >= 0;
          return (
            <div key={s.label}>
              <span>{s.label}</span>
              <b>{loading ? "—" : s.value}</b>
              <small data-tone={good === null ? undefined : good ? "good" : "bad"}>
                {formatPct(s.change)}
                {s.change !== null && " vs previous month"}
              </small>
            </div>
          );
        })}
      </div>

      <div className="rpt-tabs">
        <StageBar
          label="Analytics view"
          tabs={[
            { id: "bookings" as const, label: "Bookings" },
            { id: "revenue" as const, label: "Revenue" },
            { id: "vendors" as const, label: "Nesam Partner reports" },
            { id: "cancellations" as const, label: "Cancellations" },
            { id: "gst" as const, label: "GST summary" },
          ]}
          value={activeTab}
          onChange={setActiveTab}
        />
      </div>

      {activeTab === "bookings" && (
        <div className="rpt-panes">
          <div>
            <h3>Bookings by service — {periodLabel} vs previous month</h3>
            {byService.length === 0 ? (
              <Empty text="No bookings in these months." />
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={byService} barSize={24}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F0F0F0" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 10, fill: "#999" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: "#999" }} axisLine={false} tickLine={false} allowDecimals={false} />
                  <Tooltip formatter={(v, n) => [`${v} bookings`, String(n)]} contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #E5E5E5" }} />
                  <Legend formatter={(v) => <span className="text-[11px] text-muted">{v}</span>} />
                  <Bar dataKey="thisMonth" name={periodLabel} fill="#d6162a" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="lastMonth" name="Previous month" fill="#D4D4D4" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
          <div>
            <h3>Service mix — {periodLabel}</h3>
            {byService.filter((d) => d.thisMonth > 0).length === 0 ? (
              <Empty text="No bookings this month." />
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <PieChart>
                  <Pie data={byService.filter((d) => d.thisMonth > 0).map((d) => ({ name: d.name, value: d.thisMonth }))} cx="50%" cy="50%" innerRadius={55} outerRadius={90} dataKey="value" paddingAngle={3}>
                    {byService.filter((d) => d.thisMonth > 0).map((_, i) => (
                      <Cell key={i} fill={COLORS[i % COLORS.length]} />
                    ))}
                  </Pie>
                  <Legend formatter={(v) => <span className="text-[11px] text-muted">{v}</span>} />
                  <Tooltip formatter={(v) => [`${v} bookings`, ""]} contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #E5E5E5" }} />
                </PieChart>
              </ResponsiveContainer>
            )}
            <div className="rpt-note">
              Completion rate: {rate(cur.completed, cur.completed + cur.cancelled)} of trips that finished or were cancelled.
            </div>
          </div>
        </div>
      )}

      {activeTab === "revenue" && (
        <div className="rpt-pane">
          <h3>Revenue — last 6 months to {periodLabel}<InfoTip title="Revenue" how={<>Completed trip revenue is the GST-inclusive fare of trips completed in the month; collected is the verified payment on those trips (incl. tolls).</>} /></h3>
          {revenueTrend.every((r) => r.completed === 0 && r.collected === 0) ? (
            <Empty text="No completed trips in this period." />
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={revenueTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F0F0F0" />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: "#999" }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: "#999" }} axisLine={false} tickLine={false} tickFormatter={(v) => formatINR(Number(v))} />
                <Tooltip formatter={(v, n) => [`₹${Math.round(Number(v)).toLocaleString("en-IN")}`, String(n)]} contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #E5E5E5" }} />
                <Legend formatter={(v) => <span className="text-[11px] text-muted">{v}</span>} />
                <Line type="monotone" dataKey="completed" name="Completed trip revenue" stroke="#d6162a" strokeWidth={2.5} dot={{ r: 4, fill: "#d6162a" }} />
                <Line type="monotone" dataKey="collected" name="Collected" stroke="#98a2b3" strokeWidth={1.5} strokeDasharray="4 2" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      )}

      {activeTab === "vendors" && (
        <div>
          <h3 className="rpt-title">Nesam Partner performance — {periodLabel} ({vendorRows.length})</h3>
          <div className="rpt-scroll">
            {vendorRows.length > 0 && <table className="rpt-table min-w-[800px]">
              <thead>
                <tr>
                  {["Nesam Partner", "Status", "Completed Trips", "Gross Fares", "Nesam Partner Earnings", "Platform Share"].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {vendorRows.map(({ v, status, s }) => (
                  <tr key={v.id}>
                    <td className="font-semibold">{vendorName(v)}</td>
                    <td>
                      <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border ${VENDOR_STATUS_META[status].badge}`}>{VENDOR_STATUS_META[status].label}</span>
                    </td>
                    <td>{s.completedTrips}</td>
                    <td>{formatINR(s.grossFares)}</td>
                    <td>{formatINR(s.earnings)}</td>
                    <td>{formatINR(s.platformShare)}</td>
                  </tr>
                ))}
              </tbody>
            </table>}
            {vendorRows.length === 0 && <Empty text="No approved Nesam partners or Nesam partner trips yet." />}
          </div>
        </div>
      )}

      {activeTab === "cancellations" && (
        <div className="rpt-pane">
          <h3>Cancellation reasons — bookings made in {periodLabel}</h3>
          {cancellationReasons.length === 0 ? (
            <Empty text="No cancellations for bookings made this month." />
          ) : (
            <ul className="rpt-reasons">
              {cancellationReasons.map((r) => (
                <li key={r.reason}>
                  <span>{r.reason}</span>
                  <span>{r.count} booking{r.count === 1 ? "" : "s"}</span>
                  <b>{r.pct}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {activeTab === "gst" && (
        <div>
          <h3 className="rpt-title">GST by month · issued documents<InfoTip title="GST by month" how={<>Stored figures of tax invoices, bills of supply and debit notes, less credit notes, by document date. Filing is done outside the platform.</>} /></h3>
          <div className="rpt-scroll">
            {gstRows.length > 0 && <table className="rpt-table min-w-[900px]">
              <thead>
                <tr>
                  {["Month", "Documents", "Taxable Value", "CGST", "SGST", "UTGST", "IGST", "Total GST", "Gross billed", "Net of GST"].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {gstRows.map((r) => (
                  <tr key={r.key}>
                    <td className="font-semibold">{r.month}</td>
                    <td>{r.documents}</td>
                    {[r.taxable, r.cgst, r.sgst, r.utgst, r.igst, r.totalTax, r.gross, r.net].map((v, i) => <td key={i}>₹{v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>}
            {gstRows.length === 0 && <Empty text="No GST documents have been issued yet." />}
          </div>
        </div>
      )}
    </section>
  );
}
