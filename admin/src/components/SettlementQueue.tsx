import { BookingLink } from "./peek/BookingLink";
import { useEffect, useMemo, useState } from "react";
import { subscribeToCollection } from "../services/adminFirestoreService";
import { Notice } from "./FormKit";
import { displayName } from "../utils/displayFormat";
import FindBox, { found, useBookingWords } from "./ui/FindBox";

interface Due {
  id: string;
  bookingCode?: string;
  partnerType?: string;
  partnerName?: string;
  amount: number;
  status: string;
  channel?: string;
  dueAt?: any;
  reference?: string;
  overdueAt?: any;
}

const FILTERS = ["Open", "Overdue", "On Hold", "Failed", "Paid", "All"] as const;
const when = (v: any) => {
  const d: Date | null = v?.toDate?.() ?? null;
  return d ? d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "—";
};

/** Partner payouts NESAM owes, ordered by when they fall due (completion + 4 hours). Open one to pay or hold it. */
export default function SettlementQueue({ onOpenBooking }: { onOpenBooking?: (id: string) => void }) {
  const [rows, setRows] = useState<Due[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("Open");
  const [find, setFind] = useState("");
  const words = useBookingWords();
  useEffect(() => subscribeToCollection<Due>("settlement_dues", setRows, (m) => { setError(m); setRows([]); }), []);

  const now = Date.now();
  const shown = useMemo(() => {
    const list = (rows ?? []).filter((r) => {
      if (!found(find, r.bookingCode, r.partnerName, r.reference, r.amount, ...words(r.id))) return false;
      const overdue = (r.dueAt?.toMillis?.() ?? Infinity) < now && !["Paid", "Wallet"].includes(r.status);
      if (filter === "All") return true;
      if (filter === "Paid") return r.status === "Paid";
      if (filter === "Overdue") return overdue;
      if (filter === "On Hold" || filter === "Failed") return r.status === filter;
      return ["Due", "Processing", "Failed", "On Hold"].includes(r.status);
    });
    return list.sort((a, b) => (a.dueAt?.toMillis?.() ?? 0) - (b.dueAt?.toMillis?.() ?? 0));
  }, [rows, filter, now, find, words]);

  const total = shown.filter((r) => r.status !== "Paid").reduce((s, r) => s + r.amount, 0);
  return (
    <div>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap items-center justify-center gap-2 p-3 border-b border-line">
        {FILTERS.map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${filter === f ? "bg-brand text-white border-brand" : "bg-white text-body border-line-strong"}`}>{f}</button>
        ))}
        <FindBox value={find} onChange={setFind} placeholder="Booking ID or partner" />
        <span className="ml-2 text-sm font-semibold text-ink">Outstanding in view: ₹{total.toLocaleString("en-IN")}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="pay-table min-w-[760px] text-sm">
          <thead><tr><th>Booking</th><th>Partner</th><th>Amount</th><th>Due</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows === null && <tr><td colSpan={6} className="p-6 text-center text-muted">Loading…</td></tr>}
            {rows !== null && shown.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-muted">{find ? "Nothing matches your search." : "No settlements in this view."}</td></tr>}
            {shown.map((r) => {
              const overdue = (r.dueAt?.toMillis?.() ?? Infinity) < now && !["Paid", "Wallet"].includes(r.status);
              return (
                <tr key={r.id} className="border-t border-line-soft">
                  <td className="p-3 font-semibold"><BookingLink id={r.id}>{r.bookingCode || r.id}</BookingLink></td>
                  <td>{displayName(r.partnerName) || r.partnerType}<div className="text-xs text-muted capitalize">{r.partnerType}</div></td>
                  <td className="font-bold">₹{r.amount.toLocaleString("en-IN")}</td>
                  <td className={overdue ? "text-red-700 font-semibold" : ""}>{when(r.dueAt)}{overdue ? " · overdue" : ""}</td>
                  <td>{r.status}{r.channel === "wallet" ? " (wallet)" : ""}{r.reference ? <div className="text-xs text-muted">{r.reference}</div> : null}</td>
                  <td className="pr-3 text-right">{onOpenBooking && <button onClick={() => onOpenBooking(r.id)} className="text-brand font-semibold hover:underline">Open</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
