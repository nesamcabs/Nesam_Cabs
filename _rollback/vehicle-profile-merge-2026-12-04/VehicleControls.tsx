import { useState, type FormEvent } from "react";
import { useOfficeData } from "../../hooks/useOfficeData";
import { correctVehicleNumber, removeVehicleRecord, setVehicleRepair, type Raw } from "../../domain/partners";
import { VehicleActionError } from "../../services/vehicleService";
import { useAccess, useCan, useCanDo } from "../AccessContext";
import { Modal } from "../Feedback";
import { Badge, Button, Icon } from "../ui";

const REPAIR_REASONS = ["Breakdown", "Service / repair", "Accident", "Nesam Partner asked to stop duties", "Other"];
const REMOVE_REASONS = ["Vehicle sold", "Added by mistake", "Duplicate record", "Nesam Partner asked to remove", "Other"];

type Sheet = "repair" | "number" | "remove";

/**
 * What the office does for a vehicle on the vendor's behalf (the vendor app has no service status and no remove):
 * under repair / back in service, correcting a wrong registration number, and removing a sold or wrongly added vehicle.
 */
export default function VehicleControls({ raw, number, held, onReactivate, onDone, onRemoved }: {
  raw: Raw;
  number: string;
  /** The account is on hold (inactive, suspended, dispute hold…): the service status then follows the account. */
  held: boolean;
  onReactivate: () => void;
  onDone: (t: string) => void;
  onRemoved: (t: string) => void;
}) {
  const data = useOfficeData();
  const access = useAccess();
  const fleet = useCan("fleet");
  const canEdit = useCanDo("Vehicles", "edit");
  // Same limits as the database rules: editing needs Vehicles edit; deleting is for Master and role-based staff.
  const mayEdit = access.isSuper || (fleet && canEdit);
  const mayRemove = access.isSuper || (fleet && access.kind === "legacy");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const repair = raw.status === "Maintenance";
  // Anything but Active keeps the vehicle out of dispatch, including an "Inactive" a vendor set before the control was removed.
  const offRoad = typeof raw.status === "string" && raw.status !== "" && raw.status !== "Active";
  const state = held || (offRoad && !repair) ? "Not in service" : repair ? "Under repair" : "In service";
  const loading = data.bookings === null;
  const [restoring, setRestoring] = useState(false);

  const backInService = async () => {
    setRestoring(true);
    try { await setVehicleRepair(raw, false, "", data.bookings ?? []); onDone(`${number} is back in service.`); }
    catch { onDone(`${number} was not changed. Check your permissions and try again.`); }
    setRestoring(false);
  };

  return (
    <div className="ds-panel ds-panel-pad mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-[13px] text-ink">Service status</strong>
        <Badge tone={state === "Not in service" ? "red" : repair ? "amber" : "green"}>{state}</Badge>
      </div>
      <p className="text-[12px] text-muted mt-1">
        {held ? "The account is on hold. Reactivate ID puts the vehicle back in service."
          : offRoad ? "No new duties go to this vehicle until it is back in service."
          : "The Nesam partner cannot change this. Mark it here when the vehicle breaks down or goes for repair."}
      </p>
      <div className="flex flex-wrap gap-2 mt-3">
        {held ? <Button icon="shield-x" onClick={onReactivate}>Reactivate ID</Button>
          : mayEdit && (offRoad
            ? <Button variant="primary" disabled={loading} loading={restoring} onClick={backInService}>Back in service</Button>
            : <Button disabled={loading} onClick={() => setSheet("repair")}>Mark under repair</Button>)}
        {mayEdit && <Button variant="ghost" icon="pencil" disabled={loading} onClick={() => setSheet("number")}>Correct vehicle number</Button>}
        {mayRemove && <Button variant="danger" disabled={loading} onClick={() => setSheet("remove")}>Remove vehicle</Button>}
      </div>
      {!mayEdit && !mayRemove && <p className="text-[11px] text-faint mt-2">Your access does not include vehicle changes. Ask the Master account.</p>}
      {sheet && (
        <ControlSheet sheet={sheet} raw={raw} number={number} onClose={() => setSheet(null)}
          onDone={(t) => { setSheet(null); (sheet === "remove" ? onRemoved : onDone)(t); }} />
      )}
    </div>
  );
}

function ControlSheet({ sheet, raw, number, onClose, onDone }: { sheet: Sheet; raw: Raw; number: string; onClose: () => void; onDone: (t: string) => void }) {
  const data = useOfficeData();
  const [reason, setReason] = useState("");
  const [next, setNext] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paired = data.drivers.filter((d) => d.assignedVehicleId === raw.id);
  const title = sheet === "repair" ? "Mark under repair" : sheet === "number" ? "Correct vehicle number" : "Remove vehicle";

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (sheet === "number" && !next.trim()) return setError("Enter the correct number.");
    if (!reason.trim()) return setError(sheet === "number" ? "Enter what was wrong." : "Select a reason.");
    if (sheet === "remove" && !sure) return setError("Tick the box to confirm the removal.");
    setBusy(true); setError(null);
    try {
      if (sheet === "repair") await setVehicleRepair(raw, true, reason, data.bookings ?? []);
      else if (sheet === "number") await correctVehicleNumber(raw, next, reason.trim(), data.drivers, data.bookings ?? []);
      else await removeVehicleRecord(raw, data.drivers, data.bookings ?? []);
      onDone(sheet === "repair" ? `${number} is under repair.` : sheet === "number" ? `${number} changed to ${next.trim().toUpperCase()}.` : `${number} was removed.`);
    } catch (err) {
      setError(err instanceof VehicleActionError ? err.message : "The vehicle was not changed. Check your permissions and try again.");
      setBusy(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose} busy={busy} footNote={number}
      footer={<Button variant={sheet === "remove" ? "danger" : "primary"} type="submit" form="vehicle-control-form" loading={busy}>{title}</Button>}>
      <form id="vehicle-control-form" onSubmit={save} className="grid gap-4" noValidate>
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        {sheet === "number" && (
          <>
            <label className="ds-field"><span>Correct registration number</span><input className="ds-input" value={next} onChange={(e) => setNext(e.target.value.toUpperCase())} placeholder="TN 01 AB 1234" maxLength={16} autoFocus /></label>
            <label className="ds-field"><span>What was wrong</span><input className="ds-input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></label>
            <div className="ds-note">Check the RC document before saving. Earlier bookings keep the old number.</div>
          </>
        )}
        {sheet !== "number" && (
          <label className="ds-field"><span>Reason</span><select className="ds-select" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Select reason</option>{(sheet === "repair" ? REPAIR_REASONS : REMOVE_REASONS).map((x) => <option key={x}>{x}</option>)}</select></label>
        )}
        {sheet === "repair" && <div className="ds-note">No new duties go to this vehicle until you mark it back in service.</div>}
        {sheet === "remove" && (
          <>
            <div className="ds-note">
              <strong>This permanently deletes the vehicle record and cannot be undone.</strong><br />
              Its documents status and change history go with it. Past bookings keep the vehicle number.
              {paired.length > 0 && <><br />{paired.map((d) => d.name).join(", ")} will be unpaired and cannot take duties until paired with another approved vehicle.</>}
              <br />To stop duties for a while, use Mark under repair.
            </div>
            <label className="ds-check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />Yes, remove {number}.</label>
          </>
        )}
      </form>
    </Modal>
  );
}
