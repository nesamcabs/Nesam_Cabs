import { BookingLink } from "../components/peek/BookingLink";
import { useEffect, useMemo, useState } from "react";
import SettlementQueue from "../components/SettlementQueue";
import GatewayPanel from "../components/GatewayPanel";
import AutoCashPanel from "../components/AutoCashPanel";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import type { Booking, PaymentTransaction } from "../types";
import { subscribeBookings, subscribePayments, subscribeToCollection } from "../services/adminFirestoreService";
import {
  bookingsAwaitingPayment,
  expectedAmount,
  isSuccessfulPayment,
  mapPayment,
  toDate,
  type PaymentRow,
} from "../services/paymentService";
import { RecordPaymentModal } from "../components/booking/BookingActions";
import { formatINR, parseAmount } from "../utils/analytics";
import { ErrorBanner, Modal, Toast, useToast } from "../components/Feedback";
import { formatDateTime12, formatShortDateTime12, formatHourLabel } from "../utils/time";
import { DateField } from "../components/DateTimePicker";
import { money } from "../utils/displayFormat";
import { displayName } from "../utils/displayFormat";
import { displayLabel } from "../utils/displayFormat";
import InfoTip from "../components/ui/InfoTip";
import "../styles/payments.css";
import { shortCode } from "../utils/recordCode";
import { BookingCode } from "../components/peek/BookingCode";

const statusStyle: Record<string, string> = {
  Success: "text-green-700 bg-green-50 border-green-200",
  Paid: "text-green-700 bg-green-50 border-green-200",
  Pending: "text-yellow-700 bg-yellow-50 border-yellow-200",
  Refunded: "text-gray-600 bg-gray-100 border-gray-200",
  Failed: "text-brand bg-red-50 border-red-200",
};

