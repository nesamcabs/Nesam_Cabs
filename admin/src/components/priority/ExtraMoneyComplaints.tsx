import { BookingLink } from "../peek/BookingLink";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useCanDo } from "../AccessContext";
import { ErrorBanner, Modal, Toast, useToast } from "../Feedback";
import { Badge, Button, DataTable, EmptyState } from "../ui";
import type { BadgeTone } from "../ui/Badge";
import { ActionError, callFunction } from "../../services/callables";
import { FOLLOW_UPS, type FollowUp } from "../../domain/driverRatings";
import { formatDateTime12 } from "../../utils/time";
import { displayName } from "../../utils/displayFormat";
import InfoTip from "../ui/InfoTip";
import { shortCode } from "../../utils/recordCode";
import FindBox, { found, useBookingWords } from "../ui/FindBox";

type Status = Exclude<FollowUp, "None">;
interface Complaint {
  id: string; bookingCode: string; source: "rating" | "cancellation"; driverName: string; vendorName: string;
  customerName: string; detail: string; status: Status; note: string; createdAtMs: number | null;
}

const TONE: Record<Status, BadgeTone> = { New: "red", "In review": "amber", Resolved: "green", Dismissed: "neutral" };
const FROM = { rating: "Trip rating", cancellation: "Ride cancelled" } as const;
const msg = (e: unknown, f: string) => (e instanceof ActionError || e instanceof Error ? e.message || f : f);
const when = (ms: number | null) => (ms ? formatDateTime12(new Date(ms)) : "—");

