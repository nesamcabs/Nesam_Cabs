import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../../services/firebase";
import { officeLocalDuty, type OfficeDutyAction } from "../../services/bookingOpsService";
import { ActionError } from "../../services/callables";
import { useAccess, useCan, useCanDo, useDuty } from "../AccessContext";
import { Modal } from "../Feedback";
import { Button, Icon } from "../ui";
import { displayName } from "../../utils/displayFormat";

export interface ControlledDuty {
  id: string;
  driverName: string;
  cityName: string;
  vehicleNumber: string;
  status: string;
  paused: boolean;
  /** Paused by the office: the driver cannot resume it. */
  officePaused: boolean;
  endRequested: boolean;
}

interface Order { id: string; code: string; status: string; stage: string; pickup: string }

const DONE: Record<string, string> = {
  Cancelled: "The duty is cancelled.", Ended: "The duty is closed.", Ending: "The duty will close after the orders in hand are finished.",
  Paused: "The duty is paused. Only the office can resume it.", Active: "The duty is running again.",
  Unlocked: "The pause is lifted. The driver must take the duty photo and resume in the app.", Released: "The order was taken off the duty.",
};

/** The office's controls over one local duty: pause / resume, end or cancel it, and take back an order not yet picked up. */
export default function LocalDutyControlDialog({ duty, onClose, onDone }: { duty: ControlledDuty; onClose: () => void; onDone: (t: string) => void }) {
  const access = useAccess();
  const ops = useCan("operations");
  const edit = useCanDo("Bookings", "edit");
  const remove = useDuty("remove");
  const mayControl = access.isSuper || (ops && edit);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "bookings"), where("localShiftId", "==", duty.id)),
        (snap) => setOrders(snap.docs.map((d) => {
          const b = d.data();
          return { id: d.id, code: String(b.bookingId || d.id), status: String(b.status || ""), stage: String(b.tripSubStatus || "Not Started"), pickup: String(b.pickup || b.pickupAddress || "") };
        }).filter((o) => o.status === "Assigned" || o.status === "Ongoing")),
        () => { setOrders([]); setError("The orders on this duty could not be loaded."); },
      ),
    [duty.id],
  );

  const open = duty.status === "Active" || duty.status === "Scheduled";
  const run = async (action: OfficeDutyAction, bookingId?: string) => {
    if (reason.trim().length < 5) return setError("Write the reason (at least 5 characters). The driver and fleet partner see it.");
    setBusy(bookingId ?? action);
    setError(null);
    try {
      const res = await officeLocalDuty({ shiftId: duty.id, action, reason: reason.trim(), ...(bookingId ? { bookingId } : {}) });
      onDone(`${duty.driverName}: ${DONE[res.status] ?? "Updated."}`);
    } catch (e) {
      setError(e instanceof ActionError ? e.message : "The duty was not changed.");
      setBusy(null);
    }
  };

  return (
    <Modal title="Manage local duty" subtitle={`${duty.driverName} · ${duty.vehicleNumber} · ${duty.cityName}`} onClose={onClose} busy={busy !== null}>
      <div className="grid gap-4">
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        {!mayControl && <div className="ds-note">Your access does not include changing local duties. Ask the Master account.</div>}
        {!open && <div className="ds-note">This duty is closed. There is nothing to change.</div>}
        {open && mayControl && (
          <>
            <label className="ds-field"><span>Reason · sent to the driver and fleet partner</span><input className="ds-input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
            <div className="flex flex-wrap gap-2">
              {duty.status === "Active" && !duty.officePaused && <Button loading={busy === "pause"} disabled={busy !== null} onClick={() => run("pause")}>{duty.paused ? "Hold this break" : "Pause duty"}</Button>}
              {duty.status === "Active" && duty.paused && <Button variant="primary" loading={busy === "resume"} disabled={busy !== null} onClick={() => run("resume")}>Resume duty</Button>}
              {!duty.endRequested && <Button variant="danger" loading={busy === "end"} disabled={busy !== null} onClick={() => run("end")}>{duty.status === "Scheduled" ? "Cancel duty" : "End duty"}</Button>}
            </div>
            {duty.endRequested && <div className="ds-note">This duty is ending. It closes after the last order in hand.</div>}
          </>
        )}
        <div>
          <h3 className="text-[13px] font-bold text-ink mb-2">Orders in hand</h3>
          {orders === null ? <p className="text-[12px] text-muted">Loading…</p> : orders.length === 0 ? <p className="text-[12px] text-muted">No order in hand.</p> : (
            <ul className="grid gap-2">
              {orders.map((o) => {
                const free = o.status === "Assigned" && o.stage === "Not Started";
                return (
                  <li key={o.id} className="ds-panel ds-panel-pad flex items-center justify-between gap-3">
                    <div className="min-w-0"><strong className="text-[13px] text-ink">{o.code}</strong><p className="text-[12px] text-muted truncate">{displayName(o.pickup)}</p><p className="text-[11px] text-faint">{free ? "Not yet at pickup" : o.stage}</p></div>
                    {free && mayControl && remove && <Button size="sm" loading={busy === o.id} disabled={busy !== null} onClick={() => run("release", o.id)}>Take back</Button>}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-[11px] text-faint mt-2">After the driver reaches the pickup, open the booking to cancel it or close the trip.</p>
        </div>
      </div>
    </Modal>
  );
}
