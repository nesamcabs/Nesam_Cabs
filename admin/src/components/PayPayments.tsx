// Updates → Pay to Confirm: every payment made to keep a cash duty, and what became of it (duty_payments, server-written).
import { useEffect, useState } from "react";
import { describeDataError, subscribeToCollection } from "../services/adminFirestoreService";
import { ActionError, callFunction } from "../services/callables";
import { BookingLink } from "./peek/BookingLink";
import { useCan } from "./AccessContext";
import { Button, DataTable } from "./ui";
import { Notice } from "./FormKit";
import { displayName, money } from "../utils/displayFormat";
import { formatDateTime12 } from "../utils/time";
import FindBox, { found, useBookingWords } from "./ui/FindBox";

interface DutyPayment {
  id: string; bookingId: string; bookingCode: string; party: "driver" | "vendor"; partyName: string;
  amount: number; refundAmount?: number; status: string; error?: string; note?: string; paidAt?: { toDate?: () => Date };
}

const STATE: Record<string, string> = {
  paid: "Held for the duty", used: "Trip done", kept: "Kept in wallet",
  refund_due: "Refund waiting", refunding: "Refund being sent", refunded: "Refunded", refund_failed: "Refund failed",
};

export default function PayPayments() {
  const canSee = useCan("finance");
  const [rows, setRows] = useState<DutyPayment[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [find, setFind] = useState("");
  const words = useBookingWords();
  useEffect(() => {
    if (!canSee) return undefined;
    return subscribeToCollection<DutyPayment>("duty_payments", (list) => { setRows(list); setError(""); }, (m) => setError(m));
  }, [canSee]);
  if (!canSee) return null;
  const at = (r: DutyPayment) => r.paidAt?.toDate?.() ?? null;
  const shown = (rows ?? []).filter((r) => found(find, r.bookingCode, r.partyName, r.amount, ...words(r.bookingId))).sort((a, b) => (at(b)?.getTime() ?? 0) - (at(a)?.getTime() ?? 0)).slice(0, 100);
  const retry = async (id: string) => {
    setBusy(id); setMsg(null);
    try {
      await callFunction("retryDutyRefund", { orderId: id });
      setMsg({ ok: true, text: "Refund sent." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ActionError ? e.message : describeDataError(e) });
    } finally {
      setBusy("");
    }
  };
  return (
    <div className="rb-sheet up-sheet">
      <div className="rb-head"><h3>Payments and refunds</h3></div>
      {error ? <div className="rb-note"><Notice tone="error">{error}</Notice></div> : null}
      {msg ? <div className="rb-note"><Notice tone={msg.ok ? "ok" : "error"}>{msg.text}</Notice></div> : null}
      {rows === null && !error ? <p className="up-empty">Loading…</p> : null}
      {rows?.length ? <div className="find-row"><FindBox value={find} onChange={setFind} placeholder="Booking ID or partner" /></div> : null}
      {rows && !shown.length ? <p className="up-empty">{find ? "Nothing matches your search." : "No payments yet."}</p> : null}
      {shown.length ? (
        <DataTable label="Duty payments" minWidth={720} hideTools>
          <thead><tr><th>PAID ON</th><th>BOOKING</th><th>PAID BY</th><th className="ds-num">AMOUNT</th><th>NOW</th><th /></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td>{at(r) ? formatDateTime12(at(r)!) : "—"}</td>
                <td><BookingLink id={r.bookingId}>{r.bookingCode}</BookingLink></td>
                <td><strong>{displayName(r.partyName)}</strong><small>{r.party === "vendor" ? "Nesam Partner" : "Nesam Driver"}</small></td>
                <td className="ds-num">{money(r.amount)}{r.refundAmount && r.refundAmount !== r.amount ? <small>Refund {money(r.refundAmount)}</small> : null}</td>
                <td>{STATE[r.status] ?? r.status}{r.error || r.note ? <small>{r.error || r.note}</small> : null}</td>
                <td>{r.status === "refund_failed" || r.status === "refund_due" ? <Button size="sm" disabledReason={busy ? "Working…" : undefined} onClick={() => void retry(r.id)}>{busy === r.id ? "Sending…" : "Refund now"}</Button> : null}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      ) : null}
    </div>
  );
}