const rupees = (n: number) => money(n);
const dateLabel = (d: Date | null) =>
  d ? formatDateTime12(d) : "—";

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const content = [headers.join(","), ...rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8;" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function Payments({ onSelectBooking }: { onSelectBooking?: (id: string) => void } = {}) {
  const [rawPayments, setRawPayments] = useState<PaymentTransaction[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [admins, setAdmins] = useState<{ id: string; name?: string; email?: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const [tab, setTab] = useState<"transactions" | "awaiting" | "settlements">("transactions");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [methodFilter, setMethodFilter] = useState("All");
  const [fromDate, setFromDate] = useState("");
  const [toDateStr, setToDateStr] = useState("");
  const [viewing, setViewing] = useState<PaymentRow | null>(null);
  const [verifying, setVerifying] = useState<Booking | null>(null);
  const { toast, show } = useToast();

  useEffect(() => {
    setLoading(true);
    setLoadError(null);
    const fail = (m: string) => {
      setLoadError(m);
      setLoading(false);
    };
    const unsubs = [
      subscribePayments((data) => {
        setRawPayments(data);
        setLoading(false);
      }, fail),
      subscribeBookings(setBookings, fail),
      subscribeToCollection<{ id: string; name?: string; email?: string }>("admins", setAdmins, () => setAdmins([])),
    ];
    return () => unsubs.forEach((u) => u());
  }, [retryKey]);

  const payments = useMemo(
    () => rawPayments.map((p) => mapPayment(p as PaymentTransaction & Record<string, unknown>)).sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0)),
    [rawPayments],
  );
  const awaiting = useMemo(() => bookingsAwaitingPayment(bookings), [bookings]);
  const adminName = (uid: string) => {
    const a = admins.find((x) => x.id === uid);
    return a ? a.name || a.email || uid : uid || "—";
  };

  const kpis = useMemo(() => {
    const todayKey = new Date().toDateString();
    let collected = 0;
    let today = 0;
    for (const p of payments) {
      if (!isSuccessfulPayment(p.status)) continue;
      collected += p.amount;
      if (p.date?.toDateString() === todayKey) today += p.amount;
    }
    const awaitingAmount = awaiting.reduce((s, b) => s + expectedAmount(b), 0);
    return { collected, today, awaitingAmount, awaitingCount: awaiting.length, count: payments.filter((p) => isSuccessfulPayment(p.status)).length };
  }, [payments, awaiting]);

  const weekData = useMemo(() => {
    const days: { key: string; day: string; amount: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      days.push({ key: d.toDateString(), day: d.toLocaleDateString("en-IN", { weekday: "short" }), amount: 0 });
    }
    for (const p of payments) {
      if (!isSuccessfulPayment(p.status)) continue;
      const slot = days.find((d) => d.key === p.date?.toDateString());
      if (slot) slot.amount += p.amount;
    }
    return days.map(({ day, amount }) => ({ day, amount }));
  }, [payments]);

  const methodBreakdown = useMemo(() => {
    const totals = new Map<string, number>();
    for (const p of payments) if (isSuccessfulPayment(p.status)) totals.set(p.method, (totals.get(p.method) || 0) + p.amount);
    const grand = [...totals.values()].reduce((a, b) => a + b, 0);
    return [...totals.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([method, amount]) => ({ method, amount: formatINR(amount), pct: grand > 0 ? Math.round((amount / grand) * 100) : 0 }));
  }, [payments]);

  const methods = useMemo(() => [...new Set(payments.map((p) => p.method))].sort(), [payments]);
  const statuses = useMemo(() => [...new Set(payments.map((p) => p.status))].sort(), [payments]);
  const dateRangeError = fromDate && toDateStr && fromDate > toDateStr ? "The start date is after the end date." : "";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const from = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : null;
    const to = toDateStr ? new Date(`${toDateStr}T23:59:59.999`).getTime() : null;
    return payments.filter((p) => {
      if (statusFilter !== "All" && p.status !== statusFilter) return false;
      if (methodFilter !== "All" && p.method !== methodFilter) return false;
      const t = p.date?.getTime();
      if (from !== null && (t === undefined || t < from)) return false;
      if (to !== null && (t === undefined || t > to)) return false;
      return (
        !q ||
        [p.id, p.bookingCode, bookings.find((b) => b.id === p.bookingCode)?.bookingId ?? "", p.customer, p.method, p.reference].some((v) => v.toLowerCase().includes(q))
      );
    });
  }, [payments, bookings, search, statusFilter, methodFilter, fromDate, toDateStr]);

  const filteredTotal = filtered.filter((p) => isSuccessfulPayment(p.status)).reduce((s, p) => s + p.amount, 0);

  const codeFor = (v: string) => shortCode(bookings.find((b) => b.id === v)?.bookingId || v);

  const exportCsv = () =>
    downloadCsv(
      `nesam_payments_${new Date().toISOString().slice(0, 10)}.csv`,
      ["Payment ID", "Booking", "Customer", "Amount", "Method", "Gateway", "Reference", "Date", "Status", "Verified By"],
      filtered.map((p) => [p.id, codeFor(p.bookingCode), p.customer, p.amount, p.method, p.gateway, p.reference, p.date ? p.date.toISOString() : "", p.status, adminName(p.verifiedBy)]),
    );

  return (
    <div className="p-6 space-y-3">
      <Toast toast={toast} />
      {loadError && <ErrorBanner message={loadError} onRetry={() => setRetryKey((k) => k + 1)} />}

      <div className="tidy-head flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-bold text-ink">Payment transactions & collections<InfoTip title="Payment transactions & collections" how={<>Verified customer payments for completed trips. Customers pay online (Razorpay), by UPI to the company, or cash to the driver.</>} /></h1>
        </div>
      </div>

      <div className="pay-sheet">
        <GatewayPanel onToast={(t) => show(t)} />
        <AutoCashPanel onToast={(t) => show(t)} />

        {/* KPIs */}
        <div className="pay-figures">
          {[
            { label: "Total collected", value: formatINR(kpis.collected) },
            { label: "Today's collection", value: formatINR(kpis.today) },
            { label: "Payments recorded", value: kpis.count.toLocaleString("en-IN") },
            { label: `Awaiting Verification (${kpis.awaitingCount} trips)`, value: formatINR(kpis.awaitingAmount), warn: kpis.awaitingCount > 0 },
          ].map((s) => (
            <div key={s.label}>
              <span>{s.label}</span>
              <b className={s.warn ? "pay-warn" : undefined}>{loading ? "—" : s.value}</b>
            </div>
          ))}
        </div>

        {/* Chart + Methods */}
        <div className="pay-mid">
          <div>
            <h3>Collections — Last 7 days (₹)</h3>
            <ResponsiveContainer width="100%" height={160}>
              <BarChart data={weekData} barSize={24}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F0F0F0" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: "#999" }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: "#999" }} axisLine={false} tickLine={false} allowDecimals={false} tickFormatter={(v) => formatINR(Number(v))} />
                <Tooltip
                  cursor={{ fill: "#f7f8fa" }}
                  formatter={(v) => [rupees(Number(v)), "Collected"]}
                  contentStyle={{ fontSize: 12, borderRadius: 8, border: "1px solid #E5E5E5" }}
                />
                <Bar dataKey="amount" fill="#d6162a" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div>
            <h3>Payment methods</h3>
            {methodBreakdown.length > 0 ? (
              <div className="space-y-3">
                {methodBreakdown.map((m) => (
                  <div key={m.method}>
                    <div className="flex justify-between text-[12px] mb-1">
                      <span className="font-semibold text-body">{displayLabel(m.method)}</span>
                      <span className="font-bold text-ink">{m.amount} ({m.pct}%)</span>
                    </div>
                    <div className="h-1.5 bg-hover rounded-full overflow-hidden">
                      <div className="h-full rounded-full transition-all" style={{ width: `${m.pct}%`, background: "#d6162a" }} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center text-[12px] text-faint">No payments recorded yet.</div>
            )}
          </div>
        </div>

      {/* Tabs */}
      <div className="pay-tabs">
      <div className="tidy-seg flex gap-1 bg-white rounded-xl border border-line p-1 w-fit shadow-sm">
        {[
          { key: "transactions" as const, label: `Transactions (${payments.length})` },
          { key: "awaiting" as const, label: `Awaiting Verification (${awaiting.length})` },
          { key: "settlements" as const, label: "Partner payouts due" },
        ].map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-5 py-2 rounded-lg text-[13px] font-semibold transition-all cursor-pointer ${tab === t.key ? "text-white shadow-sm" : "text-muted hover:text-ink"}`}
            style={tab === t.key ? { background: "#d6162a" } : {}}
          >
            {t.label}
          </button>
        ))}
      </div>
      </div>

      {tab === "settlements" ? (
        <SettlementQueue onOpenBooking={onSelectBooking} />
      ) : tab === "transactions" ? (
        <div>
          <div className="pay-bar">
              <input
                type="search"
                placeholder="Search payment, booking, customer, reference…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select aria-label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="All">All statuses</option>
                {statuses.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select aria-label="Method" value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)}>
                <option value="All">All methods</option>
                {methods.map((m) => (
                  <option key={m} value={m}>{displayLabel(m)}</option>
                ))}
              </select>
              <label>
                From
                <DateField label="From" value={fromDate} onChange={setFromDate} />
              </label>
              <label>
                To
                <DateField label="To" value={toDateStr} onChange={setToDateStr} />
              </label>
            <button onClick={exportCsv} disabled={filtered.length === 0}>
              Export CSV
            </button>
            {dateRangeError && <p>{dateRangeError}</p>}
          </div>

          <div className="overflow-x-auto">
            <table className="pay-table min-w-[900px]">
              <thead>
                <tr>
                  {["Date", "Booking", "Customer", "Amount", "Method", "Reference", "Status", ""].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 text-[11px] text-muted whitespace-nowrap">{dateLabel(p.date)}</td>
                    <td className="px-4 py-3 text-[11px] font-mono font-semibold" style={{ color: "#d6162a" }}><BookingCode id={p.bookingCode} /></td>
                    <td className="px-4 py-3 text-[12px] font-medium text-ink">{displayName(p.customer) || "—"}</td>
                    <td className="px-4 py-3 text-[12px] font-bold text-ink">{rupees(p.amount)}</td>
                    <td className="px-4 py-3 text-[12px] text-body font-medium">{displayLabel(p.method)}</td>
                    <td className="px-4 py-3 text-[11px] text-muted font-mono max-w-[180px] truncate">{p.reference || "—"}</td>
                    <td className="px-4 py-3">
                      <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${statusStyle[p.status] || "text-gray-600 bg-gray-100 border-gray-200"}`}>{p.status}</span>
                    </td>
                    <td className="px-4 py-3">
                      <button onClick={() => setViewing(p)} className="text-[11px] px-2.5 py-1 rounded-md border border-line hover:bg-brand-soft text-brand font-semibold">
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && filtered.length === 0 && (
              <div className="pay-empty">
                {payments.length === 0 ? "No payments recorded yet." : "No payments match your filters."}
              </div>
            )}
            {loading && <div className="pay-empty">Loading payments…</div>}
          </div>
          <div className="pay-foot">
            {filtered.length} shown • {formatINR(filteredTotal)} collected
          </div>
        </div>
      ) : (
        <div>
          <div className="pay-note">
            <h3>Completed trips with a balance due<InfoTip title="Completed trips with a balance due" how={<>Record each payment received — cash, UPI or bank transfer, in one or more parts, and who collected it. The paid amount and balance are worked out from these records.</>} /></h3>
          </div>
          <div className="overflow-x-auto">
            <table className="pay-table min-w-[850px]">
              <thead>
                <tr>
                  {["Booking", "Customer", "Route", "Method", "Balance Due", "Completed", ""].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {awaiting.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-3 text-[11px] font-mono font-semibold" style={{ color: "#d6162a" }}><BookingLink id={b.id}>{b.bookingId || b.id}</BookingLink></td>
                    <td className="px-4 py-3 text-[12px] text-ink">{displayName(b.customer) || displayName(b.customerName) || "—"}</td>
                    <td className="px-4 py-3 text-[11px] text-muted max-w-[220px] truncate">{displayName(b.pickup)} → {displayName(b.drop)}</td>
                    <td className="px-4 py-3 text-[12px] text-body">{b.paymentMethod || "—"}</td>
                    <td className="px-4 py-3 text-[12px] font-bold text-ink">
                      {rupees(expectedAmount(b))}
                      {Number(b.tollCharges || 0) > 0 && <div className="text-[10px] font-normal text-faint">incl. tolls {rupees(Number(b.tollCharges))}</div>}
                      {b.paymentSummary && b.paymentSummary.totalPaid > 0 && <div className="text-[10px] font-normal text-faint">paid {rupees(b.paymentSummary.totalPaid)}</div>}
                    </td>
                    <td className="px-4 py-3 text-[11px] text-muted">{dateLabel(toDate(b.completedAt))}</td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => setVerifying(b)}
                        className="text-[11px] px-3 py-1.5 rounded-md bg-brand text-white font-semibold hover:opacity-90"
                      >
                        Record payment
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!loading && awaiting.length === 0 && (
              <div className="pay-empty">No completed trips are waiting for payment verification.</div>
            )}
          </div>
        </div>
      )}
      </div>

      {viewing && (
        <Modal title={`Payment ${viewing.id}`} onClose={() => setViewing(null)}>
          <div className="grid grid-cols-2 gap-2 text-[12px]">
            {[
              ["Booking", <BookingCode key="b" id={viewing.bookingCode} />],
              ["Customer", viewing.customer || "—"],
              ["Amount", rupees(viewing.amount)],
              ["Status", viewing.status],
              ["Method", viewing.method],
              ["Gateway / Channel", viewing.gateway || "—"],
              ["Reference", viewing.reference || "—"],
              ["Recorded", dateLabel(viewing.date)],
              ["Verified by", viewing.verifiedBy ? adminName(viewing.verifiedBy) : "—"],
            ].map(([k, v]) => (
              <div key={String(k)} className="p-2.5 bg-gray-50 rounded-lg border border-gray-100">
                <div className="text-[10px] text-gray-500">{k}</div>
                <div className="font-semibold text-gray-900 break-words">{v}</div>
              </div>
            ))}
          </div>
        </Modal>
      )}

      {verifying && (
        <RecordPaymentModal
          booking={verifying}
          onClose={() => setVerifying(null)}
          onDone={(msg) => {
            setVerifying(null);
            show(msg);
          }}
        />
      )}
    </div>
  );
}
