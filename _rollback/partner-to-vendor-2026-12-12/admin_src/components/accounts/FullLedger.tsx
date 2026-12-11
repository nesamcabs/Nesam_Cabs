// Accounts → Statements → Full ledger: every wallet line of one partner with the trip beside it, for a chosen period, as
// Excel or PDF. The lines and the running balance come from the server (partnerLedgerReport), the same ones the partner
// apps download; the customer fare column is the office's only.
import { useEffect, useState } from "react";
import { ActionError, callFunction } from "../../services/callables";
import { DateField } from "../DateTimePicker";
import { BookingLink } from "../peek/BookingLink";
import { Button, DataTable } from "../ui";
import { ErrorBanner } from "../Feedback";
import { exportRows } from "../../utils/exportData";
import { money } from "../../utils/displayFormat";
import FindBox, { found } from "../ui/FindBox";

interface Row {
  date: string; entry: string; bookingId: string; bookingCode: string; tripDate: string; tripType: string; customer: string; route: string; driver: string; vehicle: string;
  fare: number; trip: number; cash: number; penalty: number; paidIn: number; paidOut: number; tds: number; adjustment: number; balance: number; remarks: string;
}
interface Report { name: string; opening: number; closing: number; rows: Row[] }

const HEADERS = ["Date", "Entry", "Booking ID", "Trip date", "Trip type", "Customer", "Route", "Driver", "Car", "Customer fare", "Trip amount", "Cash collected", "Penalty", "Paid in", "Paid out", "TDS", "Adjustment", "Balance", "Remarks"];
const day = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }) : d || "—");
const side = (n: number) => (n > 0 ? "NESAM holds for the partner" : n < 0 ? "Partner owes NESAM" : "Settled");
const cell = (n: number) => (n ? money(n) : "—");

export default function FullLedger({ role, partnerId }: { role: "driver" | "vendor"; partnerId: string }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [find, setFind] = useState("");
  useEffect(() => {
    let live = true;
    setReport(null);
    setError("");
    callFunction<Record<string, string>, Report>("partnerLedgerReport", { role, partnerId, from, to }, 120000)
      .then((r) => { if (live) setReport(r); })
      .catch((e) => { if (live) setError(e instanceof ActionError ? e.message : "The ledger could not be loaded."); });
    return () => { live = false; };
  }, [role, partnerId, from, to, attempt]);

  const shown = (report?.rows ?? []).filter((r) => found(find, r.bookingCode, r.bookingId, r.customer, r.driver, r.vehicle, r.route, r.entry, r.remarks));
  const period = `${from || "start"} to ${to || "today"}`;
  const download = (format: "xlsx" | "print") => report && exportRows(`${report.name} ledger ${period}`, HEADERS, [
    ["", "Opening balance", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", report.opening, ""],
    ...report.rows.map((r) => [r.date, r.entry, r.bookingCode, r.tripDate, r.tripType, r.customer, r.route, r.driver, r.vehicle, r.fare || "", r.trip || "", r.cash || "", r.penalty || "", r.paidIn || "", r.paidOut || "", r.tds || "", r.adjustment || "", r.balance, r.remarks]),
    ["", "Closing balance", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", report.closing, ""],
  ], format);

  return (
    <>
      <div className="stm-bar">
        <label className="ds-field stm-month"><span>From</span><DateField label="From" value={from} max={to || undefined} onChange={setFrom} /></label>
        <label className="ds-field stm-month"><span>To</span><DateField label="To" value={to} min={from || undefined} onChange={setTo} /></label>
        {report ? <div className="stm-exports"><Button icon="sheet" onClick={() => void download("xlsx")}>Export Excel</Button><Button icon="printer" onClick={() => void download("print")}>Save as PDF</Button></div> : null}
      </div>
      {error ? <ErrorBanner message={error} onRetry={() => setAttempt((n) => n + 1)} /> : null}
      {!report && !error ? <p role="status" className="stm-wait">Preparing the ledger…</p> : null}
      {report?.rows.length ? <div className="find-row"><FindBox value={find} onChange={setFind} placeholder="Booking ID, customer or car number" /></div> : null}
      {report ? (
        <>
          <dl className="stm-figures stm-figures--two">
            <div><dt>Opening balance</dt><dd>{money(Math.abs(report.opening))}</dd><small>{side(report.opening)}</small></div>
            <div><dt>Closing balance</dt><dd>{money(Math.abs(report.closing))}</dd><small>{side(report.closing)}</small></div>
          </dl>
          {shown.length ? (
            <DataTable label="Full ledger" minWidth={1280}>
              <thead><tr><th>DATE</th><th>ENTRY</th><th>TRIP</th><th>DRIVER · CAR</th><th className="ds-num">FARE</th><th className="ds-num">TRIP AMOUNT</th><th className="ds-num">CASH</th><th className="ds-num">PENALTY</th><th className="ds-num">PAID IN</th><th className="ds-num">PAID OUT</th><th className="ds-num">ADJUST</th><th className="ds-num">BALANCE</th></tr></thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={i}>
                    <td>{day(r.date)}</td>
                    <td><strong>{r.entry}</strong>{r.remarks ? <small>{r.remarks}</small> : null}</td>
                    <td>{r.bookingCode ? <BookingLink id={r.bookingId}>{r.bookingCode}</BookingLink> : "—"}{r.route ? <small>{r.route}</small> : null}{r.tripType || r.customer ? <small>{[r.tripType, r.customer, r.tripDate && day(r.tripDate)].filter(Boolean).join(" · ")}</small> : null}</td>
                    <td>{r.driver || "—"}{r.vehicle ? <small>{r.vehicle}</small> : null}</td>
                    <td className="ds-num">{cell(r.fare)}</td>
                    <td className="ds-num">{cell(r.trip)}</td>
                    <td className="ds-num">{cell(r.cash)}</td>
                    <td className="ds-num">{cell(r.penalty)}</td>
                    <td className="ds-num">{cell(r.paidIn)}</td>
                    <td className="ds-num">{cell(r.paidOut)}{r.tds ? <small>TDS {money(r.tds)}</small> : null}</td>
                    <td className="ds-num">{cell(r.adjustment)}</td>
                    <td className="ds-num"><strong>{money(r.balance)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          ) : <p className="stm-wait">{find ? "Nothing matches your search." : "No entries in this period."}</p>}
        </>
      ) : null}
    </>
  );
}
