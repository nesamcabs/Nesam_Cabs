import { BookingLink, VehicleLink } from "../peek/BookingLink";
import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where, type Timestamp } from "firebase/firestore";
import { db } from "../../services/firebase";
import { ActionError, callFunction } from "../../services/callables";
import { formatDateTime12 } from "../../utils/time";
import { useAccess, useCan, useCanDo, useDuty } from "../AccessContext";
import { Modal } from "../Feedback";
import { Button, Icon } from "../ui";
import { displayName } from "../../utils/displayFormat";
import { shortCode } from "../../utils/recordCode";

interface TripRequest { id: string; bookingId: string; bookingCode: string; driverName: string; vendorId: string; vehicleNumber: string; at: Date | null }
type Decision = "approve" | "reject";

/**
 * Round trip duties a vendor driver has asked for. The vendor normally decides in their app; the office can decide for them
 * when they do not answer. The server applies the same checks, and the vendor is told what the office decided.
 */
export default function DriverTripRequests({ vendorName, onOpenBooking, onDone }: { vendorName: (id: string) => string; onOpenBooking?: (id: string) => void; onDone: (t: string) => void }) {
  const access = useAccess();
  const ops = useCan("operations");
  const edit = useCanDo("Bookings", "edit");
  const assign = useDuty("assign");
  const mayDecide = access.isSuper || (ops && edit);
  const [rows, setRows] = useState<TripRequest[]>([]);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<{ row: TripRequest; decision: Decision } | null>(null);

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "driver_trip_requests"), where("status", "==", "Pending")),
        (snap) => {
          setFailed(false);
          setRows(snap.docs.map((d) => {
            const r = d.data();
            const at = r.requestedAt as Timestamp | undefined;
            return { id: d.id, bookingId: String(r.bookingId || ""), bookingCode: String(r.bookingCode || r.bookingId || ""), driverName: String(r.driverName || "Driver"), vendorId: String(r.vendorId || ""), vehicleNumber: String(r.vehicleNumber || ""), at: at?.toDate?.() ?? null };
          }).sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0)));
        },
        () => setFailed(true),
      ),
    [],
  );

  if (failed) return <div className="ds-error" role="alert"><Icon name="circle-alert" />Fleet Driver round trip requests could not be loaded.</div>;
  if (!rows.length) return null;
  return (
    <section className="ds-panel ds-panel-pad">
      <h2 className="text-[15px] font-bold text-ink">Round trip requests waiting for the Nesam partner · {rows.length}</h2>
      <p className="text-[12px] text-muted mt-1 mb-3">Decide here only when the Nesam partner cannot.</p>
      <ul className="grid gap-2">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-2">
            <div className="min-w-0 text-[13px]">
              <strong className="text-ink">{displayName(r.driverName)}</strong> · {r.vehicleNumber ? <VehicleLink id={r.vehicleNumber} /> : "No vehicle"} · {vendorName(r.vendorId)}
              <div className="text-[12px] text-muted"><BookingLink id={r.bookingId}>{r.bookingCode}</BookingLink>{r.at ? ` · asked ${formatDateTime12(r.at)}` : ""}</div>
            </div>
            <div className="flex gap-2">
              {onOpenBooking && r.bookingId && <Button size="sm" variant="ghost" onClick={() => onOpenBooking(r.bookingId)}>Open booking</Button>}
              {mayDecide && assign && <Button size="sm" variant="primary" onClick={() => setOpen({ row: r, decision: "approve" })}>Approve</Button>}
              {mayDecide && <Button size="sm" onClick={() => setOpen({ row: r, decision: "reject" })}>Reject</Button>}
            </div>
          </li>
        ))}
      </ul>
      {open && <DecideDialog row={open.row} decision={open.decision} vendor={vendorName(open.row.vendorId)} onClose={() => setOpen(null)} onDone={(t) => { setOpen(null); onDone(t); }} />}
    </section>
  );
}

function DecideDialog({ row, decision, vendor, onClose, onDone }: { row: TripRequest; decision: Decision; vendor: string; onClose: () => void; onDone: (t: string) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approve = decision === "approve";
  const save = async () => {
    if (reason.trim().length < 5) return setError("Write the reason (at least 5 characters).");
    setBusy(true);
    setError(null);
    try {
      await callFunction<{ requestId: string; decision: Decision; reason: string }, { ok: boolean }>("decideDriverTripRequest", { requestId: row.id, decision, reason: reason.trim() });
      onDone(`${shortCode(row.bookingCode)}: request ${approve ? "approved" : "declined"}.`);
    } catch (e) {
      setError(e instanceof ActionError ? e.message : "The request was not changed.");
      setBusy(false);
    }
  };
  return (
    <Modal title={approve ? "Approve for the Nesam partner" : "Decline for the Nesam partner"} subtitle={`${shortCode(row.bookingCode)} · ${row.driverName}`} onClose={onClose} busy={busy}
      footer={<Button variant={approve ? "primary" : "danger"} loading={busy} onClick={save}>{approve ? "Approve request" : "Decline request"}</Button>}>
      <div className="grid gap-3">
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        {approve && <div className="ds-note"><strong>This commits {displayName(vendor)} to the duty.</strong><br />The driver and vehicle are assigned, and the Nesam partner becomes responsible for it, including any penalty. Confirm with the Nesam partner first.</div>}
        <label className="ds-field"><span>{approve ? "Reason · e.g. how the Nesam partner agreed" : "Reason · shown to the driver and Nesam partner"}</span><input className="ds-input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
      </div>
    </Modal>
  );
}