/** Driver ratings → Extra money: every complaint that a driver asked for extra money, and what the office did. */
export function ExtraMoneyComplaints({ onOpenBooking }: { onOpenBooking?: (id: string) => void }) {
  const [rows, setRows] = useState<Complaint[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Complaint | null>(null);
  const [find, setFind] = useState("");
  const words = useBookingWords();
  const canAct = useCanDo("Support", "edit");
  const { toast, show } = useToast(6000);
  const load = useCallback(() => {
    setError(null);
    callFunction<unknown, { complaints: Complaint[] }>("listExtraMoneyComplaints", {})
      .then((r) => setRows(r.complaints))
      .catch((e) => setError(msg(e, "Complaints could not be loaded.")));
  }, []);
  useEffect(load, [load]);

  if (error) return <div className="grid gap-3"><ErrorBanner message={error} /><div className="flex justify-center"><Button size="sm" icon="refresh-cw" onClick={load}>Try again</Button></div></div>;
  if (!rows) return <p className="text-[12px] text-muted">Loading complaints…</p>;
  const shown = rows.filter((c) => found(find, c.bookingCode, c.driverName, c.vendorName, c.customerName, c.detail, ...words(c.id)));
  return (
    <>
      <Toast toast={toast} />
      {rows.length > 0 && <div className="find-row"><FindBox value={find} onChange={setFind} placeholder="Booking ID, driver or customer" /></div>}
      {rows.length > 0 && shown.length === 0 ? <div className="ds-panel"><EmptyState title="Nothing matches your search" /></div> : rows.length === 0 ? <div className="ds-panel"><EmptyState title="No extra money complaints" hint="A complaint appears here when a customer says the driver asked for extra money." /></div> : (
        <DataTable label="Extra money complaints" minWidth={1040} fixed hasActions>
          <colgroup><col style={{ width: 160 }} /><col style={{ width: 190 }} /><col style={{ width: 140 }} /><col style={{ width: 340 }} /><col style={{ width: 110 }} /><col style={{ width: 100 }} /></colgroup>
          <thead><tr><th>DATE</th><th>DRIVER</th><th>CUSTOMER</th><th>WHAT THE CUSTOMER SAID</th><th>FOLLOW-UP</th><th className="ds-actions">ACTION</th></tr></thead>
          <tbody>{shown.map((c) => (
            <tr key={c.id} className="ds-row-stripe" data-tone={c.status === "New" || c.status === "In review" ? "red" : undefined}>
              <td><strong>{when(c.createdAtMs)}</strong><small><BookingLink id={c.id}>{c.bookingCode}</BookingLink></small></td>
              <td><strong>{displayName(c.driverName) || "No driver"}</strong><small>{displayName(c.vendorName)}</small></td>
              <td><strong>{displayName(c.customerName) || "Customer"}</strong><small>{FROM[c.source]}</small></td>
              <td><span className="ds-cell-clip">{c.detail || "No details"}</span></td>
              <td><Badge tone={TONE[c.status]}>{c.status}</Badge></td>
              <td className="ds-actions"><div><Button size="sm" onClick={() => setOpen(c)}>Follow up</Button></div></td>
            </tr>
          ))}</tbody>
        </DataTable>
      )}
      <div className="inf-line inf-line--note mt-4"><span>How this works</span><InfoTip title="Who is told" how={<>The driver and their Nesam Partner are told the trip only, not who complained. Nothing is charged automatically: add a penalty from Penalties if the complaint is true.</>} /></div>
      {open && <ComplaintSheet complaint={open} canAct={canAct} onOpenBooking={onOpenBooking} onClose={() => setOpen(null)} onDone={(t) => { setOpen(null); show(t); load(); }} />}
    </>
  );
}

function ComplaintSheet({ complaint: c, canAct, onOpenBooking, onClose, onDone }: { complaint: Complaint; canAct: boolean; onOpenBooking?: (id: string) => void; onClose: () => void; onDone: (text: string) => void }) {
  const [status, setStatus] = useState<Status>(c.status);
  const [note, setNote] = useState(c.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsNote = status === "Resolved" || status === "Dismissed";
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (needsNote && note.trim().length < 3) return setError("Add a short note saying what was done.");
    setBusy(true);
    setError(null);
    try {
      await callFunction("reviewExtraMoneyComplaint", { complaintId: c.id, status, note });
      onDone(`Follow-up saved as ${status}.`);
    } catch (err) {
      setError(msg(err, "The follow-up was not saved. Check your connection and try again."));
      setBusy(false);
    }
  };
  return (
    <Modal title={`Extra money · ${c.driverName || c.vendorName || "Driver"}`} subtitle={`${shortCode(c.bookingCode)} · ${when(c.createdAtMs)}`} eyebrow="Complaint" onClose={onClose} busy={busy}
      footer={canAct ? <Button variant="primary" type="submit" form="complaint-follow-up" loading={busy}>Save follow-up</Button> : undefined}>
      <dl className="ds-facts" data-cols={2}>
        <div><dt>Driver</dt><dd>{displayName(c.driverName) || "—"}</dd></div>
        <div><dt>Nesam Partner</dt><dd>{displayName(c.vendorName) || "—"}</dd></div>
        <div><dt>Customer</dt><dd>{displayName(c.customerName) || "—"}</dd></div>
        <div><dt>Reported through</dt><dd>{FROM[c.source]}</dd></div>
        <div style={{ gridColumn: "1 / -1" }}><dt>What the customer said</dt><dd>{c.detail || "No details"}</dd></div>
      </dl>
      {onOpenBooking && <div className="mt-3"><Button icon="external-link" onClick={() => { onClose(); onOpenBooking(c.id); }}>Open booking</Button></div>}
      <form id="complaint-follow-up" onSubmit={save} className="grid gap-3 mt-5" noValidate>
        <h3 className="text-[13px] font-bold text-ink">Office follow-up</h3>
        {error && <div className="ds-error" role="alert">{error}</div>}
        {!canAct && <p className="ds-note">Your access can read this complaint but not change the follow-up.</p>}
        <label className="ds-field"><span>Status</span><select className="ds-select" value={status} disabled={!canAct} onChange={(e) => setStatus(e.target.value as Status)}>{FOLLOW_UPS.map((f) => <option key={f}>{f}</option>)}</select></label>
        <label className="ds-field"><span>Note {needsNote ? "(required)" : "(optional)"} · what you did or decided</span><textarea className="ds-input" rows={3} maxLength={500} disabled={!canAct} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </form>
    </Modal>
  );
}
